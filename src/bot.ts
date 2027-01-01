import fs from "node:fs";
import path from "node:path";
import { accountDir, currentAccountId, getAccount, runWithAccount } from "./accounts.js";
import { classifyMessage } from "./decision.js";
import {
  addLog,
  ensureContactForChat,
  getMessageByWaId,
  getRubyStatus,
  getSettings,
  getSticker,
  isBotEnabled,
  listStickers,
  phoneFromJid,
  recentContext,
  recordRequest,
  relevantMemories,
  requestCounts,
  saveMessage,
  setBotEnabled,
  setMessageReaction,
  setRubyStatus,
  updateContact,
  type ContactRow,
  type MessageRow
} from "./db.js";
import { generateReply, isLowQuota, quotaWarning } from "./gemini.js";
import { learnFromMessage } from "./learning.js";

export type Sender = {
  sendText: (jid: string, text: string, quotedWaId?: string | null) => Promise<string | null>;
  readMessages: (jid: string, waIds: string[]) => Promise<void>;
  presence: (jid: string, type: "composing" | "paused" | "available") => Promise<void>;
  sendReaction?: (jid: string, waId: string, emoji: string, fromMe: boolean) => Promise<void>;
  sendSticker?: (jid: string, buffer: Buffer) => Promise<string | null>;
};

const senders = new Map<string, Sender>();
const lastStickerSentAt = new Map<string, number>();
const STICKER_COOLDOWN_MS = 3 * 60_000;
export const testSent: Array<{ accountId: string; jid: string; text: string; at: number }> = [];

export function setSender(accountId: string, next: Sender | null): void {
  if (next) senders.set(accountId, next);
  else senders.delete(accountId);
}

function activeSender(): Sender | null {
  return senders.get(currentAccountId()) ?? null;
}

export function useMockSender(accountId = "utama"): void {
  senders.set(accountId, {
    sendText: async (jid, text) => {
      testSent.push({ accountId, jid, text, at: Date.now() });
      return `mock-${Date.now()}-${Math.random()}`;
    },
    readMessages: async () => {},
    presence: async () => {}
  });
}

type MediaAttachment = { path: string; mimeType: string };

type PendingBatch = {
  accountId: string;
  jid: string;
  altJid: string | null;
  name: string;
  texts: string[];
  waIds: string[];
  media: MediaAttachment[];
  timer: NodeJS.Timeout;
};

