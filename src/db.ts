import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  currentAccountId,
  deleteGlobalSetting,
  getAccountDb,
  getGlobalSetting,
  globalDb,
  setGlobalSetting
} from "./accounts.js";
import { config } from "./config.js";
import { broadcast } from "./events.js";

export const db: Database.Database = new Proxy({} as Database.Database, {
  get(_target, prop) {
    const target = getAccountDb(currentAccountId());
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  }
});

export type Level = "negative" | "stranger" | "kenalan" | "akrab" | "super";
export type ContactMode = "auto" | "draft" | "off" | "block";

export type ModelSetting = {
  name: string;
  label: string;
  weight: number;
  enabled: boolean;
  dailyQuota: number;
};

export type AppSettings = {
  globalMode: "auto" | "draft" | "off";
  replyScope: "everyone" | "selected" | "except";
  replyAllowedContactIds: number[];
  replyAllowedPhones: string[];
  replyExcludedContactIds: number[];
  replyExcludedPhones: string[];
  replyDelayMinMs: number;
  replyDelayMaxMs: number;
  mergeWindowMs: number;
  readReceipts: boolean;
  typingIndicator: boolean;
  splitBubbles: boolean;
  writingStyle: "casual" | "friendly" | "formal" | "custom";
  customStylePrompt: string;
  timezone: string;
  holdBehavior: "draft" | "silent" | "reply";
  groupMode: "ignore" | "log";
  adminPhone: string;
  contextMessages: number;
  limits: { friendDaily: number; perContactDaily: number; adminDaily: number; totalDaily: number };
  models: ModelSetting[];
  quotaWarnPercents: number[];
  lowQuotaMode: "normal" | "draft" | "stop" | "selected";
  learningEnabled: boolean;
  backupEnabled: boolean;
  backupIntervalHours: number;
  backupKeep: number;
  theme: { preset: string; mode: "light" | "dark"; accent: string; chatBg: string };
};

export const defaultSettings: AppSettings = {
  globalMode: "auto",
  replyScope: "everyone",
  replyAllowedContactIds: [],
  replyAllowedPhones: [],
  replyExcludedContactIds: [],
  replyExcludedPhones: [],
  replyDelayMinMs: 2500,
  replyDelayMaxMs: 7000,
  mergeWindowMs: 4000,
  readReceipts: true,
  typingIndicator: true,
  splitBubbles: true,
  writingStyle: "casual",
  customStylePrompt: "",
  timezone: "Asia/Jakarta",
  holdBehavior: "silent",
  groupMode: "ignore",
  adminPhone: "",
  contextMessages: 12,
  limits: { friendDaily: 30, perContactDaily: 10, adminDaily: 200, totalDaily: 250 },
  models: [
    { name: config.modelPrimary, label: "Gemini 3.5 Flash-Lite", weight: 70, enabled: true, dailyQuota: 500 },
    { name: config.modelSecondary, label: "Gemini 3.1 Flash-Lite", weight: 30, enabled: true, dailyQuota: 500 }
  ],
  quotaWarnPercents: [20, 5],
  lowQuotaMode: "normal",
  learningEnabled: true,
  backupEnabled: true,
  backupIntervalHours: 24,
  backupKeep: 14,
  theme: { preset: "whatsapp", mode: "dark", accent: "", chatBg: "" }
};

export type ChatRow = {
  jid: string;
  altJid: string | null;
  name: string;
  lastMessage: string;
  lastAt: number;
  unread: number;
  contactId: number | null;
  archived: number;
  pinned: number;
};

export type MessageRow = {
  id: number;
  waId: string;
  chatJid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  createdAt: number;
  category: string;
  mediaUrl: string;
  mediaMime: string;
  viewOnce: boolean;
  receiptStatus: number;
  deletedBySender: boolean;
  quotedWaId: string;
  quotedText: string;
  quotedSender: string;
  reactions: Record<string, string>;
};

export type LogRow = { id: number; level: string; message: string; createdAt: number };
export type StickerRow = { id: number; filename: string; tag: string; url: string; createdAt: number };

export type ContactRow = {
  id: number;
  name: string;
  phone: string;
  pnJid: string | null;
  lidJid: string | null;
  level: Level;
  insideJokes: string;
  notes: string;
  mode: ContactMode;
  pauseUntil: number;
};

export type DraftRow = {
  id: number;
  chatJid: string;
  contactId: number | null;
  category: string;
  reason: string;
  incomingText: string;
  draftText: string;
  status: string;
  createdAt: number;
};

export type MemoryRow = {
  id: number;
  contactId: number;
  text: string;
  kind: string;
  source: string;
  createdAt: number;
  expiresAt: number | null;
};

export type ProposalRow = {
  id: number;
  contactId: number;
  text: string;
  kind: string;
  source: string;
  createdAt: number;
};

const defaultPresets = ["makan", "tidur", "kuliah", "di jalan", "sibuk", "bebas"];

