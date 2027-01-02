import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config.js";

export type AccountRow = {
  id: string;
  label: string;
  ownerName: string;
  avatarUrl: string;
  hasCustomAvatar: boolean;
  createdAt: number;
};

const accountContext = new AsyncLocalStorage<string>();
const accountDbs = new Map<string, Database.Database>();

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, "accounts"), { recursive: true });

export function accountDir(accountId: string): string {
  const safe = accountId.replace(/[^a-zA-Z0-9_-]/g, "") || "utama";
  return path.join(config.dataDir, "accounts", safe);
}

function moveEntrySafe(src: string, dst: string): void {
  if (!fs.existsSync(src) || fs.existsSync(dst)) return;
  try {
    fs.renameSync(src, dst);
  } catch {
    fs.cpSync(src, dst, { recursive: true });
  }
}

function migrateLegacyData(): void {
  const targetDir = accountDir("utama");
  const legacyDb = path.join(config.dataDir, "bot.db");
  const legacyAuth = path.join(config.dataDir, "auth");
  const legacyMedia = path.join(config.dataDir, "media");
  const legacyBackups = path.join(config.dataDir, "backups");
  const hasLegacy = fs.existsSync(legacyDb) || fs.existsSync(legacyAuth) || fs.existsSync(legacyMedia) || fs.existsSync(legacyBackups);
  if (!hasLegacy) return;
  fs.mkdirSync(targetDir, { recursive: true });
  moveEntrySafe(legacyDb, path.join(targetDir, "bot.db"));
  moveEntrySafe(`${legacyDb}-wal`, path.join(targetDir, "bot.db-wal"));
  moveEntrySafe(`${legacyDb}-shm`, path.join(targetDir, "bot.db-shm"));
  moveEntrySafe(legacyAuth, path.join(targetDir, "auth"));
  moveEntrySafe(legacyMedia, path.join(targetDir, "media"));
  moveEntrySafe(legacyBackups, path.join(targetDir, "backups"));
}

migrateLegacyData();