const pending = new Map<string, PendingBatch>();
const chatQueues = new Map<string, Promise<void>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function splitBubbles(text: string, enabled: boolean): string[] {
  const clean = text.trim();
  if (!enabled) return [clean];
  const lines = clean.split(/\n+/).map((item) => item.trim()).filter(Boolean);
  if (lines.length <= 1 && clean.length <= 180) return [clean];
  const bubbles: string[] = [];
  for (const line of lines) {
    if (line.length <= 180) {
      bubbles.push(line);
      continue;
    }
    const sentences = line.match(/[^.!?]+[.!?]?/g)?.map((item) => item.trim()).filter(Boolean) ?? [line];
    let current = "";
    for (const sentence of sentences) {
      if (current && `${current} ${sentence}`.length > 180) {
        bubbles.push(current);
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    if (current) bubbles.push(current);
  }
  return bubbles.slice(0, 4);
}

export async function sendReply(jid: string, text: string, contactName: string): Promise<void> {
  const sender = activeSender();
  if (!sender) throw new Error("koneksi WhatsApp belum siap buat mengirim");
  const settings = getSettings();
  const owner = getAccount(currentAccountId())?.ownerName || "Pemilik";
  for (const bubble of splitBubbles(text, settings.splitBubbles)) {
    const waId = await sender.sendText(jid, bubble);
    saveMessage({
      waId: waId ?? `out-${Date.now()}-${Math.random()}`,
      chatJid: jid,
      altJid: null,
      chatName: contactName,
      fromMe: true,
      senderName: `bot ${owner}`,
      text: bubble,
      createdAt: Date.now()
    });
    await sleep(350);
  }
}

export async function sendAdminMessage(jid: string, text: string, contactName: string, quotedWaId?: string | null): Promise<void> {
  const sender = activeSender();
  if (!sender) throw new Error("koneksi WhatsApp belum siap buat mengirim");
  const clean = text.trim();
  if (!clean) throw new Error("pesan masih kosong");
  const target = quotedWaId ? getMessageByWaId(quotedWaId) : null;
  const owner = getAccount(currentAccountId())?.ownerName || "Pemilik";
  const waId = await sender.sendText(jid, clean, target?.waId ?? null);
  saveMessage({
    waId: waId ?? `admin-${Date.now()}-${Math.random()}`,
    chatJid: jid,
    altJid: null,
    chatName: contactName,
    fromMe: true,
    senderName: "admin",
    text: clean,
    createdAt: Date.now(),
    category: "admin",
    quotedWaId: target?.waId ?? "",
    quotedText: target?.text ?? "",
    quotedSender: target ? (target.fromMe ? owner : (target.senderName || contactName)) : ""
  });
}

export async function sendAdminReaction(jid: string, waId: string, emoji: string): Promise<MessageRow | null> {
  const sender = activeSender();
  if (!sender || !sender.sendReaction) throw new Error("koneksi WhatsApp belum siap buat reaksi");
  const target = getMessageByWaId(waId);
  if (!target) throw new Error("pesan tidak ditemukan");
  const clean = emoji.trim().slice(0, 16);
  await sender.sendReaction(target.chatJid || jid, target.waId, clean, target.fromMe);
  return setMessageReaction(target.waId, "me", clean);
}

function isAdmin(jid: string, altJid: string | null, contactPhone?: string): boolean {
  const settings = getSettings();
  if (!settings.adminPhone) return false;
  return phoneFromJid(jid) === settings.adminPhone || phoneFromJid(altJid) === settings.adminPhone || (Boolean(contactPhone) && contactPhone === settings.adminPhone);
}

async function handleAdminCommand(jid: string, name: string, text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean.startsWith("!")) return false;
  const [command, ...rest] = clean.slice(1).split(/\s+/);
  const arg = rest.join(" ").trim();
  const owner = getAccount(currentAccountId())?.ownerName || "Pemilik";
  if (command === "status") {
    setRubyStatus(arg, null);
    await sendReply(jid, arg ? `status ${owner} diganti jadi ${arg}` : `status ${owner} dikosongkan`, name);
    return true;
  }
  if (command === "bot") {
    if (arg === "on" || arg === "nyala") setBotEnabled(true);
    else if (arg === "off" || arg === "mati") setBotEnabled(false);
    await sendReply(jid, `saklar bot sekarang ${isBotEnabled() ? "nyala" : "mati"}`, name);
    return true;
  }
  if (command === "ringkasan") {
    const counts = requestCounts("");
    const warning = quotaWarning();
    await sendReply(jid, `hari ini ${counts.total} request, teman ${counts.friend}, admin ${counts.admin}. bot ${isBotEnabled() ? "nyala" : "mati"}.${warning ? ` ${warning}.` : ""}`, name);
    return true;
  }
  if (command === "bantuan" || command === "help") {
    await sendReply(jid, "perintah admin: !status makan, !bot on, !bot off, !ringkasan", name);
    return true;
  }
  return false;
}

function enqueueBatch(batch: Omit<PendingBatch, "timer">): void {
  const key = `${batch.accountId}:${batch.jid}`;
  const previous = chatQueues.get(key) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() => runWithAccount(batch.accountId, () => processBatch(batch)))
    .finally(() => {
      if (chatQueues.get(key) === next) chatQueues.delete(key);
    });
  chatQueues.set(key, next);
}