export function getSetting(key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function deleteSetting(key: string): void {
  db.prepare("DELETE FROM settings WHERE key = ?").run(key);
}

function mergeSettings(input: Partial<AppSettings>): AppSettings {
  const merged: AppSettings = {
    ...defaultSettings,
    ...input,
    limits: { ...defaultSettings.limits, ...(input.limits ?? {}) },
    theme: { ...defaultSettings.theme, ...(input.theme ?? {}) },
    models: Array.isArray(input.models) && input.models.length > 0
      ? input.models.map((model, index) => ({ ...(defaultSettings.models[index] ?? defaultSettings.models[0]), ...model }))
      : defaultSettings.models,
    quotaWarnPercents: Array.isArray(input.quotaWarnPercents) ? input.quotaWarnPercents : defaultSettings.quotaWarnPercents,
    replyScope: input.replyScope === "selected" ? "selected" : input.replyScope === "except" ? "except" : "everyone",
    replyAllowedContactIds: Array.isArray(input.replyAllowedContactIds)
      ? [...new Set(input.replyAllowedContactIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))]
      : [],
    replyAllowedPhones: Array.isArray(input.replyAllowedPhones)
      ? [...new Set(input.replyAllowedPhones.map((item) => normalizePhone(String(item ?? ""))).filter(Boolean))]
      : [],
    replyExcludedContactIds: Array.isArray(input.replyExcludedContactIds)
      ? [...new Set(input.replyExcludedContactIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))]
      : [],
    replyExcludedPhones: Array.isArray(input.replyExcludedPhones)
      ? [...new Set(input.replyExcludedPhones.map((item) => normalizePhone(String(item ?? ""))).filter(Boolean))]
      : []
  };
  merged.adminPhone = normalizePhone(merged.adminPhone);
  return merged;
}

export function getSettings(): AppSettings {
  let accountPart: Partial<AppSettings> = {};
  let globalPart: Partial<AppSettings> = {};
  const raw = getSetting("app_settings_v2");
  if (raw) {
    try {
      accountPart = JSON.parse(raw) as Partial<AppSettings>;
    } catch {}
  }
  const rawGlobal = getGlobalSetting("global_app_settings");
  if (rawGlobal) {
    try {
      globalPart = JSON.parse(rawGlobal) as Partial<AppSettings>;
    } catch {}
  }
  const accountModels = Array.isArray(accountPart.models) && accountPart.models.length > 0 ? accountPart.models : null;
  const globalModels = Array.isArray(globalPart.models) && globalPart.models.length > 0 ? globalPart.models : null;
  let models: ModelSetting[] = defaultSettings.models;
  if (globalModels) {
    const byName = new Map((accountModels ?? []).map((item) => [item.name, item]));
    models = globalModels.map((gm) => {
      const local = byName.get(gm.name);
      return {
        ...gm,
        weight: typeof local?.weight === "number" ? local.weight : gm.weight,
        enabled: typeof local?.enabled === "boolean" ? local.enabled : gm.enabled,
        dailyQuota: gm.dailyQuota
      };
    });
  } else if (accountModels) {
    models = accountModels;
  }
  return mergeSettings({
    ...accountPart,
    ...(globalPart.theme ? { theme: globalPart.theme } : {}),
    models,
    ...(globalPart.quotaWarnPercents ? { quotaWarnPercents: globalPart.quotaWarnPercents } : {}),
    ...(globalPart.lowQuotaMode ? { lowQuotaMode: globalPart.lowQuotaMode } : {})
  });
}

export function saveSettings(input: Partial<AppSettings>): AppSettings {
  const prev = getSettings();
  const merged = mergeSettings({ ...prev, ...input });
  setSetting("app_settings_v2", JSON.stringify(merged));
  let prevGlobal: Partial<AppSettings> = {};
  const rawGlobal = getGlobalSetting("global_app_settings");
  if (rawGlobal) {
    try {
      prevGlobal = JSON.parse(rawGlobal) as Partial<AppSettings>;
    } catch {}
  }
  const prevGlobalByName = new Map((Array.isArray(prevGlobal.models) ? prevGlobal.models : []).map((item) => [item.name, item]));
  const nextGlobalModels = merged.models.map((item) => {
    const existing = prevGlobalByName.get(item.name);
    return {
      name: item.name,
      label: item.label,
      weight: existing ? existing.weight : item.weight,
      enabled: existing ? existing.enabled : item.enabled,
      dailyQuota: item.dailyQuota
    };
  });
  setGlobalSetting("global_app_settings", JSON.stringify({
    theme: merged.theme,
    models: nextGlobalModels,
    quotaWarnPercents: merged.quotaWarnPercents,
    lowQuotaMode: merged.lowQuotaMode
  }));
  addLog("info", "pengaturan diperbarui dari dashboard");
  return merged;
}