export const globalDb = new Database(path.join(config.dataDir, "global.db"));
globalDb.pragma("journal_mode = WAL");
globalDb.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT 'Pemilik',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS global_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS model_usage (
  day TEXT NOT NULL,
  model TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, model)
);
`);

function ensureDefaultAccount(): void {
  const existing = globalDb.prepare("SELECT id FROM accounts WHERE id = 'utama'").get();
  if (!existing) {
    globalDb.prepare("INSERT INTO accounts (id, label, owner_name, created_at) VALUES ('utama', 'Utama', 'Pemilik', ?)").run(Date.now());
  }
}

ensureDefaultAccount();

function seedGlobalFromLegacyAccount(): void {
  const seeded = globalDb.prepare("SELECT value FROM global_settings WHERE key = 'legacy_seeded'").get();
  if (seeded) return;
  const utamaDbPath = path.join(accountDir("utama"), "bot.db");
  if (fs.existsSync(utamaDbPath)) {
    try {
      const legacy = new Database(utamaDbPath, { readonly: true });
      const pinRow = legacy.prepare("SELECT value FROM settings WHERE key = 'dashboard_pin_hash'").get() as { value: string } | undefined;
      if (pinRow?.value) {
        globalDb.prepare("INSERT OR IGNORE INTO global_settings (key, value) VALUES ('dashboard_pin_hash', ?)").run(pinRow.value);
      }
      const settingsRow = legacy.prepare("SELECT value FROM settings WHERE key = 'app_settings_v2'").get() as { value: string } | undefined;
      if (settingsRow?.value) {
        const parsed = JSON.parse(settingsRow.value) as Record<string, unknown>;
        const globalSlice: Record<string, unknown> = {};
        if (parsed.theme) globalSlice.theme = parsed.theme;
        if (parsed.models) globalSlice.models = parsed.models;
        if (parsed.quotaWarnPercents) globalSlice.quotaWarnPercents = parsed.quotaWarnPercents;
        if (parsed.lowQuotaMode) globalSlice.lowQuotaMode = parsed.lowQuotaMode;
        if (Object.keys(globalSlice).length > 0) {
          globalDb.prepare("INSERT OR IGNORE INTO global_settings (key, value) VALUES ('global_app_settings', ?)").run(JSON.stringify(globalSlice));
        }
      }
      const usageRows = legacy.prepare("SELECT day, model, used, errors FROM model_usage").all() as Array<{ day: string; model: string; used: number; errors: number }>;
      const insertUsage = globalDb.prepare("INSERT OR IGNORE INTO model_usage (day, model, used, errors) VALUES (?, ?, ?, ?)");
      for (const row of usageRows) {
        insertUsage.run(row.day, row.model, row.used, row.errors);
      }
      legacy.close();
    } catch {}
  }
  globalDb.prepare("INSERT OR REPLACE INTO global_settings (key, value) VALUES ('legacy_seeded', '1')").run();
}

seedGlobalFromLegacyAccount();

function ensureColumnOn(database: Database.Database, table: string, column: string, definition: string): void {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumnOn(globalDb, "accounts", "custom_avatar", "TEXT NOT NULL DEFAULT ''");
ensureColumnOn(globalDb, "accounts", "wa_avatar", "TEXT NOT NULL DEFAULT ''");

function initAccountSchema(database: Database.Database): void {
  database.pragma("journal_mode = WAL");
  database.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  jid TEXT PRIMARY KEY,
  alt_jid TEXT,
  name TEXT NOT NULL,
  last_message TEXT NOT NULL DEFAULT '',
  last_at INTEGER NOT NULL DEFAULT 0,
  unread INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id TEXT NOT NULL UNIQUE,
  chat_jid TEXT NOT NULL,
  from_me INTEGER NOT NULL DEFAULT 0,
  sender_name TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  pn_jid TEXT,
  lid_jid TEXT,
  level TEXT NOT NULL DEFAULT 'stranger',
  inside_jokes TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'auto',
  pause_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS contacts_phone_unique ON contacts(phone) WHERE phone <> '';
CREATE UNIQUE INDEX IF NOT EXISTS contacts_pn_unique ON contacts(pn_jid) WHERE pn_jid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_lid_unique ON contacts(lid_jid) WHERE lid_jid IS NOT NULL;
CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  contact_id INTEGER,
  category TEXT NOT NULL,
  reason TEXT NOT NULL,
  incoming_text TEXT NOT NULL,
  draft_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'sepele',
  source TEXT NOT NULL DEFAULT 'chat',
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS memory_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'pribadi',
  source TEXT NOT NULL DEFAULT 'chat',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS model_usage (
  day TEXT NOT NULL,
  model TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, model)
);
CREATE TABLE IF NOT EXISTS request_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  contact_key TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  model TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS simulator_examples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact_id INTEGER,
  level TEXT NOT NULL DEFAULT 'akrab',
  inside_jokes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wa_message_store (
  wa_id TEXT PRIMARY KEY,
  message_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stickers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL UNIQUE,
  tag TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`);
  ensureColumnOn(database, "chats", "contact_id", "INTEGER");
  ensureColumnOn(database, "chats", "archived", "INTEGER NOT NULL DEFAULT 0");
  ensureColumnOn(database, "chats", "pinned", "INTEGER NOT NULL DEFAULT 0");
  ensureColumnOn(database, "messages", "category", "TEXT NOT NULL DEFAULT ''");
  ensureColumnOn(database, "messages", "media_url", "TEXT NOT NULL DEFAULT ''");
  ensureColumnOn(database, "messages", "media_mime", "TEXT NOT NULL DEFAULT ''");
  ensureColumnOn(database, "messages", "view_once", "INTEGER NOT NULL DEFAULT 0");
  ensureColumnOn(database, "messages", "receipt_status", "INTEGER NOT NULL DEFAULT 0");
  ensureColumnOn(database, "messages", "deleted_by_sender", "INTEGER NOT NULL DEFAULT 0");
  ensureColumnOn(database, "messages", "quoted_wa_id", "TEXT NOT NULL DEFAULT ''");
  ensureColumnOn(database, "messages", "quoted_text", "TEXT NOT NULL DEFAULT ''");
  ensureColumnOn(database, "messages", "quoted_sender", "TEXT NOT NULL DEFAULT ''");
  ensureColumnOn(database, "messages", "reactions_json", "TEXT NOT NULL DEFAULT '{}'");
  database.exec(`
CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_jid, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_messages_wa_id ON messages(wa_id);
CREATE INDEX IF NOT EXISTS idx_chats_pinned_last ON chats(pinned DESC, last_at DESC);
CREATE INDEX IF NOT EXISTS idx_chats_contact_id ON chats(contact_id);
CREATE INDEX IF NOT EXISTS idx_contacts_pn_jid ON contacts(pn_jid);
CREATE INDEX IF NOT EXISTS idx_contacts_lid_jid ON contacts(lid_jid);
CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(phone);
`);
  database.prepare("UPDATE contacts SET mode = 'auto' WHERE mode = 'draft'").run();
  const dupContacts = database.prepare("SELECT contact_id AS contactId FROM chats WHERE contact_id IS NOT NULL GROUP BY contact_id HAVING COUNT(*) > 1").all() as Array<{ contactId: number }>;
  for (const dup of dupContacts) {
    const rows = database.prepare("SELECT jid, alt_jid AS altJid, name, last_message AS lastMessage, last_at AS lastAt, unread, pinned, archived FROM chats WHERE contact_id = ? ORDER BY last_at DESC").all(dup.contactId) as Array<{ jid: string; altJid: string | null; name: string; lastMessage: string; lastAt: number; unread: number; pinned: number; archived: number }>;
    if (rows.length < 2) continue;
    const primary = rows[0];
    let unreadSum = primary.unread;
    let alt = primary.altJid;
    for (const extra of rows.slice(1)) {
      unreadSum += extra.unread;
      if (!alt && extra.jid !== primary.jid) alt = extra.jid;
      database.prepare("UPDATE messages SET chat_jid = ? WHERE chat_jid = ?").run(primary.jid, extra.jid);
      database.prepare("DELETE FROM chats WHERE jid = ?").run(extra.jid);
    }
    database.prepare("UPDATE chats SET alt_jid = COALESCE(?, alt_jid), unread = ? WHERE jid = ?").run(alt, unreadSum, primary.jid);
  }
}

