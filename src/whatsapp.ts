import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Boom } from "@hapi/boom";
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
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
import { accountDir, currentAccountId, getAccount, listAccounts, runWithAccount, setAccountAvatar } from "./accounts.js";
import { noteManualReply, queueIncoming, setSender } from "./bot.js";
import { addLog, getSettings, markMessageDeletedBySender, saveMessage, updateContact, type ContactRow } from "./db.js";
import { broadcast } from "./events.js";

export type ConnectionState = "disconnected" | "starting" | "qr" | "connecting" | "open" | "closed" | "logged_out";

type AccountSocketState = {
  state: ConnectionState;
  qrDataUrl: string | null;
  reconnectTimer: NodeJS.Timeout | null;
  connecting: boolean;
  manualDisconnect: boolean;
  socket: WASocket | null;
  connectedAt: number;
};

const states = new Map<string, AccountSocketState>();

function ensureState(accountId: string): AccountSocketState {
  let entry = states.get(accountId);
  if (!entry) {
    entry = {
      state: "disconnected",
      qrDataUrl: null,
      reconnectTimer: null,
      connecting: false,
      manualDisconnect: false,
      socket: null,
      connectedAt: Date.now()
    };
    states.set(accountId, entry);
  }
  return entry;
}

export function getConnection(accountId = currentAccountId()) {
  const entry = ensureState(accountId);
  return { state: entry.state, qrDataUrl: entry.qrDataUrl };
}

export function listAccountsWithStatus() {
  return listAccounts().map((account) => ({
    ...account,
    connectionState: ensureState(account.id).state
  }));
}

function setConnection(accountId: string, state: ConnectionState, qr: string | null = null): void {
  const entry = ensureState(accountId);
  entry.state = state;
  entry.qrDataUrl = qr;
  broadcast("connection", { accountId, state, qrDataUrl: qr }, null);
  broadcast("accounts", listAccountsWithStatus(), null);
}

function isViewOnceMessage(raw: WAMessage["message"]): boolean {
  if (!raw) return false;
  if (raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension) return true;
  const inner = normalizeMessageContent(raw);
  return Boolean(inner?.imageMessage?.viewOnce || inner?.videoMessage?.viewOnce || inner?.audioMessage?.viewOnce);
}