export function isBotEnabled(): boolean {
  return getSetting("bot_enabled") === "1";
}

export function setBotEnabled(enabled: boolean): void {
  setSetting("bot_enabled", enabled ? "1" : "0");
  addLog("info", enabled ? "saklar bot dinyalakan" : "saklar bot dimatikan, chat tetap masuk dashboard");
}

export function getRubyStatus(): { status: string; expiresAt: number | null } {
  const status = getSetting("ruby_status") ?? "";
  const rawExpiry = getSetting("ruby_status_expires_at");
  const expiresAt = rawExpiry ? Number(rawExpiry) : null;
  if (expiresAt !== null && expiresAt <= Date.now()) {
    setSetting("ruby_status", "");
    setSetting("ruby_status_expires_at", "");
    return { status: "", expiresAt: null };
  }
  return { status, expiresAt };
}

export function setRubyStatus(status: string, minutes: number | null): void {
  const clean = status.trim().slice(0, 80);
  setSetting("ruby_status", clean);
  setSetting("ruby_status_expires_at", minutes === null ? "" : String(Date.now() + minutes * 60_000));
  addLog("info", clean ? `status pemilik diganti jadi ${clean}` : "status pemilik dikosongkan");
}

export function getPresets(): string[] {
  const raw = getSetting("status_presets");
  if (!raw) return defaultPresets;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 12);
    }
  } catch {}
  return defaultPresets;
}

export function setPresets(presets: string[]): void {
  const clean = [...new Set(presets.map((item) => item.trim().slice(0, 40)).filter(Boolean))].slice(0, 12);
  setSetting("status_presets", JSON.stringify(clean));
  addLog("info", "preset status diperbarui");
}

export function addLog(level: string, message: string): LogRow {
  const createdAt = Date.now();
  const result = db.prepare("INSERT INTO logs (level, message, created_at) VALUES (?, ?, ?)").run(level, message, createdAt);
  db.prepare("DELETE FROM logs WHERE id NOT IN (SELECT id FROM logs ORDER BY id DESC LIMIT 300)").run();
  const row: LogRow = { id: Number(result.lastInsertRowid), level, message, createdAt };
  broadcast("log", row);
  return row;
}

export function listLogs(limit = 100): LogRow[] {
  const rows = db.prepare("SELECT id, level, message, created_at AS createdAt FROM logs ORDER BY id DESC LIMIT ?").all(limit) as LogRow[];
  return rows.reverse();
}

export function normalizePhone(value: string): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  return digits;
}

export function phoneFromJid(jid: string | null | undefined): string {
  if (!jid || !jid.endsWith("@s.whatsapp.net")) return "";
  return normalizePhone(jid.split("@")[0]);
}

const contactSelect = `
  SELECT id, name, phone, pn_jid AS pnJid, lid_jid AS lidJid, level,
    inside_jokes AS insideJokes, notes, mode, pause_until AS pauseUntil
  FROM contacts
`;

export function listContacts(): ContactRow[] {
  return db.prepare(`${contactSelect} ORDER BY name COLLATE NOCASE`).all() as ContactRow[];
}

export function getContact(id: number): ContactRow | null {
  return (db.prepare(`${contactSelect} WHERE id = ?`).get(id) as ContactRow | undefined) ?? null;
}

export function findContactByJids(jid: string, altJid: string | null): ContactRow | null {
  const candidates = [jid, altJid].filter(Boolean) as string[];
  for (const candidate of candidates) {
    const row = db.prepare(`${contactSelect} WHERE pn_jid = ? OR lid_jid = ?`).get(candidate, candidate) as ContactRow | undefined;
    if (row) return row;
  }
  for (const candidate of candidates) {
    const phone = phoneFromJid(candidate);
    if (phone) {
      const row = db.prepare(`${contactSelect} WHERE phone = ?`).get(phone) as ContactRow | undefined;
      if (row) return row;
    }
  }
  return null;
}

export type ContactInput = {
  name: string;
  phone: string;
  level: Level;
  insideJokes: string;
  notes: string;
  mode: ContactMode;
  lidJid?: string | null;
};

