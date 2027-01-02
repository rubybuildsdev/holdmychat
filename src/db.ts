import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  accountDir,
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
export type ContactMode = "auto" | "off" | "block";
export type ChatReplyState = "auto" | "silent" | "block";

export type ModelSetting = {
  name: string;
  label: string;
  weight: number;
  enabled: boolean;
  dailyQuota: number;
};

export type AppSettings = {
  globalMode: "auto" | "off";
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
  holdBehavior: "silent" | "reply";
  groupMode: "ignore" | "log";
  adminPhone: string;
  contextMessages: number;
  limits: { friendDaily: number; perContactDaily: number; adminDaily: number; totalDaily: number };
  models: ModelSetting[];
  quotaWarnPercents: number[];
  lowQuotaMode: "normal" | "stop" | "selected";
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
  replyState: ChatReplyState;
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

const IGNORED_SYSTEM_PHONES = new Set(["0", "13135550002"]);

export function normalizePhone(value: string): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 6) return "";
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  return digits;
}

export function isIgnoredSystemJid(jid: string | null | undefined): boolean {
  if (!jid) return true;
  const clean = String(jid).trim().toLowerCase();
  if (!clean || clean === "status@broadcast" || clean.endsWith("@broadcast") || clean.endsWith("@newsletter")) return true;
  const userPart = clean.split("@")[0].split(":")[0];
  if (IGNORED_SYSTEM_PHONES.has(userPart)) return true;
  if (clean.endsWith("@s.whatsapp.net")) {
    const digits = userPart.replace(/\D/g, "");
    if (digits.length < 6) return true;
  }
  return false;
}

function normalizeUserJid(jid: string | null | undefined): string | null {
  if (!jid) return null;
  const trimmed = String(jid).trim();
  if (!trimmed || !trimmed.includes("@")) return null;
  const [rawUser, domain] = trimmed.split("@");
  const user = rawUser.split(":")[0];
  if (!user || !domain) return null;
  return `${user}@${domain}`;
}

function isGenericContactName(name: string | null | undefined): boolean {
  const trimmed = String(name ?? "").trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (lower === "kontak baru" || lower === "tanpa nama") return true;
  return /^[\d\s+\-().@]+$/.test(trimmed);
}

export function phoneFromJid(jid: string | null | undefined): string {
  const clean = normalizeUserJid(jid);
  if (!clean || !clean.endsWith("@s.whatsapp.net")) return "";
  if (isIgnoredSystemJid(clean)) return "";
  return normalizePhone(clean.split("@")[0]);
}

const contactSelect = `
  SELECT id, name, phone, pn_jid AS pnJid, lid_jid AS lidJid, level,
    inside_jokes AS insideJokes, notes, mode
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

export function createContact(input: ContactInput, silent = false): ContactRow {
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
  if (!silent) broadcast("contacts", listContacts());
  return contact;
}

export function updateContact(id: number, input: Partial<ContactInput>, silent = false): ContactRow | null {
  const current = getContact(id);
  if (!current) return null;
  const phone = input.phone !== undefined ? normalizePhone(input.phone) : current.phone;
  db.prepare(`
    UPDATE contacts SET name = ?, phone = ?, pn_jid = ?, lid_jid = ?, level = ?,
      inside_jokes = ?, notes = ?, mode = ?, updated_at = ?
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
    Date.now(),
    id
  );
  if (!silent) broadcast("contacts", listContacts());
  return getContact(id);
}

export function deleteContact(id: number, silent = false): void {
  db.prepare("DELETE FROM memories WHERE contact_id = ?").run(id);
  db.prepare("DELETE FROM memory_proposals WHERE contact_id = ?").run(id);
  db.prepare("UPDATE chats SET contact_id = NULL WHERE contact_id = ?").run(id);
  db.prepare("DELETE FROM contacts WHERE id = ?").run(id);
  if (!silent) broadcast("contacts", listContacts());
}

function contactRichnessScore(contact: ContactRow): number {
  let score = 0;
  if (contact.level !== "stranger") score += 4;
  if (contact.mode !== "auto") score += 4;
  if (contact.insideJokes.trim()) score += 3;
  if (contact.notes.trim()) score += 3;
  if (!isGenericContactName(contact.name)) score += 2;
  if (contact.phone) score += 1;
  return score;
}

