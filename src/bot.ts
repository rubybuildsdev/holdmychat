import { classifyMessage, holdDraftText } from "./decision.js";
import {
  addLog,
  createDraft,
  ensureContactForChat,
  getRubyStatus,
  getSettings,
  isBotEnabled,
  phoneFromJid,
  recentContext,
  recordRequest,
  relevantMemories,
  requestCounts,
  saveMessage,
  setBotEnabled,
  setRubyStatus,
  updateContact,
  type ContactRow
} from "./db.js";
import { generateReply, isLowQuota, quotaWarning } from "./gemini.js";
import { learnFromMessage } from "./learning.js";

export type Sender = {
  sendText: (jid: string, text: string) => Promise<string | null>;
  readMessages: (jid: string, waIds: string[]) => Promise<void>;
  presence: (jid: string, type: "composing" | "paused" | "available") => Promise<void>;
};

let sender: Sender | null = null;
export const testSent: Array<{ jid: string; text: string; at: number }> = [];

export function setSender(next: Sender | null): void {
  sender = next;
}

export function useMockSender(): void {
  sender = {
    sendText: async (jid, text) => {
      testSent.push({ jid, text, at: Date.now() });
      return `mock-${Date.now()}-${Math.random()}`;
    },
    readMessages: async () => {},
    presence: async () => {}
  };
}

type PendingBatch = {
  jid: string;
  altJid: string | null;
  name: string;
  texts: string[];
  waIds: string[];
  timer: NodeJS.Timeout;
};

const pending = new Map<string, PendingBatch>();
const processing = new Set<string>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function splitBubbles(text: string, enabled: boolean): string[] {
  const clean = text.trim();
  if (!enabled || clean.length <= 180) return [clean];
  const sentences = clean.match(/[^.!?\n]+[.!?]?/g)?.map((item) => item.trim()).filter(Boolean) ?? [clean];
  const bubbles: string[] = [];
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
  return bubbles.slice(0, 4);
}

export async function sendReply(jid: string, text: string, contactName: string): Promise<void> {
  if (!sender) throw new Error("koneksi WhatsApp belum siap buat mengirim");
  const settings = getSettings();
  for (const bubble of splitBubbles(text, settings.splitBubbles)) {
    const waId = await sender.sendText(jid, bubble);
    saveMessage({
      waId: waId ?? `out-${Date.now()}-${Math.random()}`,
      chatJid: jid,
      altJid: null,
      chatName: contactName,
      fromMe: true,
      senderName: "bot Ruby",
      text: bubble,
      createdAt: Date.now()
    });
    await sleep(350);
  }
}

function isAdmin(jid: string, altJid: string | null): boolean {
  const settings = getSettings();
  if (!settings.adminPhone) return false;
  return phoneFromJid(jid) === settings.adminPhone || phoneFromJid(altJid) === settings.adminPhone;
}