export function createContact(input: ContactInput): ContactRow {
  const phone = normalizePhone(input.phone);
  const now = Date.now();
  const result = db.prepare(`
    INSERT INTO contacts (name, phone, pn_jid, lid_jid, level, inside_jokes, notes, mode, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.name.trim().slice(0, 80) || phone || "tanpa nama",
    phone,
    phone ? `${phone}@s.whatsapp.net` : null,
    input.lidJid ?? null,
    input.level,
    input.insideJokes.slice(0, 2000),
    input.notes.slice(0, 2000),
    input.mode,
    now,
    now
  );
  const contact = getContact(Number(result.lastInsertRowid)) as ContactRow;
  broadcast("contacts", listContacts());
  return contact;
}

export function updateContact(id: number, input: Partial<ContactInput> & { pauseUntil?: number }): ContactRow | null {
  const current = getContact(id);
  if (!current) return null;
  const phone = input.phone !== undefined ? normalizePhone(input.phone) : current.phone;
  db.prepare(`
    UPDATE contacts SET name = ?, phone = ?, pn_jid = ?, lid_jid = ?, level = ?,
      inside_jokes = ?, notes = ?, mode = ?, pause_until = ?, updated_at = ?
    WHERE id = ?
  `).run(
    (input.name ?? current.name).trim().slice(0, 80) || current.name,
    phone,
    phone ? `${phone}@s.whatsapp.net` : null,
    input.lidJid !== undefined ? input.lidJid : current.lidJid,
    input.level ?? current.level,
    (input.insideJokes ?? current.insideJokes).slice(0, 2000),
    (input.notes ?? current.notes).slice(0, 2000),
    input.mode ?? current.mode,
    input.pauseUntil ?? current.pauseUntil,
    Date.now(),
    id
  );
  broadcast("contacts", listContacts());
  return getContact(id);
}

export function deleteContact(id: number): void {
  db.prepare("DELETE FROM memories WHERE contact_id = ?").run(id);
  db.prepare("DELETE FROM memory_proposals WHERE contact_id = ?").run(id);
  db.prepare("UPDATE chats SET contact_id = NULL WHERE contact_id = ?").run(id);
  db.prepare("DELETE FROM contacts WHERE id = ?").run(id);
  broadcast("contacts", listContacts());
}

export function ensureContactForChat(jid: string, altJid: string | null, name: string): ContactRow {
  const existing = findContactByJids(jid, altJid);
  if (existing) {
    const patch: Partial<ContactInput> = {};
    if (jid.endsWith("@lid") && !existing.lidJid) patch.lidJid = jid;
    if (altJid?.endsWith("@lid") && !existing.lidJid) patch.lidJid = altJid;
    const phone = phoneFromJid(jid) || phoneFromJid(altJid);
    if (phone && !existing.phone) patch.phone = phone;
    if (Object.keys(patch).length > 0) return updateContact(existing.id, patch) as ContactRow;
    return existing;
  }
  const phone = phoneFromJid(jid) || phoneFromJid(altJid);
  const lidJid = jid.endsWith("@lid") ? jid : altJid?.endsWith("@lid") ? altJid : null;
  return createContact({
    name: name || phone || "kontak baru",
    phone,
    level: "stranger",
    insideJokes: "",
    notes: "",
    mode: "auto",
    lidJid
  });
}

export function listChats(): ChatRow[] {
  return db.prepare(`
    SELECT jid, alt_jid AS altJid, name, last_message AS lastMessage, last_at AS lastAt, unread, contact_id AS contactId, archived, pinned
    FROM chats ORDER BY pinned DESC, last_at DESC LIMIT 100
  `).all() as ChatRow[];
}

function parseReactions(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string" && value) out[key] = value;
      }
      return out;
    }
  } catch {}
  return {};
}

type RawMessageRow = {
  id: number;
  waId: string;
  chatJid: string;
  fromMeRaw: number;
  senderName: string;
  text: string;
  createdAt: number;
  category: string;
  mediaUrl: string;
  mediaMime: string;
  viewOnceRaw: number;
  receiptStatus: number;
  deletedBySenderRaw: number;
  quotedWaId: string;
  quotedText: string;
  quotedSender: string;
  reactionsJson: string;
};

function mapMessageRow(row: RawMessageRow): MessageRow {
  return {
    id: row.id,
    waId: row.waId,
    chatJid: row.chatJid,
    fromMe: row.fromMeRaw === 1,
    senderName: row.senderName,
    text: row.text,
    createdAt: row.createdAt,
    category: row.category ?? "",
    mediaUrl: row.mediaUrl ?? "",
    mediaMime: row.mediaMime ?? "",
    viewOnce: row.viewOnceRaw === 1,
    receiptStatus: Number(row.receiptStatus ?? 0),
    deletedBySender: row.deletedBySenderRaw === 1,
    quotedWaId: row.quotedWaId ?? "",
    quotedText: row.quotedText ?? "",
    quotedSender: row.quotedSender ?? "",
    reactions: parseReactions(row.reactionsJson)
  };
}

const messageSelectCols = `
  id, wa_id AS waId, chat_jid AS chatJid, from_me AS fromMeRaw, sender_name AS senderName,
  text, created_at AS createdAt, category, media_url AS mediaUrl, media_mime AS mediaMime,
  view_once AS viewOnceRaw, receipt_status AS receiptStatus, deleted_by_sender AS deletedBySenderRaw,
  quoted_wa_id AS quotedWaId, quoted_text AS quotedText, quoted_sender AS quotedSender,
  reactions_json AS reactionsJson
`;

export function listMessages(chatJid: string, limit = 200): MessageRow[] {
  const rows = db.prepare(`
    SELECT ${messageSelectCols}
    FROM messages WHERE chat_jid = ? ORDER BY created_at DESC, id DESC LIMIT ?
  `).all(chatJid, limit) as RawMessageRow[];
  return rows.reverse().map(mapMessageRow);
}

export function getMessageByWaId(waId: string): MessageRow | null {
  if (!waId) return null;
  const row = db.prepare(`SELECT ${messageSelectCols} FROM messages WHERE wa_id = ?`).get(waId) as RawMessageRow | undefined;
  return row ? mapMessageRow(row) : null;
}

export function recentContext(chatJid: string, limit: number): MessageRow[] {
  return listMessages(chatJid, Math.max(1, limit));
}

export type IncomingMessage = {
  waId: string;
  chatJid: string;
  altJid: string | null;
  chatName: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  createdAt: number;
  category?: string;
  mediaUrl?: string;
  mediaMime?: string;
  viewOnce?: boolean;
  receiptStatus?: number;
  quotedWaId?: string;
  quotedText?: string;
  quotedSender?: string;
};

export function saveMessage(input: IncomingMessage): MessageRow | null {
  const contact = ensureContactForChat(input.chatJid, input.altJid, input.fromMe ? "" : input.chatName);
  const existingByContact = db.prepare(`
    SELECT jid, alt_jid AS altJid, name FROM chats
    WHERE jid = ? OR alt_jid = ? OR (? IS NOT NULL AND (jid = ? OR alt_jid = ?)) OR contact_id = ?
    ORDER BY last_at DESC LIMIT 1
  `).get(input.chatJid, input.chatJid, input.altJid, input.altJid, input.altJid, contact.id) as { jid: string; altJid: string | null; name: string } | undefined;
  const canonicalJid = existingByContact?.jid || input.chatJid;
  const mergedAltJid = existingByContact && existingByContact.jid !== input.chatJid
    ? (existingByContact.altJid || input.chatJid)
    : (input.altJid || existingByContact?.altJid || null);

  const initialReceipt = input.receiptStatus ?? (input.fromMe ? 2 : 0);
  const quotedWaId = input.quotedWaId ?? "";
  const quotedText = (input.quotedText ?? "").slice(0, 300);
  const quotedSender = (input.quotedSender ?? "").slice(0, 80);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO messages (wa_id, chat_jid, from_me, sender_name, text, created_at, category, media_url, media_mime, view_once, receipt_status, quoted_wa_id, quoted_text, quoted_sender, reactions_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}')
  `).run(
    input.waId,
    canonicalJid,
    input.fromMe ? 1 : 0,
    input.senderName,
    input.text,
    input.createdAt,
    input.category ?? "",
    input.mediaUrl ?? "",
    input.mediaMime ?? "",
    input.viewOnce ? 1 : 0,
    initialReceipt,
    quotedWaId,
    quotedText,
    quotedSender
  );
  if (insert.changes === 0) return null;

  const name = input.chatName || existingByContact?.name || contact.name || canonicalJid.split("@")[0];
  db.prepare(`
    INSERT INTO chats (jid, alt_jid, name, last_message, last_at, unread, contact_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(jid) DO UPDATE SET
      alt_jid = COALESCE(excluded.alt_jid, chats.alt_jid),
      name = excluded.name,
      last_message = excluded.last_message,
      last_at = excluded.last_at,
      unread = chats.unread + excluded.unread,
      contact_id = excluded.contact_id
  `).run(canonicalJid, mergedAltJid, name, input.text, input.createdAt, input.fromMe ? 0 : 1, contact.id);

  const row: MessageRow = {
    id: Number(insert.lastInsertRowid),
    waId: input.waId,
    chatJid: canonicalJid,
    fromMe: input.fromMe,
    senderName: input.senderName,
    text: input.text,
    createdAt: input.createdAt,
    category: input.category ?? "",
    mediaUrl: input.mediaUrl ?? "",
    mediaMime: input.mediaMime ?? "",
    viewOnce: Boolean(input.viewOnce),
    receiptStatus: initialReceipt,
    deletedBySender: false,
    quotedWaId,
    quotedText,
    quotedSender,
    reactions: {}
  };
  broadcast("message", row);
  broadcast("chats", listChats());
  return row;
}