export function getAccountDb(accountId: string): Database.Database {
  const safeId = getAccount(accountId)?.id ?? "utama";
  const cached = accountDbs.get(safeId);
  if (cached) return cached;
  const dir = accountDir(safeId);
  fs.mkdirSync(dir, { recursive: true });
  const database = new Database(path.join(dir, "bot.db"));
  initAccountSchema(database);
  accountDbs.set(safeId, database);
  return database;
}

export function closeAccountDb(accountId: string): void {
  const existing = accountDbs.get(accountId);
  if (existing) {
    existing.close();
    accountDbs.delete(accountId);
  }
}

export function closeAllDbs(): void {
  for (const [id, database] of accountDbs.entries()) {
    try {
      database.close();
    } catch {}
    accountDbs.delete(id);
  }
  try {
    globalDb.close();
  } catch {}
}

export function currentAccountId(): string {
  return accountContext.getStore() ?? "utama";
}

export function runWithAccount<T>(accountId: string, fn: () => T): T {
  const safeId = getAccount(accountId)?.id ?? "utama";
  return accountContext.run(safeId, fn);
}

type RawAccountRow = {
  id: string;
  label: string;
  ownerName: string;
  customAvatar: string;
  waAvatar: string;
  createdAt: number;
};

function mapAccountRow(row: RawAccountRow): AccountRow {
  const custom = row.customAvatar || "";
  const wa = row.waAvatar || "";
  return {
    id: row.id,
    label: row.label,
    ownerName: row.ownerName,
    avatarUrl: custom || wa,
    hasCustomAvatar: Boolean(custom),
    createdAt: row.createdAt
  };
}

export function listAccounts(): AccountRow[] {
  const rows = globalDb.prepare("SELECT id, label, owner_name AS ownerName, custom_avatar AS customAvatar, wa_avatar AS waAvatar, created_at AS createdAt FROM accounts ORDER BY created_at ASC").all() as RawAccountRow[];
  return rows.map(mapAccountRow);
}

export function getAccount(id: string): AccountRow | null {
  const row = globalDb.prepare("SELECT id, label, owner_name AS ownerName, custom_avatar AS customAvatar, wa_avatar AS waAvatar, created_at AS createdAt FROM accounts WHERE id = ?").get(id) as RawAccountRow | undefined;
  return row ? mapAccountRow(row) : null;
}

export function createAccount(label: string, ownerName = "Pemilik"): AccountRow {
  const cleanLabel = label.trim().slice(0, 40) || "Akun baru";
  const cleanOwner = ownerName.trim().slice(0, 40) || "Pemilik";
  const slug = cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "akun";
  let id = slug;
  if (getAccount(id)) {
    id = `${slug}-${crypto.randomBytes(2).toString("hex")}`;
  }
  const createdAt = Date.now();
  globalDb.prepare("INSERT INTO accounts (id, label, owner_name, created_at) VALUES (?, ?, ?, ?)").run(id, cleanLabel, cleanOwner, createdAt);
  getAccountDb(id);
  return { id, label: cleanLabel, ownerName: cleanOwner, avatarUrl: "", hasCustomAvatar: false, createdAt };
}

export function updateAccount(id: string, patch: { label?: string; ownerName?: string }): AccountRow {
  const existing = getAccount(id);
  if (!existing) throw new Error("akun tidak ditemukan");
  const label = patch.label !== undefined ? (patch.label.trim().slice(0, 40) || existing.label) : existing.label;
  const ownerName = patch.ownerName !== undefined ? (patch.ownerName.trim().slice(0, 40) || "Pemilik") : existing.ownerName;
  globalDb.prepare("UPDATE accounts SET label = ?, owner_name = ? WHERE id = ?").run(label, ownerName, id);
  return getAccount(id) as AccountRow;
}

export function setAccountAvatar(id: string, kind: "custom" | "wa", url: string): AccountRow {
  const existing = getAccount(id);
  if (!existing) throw new Error("akun tidak ditemukan");
  const col = kind === "custom" ? "custom_avatar" : "wa_avatar";
  globalDb.prepare(`UPDATE accounts SET ${col} = ? WHERE id = ?`).run(url, id);
  return getAccount(id) as AccountRow;
}

export function deleteAccount(id: string): void {
  if (id === "utama") throw new Error("akun utama tidak bisa dihapus");
  const existing = getAccount(id);
  if (!existing) throw new Error("akun tidak ditemukan");
  closeAccountDb(id);
  globalDb.prepare("DELETE FROM accounts WHERE id = ?").run(id);
  fs.rmSync(accountDir(id), { recursive: true, force: true });
}

export function getGlobalSetting(key: string): string | null {
  const row = globalDb.prepare("SELECT value FROM global_settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setGlobalSetting(key: string, value: string): void {
  globalDb.prepare("INSERT INTO global_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function deleteGlobalSetting(key: string): void {
  globalDb.prepare("DELETE FROM global_settings WHERE key = ?").run(key);
}