async function handleAdminCommand(jid: string, name: string, text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean.startsWith("!")) return false;
  const [command, ...rest] = clean.slice(1).split(/\s+/);
  const arg = rest.join(" ").trim();
  if (command === "status") {
    setRubyStatus(arg, null);
    await sendReply(jid, arg ? `status Ruby diganti jadi ${arg}` : "status Ruby dikosongkan", name);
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

async function processBatch(batch: Omit<PendingBatch, "timer">): Promise<void> {
  if (processing.has(batch.jid)) {
    await sleep(500);
  }
  processing.add(batch.jid);
  try {
    const settings = getSettings();
    const contact = ensureContactForChat(batch.jid, batch.altJid, batch.name);
    const incoming = batch.texts.join("\n");
    const admin = isAdmin(batch.jid, batch.altJid);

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
    if (contact.pauseUntil > Date.now()) {
      addLog("info", `bot jeda di kontak ${contact.name} karena Ruby lagi balas manual`);
      return;
    }

    const decision = classifyMessage(incoming);
    learnFromMessage(contact.id, incoming);

    if (decision.action === "ignore") {
      addLog("info", `pesan diabaikan, ${decision.reason}`);
      return;
    }

    if (decision.action === "hold") {
      if (settings.holdBehavior === "draft") {
        createDraft({
          chatJid: batch.jid,
          contactId: contact.id,
          category: decision.category,
          reason: decision.reason,
          incomingText: incoming,
          draftText: holdDraftText(decision.category, contact.level)
        });
        addLog("info", `${decision.reason}, draf dibuat buat Ruby`);
      } else {
        addLog("info", `${decision.reason}, bot diam sesuai pengaturan`);
      }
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

    const draftMode = settings.globalMode === "draft" || contact.mode === "draft" || (lowQuota && settings.lowQuotaMode === "draft");
    const history = recentContext(batch.jid, settings.contextMessages).filter((message) => !batch.waIds.includes(message.waId));
    const result = await generateReply({
      contact,
      level: contact.level,
      insideJokes: contact.insideJokes,
      notes: contact.notes,
      status: getRubyStatus().status,
      incoming,
      history,
      memories: relevantMemories(contact.id, incoming),
      category: decision.category,
      sensitive: false
    });
    recordRequest(batch.jid, admin, result.model);
    const warning = quotaWarning();
    if (warning) addLog("error", warning);

    if (draftMode) {
      createDraft({
        chatJid: batch.jid,
        contactId: contact.id,
        category: decision.category,
        reason: lowQuota && settings.lowQuotaMode === "draft" ? "mode draf karena kuota menipis" : "mode draf aktif",
        incomingText: incoming,
        draftText: result.text
      });
      addLog("info", `draf balasan dibuat pakai ${result.label}, menunggu persetujuan Ruby`);
      return;
    }

    const min = Math.max(0, settings.replyDelayMinMs);
    const max = Math.max(min, settings.replyDelayMaxMs);
    const delay = min + Math.random() * (max - min);
    if (sender && settings.readReceipts) {
      await sender.readMessages(batch.jid, batch.waIds).catch(() => {});
    }
    if (sender && settings.typingIndicator) {
      await sender.presence(batch.jid, "composing").catch(() => {});
    }
    await sleep(delay);
    await sendReply(batch.jid, result.text, contact.name);
    if (sender && settings.typingIndicator) {
      await sender.presence(batch.jid, "paused").catch(() => {});
    }
    addLog("info", `balasan terkirim pakai ${result.label}, kategori ${decision.category}, level ${contact.level}`);
  } catch (error) {
    addLog("error", `bot gagal membalas: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
  } finally {
    processing.delete(batch.jid);
  }
}

export function queueIncoming(input: { jid: string; altJid: string | null; name: string; text: string; waId: string }): void {
  const settings = getSettings();
  const existing = pending.get(input.jid);
  if (existing) {
    clearTimeout(existing.timer);
    existing.texts.push(input.text);
    existing.waIds.push(input.waId);
    existing.timer = setTimeout(() => {
      pending.delete(input.jid);
      void processBatch(existing);
    }, Math.max(0, settings.mergeWindowMs));
    return;
  }
  const batch: PendingBatch = {
    jid: input.jid,
    altJid: input.altJid,
    name: input.name,
    texts: [input.text],
    waIds: [input.waId],
    timer: setTimeout(() => {
      pending.delete(input.jid);
      void processBatch(batch);
    }, Math.max(0, settings.mergeWindowMs))
  };
  pending.set(input.jid, batch);
}

export function noteManualReply(jid: string, altJid: string | null): void {
  const settings = getSettings();
  if (settings.manualPauseMinutes <= 0) return;
  const contact: ContactRow = ensureContactForChat(jid, altJid, "");
  updateContact(contact.id, { pauseUntil: Date.now() + settings.manualPauseMinutes * 60_000 });
}