export function setMessageReaction(waId: string, reactor: string, emoji: string): MessageRow | null {
  if (!waId || !reactor) return null;
  const existing = db.prepare("SELECT chat_jid AS chatJid, reactions_json AS reactionsJson FROM messages WHERE wa_id = ?").get(waId) as { chatJid: string; reactionsJson: string } | undefined;
  if (!existing) return null;
  const reactions = parseReactions(existing.reactionsJson);
  const cleanEmoji = emoji.trim().slice(0, 16);
  if (cleanEmoji) reactions[reactor] = cleanEmoji;
  else delete reactions[reactor];
  db.prepare("UPDATE messages SET reactions_json = ? WHERE wa_id = ?").run(JSON.stringify(reactions), waId);
  broadcast("reaction", { waId, chatJid: existing.chatJid, reactions });
  return getMessageByWaId(waId);
}

export function saveRawWaMessage(waId: string, messageJson: string): void {
  if (!waId || !messageJson) return;
  db.prepare(`
    INSERT INTO wa_message_store (wa_id, message_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(wa_id) DO UPDATE SET message_json = excluded.message_json, updated_at = excluded.updated_at
  `).run(waId, messageJson, Date.now());
  db.prepare("DELETE FROM wa_message_store WHERE wa_id NOT IN (SELECT wa_id FROM wa_message_store ORDER BY updated_at DESC LIMIT 1500)").run();
}