function mergeContacts(idA: number, idB: number): ContactRow | null {
  if (idA === idB) return getContact(idA);
  const a = getContact(idA);
  const b = getContact(idB);
  if (!a) return b;
  if (!b) return a;
  const [primary, dup] = contactRichnessScore(b) > contactRichnessScore(a) ? [b, a] : [a, b];
  const mergedPhone = primary.phone || dup.phone;
  const mergedPnJid = mergedPhone ? `${mergedPhone}@s.whatsapp.net` : (primary.pnJid || dup.pnJid);
  const mergedLidJid = primary.lidJid || dup.lidJid;
  const mergedName = !isGenericContactName(primary.name)
    ? primary.name
    : (!isGenericContactName(dup.name) ? dup.name : (primary.name || dup.name || mergedPhone || "tanpa nama"));
  const mergedLevel = primary.level !== "stranger" ? primary.level : dup.level;
  const mergedMode = primary.mode !== "auto" ? primary.mode : dup.mode;
  const mergedJokes = [primary.insideJokes.trim(), dup.insideJokes.trim()].filter(Boolean).join("\n").slice(0, 2000);
  const mergedNotes = [primary.notes.trim(), dup.notes.trim()].filter(Boolean).join("\n").slice(0, 2000);

  db.prepare(`
    UPDATE contacts SET name = ?, phone = ?, pn_jid = ?, lid_jid = ?, level = ?, inside_jokes = ?, notes = ?, mode = ?, updated_at = ?
    WHERE id = ?
  `).run(mergedName.slice(0, 80), mergedPhone, mergedPnJid, mergedLidJid, mergedLevel, mergedJokes, mergedNotes, mergedMode, Date.now(), primary.id);

  db.prepare("UPDATE memories SET contact_id = ? WHERE contact_id = ?").run(primary.id, dup.id);
  db.prepare("UPDATE memory_proposals SET contact_id = ? WHERE contact_id = ?").run(primary.id, dup.id);
  db.prepare("UPDATE chats SET contact_id = ? WHERE contact_id = ?").run(primary.id, dup.id);

  const chatRows = db.prepare(`
    SELECT jid, alt_jid AS altJid, name, last_message AS lastMessage, last_at AS lastAt, unread, pinned, archived
    FROM chats WHERE contact_id = ? ORDER BY last_at DESC
  `).all(primary.id) as Array<{ jid: string; altJid: string | null; name: string; lastMessage: string; lastAt: number; unread: number; pinned: number; archived: number }>;

  if (chatRows.length > 1) {
    const mainChat = chatRows[0];
    let unreadSum = mainChat.unread;
    let pinnedVal = mainChat.pinned;
    let archivedVal = mainChat.archived;
    let altJid = mainChat.altJid;
    let chatName = !isGenericContactName(mainChat.name) ? mainChat.name : mergedName;
    for (const extra of chatRows.slice(1)) {
      unreadSum += extra.unread;
      if (extra.pinned) pinnedVal = 1;
      if (!extra.archived) archivedVal = 0;
      if (!altJid && extra.jid !== mainChat.jid) altJid = extra.jid;
      if (isGenericContactName(chatName) && !isGenericContactName(extra.name)) chatName = extra.name;
      db.prepare("UPDATE messages SET chat_jid = ? WHERE chat_jid = ?").run(mainChat.jid, extra.jid);
      db.prepare("DELETE FROM chats WHERE jid = ?").run(extra.jid);
    }
    db.prepare("UPDATE chats SET alt_jid = COALESCE(?, alt_jid), name = ?, unread = ?, pinned = ?, archived = ? WHERE jid = ?").run(
      altJid,
      chatName,
      unreadSum,
      pinnedVal,
      archivedVal,
      mainChat.jid
    );
  } else if (chatRows.length === 1 && isGenericContactName(chatRows[0].name) && !isGenericContactName(mergedName)) {
    db.prepare("UPDATE chats SET name = ? WHERE jid = ?").run(mergedName, chatRows[0].jid);
  }

  db.prepare("DELETE FROM contacts WHERE id = ?").run(dup.id);
  return getContact(primary.id);
}

