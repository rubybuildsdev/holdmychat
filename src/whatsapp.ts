import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Boom } from "@hapi/boom";
import makeWASocket, {
  BufferJSON,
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
import { queueIncoming, setSender } from "./bot.js";
import {
  addLog,
  cleanupSystemAndDuplicateContacts,
  getMessageByWaId,
  getRawWaMessageJson,
  getSettings,
  isIgnoredSystemJid,
  listChats,
  listContacts,
  markMessageDeletedBySender,
  saveMessage,
  saveRawWaMessage,
  setMessageReaction,
  syncLidMapping,
  syncWhatsAppContact,
  updateContact,
  updateMessageReceiptStatus,
  type ContactRow
} from "./db.js";
import { broadcast } from "./events.js";

export type ConnectionState = "disconnected" | "starting" | "qr" | "connecting" | "open" | "closed" | "logged_out";

export type ContactPresence = {
  jid: string;
  jids: string[];
  state: string;
  lastSeen: number | null;
  updatedAt: number;
};

type AccountSocketState = {
  state: ConnectionState;
  qrDataUrl: string | null;
  reconnectTimer: NodeJS.Timeout | null;
  reconnectAttempts: number;
  connecting: boolean;
  manualDisconnect: boolean;
  socket: WASocket | null;
  connectedAt: number;
  presences: Map<string, ContactPresence>;
  presenceAliases: Map<string, Set<string>>;
  presenceIdleTimer: NodeJS.Timeout | null;
  presenceAvailable: boolean;
};

const states = new Map<string, AccountSocketState>();
let cachedBaileysVersion: [number, number, number] | null = null;

async function getBaileysVersion(): Promise<[number, number, number]> {
  if (cachedBaileysVersion) return cachedBaileysVersion;
  const { version } = await fetchLatestBaileysVersion();
  cachedBaileysVersion = version;
  return version;
}

function scheduleReconnect(accountId: string, entry: AccountSocketState): void {
  if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
  const delay = Math.min(60_000, 3000 * Math.pow(2, entry.reconnectAttempts));
  entry.reconnectAttempts = Math.min(entry.reconnectAttempts + 1, 6);
  entry.reconnectTimer = setTimeout(() => {
    if (!entry.manualDisconnect) void connectAccount(accountId);
  }, delay);
}

function ensureState(accountId: string): AccountSocketState {
  let entry = states.get(accountId);
  if (!entry) {
    entry = {
      state: "disconnected",
      qrDataUrl: null,
      reconnectTimer: null,
      reconnectAttempts: 0,
      connecting: false,
      manualDisconnect: false,
      socket: null,
      connectedAt: Date.now(),
      presences: new Map(),
      presenceAliases: new Map(),
      presenceIdleTimer: null,
      presenceAvailable: false
    };
    states.set(accountId, entry);
  }
  return entry;
}

function normalizePresenceJid(raw: string): string {
  return raw.replace(/:\d+@/, "@");
}

function storeRawMessage(accountId: string, waId: string, message: WAMessage["message"]): void {
  if (!waId || !message) return;
  try {
    const serialized = JSON.stringify(message, BufferJSON.replacer);
    runWithAccount(accountId, () => {
      saveRawWaMessage(waId, serialized);
    });
  } catch {}
}

function loadRawMessage(accountId: string, waId: string): WAMessage["message"] | undefined {
  if (!waId) return undefined;
  try {
    const raw = runWithAccount(accountId, () => getRawWaMessageJson(waId));
    if (!raw) return undefined;
    return JSON.parse(raw, BufferJSON.reviver) as WAMessage["message"];
  } catch {
    return undefined;
  }
}

function extractContextInfo(message: WAMessage) {
  const content = normalizeMessageContent(message.message);
  if (!content) return null;
  return (
    content.extendedTextMessage?.contextInfo ??
    content.imageMessage?.contextInfo ??
    content.videoMessage?.contextInfo ??
    content.ptvMessage?.contextInfo ??
    content.audioMessage?.contextInfo ??
    content.stickerMessage?.contextInfo ??
    content.documentMessage?.contextInfo ??
    null
  );
}

function extractQuotedTextFromProto(quoted: WAMessage["message"] | null | undefined): string {
  const inner = normalizeMessageContent(quoted);
  if (!inner) return "";
  if (inner.conversation) return inner.conversation;
  if (inner.extendedTextMessage?.text) return inner.extendedTextMessage.text;
  if (inner.imageMessage) return inner.imageMessage.caption ? `[gambar] ${inner.imageMessage.caption}` : "[gambar]";
  if (inner.ptvMessage) return "[video note]";
  if (inner.videoMessage) return inner.videoMessage.caption ? `[video] ${inner.videoMessage.caption}` : "[video]";
  if (inner.audioMessage) return inner.audioMessage.ptt ? "[voice note]" : "[audio]";
  if (inner.stickerMessage) return "[stiker]";
  if (inner.documentMessage) return inner.documentMessage.fileName ? `[dokumen] ${inner.documentMessage.fileName}` : "[dokumen]";
  return "";
}

function extractQuotedInfo(message: WAMessage, owner: string, fallbackName: string): { quotedWaId: string; quotedText: string; quotedSender: string } {
  const ctx = extractContextInfo(message);
  if (!ctx?.stanzaId) return { quotedWaId: "", quotedText: "", quotedSender: "" };
  const quotedWaId = ctx.stanzaId;
  const fromDb = getMessageByWaId(quotedWaId);
  const protoText = extractQuotedTextFromProto(ctx.quotedMessage as WAMessage["message"] | undefined);
  const quotedText = (protoText || fromDb?.text || "").slice(0, 300);
  const quotedSender = fromDb
    ? (fromDb.fromMe ? owner : (fromDb.senderName || fallbackName))
    : (ctx.participant ? fallbackName : "");
  return { quotedWaId, quotedText, quotedSender };
}

function linkPresenceAliases(entry: AccountSocketState, rawJids: string[]): void {
  const clean = [...new Set(rawJids.map(normalizePresenceJid).filter(Boolean))];
  if (clean.length < 2) return;
  for (const a of clean) {
    let group = entry.presenceAliases.get(a);
    if (!group) {
      group = new Set();
      entry.presenceAliases.set(a, group);
    }
    for (const b of clean) group.add(b);
  }
}

function expandPresenceKeys(entry: AccountSocketState, rawJids: string[]): string[] {
  const result = new Set<string>();
  for (const raw of rawJids) {
    if (!raw) continue;
    const clean = normalizePresenceJid(raw);
    result.add(clean);
    const aliases = entry.presenceAliases.get(clean);
    if (aliases) {
      for (const alias of aliases) result.add(alias);
    }
  }
  return [...result];
}

function clearPresenceIdle(entry: AccountSocketState): void {
  if (entry.presenceIdleTimer) {
    clearTimeout(entry.presenceIdleTimer);
    entry.presenceIdleTimer = null;
  }
  entry.presenceAvailable = false;
}

function releasePresenceNow(entry: AccountSocketState, sock: WASocket): void {
  if (entry.presenceIdleTimer) {
    clearTimeout(entry.presenceIdleTimer);
    entry.presenceIdleTimer = null;
  }
  if (entry.socket !== sock || entry.state !== "open" || !entry.presenceAvailable) return;
  entry.presenceAvailable = false;
  void sock.sendPresenceUpdate("unavailable").catch(() => {});
}

function schedulePresenceIdle(entry: AccountSocketState, sock: WASocket, delayMs = 3500): void {
  if (entry.presenceIdleTimer) clearTimeout(entry.presenceIdleTimer);
  entry.presenceIdleTimer = setTimeout(() => {
    releasePresenceNow(entry, sock);
  }, delayMs);
}

export function getPresence(accountId: string, jid: string, altJid?: string | null): ContactPresence | null {
  const entry = ensureState(accountId);
  const keys = expandPresenceKeys(entry, [jid, altJid ?? ""].filter(Boolean));
  for (const key of keys) {
    const found = entry.presences.get(key);
    if (found) return found;
  }
  return null;
}

export async function subscribePresence(accountId: string, jid: string, altJid?: string | null): Promise<ContactPresence | null> {
  const entry = ensureState(accountId);
  const sock = entry.socket;
  const targets = [jid, altJid].filter((item): item is string => Boolean(item && (isPnUser(item) || isLidUser(item)))).map(normalizePresenceJid);
  linkPresenceAliases(entry, targets);
  if (sock && entry.state === "open") {
    entry.presenceAvailable = true;
    try {
      await sock.sendPresenceUpdate("available");
    } catch {
      entry.presenceAvailable = false;
    }
    schedulePresenceIdle(entry, sock, 3500);
    const lidTarget = targets.find((item) => isLidUser(item));
    const subscribeTargets = lidTarget ? [lidTarget] : [...new Set(targets)];
    for (const target of subscribeTargets) {
      try {
        await sock.presenceSubscribe(target);
      } catch {}
    }
  }
  return getPresence(accountId, jid, altJid);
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
  if (raw.ephemeralMessage?.message && isViewOnceMessage(raw.ephemeralMessage.message)) return true;
  if (raw.deviceSentMessage?.message && isViewOnceMessage(raw.deviceSentMessage.message)) return true;
  const inner = normalizeMessageContent(raw);
  return Boolean(inner?.imageMessage?.viewOnce || inner?.videoMessage?.viewOnce || inner?.audioMessage?.viewOnce);
}

function isViewOnceStubMessage(message: WAMessage): boolean {
  const key = message.key as { isViewOnce?: boolean };
  if (key.isViewOnce) return true;
  const params = Array.isArray(message.messageStubParameters) ? message.messageStubParameters : [];
  return params.some((item) => item === "view_once" || item === "view_once_unavailable_fanout");
}

function extractText(message: WAMessage, viewOnce = false): string {
  const content = normalizeMessageContent(message.message);
  if (!content) return viewOnce ? "[media sekali lihat]" : "[pesan tidak terbaca]";
  if (viewOnce) {
    if (content.imageMessage) return content.imageMessage.caption ? `[foto sekali lihat] ${content.imageMessage.caption}` : "[foto sekali lihat]";
    if (content.ptvMessage) return "[video note sekali lihat]";
    if (content.videoMessage) return content.videoMessage.caption ? `[video sekali lihat] ${content.videoMessage.caption}` : "[video sekali lihat]";
    if (content.audioMessage) return "[audio sekali lihat]";
    return "[media sekali lihat]";
  }
  if (content.conversation) return content.conversation;
  if (content.extendedTextMessage?.text) return content.extendedTextMessage.text;
  if (content.imageMessage) return content.imageMessage.caption ? `[gambar] ${content.imageMessage.caption}` : "[gambar]";
  if (content.ptvMessage) return "[video note]";
  if (content.videoMessage) return content.videoMessage.caption ? `[video] ${content.videoMessage.caption}` : "[video]";
  if (content.documentMessage) return content.documentMessage.caption ? `[dokumen] ${content.documentMessage.caption}` : "[dokumen]";
  if (content.audioMessage) return content.audioMessage.ptt ? "[voice note]" : "[voice note atau audio]";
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
  const ptv = content?.ptvMessage;
  const video = content?.videoMessage;
  const audio = content?.audioMessage;
  const media = image ?? sticker ?? ptv ?? video ?? audio;
  if (!media || !content) return { mediaUrl: "", localPath: "", mimeType: "" };
  const fileBytes = Number(media.fileLength ?? 0);
  if (Number.isFinite(fileBytes) && fileBytes > 25 * 1024 * 1024) {
    return { mediaUrl: "", localPath: "", mimeType: "" };
  }
  try {
    const targetMsg: WAMessage = viewOnce || ptv ? { ...message, message: content } : message;
    const buffer = await downloadMediaMessage(
      targetMsg,
      "buffer",
      {},
      { logger: pino({ level: "silent" }), reuploadRequest: socket.updateMediaMessage }
    );
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { mediaUrl: "", localPath: "", mimeType: "" };
    const isVideo = Boolean(ptv || video);
    const defaultMime = sticker ? "image/webp" : isVideo ? "video/mp4" : audio ? "audio/ogg" : "image/jpeg";
    const defaultExt = sticker ? ".webp" : isVideo ? ".mp4" : audio ? ".ogg" : ".jpg";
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
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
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

function hasRenderableContent(content: ReturnType<typeof normalizeMessageContent>): boolean {
  if (!content) return false;
  return Boolean(
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage ||
    content.ptvMessage ||
    content.videoMessage ||
    content.documentMessage ||
    content.audioMessage ||
    content.stickerMessage ||
    content.locationMessage ||
    content.liveLocationMessage ||
    content.contactMessage ||
    content.contactsArrayMessage ||
    content.buttonsResponseMessage ||
    content.listResponseMessage ||
    content.templateButtonReplyMessage ||
    content.pollCreationMessage ||
    content.pollCreationMessageV2 ||
    content.pollCreationMessageV3
  );
}

async function handleMessage(accountId: string, socket: WASocket, message: WAMessage, options?: { syncOnly?: boolean }): Promise<void> {
  const syncOnly = Boolean(options?.syncOnly);
  const jid = message.key.remoteJid;
  const viewOnceStub = isViewOnceStubMessage(message);
  if (!jid || (!message.message && !viewOnceStub)) return;

  if (jid.endsWith("@g.us")) {
    if (!syncOnly && getSettings().groupMode === "log") addLog("info", "pesan grup diabaikan");
    return;
  }
  if (!isPnUser(jid) && !isLidUser(jid)) {
    if (!syncOnly) addLog("info", "pesan bukan chat pribadi diabaikan");
    return;
  }
  const altJid = message.key.remoteJidAlt ?? null;
  if (isIgnoredSystemJid(jid) || (altJid && isIgnoredSystemJid(altJid))) return;

  const viewOnce = viewOnceStub || isViewOnceMessage(message.message);
  const content = normalizeMessageContent(message.message);
  if (content?.protocolMessage) {
    if (content.protocolMessage.type === 0 && content.protocolMessage.key?.id) {
      markMessageDeletedBySender(content.protocolMessage.key.id, jid);
      if (!syncOnly) addLog("info", "pesan asli dihapus pengirim, tetap disimpan di dashboard");
    }
    return;
  }
  if (content?.reactionMessage) {
    const targetWaId = content.reactionMessage.key?.id;
    if (targetWaId) {
      const reactor = message.key.fromMe ? "me" : normalizePresenceJid(message.key.participant || jid);
      setMessageReaction(targetWaId, reactor, String(content.reactionMessage.text ?? ""));
    }
    return;
  }
  if (!viewOnceStub && !hasRenderableContent(content)) return;
  const fromMe = Boolean(message.key.fromMe);
  const owner = getAccount(accountId)?.ownerName || "Pemilik";
  const senderName = fromMe ? owner : (message.pushName ?? "");
  const phoneJid = isPnUser(jid) ? jid : altJid;
  const fallbackName = phoneJid ? phoneJid.split("@")[0] : jid.split("@")[0];
  const text = extractText(message, viewOnce);
  const timestamp = Number(message.messageTimestamp ?? Math.floor(Date.now() / 1000)) * 1000;
  const waId = message.key.id ?? `${jid}-${timestamp}-${text}`;
  if (message.message && !syncOnly) storeRawMessage(accountId, waId, message.message);
  const quoted = extractQuotedInfo(message, owner, fallbackName);
  const savedMedia = viewOnce || syncOnly ? { mediaUrl: "", localPath: "", mimeType: "" } : await saveMedia(accountId, socket, message, false);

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
    viewOnce,
    quotedWaId: quoted.quotedWaId,
    quotedText: quoted.quotedText,
    quotedSender: quoted.quotedSender,
    silent: syncOnly
  });
  if (!saved) return;

  if (fromMe || syncOnly) {
    return;
  }
  const entry = ensureState(accountId);
  if (timestamp < entry.connectedAt - 120_000) {
    addLog("info", "chat lama masuk kotak masuk tanpa dibalas setelah reconnect");
    return;
  }
  if (viewOnce) {
    addLog("info", "media sekali lihat masuk, bot bakal balas tidak bisa membukanya");
    queueIncoming({
      jid,
      altJid,
      name: message.pushName ?? fallbackName,
      text: "[media sekali lihat, bot tidak bisa membuka media sekali lihat]",
      waId
    });
    return;
  }
  const canSendToAi = Boolean(
    savedMedia.localPath &&
    (savedMedia.mimeType.startsWith("image/") || savedMedia.mimeType.startsWith("audio/") || savedMedia.mimeType.startsWith("video/"))
  );
  queueIncoming({
    jid,
    altJid,
    name: message.pushName ?? fallbackName,
    text,
    waId,
    media: canSendToAi ? { path: savedMedia.localPath, mimeType: savedMedia.mimeType } : undefined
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
    const version = await getBaileysVersion();
    const sock = makeWASocket({
      auth: state,
      version,
      logger: pino({ level: "silent" }),
      browser: [`Bot WhatsApp ${account.label}`, "Chrome", "1.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async (key) => {
        if (!key.id) return undefined;
        return loadRawMessage(accountId, key.id) ?? undefined;
      }
    });
    entry.socket = sock;

    setSender(accountId, {
      sendText: async (jid, text, quotedWaId) => {
        if (entry.socket !== sock) throw new Error("koneksi WhatsApp belum siap");
        let options: { quoted?: WAMessage } | undefined;
        if (quotedWaId) {
          const quotedMsg = runWithAccount(accountId, () => getMessageByWaId(quotedWaId));
          const rawProto = loadRawMessage(accountId, quotedWaId);
          if (quotedMsg && rawProto) {
            options = {
              quoted: {
                key: { remoteJid: quotedMsg.chatJid || jid, id: quotedMsg.waId, fromMe: quotedMsg.fromMe },
                message: rawProto
              }
            };
          }
        }
        const sent = await sock.sendMessage(jid, { text }, options);
        if (sent?.key?.id && sent.message) storeRawMessage(accountId, sent.key.id, sent.message);
        return sent?.key.id ?? null;
      },
      readMessages: async (jid, waIds) => {
        if (entry.socket !== sock) return;
        await sock.readMessages(waIds.map((id) => ({ remoteJid: jid, id, fromMe: false })));
      },
      presence: async (jid, type) => {
        if (entry.socket !== sock) return;
        await sock.sendPresenceUpdate(type, jid);
      },
      sendReaction: async (jid, waId, emoji, fromMe) => {
        if (entry.socket !== sock) throw new Error("koneksi WhatsApp belum siap");
        await sock.sendMessage(jid, {
          react: {
            text: emoji,
            key: { remoteJid: jid, id: waId, fromMe }
          }
        });
      },
      sendSticker: async (jid, buffer) => {
        if (entry.socket !== sock) throw new Error("koneksi WhatsApp belum siap");
        const sent = await sock.sendMessage(jid, { sticker: buffer });
        if (sent?.key?.id && sent.message) storeRawMessage(accountId, sent.key.id, sent.message);
        return sent?.key.id ?? null;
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
          entry.reconnectAttempts = 0;
          cleanupSystemAndDuplicateContacts();
          setConnection(accountId, "open");
          broadcast("contacts", listContacts(), accountId);
          broadcast("chats", listChats(), accountId);
          addLog("info", "WhatsApp terhubung, sesi tersimpan lokal");
          void syncAccountWaAvatar(accountId, sock);
        }
        if (connection === "close") {
          const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
          if (entry.socket === sock) {
            clearPresenceIdle(entry);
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
          scheduleReconnect(accountId, entry);
        }
      });
    });
    sock.ev.on("messages.upsert", ({ messages, type }) => {
      const syncOnly = type !== "notify";
      if (syncOnly) {
        void runWithAccount(accountId, async () => {
          for (const message of messages) {
            await handleMessage(accountId, sock, message, { syncOnly: true });
          }
          broadcast("contacts", listContacts(), accountId);
          broadcast("chats", listChats(), accountId);
        });
        return;
      }
      for (const message of messages) {
        void runWithAccount(accountId, () => handleMessage(accountId, sock, message));
      }
    });
    sock.ev.on("messaging-history.set", ({ chats, contacts, messages }) => {
      void runWithAccount(accountId, async () => {
        cleanupSystemAndDuplicateContacts();
        const activeJids = new Set<string>();
        for (const chat of chats ?? []) {
          if (chat.id && (isPnUser(chat.id) || isLidUser(chat.id)) && !isIgnoredSystemJid(chat.id)) {
            activeJids.add(chat.id);
          }
        }
        for (const message of messages ?? []) {
          const rJid = message.key.remoteJid;
          const rAlt = message.key.remoteJidAlt;
          if (rJid && (isPnUser(rJid) || isLidUser(rJid)) && !isIgnoredSystemJid(rJid)) activeJids.add(rJid);
          if (rAlt && (isPnUser(rAlt) || isLidUser(rAlt)) && !isIgnoredSystemJid(rAlt)) activeJids.add(rAlt);
        }
        for (const contact of contacts ?? []) {
          const createIfMissing = Boolean(
            (contact.id && activeJids.has(contact.id)) ||
            (contact.lid && activeJids.has(contact.lid)) ||
            (contact.phoneNumber && activeJids.has(contact.phoneNumber))
          );
          syncWhatsAppContact(contact, { silent: true, createIfMissing });
        }
        const sorted = [...(messages ?? [])].sort((a, b) => Number(a.messageTimestamp ?? 0) - Number(b.messageTimestamp ?? 0));
        for (const message of sorted) {
          await handleMessage(accountId, sock, message, { syncOnly: true });
        }
        broadcast("contacts", listContacts(), accountId);
        broadcast("chats", listChats(), accountId);
        if (sorted.length || (contacts && contacts.length)) {
          addLog("info", `sinkronisasi riwayat WhatsApp selesai (${sorted.length} pesan, ${contacts?.length ?? 0} kontak diproses)`);
        }
      });
    });
    sock.ev.on("contacts.upsert", (contacts) => {
      if (!contacts || contacts.length === 0) return;
      void runWithAccount(accountId, async () => {
        for (const contact of contacts) {
          syncWhatsAppContact(contact, { silent: true, createIfMissing: false });
        }
        broadcast("contacts", listContacts(), accountId);
        broadcast("chats", listChats(), accountId);
      });
    });
    sock.ev.on("contacts.update", (updates) => {
      if (!updates || updates.length === 0) return;
      void runWithAccount(accountId, async () => {
        for (const contact of updates) {
          syncWhatsAppContact(contact, { silent: true, createIfMissing: false });
        }
        broadcast("contacts", listContacts(), accountId);
        broadcast("chats", listChats(), accountId);
      });
    });
    sock.ev.on("lid-mapping.update", (mapping) => {
      if (!mapping?.lid || !mapping?.pn) return;
      void runWithAccount(accountId, async () => {
        syncLidMapping(mapping.lid, mapping.pn, { silent: true });
        broadcast("contacts", listContacts(), accountId);
        broadcast("chats", listChats(), accountId);
      });
    });
    sock.ev.on("presence.update", ({ id, presences }) => {
      if (!id || !presences) return;
      const keys = expandPresenceKeys(entry, [id, ...Object.keys(presences)]);
      const info = presences[id] ?? Object.values(presences)[0];
      if (!info) return;
      const rawState = String(info.lastKnownPresence ?? "unavailable");
      const state = rawState === "paused" ? "available" : rawState;
      const lastSeenSec = typeof info.lastSeen === "number" && info.lastSeen > 0 ? info.lastSeen : null;
      const cleanId = normalizePresenceJid(id);
      const prev = keys.map((key) => entry.presences.get(key)).find(Boolean);
      const wasOnline = prev?.state === "available" || prev?.state === "composing" || prev?.state === "recording";
      const lastSeen = lastSeenSec ? lastSeenSec * 1000 : (state === "unavailable" && wasOnline ? Date.now() : (prev?.lastSeen ?? null));
      const record: ContactPresence = { jid: cleanId, jids: keys, state, lastSeen, updatedAt: Date.now() };
      for (const key of keys) entry.presences.set(key, record);
      broadcast("presence", record, accountId);
      if (entry.presenceAvailable) schedulePresenceIdle(entry, sock, 400);
    });
    sock.ev.on("messages.update", (updates) => {
      void runWithAccount(accountId, async () => {
        for (const item of updates) {
          const waId = item.key?.id;
          const raw = item.update?.status;
          if (!waId || typeof raw !== "number") continue;
          const normalized = raw >= 4 ? 4 : raw === 3 ? 3 : raw === 2 ? 2 : 0;
          if (normalized >= 2) updateMessageReceiptStatus(waId, normalized);
        }
      });
    });
    sock.ev.on("message-receipt.update", (updates) => {
      void runWithAccount(accountId, async () => {
        for (const item of updates) {
          const waId = item.key?.id;
          const receipt = item.receipt;
          if (!waId || !receipt) continue;
          const status = receipt.readTimestamp || receipt.playedTimestamp ? 4 : receipt.receiptTimestamp ? 3 : 0;
          if (status >= 2) updateMessageReceiptStatus(waId, status);
        }
      });
    });
    sock.ev.on("messages.reaction", (items) => {
      void runWithAccount(accountId, async () => {
        for (const item of items) {
          const targetWaId = item.key?.id;
          if (!targetWaId) continue;
          const reaction = item.reaction;
          const reactor = reaction?.key?.fromMe
            ? "me"
            : normalizePresenceJid(reaction?.key?.participant || reaction?.key?.remoteJid || "other");
          const emoji = String(reaction?.text ?? "");
          setMessageReaction(targetWaId, reactor, emoji);
        }
      });
    });
  } catch (error) {
    entry.connecting = false;
    entry.socket = null;
    setSender(accountId, null);
    setConnection(accountId, "closed");
    runWithAccount(accountId, () => {
      addLog("error", `gagal memulai koneksi WhatsApp: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
    });
    scheduleReconnect(accountId, entry);
  }
}

export async function disconnectAccount(accountId: string): Promise<void> {
  const entry = ensureState(accountId);
  entry.manualDisconnect = true;
  entry.connecting = false;
  entry.reconnectAttempts = 0;
  clearPresenceIdle(entry);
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

export function disconnectAllAccounts(): void {
  for (const [accountId, entry] of states.entries()) {
    entry.manualDisconnect = true;
    entry.connecting = false;
    entry.reconnectAttempts = 0;
    clearPresenceIdle(entry);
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
  }
}