export function getRawWaMessageJson(waId: string): string | null {
  if (!waId) return null;
  const row = db.prepare("SELECT message_json AS messageJson FROM wa_message_store WHERE wa_id = ?").get(waId) as { messageJson: string } | undefined;
  return row?.messageJson ?? null;
}

export function updateMessageReceiptStatus(waId: string, status: number): boolean {
  if (!waId || status < 2) return false;
  const existing = db.prepare("SELECT chat_jid AS chatJid, receipt_status AS receiptStatus FROM messages WHERE wa_id = ? AND from_me = 1").get(waId) as { chatJid: string; receiptStatus: number } | undefined;
  if (!existing || existing.receiptStatus >= status) return false;
  const result = db.prepare("UPDATE messages SET receipt_status = ? WHERE wa_id = ? AND from_me = 1 AND receipt_status < ?").run(status, waId, status);
  if (result.changes > 0) {
    broadcast("receipt", { waId, chatJid: existing.chatJid, receiptStatus: status });
    return true;
  }
  return false;
}

export function markMessageDeletedBySender(waId: string, chatJid: string): boolean {
  const result = db.prepare("UPDATE messages SET deleted_by_sender = 1 WHERE wa_id = ?").run(waId);
  if (result.changes > 0) {
    broadcast("message_deleted", { waId, chatJid });
    return true;
  }
  return false;
}

export function markChatRead(jid: string): void {
  db.prepare("UPDATE chats SET unread = 0 WHERE jid = ?").run(jid);
  broadcast("chats", listChats());
}

export function deleteMessages(ids: number[]): void {
  const stmt = db.prepare("DELETE FROM messages WHERE id = ?");
  for (const id of ids) stmt.run(id);
}

export function chatAction(jid: string, action: string): void {
  if (action === "archive") db.prepare("UPDATE chats SET archived = 1 WHERE jid = ?").run(jid);
  else if (action === "unarchive") db.prepare("UPDATE chats SET archived = 0 WHERE jid = ?").run(jid);
  else if (action === "pin") db.prepare("UPDATE chats SET pinned = 1 WHERE jid = ?").run(jid);
  else if (action === "unpin") db.prepare("UPDATE chats SET pinned = 0 WHERE jid = ?").run(jid);
  else if (action === "clear") {
    db.prepare("DELETE FROM messages WHERE chat_jid = ?").run(jid);
    db.prepare("DELETE FROM drafts WHERE chat_jid = ?").run(jid);
    db.prepare("UPDATE chats SET last_message = '', unread = 0 WHERE jid = ?").run(jid);
    broadcast("drafts", listDrafts());
  } else if (action === "delete") {
    clearChat(jid);
    return;
  } else {
    throw new Error("aksi chat tidak dikenal");
  }
  broadcast("chats", listChats());
}

export function clearChat(jid: string): void {
  db.prepare("DELETE FROM messages WHERE chat_jid = ?").run(jid);
  db.prepare("DELETE FROM drafts WHERE chat_jid = ?").run(jid);
  db.prepare("DELETE FROM chats WHERE jid = ?").run(jid);
  broadcast("chats", listChats());
  broadcast("drafts", listDrafts());
}

export function listStickers(): StickerRow[] {
  const accountId = currentAccountId();
  const rows = db.prepare("SELECT id, filename, tag, created_at AS createdAt FROM stickers ORDER BY id DESC LIMIT 100").all() as Array<{ id: number; filename: string; tag: string; createdAt: number }>;
  return rows.map((row) => ({
    ...row,
    url: `/api/stickers/${encodeURIComponent(accountId)}/${encodeURIComponent(row.filename)}`
  }));
}

export function getSticker(id: number): StickerRow | null {
  const accountId = currentAccountId();
  const row = db.prepare("SELECT id, filename, tag, created_at AS createdAt FROM stickers WHERE id = ?").get(id) as { id: number; filename: string; tag: string; createdAt: number } | undefined;
  if (!row) return null;
  return {
    ...row,
    url: `/api/stickers/${encodeURIComponent(accountId)}/${encodeURIComponent(row.filename)}`
  };
}