export function syncWhatsAppContact(
  input: { id?: string; lid?: string; phoneNumber?: string; name?: string; notify?: string; verifiedName?: string },
  options?: { silent?: boolean; createIfMissing?: boolean }
): ContactRow | null {
  const silent = Boolean(options?.silent);
  const createIfMissing = Boolean(options?.createIfMissing);
  const candidates = [normalizeUserJid(input.id), normalizeUserJid(input.phoneNumber), normalizeUserJid(input.lid)].filter(Boolean) as string[];
  const pnJid = candidates.find((item) => item.endsWith("@s.whatsapp.net")) ?? null;
  const lidJid = candidates.find((item) => item.endsWith("@lid")) ?? null;
  if (!pnJid && !lidJid) return null;
  if (pnJid && isIgnoredSystemJid(pnJid)) return null;
  if (lidJid && isIgnoredSystemJid(lidJid)) return null;
  const phone = pnJid ? phoneFromJid(pnJid) : "";
  const preferredName = String(input.name || input.verifiedName || input.notify || "").trim().slice(0, 80);

  const byPn = pnJid ? findContactByJids(pnJid, null) : null;
  const byLid = lidJid ? findContactByJids(lidJid, null) : null;
  let existing: ContactRow | null = byPn ?? byLid;
  if (byPn && byLid && byPn.id !== byLid.id) {
    existing = mergeContacts(byPn.id, byLid.id);
  }

  if (existing) {
    const patch: Partial<ContactInput> = {};
    if (lidJid && !existing.lidJid) patch.lidJid = lidJid;
    if (phone && !existing.phone) patch.phone = phone;
    if (preferredName && !isGenericContactName(preferredName) && isGenericContactName(existing.name)) {
      patch.name = preferredName;
    }
    const updated = Object.keys(patch).length > 0 ? (updateContact(existing.id, patch, silent) ?? existing) : existing;
    if (preferredName && !isGenericContactName(preferredName)) {
      const chat = db.prepare("SELECT jid, name FROM chats WHERE contact_id = ? LIMIT 1").get(updated.id) as { jid: string; name: string } | undefined;
      if (chat && isGenericContactName(chat.name)) {
        db.prepare("UPDATE chats SET name = ? WHERE jid = ?").run(preferredName, chat.jid);
      }
    }
    return updated;
  }

  if (!createIfMissing) return null;
  return createContact({
    name: preferredName || phone || (lidJid ? lidJid.split("@")[0] : "kontak baru"),
    phone,
    level: "stranger",
    insideJokes: "",
    notes: "",
    mode: "auto",
    lidJid
  }, silent);
}

export function syncLidMapping(lid: string, pn: string, options?: { silent?: boolean }): void {
  const cleanLid = lid.includes("@") ? normalizeUserJid(lid) : `${lid.split(":")[0]}@lid`;
  const cleanPn = pn.includes("@") ? normalizeUserJid(pn) : `${pn.split(":")[0]}@s.whatsapp.net`;
  if (!cleanLid || !cleanPn) return;
  syncWhatsAppContact({ lid: cleanLid, phoneNumber: cleanPn }, { silent: options?.silent, createIfMissing: false });
}

