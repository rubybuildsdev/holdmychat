import fs from "node:fs";
import path from "node:path";
import { accountDir, currentAccountId, listAccounts, runWithAccount } from "./accounts.js";
import {
  addLog,
  db,
  getPresets,
  getRubyStatus,
  getSettings,
  listContacts,
  listMemories,
  listProposals,
  listSimulatorExamples,
  saveSettings,
  setPresets,
  setRubyStatus,
  setSetting,
  getSetting
} from "./db.js";
import { broadcast } from "./events.js";

export type BackupData = {
  version: number;
  createdAt: number;
  settings: ReturnType<typeof getSettings>;
  rubyStatus: ReturnType<typeof getRubyStatus>;
  presets: string[];
  contacts: ReturnType<typeof listContacts>;
  memories: ReturnType<typeof listMemories>;
  proposals: ReturnType<typeof listProposals>;
  simulatorExamples: ReturnType<typeof listSimulatorExamples>;
};

export function createBackupData(): BackupData {
  return {
    version: 2,
    createdAt: Date.now(),
    settings: getSettings(),
    rubyStatus: getRubyStatus(),
    presets: getPresets(),
    contacts: listContacts(),
    memories: listMemories(),
    proposals: listProposals(),
    simulatorExamples: listSimulatorExamples()
  };
}

export function backupDir(): string {
  return path.join(accountDir(currentAccountId()), "backups");
}

export function listBackupFiles(): string[] {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort().reverse();
}

export function runBackup(reason = "manual"): string {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `backup-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify(createBackupData(), null, 2));
  const keep = Math.max(1, getSettings().backupKeep);
  for (const old of listBackupFiles().slice(keep)) {
    fs.rmSync(path.join(dir, old), { force: true });
  }
  setSetting("last_backup_at", String(Date.now()));
  addLog("info", `backup ${reason} dibuat`);
  broadcast("backup", backupSummary());
  return file;
}

export function backupSummary() {
  const last = getSetting("last_backup_at");
  return { lastAt: last ? Number(last) : null, files: listBackupFiles() };
}

export function restoreBackup(data: BackupData): void {
  if (!data || data.version !== 2 || !Array.isArray(data.contacts)) {
    throw new Error("format backup tidak dikenal");
  }
  const restore = db.transaction(() => {
    db.prepare("DELETE FROM memory_proposals").run();
    db.prepare("DELETE FROM memories").run();
    db.prepare("DELETE FROM simulator_examples").run();
    db.prepare("UPDATE chats SET contact_id = NULL").run();
    db.prepare("DELETE FROM contacts").run();
    const contactIds = new Map<number, number>();
    for (const contact of data.contacts) {
      const result = db.prepare(`
        INSERT INTO contacts (name, phone, pn_jid, lid_jid, level, inside_jokes, notes, mode, pause_until, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(contact.name, contact.phone, contact.pnJid, contact.lidJid, contact.level, contact.insideJokes, contact.notes, contact.mode, Date.now(), Date.now());
      contactIds.set(contact.id, Number(result.lastInsertRowid));
    }
    for (const memory of data.memories ?? []) {
      const contactId = contactIds.get(memory.contactId);
      if (!contactId) continue;
      db.prepare("INSERT INTO memories (contact_id, text, kind, source, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        contactId, memory.text, memory.kind, memory.source, memory.createdAt, memory.expiresAt
      );
    }
    for (const proposal of data.proposals ?? []) {
      const contactId = contactIds.get(proposal.contactId);
      if (!contactId) continue;
      db.prepare("INSERT INTO memory_proposals (contact_id, text, kind, source, created_at) VALUES (?, ?, ?, ?, ?)").run(
        contactId, proposal.text, proposal.kind, proposal.source, proposal.createdAt
      );
    }
    for (const example of data.simulatorExamples ?? []) {
      db.prepare(`
        INSERT INTO simulator_examples (name, contact_id, level, inside_jokes, status, message, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(example.name, example.contactId ? contactIds.get(example.contactId) ?? null : null, example.level, example.insideJokes, example.status, example.message, Date.now());
    }
  });
  restore();
  if (data.settings) saveSettings(data.settings);
  if (Array.isArray(data.presets)) setPresets(data.presets);
  if (data.rubyStatus) setRubyStatus(data.rubyStatus.status ?? "", null);
  addLog("info", "backup berhasil dipulihkan, sesi WhatsApp dan isi chat tidak ikut berubah");
}

let backupTimer: NodeJS.Timeout | null = null;

export function startBackupScheduler(): void {
  if (backupTimer) clearInterval(backupTimer);
  const check = () => {
    for (const account of listAccounts()) {
      runWithAccount(account.id, () => {
        const settings = getSettings();
        if (!settings.backupEnabled) return;
        const last = Number(getSetting("last_backup_at") ?? 0);
        const due = Date.now() - last >= settings.backupIntervalHours * 3_600_000;
        if (due) {
          try {
            runBackup("otomatis");
          } catch (error) {
            addLog("error", `backup otomatis gagal: ${error instanceof Error ? error.message : "error tidak dikenal"}`);
          }
        }
      });
    }
  };
  check();
  backupTimer = setInterval(check, 15 * 60_000);
}

export function stopBackupScheduler(): void {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
}