export function addSticker(filename: string, tag: string): StickerRow {
  const cleanTag = tag.trim().slice(0, 60) || "umum";
  const result = db.prepare("INSERT INTO stickers (filename, tag, created_at) VALUES (?, ?, ?)").run(filename, cleanTag, Date.now());
  return getSticker(Number(result.lastInsertRowid)) as StickerRow;
}

export function deleteSticker(id: number): StickerRow | null {
  const existing = getSticker(id);
  if (!existing) return null;
  db.prepare("DELETE FROM stickers WHERE id = ?").run(id);
  return existing;
}

export function createDraft(input: Omit<DraftRow, "id" | "status" | "createdAt">): DraftRow {
  const result = db.prepare(`
    INSERT INTO drafts (chat_jid, contact_id, category, reason, incoming_text, draft_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(input.chatJid, input.contactId, input.category, input.reason, input.incomingText, input.draftText, Date.now());
  const draft = getDraft(Number(result.lastInsertRowid)) as DraftRow;
  broadcast("drafts", listDrafts());
  return draft;
}

export function getDraft(id: number): DraftRow | null {
  return (db.prepare(`
    SELECT id, chat_jid AS chatJid, contact_id AS contactId, category, reason,
      incoming_text AS incomingText, draft_text AS draftText, status, created_at AS createdAt
    FROM drafts WHERE id = ?
  `).get(id) as DraftRow | undefined) ?? null;
}

export function listDrafts(): DraftRow[] {
  return db.prepare(`
    SELECT id, chat_jid AS chatJid, contact_id AS contactId, category, reason,
      incoming_text AS incomingText, draft_text AS draftText, status, created_at AS createdAt
    FROM drafts WHERE status = 'pending' ORDER BY id DESC LIMIT 100
  `).all() as DraftRow[];
}

export function setDraftStatus(id: number, status: string, text?: string): void {
  if (text !== undefined) {
    db.prepare("UPDATE drafts SET status = ?, draft_text = ? WHERE id = ?").run(status, text, id);
  } else {
    db.prepare("UPDATE drafts SET status = ? WHERE id = ?").run(status, id);
  }
  broadcast("drafts", listDrafts());
}

export function todayKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function recordModelUsage(model: string, ok: boolean): void {
  globalDb.prepare(`
    INSERT INTO model_usage (day, model, used, errors) VALUES (?, ?, ?, ?)
    ON CONFLICT(day, model) DO UPDATE SET used = used + excluded.used, errors = errors + excluded.errors
  `).run(todayKey(), model, ok ? 1 : 0, ok ? 0 : 1);
}

export function modelUsedToday(model: string): { used: number; errors: number } {
  const row = globalDb.prepare("SELECT used, errors FROM model_usage WHERE day = ? AND model = ?").get(todayKey(), model) as { used: number; errors: number } | undefined;
  return row ?? { used: 0, errors: 0 };
}

export function recordRequest(contactKey: string, isAdmin: boolean, model: string): void {
  db.prepare("INSERT INTO request_log (day, contact_key, is_admin, model, created_at) VALUES (?, ?, ?, ?, ?)").run(todayKey(), contactKey, isAdmin ? 1 : 0, model, Date.now());
}

export function requestCounts(contactKey: string): { total: number; friend: number; admin: number; contact: number } {
  const day = todayKey();
  const total = (db.prepare("SELECT COUNT(*) AS n FROM request_log WHERE day = ?").get(day) as { n: number }).n;
  const friend = (db.prepare("SELECT COUNT(*) AS n FROM request_log WHERE day = ? AND is_admin = 0").get(day) as { n: number }).n;
  const admin = (db.prepare("SELECT COUNT(*) AS n FROM request_log WHERE day = ? AND is_admin = 1").get(day) as { n: number }).n;
  const contact = (db.prepare("SELECT COUNT(*) AS n FROM request_log WHERE day = ? AND contact_key = ?").get(day, contactKey) as { n: number }).n;
  return { total, friend, admin, contact };
}

export function usageSummary() {
  const settings = getSettings();
  const counts = requestCounts("");
  return {
    models: settings.models.map((model) => {
      const usage = modelUsedToday(model.name);
      const remainingPercent = model.dailyQuota > 0 ? Math.max(0, Math.round(((model.dailyQuota - usage.used) / model.dailyQuota) * 100)) : 0;
      return { ...model, usedToday: usage.used, errorsToday: usage.errors, remainingPercent };
    }),
    today: { total: counts.total, friend: counts.friend, admin: counts.admin }
  };
}

export function listMemories(): MemoryRow[] {
  db.prepare("DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at <= ?").run(Date.now());
  return db.prepare(`
    SELECT id, contact_id AS contactId, text, kind, source, created_at AS createdAt, expires_at AS expiresAt
    FROM memories ORDER BY id DESC LIMIT 500
  `).all() as MemoryRow[];
}

export function addMemory(contactId: number, text: string, kind: string, source: string, expiresDays: number | null): MemoryRow {
  const clean = text.trim().slice(0, 500);
  const existing = db.prepare("SELECT id FROM memories WHERE contact_id = ? AND lower(text) = lower(?)").get(contactId, clean) as { id: number } | undefined;
  if (!existing) {
    db.prepare("INSERT INTO memories (contact_id, text, kind, source, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      contactId,
      clean,
      kind,
      source,
      Date.now(),
      expiresDays ? Date.now() + expiresDays * 86_400_000 : null
    );
  }
  return listMemories().find((item) => item.contactId === contactId && item.text.toLowerCase() === clean.toLowerCase()) as MemoryRow;
}

export function updateMemory(id: number, text: string): void {
  db.prepare("UPDATE memories SET text = ? WHERE id = ?").run(text.trim().slice(0, 500), id);
}

export function deleteMemory(id: number): void {
  db.prepare("DELETE FROM memories WHERE id = ?").run(id);
}

export function relevantMemories(contactId: number, text: string, limit = 5): MemoryRow[] {
  const words = new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3));
  const all = listMemories().filter((item) => item.contactId === contactId);
  const scored = all.map((item) => {
    const itemWords = item.text.toLowerCase().split(/[^a-z0-9]+/);
    const score = itemWords.filter((word) => words.has(word)).length;
    return { item, score };
  }).sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt);
  const matched = scored.filter((entry) => entry.score > 0).map((entry) => entry.item);
  return (matched.length > 0 ? matched : all.slice(0, 3)).slice(0, limit);
}

export function listProposals(): ProposalRow[] {
  return db.prepare(`
    SELECT id, contact_id AS contactId, text, kind, source, created_at AS createdAt
    FROM memory_proposals ORDER BY id DESC LIMIT 200
  `).all() as ProposalRow[];
}

export function addProposal(contactId: number, text: string, kind: string, source: string): void {
  const clean = text.trim().slice(0, 500);
  const existing = db.prepare("SELECT id FROM memory_proposals WHERE contact_id = ? AND lower(text) = lower(?)").get(contactId, clean);
  if (!existing) {
    db.prepare("INSERT INTO memory_proposals (contact_id, text, kind, source, created_at) VALUES (?, ?, ?, ?, ?)").run(contactId, clean, kind, source, Date.now());
  }
}

export function approveProposal(id: number): void {
  const row = db.prepare("SELECT contact_id AS contactId, text, kind, source FROM memory_proposals WHERE id = ?").get(id) as { contactId: number; text: string; kind: string; source: string } | undefined;
  if (!row) return;
  addMemory(row.contactId, row.text, row.kind, row.source, 180);
  db.prepare("DELETE FROM memory_proposals WHERE id = ?").run(id);
}

export function rejectProposal(id: number): void {
  db.prepare("DELETE FROM memory_proposals WHERE id = ?").run(id);
}

export type SimulatorExample = {
  id: number;
  name: string;
  contactId: number | null;
  level: Level;
  insideJokes: string;
  status: string;
  message: string;
};

export function listSimulatorExamples(): SimulatorExample[] {
  return db.prepare(`
    SELECT id, name, contact_id AS contactId, level, inside_jokes AS insideJokes, status, message
    FROM simulator_examples ORDER BY id DESC LIMIT 100
  `).all() as SimulatorExample[];
}

export function addSimulatorExample(input: Omit<SimulatorExample, "id">): SimulatorExample {
  const result = db.prepare(`
    INSERT INTO simulator_examples (name, contact_id, level, inside_jokes, status, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(input.name.slice(0, 80), input.contactId, input.level, input.insideJokes.slice(0, 2000), input.status.slice(0, 80), input.message.slice(0, 2000), Date.now());
  return listSimulatorExamples().find((item) => item.id === Number(result.lastInsertRowid)) as SimulatorExample;
}

export function deleteSimulatorExample(id: number): void {
  db.prepare("DELETE FROM simulator_examples WHERE id = ?").run(id);
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pin, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

export function setDashboardPin(pin: string): void {
  if (!pin) {
    deleteGlobalSetting("dashboard_pin_hash");
    addLog("info", "PIN dashboard dihapus");
    return;
  }
  setGlobalSetting("dashboard_pin_hash", hashPin(pin));
  addLog("info", "PIN dashboard diperbarui");
}

export function dashboardPinSet(): boolean {
  return Boolean(getGlobalSetting("dashboard_pin_hash") || config.dashboardPin);
}

export function verifyDashboardPin(pin: string): boolean {
  const stored = getGlobalSetting("dashboard_pin_hash");
  if (!stored) return Boolean(config.dashboardPin) && pin === config.dashboardPin;
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(pin, salt, 32);
  const expectedBuffer = Buffer.from(expected, "hex");
  return actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer);
}