export function cleanupSystemAndDuplicateContacts(): void {
  const badChats = db.prepare("SELECT jid, contact_id AS contactId FROM chats").all() as Array<{ jid: string; contactId: number | null }>;
  for (const chat of badChats) {
    if (!isIgnoredSystemJid(chat.jid)) continue;
    db.prepare("DELETE FROM messages WHERE chat_jid = ?").run(chat.jid);
    db.prepare("DELETE FROM chats WHERE jid = ?").run(chat.jid);
    if (chat.contactId) deleteContact(chat.contactId, true);
  }
  const allContacts = listContacts();
  for (const contact of allContacts) {
    const isBadPn = Boolean(contact.pnJid && isIgnoredSystemJid(contact.pnJid));
    const isBadLegacyZero = (contact.phone === "62" || contact.phone === "0" || contact.phone === "") && contact.name.trim() === "0";
    const isBadMetaAi = contact.phone === "13135550002" || contact.name.trim() === "13135550002";
    if (isBadPn || isBadLegacyZero || isBadMetaAi) {
      const linkedChats = db.prepare("SELECT jid FROM chats WHERE contact_id = ?").all(contact.id) as Array<{ jid: string }>;
      for (const linked of linkedChats) {
        db.prepare("DELETE FROM messages WHERE chat_jid = ?").run(linked.jid);
        db.prepare("DELETE FROM chats WHERE jid = ?").run(linked.jid);
      }
      deleteContact(contact.id, true);
    }
  }
  const remaining = listContacts();
  const byPhone = new Map<string, number>();
  const byLid = new Map<string, number>();
  for (const contact of remaining) {
    if (!getContact(contact.id)) continue;
    if (contact.phone) {
      const prevId = byPhone.get(contact.phone);
      if (prevId && prevId !== contact.id) {
        const merged = mergeContacts(prevId, contact.id);
        if (merged) byPhone.set(contact.phone, merged.id);
        continue;
      }
      byPhone.set(contact.phone, contact.id);
    }
    if (contact.lidJid) {
      const prevId = byLid.get(contact.lidJid);
      if (prevId && prevId !== contact.id) {
        const merged = mergeContacts(prevId, contact.id);
        if (merged) byLid.set(contact.lidJid, merged.id);
        continue;
      }
      byLid.set(contact.lidJid, contact.id);
    }
  }
}

export function ensureContactForChat(jid: string, altJid: string | null, name: string, silent = false): ContactRow {
  const existing = findContactByJids(jid, altJid);
  if (existing) {
    const patch: Partial<ContactInput> = {};
    if (jid.endsWith("@lid") && !existing.lidJid) patch.lidJid = jid;
    if (altJid?.endsWith("@lid") && !existing.lidJid) patch.lidJid = altJid;
    const phone = phoneFromJid(jid) || phoneFromJid(altJid);
    if (phone && !existing.phone) patch.phone = phone;
    if (name && !isGenericContactName(name) && isGenericContactName(existing.name)) patch.name = name;
    if (Object.keys(patch).length > 0) return updateContact(existing.id, patch, silent) as ContactRow;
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
  }, silent);
}

export function resolveChatReplyState(input: {
  jid: string;
  altJid: string | null;
  contact: ContactRow | null;
  settings?: AppSettings;
  isAdmin?: boolean;
}): ChatReplyState {
  const { jid, altJid, contact } = input;
  if (contact?.mode === "block") return "block";
  if (contact?.mode === "off") return "silent";
  const settings = input.settings ?? getSettings();
  const candidatePhones = [contact?.phone ?? "", phoneFromJid(jid), phoneFromJid(altJid)].filter(Boolean);
  const adminPhone = normalizePhone(settings.adminPhone);
  const admin = input.isAdmin ?? (Boolean(adminPhone) && candidatePhones.includes(adminPhone));
  if (admin) return "auto";
  if (settings.replyScope === "selected") {
    const allowedByContact = contact ? settings.replyAllowedContactIds.includes(contact.id) : false;
    const allowedByPhone = candidatePhones.some((phone) => settings.replyAllowedPhones.includes(phone));
    if (!allowedByContact && !allowedByPhone) return "silent";
  }
  if (settings.replyScope === "except") {
    const excludedByContact = contact ? settings.replyExcludedContactIds.includes(contact.id) : false;
    const excludedByPhone = candidatePhones.some((phone) => settings.replyExcludedPhones.includes(phone));
    if (excludedByContact || excludedByPhone) return "silent";
  }
  return "auto";
}

export type SearchMessageRow = {
  id: number;
  waId: string;
  chatJid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  createdAt: number;
  chatName: string;
};

function buildContactLookup() {
  const contacts = listContacts();
  const byId = new Map(contacts.map((contact) => [contact.id, contact]));
  const byJid = new Map<string, ContactRow>();
  const byPhone = new Map<string, ContactRow>();
  for (const contact of contacts) {
    if (contact.pnJid) byJid.set(contact.pnJid, contact);
    if (contact.lidJid) byJid.set(contact.lidJid, contact);
    if (contact.phone) byPhone.set(contact.phone, contact);
  }
  const resolve = (jid: string, altJid: string | null, contactId: number | null) =>
    (contactId ? byId.get(contactId) : undefined)
    ?? byJid.get(jid)
    ?? (altJid ? byJid.get(altJid) : undefined)
    ?? byPhone.get(phoneFromJid(jid))
    ?? byPhone.get(phoneFromJid(altJid))
    ?? null;
  return { resolve };
}

