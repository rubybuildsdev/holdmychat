import fs from "node:fs";
import path from "node:path";
import { Boom } from "@hapi/boom";
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  isLidUser,
  isPnUser,
  normalizeMessageContent,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket
} from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";
import { noteManualReply, queueIncoming, setSender } from "./bot.js";
import { config } from "./config.js";
import { addLog, getSettings, saveMessage, updateContact, type ContactRow } from "./db.js";
import { broadcast } from "./events.js";

export type ConnectionState = "starting" | "qr" | "connecting" | "open" | "closed" | "logged_out";

let connectionState: ConnectionState = "starting";
let qrDataUrl: string | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let connecting = false;
let socket: WASocket | null = null;
const processStartedAt = Date.now();

export function getConnection() {
  return { state: connectionState, qrDataUrl };
}

function setConnection(state: ConnectionState, qr: string | null = null): void {
  connectionState = state;
  qrDataUrl = qr;
  broadcast("connection", getConnection());
}

function extractText(message: WAMessage): string {
  const content = normalizeMessageContent(message.message);
  if (!content) return "[pesan tidak terbaca]";
  if (content.conversation) return content.conversation;
  if (content.extendedTextMessage?.text) return content.extendedTextMessage.text;
  if (content.imageMessage) return content.imageMessage.caption ? `[gambar] ${content.imageMessage.caption}` : "[gambar]";
  if (content.videoMessage) return content.videoMessage.caption ? `[video] ${content.videoMessage.caption}` : "[video]";
  if (content.documentMessage) return content.documentMessage.caption ? `[dokumen] ${content.documentMessage.caption}` : "[dokumen]";
  if (content.audioMessage) return "[voice note atau audio]";
  if (content.stickerMessage) return "[stiker]";
  if (content.locationMessage) return "[lokasi]";
  if (content.contactMessage || content.contactsArrayMessage) return "[kontak]";
  if (content.reactionMessage) return "[reaksi]";
  return "[pesan lain]";
}

function handleMessage(message: WAMessage): void {
  const jid = message.key.remoteJid;
  if (!jid || !message.message) return;

  if (jid.endsWith("@g.us")) {
    if (getSettings().groupMode === "log") addLog("info", "pesan grup diabaikan");
    return;
  }
  if (!isPnUser(jid) && !isLidUser(jid)) {
    addLog("info", "pesan bukan chat pribadi diabaikan");
    return;
  }

  const altJid = message.key.remoteJidAlt ?? null;
  const fromMe = Boolean(message.key.fromMe);
  const senderName = fromMe ? "Ruby" : (message.pushName ?? "");
  const phoneJid = isPnUser(jid) ? jid : altJid;
  const fallbackName = phoneJid ? phoneJid.split("@")[0] : jid.split("@")[0];
  const text = extractText(message);
  const timestamp = Number(message.messageTimestamp ?? Math.floor(Date.now() / 1000)) * 1000;
  const waId = message.key.id ?? `${jid}-${timestamp}-${text}`;

  const saved = saveMessage({
    waId,
    chatJid: jid,
    altJid,
    chatName: fromMe ? "" : (message.pushName ?? fallbackName),
    fromMe,
    senderName,
    text,
    createdAt: timestamp
  });
  if (!saved) return;

  if (fromMe) {
    noteManualReply(jid, altJid);
    return;
  }
  if (timestamp < processStartedAt - 120_000) {
    addLog("info", "chat lama masuk kotak masuk tanpa dibalas setelah reconnect");
    return;
  }
  queueIncoming({ jid, altJid, name: message.pushName ?? fallbackName, text, waId });
}

export async function resolveContactLid(contact: ContactRow): Promise<ContactRow> {
  if (!socket || connectionState !== "open") {
    addLog("error", "resolve LID gagal, WhatsApp belum terhubung, kontak tetap tersimpan dan dicocokkan saat pesan pertama masuk");
    return contact;
  }
  if (!contact.phone) return contact;
  try {
    const results = await socket.onWhatsApp(contact.phone);
    const result = results?.[0];
    if (result?.lid) {
      const updated = updateContact(contact.id, { lidJid: result.lid }) as ContactRow;
      addLog("info", `LID kontak ${contact.name} berhasil ditemukan`);
      return updated;
    }
    addLog("info", `LID kontak ${contact.name} belum ketemu, pencocokan nomor saat pesan masuk tetap aktif`);
    return contact;
  } catch (error) {
    addLog("error", `resolve LID gagal: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
    return contact;
  }
}

export async function connectWhatsApp(): Promise<void> {
  if (connecting) return;
  connecting = true;
  try {
    const authDir = path.join(config.dataDir, "auth");
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();
    socket = makeWASocket({
      auth: state,
      version,
      logger: pino({ level: "silent" }),
      browser: ["Ruby WhatsApp Bot", "Chrome", "1.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false
    });

    setSender({
      sendText: async (jid, text) => {
        if (!socket) throw new Error("koneksi WhatsApp belum siap");
        const sent = await socket.sendMessage(jid, { text });
        return sent?.key.id ?? null;
      },
      readMessages: async (jid, waIds) => {
        if (!socket) return;
        await socket.readMessages(waIds.map((id) => ({ remoteJid: jid, id, fromMe: false })));
      },
      presence: async (jid, type) => {
        if (!socket) return;
        await socket.sendPresenceUpdate(type, jid);
      }
    });

    socket.ev.on("creds.update", saveCreds);
    socket.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        const dataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
        setConnection("qr", dataUrl);
        addLog("info", "QR siap dipindai dari dashboard");
      }
      if (connection === "connecting") {
        setConnection("connecting");
      }
      if (connection === "open") {
        setConnection("open");
        addLog("info", "WhatsApp terhubung, sesi tersimpan lokal");
      }
      if (connection === "close") {
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        connecting = false;
        socket = null;
        if (statusCode === DisconnectReason.loggedOut) {
          setConnection("logged_out");
          addLog("error", "sesi WhatsApp kadaluarsa atau keluar, hapus folder data/auth lalu jalankan ulang buat pindai QR lagi");
          return;
        }
        setConnection("closed");
        addLog("error", "koneksi WhatsApp putus, mencoba nyambung lagi, chat lama tidak akan dibalas beruntun");
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          void connectWhatsApp();
        }, 3000);
      }
    });
    socket.ev.on("messages.upsert", ({ messages, type }) => {
      if (type !== "notify") return;
      for (const message of messages) {
        handleMessage(message);
      }
    });
  } catch (error) {
    connecting = false;
    setConnection("closed");
    addLog("error", `gagal memulai koneksi WhatsApp: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      void connectWhatsApp();
    }, 5000);
  }
}