async function processBatch(batch: Omit<PendingBatch, "timer">): Promise<void> {
  const key = `${batch.accountId}:${batch.jid}`;
  try {
    const settings = getSettings();
    const owner = getAccount(batch.accountId)?.ownerName || "Pemilik";
    const contact = ensureContactForChat(batch.jid, batch.altJid, batch.name);
    const incoming = batch.texts.join("\n");
    const admin = isAdmin(batch.jid, batch.altJid, contact.phone);

    if (admin && await handleAdminCommand(batch.jid, contact.name, incoming)) {
      addLog("info", "perintah admin dari nomor kedua dijalankan");
      return;
    }

    if (!isBotEnabled() || settings.globalMode === "off") {
      addLog("info", "chat pribadi masuk saat bot mati, tampil di kotak masuk");
      return;
    }
    if (contact.mode === "block") {
      addLog("info", `chat dari ${contact.name} diabaikan, kontak di block list`);
      return;
    }
    if (contact.mode === "off") {
      addLog("info", `bot mati buat kontak ${contact.name}`);
      return;
    }
    if (!admin && settings.replyScope === "selected") {
      const candidatePhones = [contact.phone, phoneFromJid(batch.jid), phoneFromJid(batch.altJid)].filter(Boolean);
      const allowedByContact = settings.replyAllowedContactIds.includes(contact.id);
      const allowedByPhone = candidatePhones.some((phone) => settings.replyAllowedPhones.includes(phone));
      if (!allowedByContact && !allowedByPhone) {
        addLog("info", `chat dari ${contact.name} ga dibalas, mode hanya kontak terpilih aktif`);
        return;
      }
    }
    if (!admin && settings.replyScope === "except") {
      const candidatePhones = [contact.phone, phoneFromJid(batch.jid), phoneFromJid(batch.altJid)].filter(Boolean);
      const excludedByContact = settings.replyExcludedContactIds.includes(contact.id);
      const excludedByPhone = candidatePhones.some((phone) => settings.replyExcludedPhones.includes(phone));
      if (excludedByContact || excludedByPhone) {
        addLog("info", `chat dari ${contact.name} ga dibalas, masuk daftar kecuali`);
        return;
      }
    }

    const decision = classifyMessage(incoming);
    learnFromMessage(contact.id, incoming);

    if (decision.action === "ignore") {
      addLog("info", `pesan diabaikan, ${decision.reason}`);
      return;
    }

    if (decision.action === "hold" && settings.holdBehavior !== "reply") {
      addLog("info", `${decision.reason}, bot diam sesuai pengaturan`);
      return;
    }

    const counts = requestCounts(batch.jid);
    const limitHit =
      counts.total >= settings.limits.totalDaily ||
      (!admin && counts.friend >= settings.limits.friendDaily) ||
      (admin && counts.admin >= settings.limits.adminDaily) ||
      (!admin && counts.contact >= settings.limits.perContactDaily);
    if (limitHit) {
      addLog("error", "batas request harian tercapai, bot diam");
      return;
    }

    const lowQuota = isLowQuota();
    if (lowQuota && settings.lowQuotaMode === "stop") {
      addLog("error", `${quotaWarning()}, bot berhenti membalas sesuai pengaturan kuota`);
      return;
    }
    if (lowQuota && settings.lowQuotaMode === "selected" && contact.level !== "super" && !admin) {
      addLog("info", `${quotaWarning()}, hanya kontak super akrab dan admin yang dibalas`);
      return;
    }

    const history = recentContext(batch.jid, settings.contextMessages).filter((message) => !batch.waIds.includes(message.waId));
    const canSendSticker = Date.now() - (lastStickerSentAt.get(key) ?? 0) >= STICKER_COOLDOWN_MS;
    const isJustLaugh = /^(wkwk+|haha+|hihi+|ngakak|lmao|lol|anjir+|jir+|\s)+$/i.test(incoming.trim());
    const allowSticker = canSendSticker && !isJustLaugh;
    const stickers = allowSticker ? listStickers() : [];
    const result = await generateReply({
      contact,
      level: contact.level,
      insideJokes: contact.insideJokes,
      notes: contact.notes,
      status: getRubyStatus().status,
      ownerName: owner,
      incoming,
      history,
      memories: relevantMemories(contact.id, incoming),
      category: decision.category,
      sensitive: false,
      media: batch.media,
      stickers: stickers.map((item) => ({ id: item.id, tag: item.tag }))
    });
    recordRequest(batch.jid, admin, result.model);
    const warning = quotaWarning();
    if (warning) addLog("error", warning);

    const stickerMatch = result.text.match(/\[stiker:(\d+)\]/i);
    const stickerId = stickerMatch ? Number(stickerMatch[1]) : null;
    const cleanText = result.text.replace(/\[stiker:\d+\]/gi, "").trim();

    const min = Math.max(0, settings.replyDelayMinMs);
    const max = Math.max(min, settings.replyDelayMaxMs);
    const delay = min + Math.random() * (max - min);
    const sender = activeSender();
    if (sender && settings.readReceipts) {
      await sender.readMessages(batch.jid, batch.waIds).catch(() => {});
    }
    if (sender && settings.typingIndicator) {
      await sender.presence(batch.jid, "composing").catch(() => {});
    }
    await sleep(delay);
    if (cleanText) {
      await sendReply(batch.jid, cleanText, contact.name);
    }
    if (allowSticker && stickerId && sender?.sendSticker) {
      const sticker = getSticker(stickerId);
      if (sticker) {
        const stickerPath = path.join(accountDir(currentAccountId()), "stickers", sticker.filename);
        if (fs.existsSync(stickerPath)) {
          try {
            const buffer = fs.readFileSync(stickerPath);
            const waId = await sender.sendSticker(batch.jid, buffer);
            lastStickerSentAt.set(key, Date.now());
            saveMessage({
              waId: waId ?? `stk-${Date.now()}-${Math.random()}`,
              chatJid: batch.jid,
              altJid: null,
              chatName: contact.name,
              fromMe: true,
              senderName: `bot ${owner}`,
              text: "[stiker]",
              createdAt: Date.now(),
              mediaUrl: sticker.url,
              mediaMime: "image/webp"
            });
          } catch (error) {
            addLog("error", `gagal kirim stiker otomatis: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
          }
        }
      }
    }
    if (sender && settings.typingIndicator) {
      await sender.presence(batch.jid, "paused").catch(() => {});
    }
    addLog("info", `balasan terkirim pakai ${result.label}, kategori ${decision.category}, level ${contact.level}`);
  } catch (error) {
    addLog("error", `bot gagal membalas: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
  }
}

export function queueIncoming(input: { jid: string; altJid: string | null; name: string; text: string; waId: string; media?: MediaAttachment }): void {
  const accountId = currentAccountId();
  const key = `${accountId}:${input.jid}`;
  const settings = getSettings();
  const existing = pending.get(key);
  if (existing) {
    clearTimeout(existing.timer);
    existing.texts.push(input.text);
    existing.waIds.push(input.waId);
    if (input.media) existing.media.push(input.media);
    existing.timer = setTimeout(() => {
      pending.delete(key);
      enqueueBatch(existing);
    }, Math.max(0, settings.mergeWindowMs));
    return;
  }
  const batch: PendingBatch = {
    accountId,
    jid: input.jid,
    altJid: input.altJid,
    name: input.name,
    texts: [input.text],
    waIds: [input.waId],
    media: input.media ? [input.media] : [],
    timer: setTimeout(() => {
      pending.delete(key);
      enqueueBatch(batch);
    }, Math.max(0, settings.mergeWindowMs))
  };
  pending.set(key, batch);
}