export function listChats(): ChatRow[] {
  const rows = db.prepare(`
    SELECT jid, alt_jid AS altJid, name, last_message AS lastMessage, last_at AS lastAt, unread, contact_id AS contactId, archived, pinned
    FROM chats ORDER BY pinned DESC, last_at DESC LIMIT 300
  `).all() as Array<Omit<ChatRow, "replyState">>;
  const lookup = buildContactLookup();
  const settings = getSettings();
  return rows.map((row) => {
    const contact = lookup.resolve(row.jid, row.altJid, row.contactId);
    return {
      ...row,
      replyState: resolveChatReplyState({ jid: row.jid, altJid: row.altJid, contact, settings })
    };
  });
}

export function searchChatsAndMessages(rawQuery: string, limitChats = 20, limitMessages = 40): { chats: ChatRow[]; messages: SearchMessageRow[] } {
  const q = rawQuery.trim();
  if (!q) return { chats: [], messages: [] };
  const lower = q.toLowerCase();
  const escaped = q.replace(/[\\%_]/g, "\\$&");
  const pattern = `%${escaped}%`;
  const lookup = buildContactLookup();
  const settings = getSettings();

  const allChatRows = db.prepare(`
    SELECT jid, alt_jid AS altJid, name, last_message AS lastMessage, last_at AS lastAt, unread, contact_id AS contactId, archived, pinned
    FROM chats ORDER BY pinned DESC, last_at DESC
  `).all() as Array<Omit<ChatRow, "replyState">>;

  const chats: ChatRow[] = [];
  for (const row of allChatRows) {
    const contact = lookup.resolve(row.jid, row.altJid, row.contactId);
    const haystack = [
      row.name,
      row.jid,
      row.altJid ?? "",
      contact?.name ?? "",
      contact?.phone ?? ""
    ].join(" ").toLowerCase();
    if (haystack.includes(lower)) {
      chats.push({
        ...row,
        replyState: resolveChatReplyState({ jid: row.jid, altJid: row.altJid, contact, settings })
      });
      if (chats.length >= limitChats) break;
    }
  }

  const msgRows = db.prepare(`
    SELECT
      m.id,
      m.wa_id AS waId,
      m.chat_jid AS chatJid,
      m.from_me AS fromMeRaw,
      m.sender_name AS senderName,
      m.text,
      m.created_at AS createdAt,
      c.name AS chatName,
      c.alt_jid AS chatAltJid,
      c.contact_id AS contactId
    FROM messages m
    LEFT JOIN chats c ON c.jid = m.chat_jid
    WHERE m.text LIKE ? ESCAPE '\\'
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ?
  `).all(pattern, limitMessages) as Array<{
    id: number;
    waId: string;
    chatJid: string;
    fromMeRaw: number;
    senderName: string;
    text: string;
    createdAt: number;
    chatName: string | null;
    chatAltJid: string | null;
    contactId: number | null;
  }>;

  const messages: SearchMessageRow[] = msgRows.map((row) => {
    const contact = lookup.resolve(row.chatJid, row.chatAltJid, row.contactId);
    const fallbackName = row.chatName || phoneFromJid(row.chatJid) || row.chatJid;
    return {
      id: row.id,
      waId: row.waId,
      chatJid: row.chatJid,
      fromMe: row.fromMeRaw === 1,
      senderName: row.senderName,
      text: row.text,
      createdAt: row.createdAt,
      chatName: contact?.name || fallbackName
    };
  });

  return { chats, messages };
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
  silent?: boolean;
};