function extractText(message: WAMessage, viewOnce = false): string {
  const content = normalizeMessageContent(message.message);
  if (!content) return "[pesan tidak terbaca]";
  if (viewOnce) {
    if (content.imageMessage) return content.imageMessage.caption ? `[foto sekali lihat] ${content.imageMessage.caption}` : "[foto sekali lihat]";
    if (content.videoMessage) return content.videoMessage.caption ? `[video sekali lihat] ${content.videoMessage.caption}` : "[video sekali lihat]";
    if (content.audioMessage) return "[audio sekali lihat]";
    return "[media sekali lihat]";
  }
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

function extensionForMime(mime: string, fallback: string): string {
  const clean = mime.toLowerCase();
  if (clean.includes("png")) return ".png";
  if (clean.includes("webp")) return ".webp";
  if (clean.includes("gif")) return ".gif";
  if (clean.includes("jpeg") || clean.includes("jpg")) return ".jpg";
  if (clean.includes("mp4")) return ".mp4";
  if (clean.includes("webm")) return ".webm";
  if (clean.includes("quicktime") || clean.includes("mov")) return ".mov";
  if (clean.includes("ogg") || clean.includes("opus")) return ".ogg";
  if (clean.includes("mpeg") || clean.includes("mp3")) return ".mp3";
  if (clean.includes("mp4a") || clean.includes("m4a") || clean.includes("aac")) return ".m4a";
  return fallback;
}

async function saveMedia(accountId: string, socket: WASocket, message: WAMessage, viewOnce = false): Promise<{ mediaUrl: string; localPath: string; mimeType: string }> {
  const content = normalizeMessageContent(message.message);
  const image = content?.imageMessage;
  const sticker = content?.stickerMessage;
  const video = viewOnce ? content?.videoMessage : undefined;
  const audio = viewOnce ? content?.audioMessage : undefined;
  const media = image ?? sticker ?? video ?? audio;
  if (!media || !content) return { mediaUrl: "", localPath: "", mimeType: "" };
  try {
    const targetMsg: WAMessage = viewOnce ? { ...message, message: content } : message;
    const buffer = await downloadMediaMessage(
      targetMsg,
      "buffer",
      {},
      { logger: pino({ level: "silent" }), reuploadRequest: socket.updateMediaMessage }
    );
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { mediaUrl: "", localPath: "", mimeType: "" };
    const defaultMime = sticker ? "image/webp" : video ? "video/mp4" : audio ? "audio/ogg" : "image/jpeg";
    const defaultExt = sticker ? ".webp" : video ? ".mp4" : audio ? ".ogg" : ".jpg";
    const mime = (media.mimetype ?? defaultMime).split(";")[0].trim();
    const ext = extensionForMime(mime, defaultExt);
    const mediaDir = path.join(accountDir(accountId), "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const filename = `${crypto.randomUUID()}${ext}`;
    const localPath = path.join(mediaDir, filename);
    fs.writeFileSync(localPath, buffer);
    return { mediaUrl: `/api/media/${accountId}/${filename}`, localPath, mimeType: mime };
  } catch {
    return { mediaUrl: "", localPath: "", mimeType: "" };
  }
}

async function syncAccountWaAvatar(accountId: string, socket: WASocket): Promise<void> {
  try {
    const rawId = socket.user?.id;
    if (!rawId) return;
    const meJid = rawId.replace(/:\d+@/, "@");
    const url = await socket.profilePictureUrl(meJid, "image");
    if (!url) return;
    const res = await fetch(url);
    if (!res.ok) return;
    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.length === 0 || buffer.length > 4_000_000) return;
    const mime = res.headers.get("content-type") || "image/jpeg";
    const ext = extensionForMime(mime, ".jpg");
    const mediaDir = path.join(accountDir(accountId), "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const filename = `avatar-wa${ext}`;
    fs.writeFileSync(path.join(mediaDir, filename), buffer);
    setAccountAvatar(accountId, "wa", `/api/media/${accountId}/${filename}?v=${Date.now()}`);
    broadcast("accounts", listAccountsWithStatus(), null);
  } catch {}
}

async function handleMessage(accountId: string, socket: WASocket, message: WAMessage): Promise<void> {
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

  const viewOnce = isViewOnceMessage(message.message);
  const content = normalizeMessageContent(message.message);
  if (content?.protocolMessage) {
    if (content.protocolMessage.type === 0 && content.protocolMessage.key?.id) {
      markMessageDeletedBySender(content.protocolMessage.key.id, jid);
      addLog("info", "pesan asli dihapus pengirim, tetap disimpan di dashboard");
    }
    return;
  }

  const altJid = message.key.remoteJidAlt ?? null;
  const fromMe = Boolean(message.key.fromMe);
  const owner = getAccount(accountId)?.ownerName || "Ruby";
  const senderName = fromMe ? owner : (message.pushName ?? "");
  const phoneJid = isPnUser(jid) ? jid : altJid;
  const fallbackName = phoneJid ? phoneJid.split("@")[0] : jid.split("@")[0];
  const text = extractText(message, viewOnce);
  const timestamp = Number(message.messageTimestamp ?? Math.floor(Date.now() / 1000)) * 1000;
  const waId = message.key.id ?? `${jid}-${timestamp}-${text}`;
  const savedMedia = await saveMedia(accountId, socket, message, viewOnce);

  const saved = saveMessage({
    waId,
    chatJid: jid,
    altJid,
    chatName: fromMe ? "" : (message.pushName ?? fallbackName),
    fromMe,
    senderName,
    text,
    createdAt: timestamp,
    mediaUrl: savedMedia.mediaUrl,
    mediaMime: savedMedia.mimeType,
    viewOnce
  });
  if (!saved) return;

  if (fromMe) {
    noteManualReply(jid, altJid);
    return;
  }
  if (viewOnce) {
    addLog("info", "media sekali lihat tersimpan lokal, bot diam");
    return;
  }
  const entry = ensureState(accountId);
  if (timestamp < entry.connectedAt - 120_000) {
    addLog("info", "chat lama masuk kotak masuk tanpa dibalas setelah reconnect");
    return;
  }
  queueIncoming({
    jid,
    altJid,
    name: message.pushName ?? fallbackName,
    text,
    waId,
    media: savedMedia.localPath ? { path: savedMedia.localPath, mimeType: savedMedia.mimeType } : undefined
  });
}

export async function resolveContactLid(contact: ContactRow): Promise<ContactRow> {
  const accountId = currentAccountId();
  const entry = ensureState(accountId);
  if (!entry.socket || entry.state !== "open") {
    addLog("error", "resolve kontak gagal, WhatsApp belum terhubung, kontak tetap tersimpan dan dicocokkan saat pesan pertama masuk");
    return contact;
  }
  if (!contact.phone) return contact;
  try {
    const results = await entry.socket.onWhatsApp(contact.phone);
    const result = results?.[0];
    if (result?.lid) {
      const updated = updateContact(contact.id, { lidJid: result.lid }) as ContactRow;
      addLog("info", `identitas kontak ${contact.name} berhasil dicocokkan`);
      return updated;
    }
    addLog("info", `identitas kontak ${contact.name} belum ketemu, pencocokan nomor saat pesan masuk tetap aktif`);
    return contact;
  } catch (error) {
    addLog("error", `pencocokan kontak gagal: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
    return contact;
  }
}

export async function connectAccount(accountId: string): Promise<void> {
  const account = getAccount(accountId);
  if (!account) throw new Error("akun tidak ditemukan");
  const entry = ensureState(accountId);
  if (entry.connecting || entry.state === "open") return;
  entry.manualDisconnect = false;
  if (entry.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
  entry.connecting = true;
  entry.connectedAt = Date.now();
  setConnection(accountId, "connecting");
  try {
    const authDir = path.join(accountDir(accountId), "auth");
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();
    const sock = makeWASocket({
      auth: state,
      version,
      logger: pino({ level: "silent" }),
      browser: [`Bot WhatsApp ${account.label}`, "Chrome", "1.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false
    });
    entry.socket = sock;

    setSender(accountId, {
      sendText: async (jid, text) => {
        if (entry.socket !== sock) throw new Error("koneksi WhatsApp belum siap");
        const sent = await sock.sendMessage(jid, { text });
        return sent?.key.id ?? null;
      },
      readMessages: async (jid, waIds) => {
        if (entry.socket !== sock) return;
        await sock.readMessages(waIds.map((id) => ({ remoteJid: jid, id, fromMe: false })));
      },
      presence: async (jid, type) => {
        if (entry.socket !== sock) return;
        await sock.sendPresenceUpdate(type, jid);
      }
    });

    sock.ev.on("creds.update", saveCreds);
    sock.ev.on("connection.update", (update) => {
      void runWithAccount(accountId, async () => {
        if (entry.socket !== sock && update.connection !== "close") return;
        const { connection, lastDisconnect, qr } = update;
        if (qr) {
          const dataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
          setConnection(accountId, "qr", dataUrl);
          addLog("info", "QR siap dipindai dari dashboard");
        }
        if (connection === "connecting") {
          setConnection(accountId, "connecting");
        }
        if (connection === "open") {
          entry.connecting = false;
          setConnection(accountId, "open");
          addLog("info", "WhatsApp terhubung, sesi tersimpan lokal");
          void syncAccountWaAvatar(accountId, sock);
        }
        if (connection === "close") {
          const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
          if (entry.socket === sock) {
            entry.socket = null;
            entry.connecting = false;
            setSender(accountId, null);
          }
          if (entry.manualDisconnect) {
            setConnection(accountId, "disconnected");
            return;
          }
          if (statusCode === DisconnectReason.loggedOut) {
            setConnection(accountId, "logged_out");
            addLog("error", "sesi WhatsApp kadaluarsa atau keluar, hapus folder auth akun ini lalu sambungkan lagi");
            return;
          }
          setConnection(accountId, "closed");
          addLog("error", "koneksi WhatsApp putus, mencoba nyambung lagi, chat lama tidak akan dibalas beruntun");
          if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
          entry.reconnectTimer = setTimeout(() => {
            if (!entry.manualDisconnect) void connectAccount(accountId);
          }, 3000);
        }
      });
    });
    sock.ev.on("messages.upsert", ({ messages, type }) => {
      if (type !== "notify") return;
      for (const message of messages) {
        void runWithAccount(accountId, () => handleMessage(accountId, sock, message));
      }
    });
  } catch (error) {
    entry.connecting = false;
    entry.socket = null;
    setSender(accountId, null);
    setConnection(accountId, "closed");
    runWithAccount(accountId, () => {
      addLog("error", `gagal memulai koneksi WhatsApp: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
    });
    if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = setTimeout(() => {
      if (!entry.manualDisconnect) void connectAccount(accountId);
    }, 5000);
  }
}

export async function disconnectAccount(accountId: string): Promise<void> {
  const entry = ensureState(accountId);
  entry.manualDisconnect = true;
  entry.connecting = false;
  if (entry.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
  setSender(accountId, null);
  const sock = entry.socket;
  entry.socket = null;
  if (sock) {
    try {
      sock.end(undefined);
    } catch {}
  }
  setConnection(accountId, "disconnected");
  if (getAccount(accountId)) {
    runWithAccount(accountId, () => {
      addLog("info", "koneksi WhatsApp diputus dari dashboard, sesi tetap tersimpan");
    });
  }
}

export async function resetAccountSession(accountId: string): Promise<void> {
  const account = getAccount(accountId);
  if (!account) throw new Error("akun tidak ditemukan");
  await disconnectAccount(accountId);
  const authDir = path.join(accountDir(accountId), "auth");
  fs.rmSync(authDir, { recursive: true, force: true });
  runWithAccount(accountId, () => {
    addLog("info", "sesi lama dibersihkan, menyiapkan QR baru");
  });
  await connectAccount(accountId);
}

export async function connectWhatsApp(): Promise<void> {
  await connectAccount("utama");
}