export function saveMessage(input: IncomingMessage): MessageRow | null {
  const contact = ensureContactForChat(input.chatJid, input.altJid, input.fromMe ? "" : input.chatName, Boolean(input.silent));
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
  const unreadInc = input.fromMe || input.silent ? 0 : 1;
  db.prepare(`
    INSERT INTO chats (jid, alt_jid, name, last_message, last_at, unread, contact_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(jid) DO UPDATE SET
      alt_jid = COALESCE(excluded.alt_jid, chats.alt_jid),
      name = excluded.name,
      last_message = CASE WHEN excluded.last_at >= chats.last_at THEN excluded.last_message ELSE chats.last_message END,
      last_at = CASE WHEN excluded.last_at >= chats.last_at THEN excluded.last_at ELSE chats.last_at END,
      unread = chats.unread + excluded.unread,
      contact_id = excluded.contact_id
  `).run(canonicalJid, mergedAltJid, name, input.text, input.createdAt, unreadInc, contact.id);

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
  if (!input.silent) {
    broadcast("message", row);
    broadcast("chats", listChats());
  }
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

function removeMediaFiles(urls: string[]): void {
  const mediaDir = path.resolve(accountDir(currentAccountId()), "media");
  for (const url of urls) {
    if (!url) continue;
    const cleanUrl = url.split("?")[0];
    const match = cleanUrl.match(/^\/api\/media\/(?:[a-zA-Z0-9_-]+\/)?([a-zA-Z0-9._-]+)$/);
    if (!match) continue;
    const target = path.resolve(mediaDir, path.basename(match[1]));
    if (!target.startsWith(mediaDir + path.sep)) continue;
    try {
      if (fs.existsSync(target) && fs.statSync(target).isFile()) fs.unlinkSync(target);
    } catch {}
  }
}

export function deleteMessages(ids: number[]): void {
  const selectStmt = db.prepare("SELECT media_url AS mediaUrl FROM messages WHERE id = ?");
  const deleteStmt = db.prepare("DELETE FROM messages WHERE id = ?");
  const mediaUrls: string[] = [];
  for (const id of ids) {
    const row = selectStmt.get(id) as { mediaUrl?: string } | undefined;
    if (row?.mediaUrl) mediaUrls.push(row.mediaUrl);
    deleteStmt.run(id);
  }
  removeMediaFiles(mediaUrls);
}

export function chatAction(jid: string, action: string): void {
  if (action === "archive") db.prepare("UPDATE chats SET archived = 1 WHERE jid = ?").run(jid);
  else if (action === "unarchive") db.prepare("UPDATE chats SET archived = 0 WHERE jid = ?").run(jid);
  else if (action === "pin") db.prepare("UPDATE chats SET pinned = 1 WHERE jid = ?").run(jid);
  else if (action === "unpin") db.prepare("UPDATE chats SET pinned = 0 WHERE jid = ?").run(jid);
  else if (action === "clear") {
    const rows = db.prepare("SELECT media_url AS mediaUrl FROM messages WHERE chat_jid = ? AND media_url != ''").all(jid) as Array<{ mediaUrl: string }>;
    db.prepare("DELETE FROM messages WHERE chat_jid = ?").run(jid);
    db.prepare("UPDATE chats SET last_message = '', unread = 0 WHERE jid = ?").run(jid);
    removeMediaFiles(rows.map((row) => row.mediaUrl));
  } else if (action === "delete") {
    clearChat(jid);
    return;
  } else {
    throw new Error("aksi chat tidak dikenal");
  }
  broadcast("chats", listChats());
}

export function clearChat(jid: string): void {
  const rows = db.prepare("SELECT media_url AS mediaUrl FROM messages WHERE chat_jid = ? AND media_url != ''").all(jid) as Array<{ mediaUrl: string }>;
  db.prepare("DELETE FROM messages WHERE chat_jid = ?").run(jid);
  db.prepare("DELETE FROM chats WHERE jid = ?").run(jid);
  removeMediaFiles(rows.map((row) => row.mediaUrl));
  broadcast("chats", listChats());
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
  if (!stored) {
    if (!config.dashboardPin) return false;
    const actualHash = crypto.createHash("sha256").update(pin).digest();
    const expectedHash = crypto.createHash("sha256").update(config.dashboardPin).digest();
    return crypto.timingSafeEqual(actualHash, expectedHash);
  }
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(pin, salt, 32);
  const expectedBuffer = Buffer.from(expected, "hex");
  return actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer);
}
