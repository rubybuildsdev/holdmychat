import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { accountDir, createAccount, currentAccountId, deleteAccount, getAccount, runWithAccount, setAccountAvatar, updateAccount } from "./accounts.js";
import { backupSummary, createBackupData, restoreBackup, runBackup, type BackupData } from "./backup.js";
import { queueIncoming, sendAdminMessage, sendAdminReaction, sendReply, testSent } from "./bot.js";
import { config } from "./config.js";
import { classifyMessage, holdDraftText } from "./decision.js";
import {
  addLog,
  addMemory,
  addProposal,
  addSimulatorExample,
  addSticker,
  approveProposal,
  createContact,
  dashboardPinSet,
  deleteContact,
  deleteMemory,
  deleteSimulatorExample,
  deleteSticker,
  getContact,
  getPresets,
  getRubyStatus,
  getSettings,
  isBotEnabled,
  listChats,
  listContacts,
  listLogs,
  listMemories,
  listMessages,
  listProposals,
  listSimulatorExamples,
  listStickers,
  chatAction,
  deleteMessages,
  clearChat,
  markChatRead,
  normalizePhone,
  relevantMemories,
  rejectProposal,
  saveMessage,
  saveSettings,
  searchChatsAndMessages,
  setBotEnabled,
  setDashboardPin,
  setPresets,
  setRubyStatus,
  updateContact,
  updateMemory,
  usageSummary,
  verifyDashboardPin,
  type AppSettings,
  type ContactMode,
  type Level
} from "./db.js";
import { addEventClient, broadcast } from "./events.js";
import { generateReply } from "./gemini.js";
import { connectAccount, disconnectAccount, getConnection, getPresence, listAccountsWithStatus, resetAccountSession, resolveContactLid, subscribePresence } from "./whatsapp.js";

const publicDir = path.join(config.rootDir, "public");
const mimeTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac"
};
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;
const securityHeaders = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer"
};
const sessions = new Map<string, number>();
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const levels: Level[] = ["negative", "stranger", "kenalan", "akrab", "super"];
const modes: ContactMode[] = ["auto", "off", "block"];

function isInsideDir(baseDir: string, targetPath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

function clientIp(request: http.IncomingMessage): string {
  return request.socket.remoteAddress ?? "unknown";
}

function pruneSessions(now: number): void {
  for (const [token, expiresAt] of sessions.entries()) {
    if (now > expiresAt) sessions.delete(token);
  }
}

function sendJson(response: http.ServerResponse, status: number, data: unknown): void {
  response.writeHead(status, { ...securityHeaders, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(data));
}

async function readJson(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 5_000_000) throw new Error("data terlalu besar");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function sessionToken(request: http.IncomingMessage): string {
  const cookie = request.headers.cookie ?? "";
  const match = cookie.match(/holdmychat_session=([a-f0-9]+)/);
  return match?.[1] ?? "";
}

function authenticated(request: http.IncomingMessage): boolean {
  if (!dashboardPinSet()) return true;
  const token = sessionToken(request);
  if (!token) return false;
  const expiresAt = sessions.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function resolveAccountId(request: http.IncomingMessage, url: URL): string {
  const fromQuery = url.searchParams.get("account") ?? "";
  const fromHeader = typeof request.headers["x-account-id"] === "string" ? request.headers["x-account-id"] : "";
  const raw = fromQuery || fromHeader || "utama";
  return getAccount(raw)?.id ?? "utama";
}

function statePayload(request?: http.IncomingMessage) {
  return {
    accountId: currentAccountId(),
    accounts: listAccountsWithStatus(),
    connection: getConnection(),
    botEnabled: isBotEnabled(),
    rubyStatus: getRubyStatus(),
    presets: getPresets(),
    chats: listChats(),
    logs: listLogs(),
    settings: getSettings(),
    contacts: listContacts(),
    memories: listMemories(),
    proposals: listProposals(),
    usage: usageSummary(),
    simulatorExamples: listSimulatorExamples(),
    auth: { pinSet: dashboardPinSet(), authenticated: request ? authenticated(request) : true },
    backup: backupSummary()
  };
}

function broadcastState(): void {
  broadcast("state", statePayload());
}

function broadcastAccounts(): void {
  broadcast("accounts", listAccountsWithStatus(), null);
}

function asLevel(value: unknown, fallback: Level = "stranger"): Level {
  return levels.includes(value as Level) ? value as Level : fallback;
}

function asMode(value: unknown, fallback: ContactMode = "auto"): ContactMode {
  return modes.includes(value as ContactMode) ? value as ContactMode : fallback;
}

function contactInput(body: Record<string, unknown>) {
  return {
    name: typeof body.name === "string" ? body.name : "",
    phone: typeof body.phone === "string" ? body.phone : "",
    level: asLevel(body.level),
    insideJokes: typeof body.insideJokes === "string" ? body.insideJokes : "",
    notes: typeof body.notes === "string" ? body.notes : "",
    mode: asMode(body.mode)
  };
}

async function runSimulator(body: Record<string, unknown>) {
  const contactId = typeof body.contactId === "number" ? body.contactId : null;
  const contact = contactId ? getContact(contactId) : null;
  const message = typeof body.message === "string" ? body.message : "";
  const status = typeof body.status === "string" ? body.status : getRubyStatus().status;
  const insideJokes = typeof body.insideJokes === "string" ? body.insideJokes : contact?.insideJokes ?? "";
  const notes = typeof body.notes === "string" ? body.notes : contact?.notes ?? "";
  const selectedLevel = asLevel(body.level, contact?.level ?? "akrab");
  const owner = getAccount(currentAccountId())?.ownerName || "Pemilik";
  const compare = body.compare === true;
  const decision = classifyMessage(message);
  const targetLevels = compare ? levels : [selectedLevel];
  const results = [];
  for (const level of targetLevels) {
    if (decision.action === "ignore") {
      results.push({ level, category: decision.category, action: decision.action, reason: decision.reason, reply: "", model: "" });
    } else if (decision.action === "hold") {
      results.push({
        level,
        category: decision.category,
        action: "hold",
        reason: decision.reason,
        reply: holdDraftText(decision.category, level, owner),
        model: "draf penahan"
      });
    } else {
      const result = await generateReply({
        contact: { name: contact?.name ?? "kontak contoh", level, insideJokes, notes },
        level,
        insideJokes,
        notes,
        status,
        ownerName: owner,
        incoming: message,
        history: [],
        memories: contact ? relevantMemories(contact.id, message) : [],
        category: decision.category,
        sensitive: false
      });
      results.push({ level, category: decision.category, action: "reply", reason: decision.reason, reply: result.text, model: result.label });
    }
  }
  addLog("info", "simulator persona dijalankan tanpa mengirim WhatsApp");
  return { results };
}

export function startServer(): http.Server {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    const accountId = resolveAccountId(request, url);
    await runWithAccount(accountId, async () => {
      try {
        const method = request.method ?? "GET";

        if (method === "POST" && url.pathname === "/api/login") {
          const now = Date.now();
          const ip = clientIp(request);
          const attempt = loginAttempts.get(ip);
          if (attempt && now < attempt.resetAt && attempt.count >= LOGIN_MAX_ATTEMPTS) {
            sendJson(response, 429, { error: "terlalu banyak percobaan PIN, coba lagi 15 menit lagi" });
            return;
          }
          const body = await readJson(request);
          const pin = typeof body.pin === "string" ? body.pin : "";
          if (!verifyDashboardPin(pin)) {
            if (!attempt || now >= attempt.resetAt) {
              loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
            } else {
              attempt.count += 1;
            }
            sendJson(response, 401, { error: "PIN salah" });
            return;
          }
          loginAttempts.delete(ip);
          pruneSessions(now);
          const token = crypto.randomBytes(24).toString("hex");
          sessions.set(token, now + SESSION_TTL_MS);
          response.writeHead(200, {
            ...securityHeaders,
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "set-cookie": `holdmychat_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`
          });
          response.end(JSON.stringify({ ok: true }));
          return;
        }

        if (url.pathname.startsWith("/api/") && !authenticated(request)) {
          sendJson(response, 401, { error: "PIN dashboard dibutuhkan", auth: { pinSet: true, authenticated: false } });
          return;
        }

        if (method === "GET" && url.pathname === "/api/accounts") {
          sendJson(response, 200, { accounts: listAccountsWithStatus() });
          return;
        }
        if (method === "POST" && url.pathname === "/api/accounts") {
          const body = await readJson(request);
          const label = typeof body.label === "string" ? body.label : "";
          const ownerName = typeof body.ownerName === "string" ? body.ownerName : "Pemilik";
          const account = createAccount(label, ownerName);
          broadcastAccounts();
          sendJson(response, 200, { account, accounts: listAccountsWithStatus() });
          return;
        }
        const accountResetMatch = url.pathname.match(/^\/api\/accounts\/([a-zA-Z0-9_-]+)\/reset-session$/);
        if (accountResetMatch && method === "POST") {
          const targetId = accountResetMatch[1];
          await resetAccountSession(targetId);
          broadcastAccounts();
          sendJson(response, 200, { ok: true, accounts: listAccountsWithStatus() });
          return;
        }
        const accountAvatarMatch = url.pathname.match(/^\/api\/accounts\/([a-zA-Z0-9_-]+)\/avatar$/);
        if (accountAvatarMatch) {
          const targetId = accountAvatarMatch[1];
          if (!getAccount(targetId)) {
            sendJson(response, 404, { error: "akun tidak ditemukan" });
            return;
          }
          if (method === "POST") {
            const body = await readJson(request);
            const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : "";
            const match = dataUrl.match(/^data:(image\/(png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
            if (!match) {
              sendJson(response, 400, { error: "format foto tidak didukung" });
              return;
            }
            const ext = match[2] === "png" ? ".png" : match[2] === "webp" ? ".webp" : match[2] === "gif" ? ".gif" : ".jpg";
            const buffer = Buffer.from(match[3], "base64");
            if (buffer.length === 0 || buffer.length > 3_500_000) {
              sendJson(response, 400, { error: "ukuran foto terlalu besar" });
              return;
            }
            const mediaDir = path.join(accountDir(targetId), "media");
            fs.mkdirSync(mediaDir, { recursive: true });
            const filename = `avatar-custom${ext}`;
            fs.writeFileSync(path.join(mediaDir, filename), buffer);
            const account = setAccountAvatar(targetId, "custom", `/api/media/${targetId}/${filename}?v=${Date.now()}`);
            broadcastAccounts();
            sendJson(response, 200, { account, accounts: listAccountsWithStatus() });
            return;
          }
          if (method === "DELETE") {
            const account = setAccountAvatar(targetId, "custom", "");
            broadcastAccounts();
            sendJson(response, 200, { account, accounts: listAccountsWithStatus() });
            return;
          }
        }
        const accountMatch = url.pathname.match(/^\/api\/accounts\/([a-zA-Z0-9_-]+)$/);
        if (accountMatch) {
          const targetId = accountMatch[1];
          if (method === "PUT") {
            const body = await readJson(request);
            const account = updateAccount(targetId, {
              label: typeof body.label === "string" ? body.label : undefined,
              ownerName: typeof body.ownerName === "string" ? body.ownerName : undefined
            });
            broadcastAccounts();
            sendJson(response, 200, { account, accounts: listAccountsWithStatus() });
            return;
          }
          if (method === "DELETE") {
            await disconnectAccount(targetId);
            deleteAccount(targetId);
            broadcastAccounts();
            sendJson(response, 200, { ok: true, accounts: listAccountsWithStatus() });
            return;
          }
        }

        if (method === "POST" && url.pathname === "/api/connection/connect") {
          await connectAccount(currentAccountId());
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "POST" && url.pathname === "/api/connection/disconnect") {
          await disconnectAccount(currentAccountId());
          sendJson(response, 200, statePayload(request));
          return;
        }

        if (method === "GET" && url.pathname === "/api/state") {
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "GET" && url.pathname === "/api/messages") {
          const jid = url.searchParams.get("jid") ?? "";
          const rawLimit = Number(url.searchParams.get("limit"));
          const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 10000) : 200;
          sendJson(response, 200, { messages: jid ? listMessages(jid, limit) : [] });
          return;
        }
        if (method === "GET" && url.pathname === "/api/search") {
          const q = (url.searchParams.get("q") ?? "").trim();
          sendJson(response, 200, searchChatsAndMessages(q));
          return;
        }
        if (method === "POST" && url.pathname === "/api/presence/subscribe") {
          const body = await readJson(request);
          const jid = typeof body.jid === "string" ? body.jid : "";
          const altJid = typeof body.altJid === "string" ? body.altJid : null;
          const presence = jid ? await subscribePresence(currentAccountId(), jid, altJid) : getPresence(currentAccountId(), jid, altJid);
          sendJson(response, 200, { presence });
          return;
        }
        if (method === "GET" && url.pathname === "/api/events") {
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive"
          });
          response.write(`event: state\ndata: ${JSON.stringify(statePayload(request))}\n\n`);
          addEventClient(response, currentAccountId());
          const heartbeat = setInterval(() => response.write(": ping\n\n"), 25000);
          response.on("close", () => clearInterval(heartbeat));
          return;
        }
        if (method === "POST" && url.pathname === "/api/logout") {
          sessions.delete(sessionToken(request));
          response.writeHead(200, {
            ...securityHeaders,
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "set-cookie": "holdmychat_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
          });
          response.end(JSON.stringify({ ok: true }));
          return;
        }
        if (method === "POST" && url.pathname === "/api/pin") {
          const body = await readJson(request);
          const pin = typeof body.pin === "string" ? body.pin.trim() : "";
          if (pin && pin.length < 4) throw new Error("PIN minimal 4 karakter");
          setDashboardPin(pin);
          sessions.clear();
          broadcastState();
          if (pin) {
            const token = crypto.randomBytes(24).toString("hex");
            sessions.set(token, Date.now() + SESSION_TTL_MS);
            const payload = { ...statePayload(request), auth: { pinSet: true, authenticated: true } };
            response.writeHead(200, {
              ...securityHeaders,
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
              "set-cookie": `holdmychat_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`
            });
            response.end(JSON.stringify(payload));
            return;
          }
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "POST" && url.pathname === "/api/bot") {
          const body = await readJson(request);
          setBotEnabled(body.enabled === true);
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "POST" && url.pathname === "/api/status") {
          const body = await readJson(request);
          setRubyStatus(typeof body.status === "string" ? body.status : "", typeof body.minutes === "number" && body.minutes > 0 ? body.minutes : null);
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "POST" && url.pathname === "/api/presets") {
          const body = await readJson(request);
          setPresets(Array.isArray(body.presets) ? body.presets.filter((item): item is string => typeof item === "string") : []);
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "POST" && url.pathname === "/api/settings") {
          const body = await readJson(request);
          const settings = (body.settings ?? body) as Partial<AppSettings>;
          saveSettings(settings);
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "POST" && url.pathname === "/api/read") {
          const body = await readJson(request);
          if (typeof body.jid === "string") markChatRead(body.jid);
          sendJson(response, 200, { ok: true });
          return;
        }
        if (method === "POST" && url.pathname === "/api/messages/delete") {
          const body = await readJson(request);
          const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((id) => Number.isFinite(id)) : [];
          deleteMessages(ids);
          broadcastState();
          sendJson(response, 200, { ok: true, state: statePayload(request) });
          return;
        }
        if (method === "POST" && url.pathname === "/api/chats/action") {
          const body = await readJson(request);
          if (typeof body.jid !== "string" || !body.jid || typeof body.action !== "string") throw new Error("chat tidak ditemukan");
          chatAction(body.jid, body.action);
          broadcastState();
          sendJson(response, 200, { ok: true, state: statePayload(request) });
          return;
        }
        if (method === "POST" && url.pathname === "/api/chats/clear") {
          const body = await readJson(request);
          if (typeof body.jid !== "string" || !body.jid) throw new Error("chat tidak ditemukan");
          clearChat(body.jid);
          broadcastState();
          sendJson(response, 200, { ok: true, state: statePayload(request) });
          return;
        }
        if (method === "POST" && url.pathname === "/api/chats/send") {
          const body = await readJson(request);
          const jid = typeof body.jid === "string" ? body.jid : "";
          const text = typeof body.text === "string" ? body.text.trim() : "";
          const quotedWaId = typeof body.quotedWaId === "string" && body.quotedWaId ? body.quotedWaId : null;
          if (!jid || !text) throw new Error("chat atau pesan tidak valid");
          const chat = listChats().find((item) => item.jid === jid);
          await sendAdminMessage(jid, text, chat?.name ?? "", quotedWaId);
          broadcastState();
          sendJson(response, 200, { ok: true, state: statePayload(request) });
          return;
        }
        if (method === "POST" && url.pathname === "/api/messages/react") {
          const body = await readJson(request);
          const jid = typeof body.jid === "string" ? body.jid : "";
          const waId = typeof body.waId === "string" ? body.waId : "";
          const emoji = typeof body.emoji === "string" ? body.emoji : "";
          if (!jid || !waId) throw new Error("pesan tidak valid");
          const message = await sendAdminReaction(jid, waId, emoji);
          sendJson(response, 200, { ok: true, message });
          return;
        }
        const stickerMatch = method === "GET" ? url.pathname.match(/^\/api\/stickers\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9._-]+)$/) : null;
        if (stickerMatch) {
          const targetAccount = getAccount(stickerMatch[1])?.id ?? "utama";
          const stickerDir = path.join(accountDir(targetAccount), "stickers");
          const filePath = path.join(stickerDir, path.basename(stickerMatch[2]));
          if (isInsideDir(stickerDir, filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            response.writeHead(200, {
              ...securityHeaders,
              "content-type": "image/webp",
              "cache-control": "private, max-age=86400"
            });
            fs.createReadStream(filePath).pipe(response);
            return;
          }
          sendJson(response, 404, { error: "stiker tidak ditemukan" });
          return;
        }
        if (method === "GET" && url.pathname === "/api/stickers") {
          sendJson(response, 200, { stickers: listStickers() });
          return;
        }
        if (method === "POST" && url.pathname === "/api/stickers") {
          const body = await readJson(request);
          const tag = typeof body.tag === "string" ? body.tag.trim().slice(0, 60) : "";
          if (!tag) throw new Error("label atau tag stiker wajib diisi");
          const accountId = currentAccountId();
          const stickerDir = path.join(accountDir(accountId), "stickers");
          fs.mkdirSync(stickerDir, { recursive: true });
          const filename = `stk-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.webp`;
          const destPath = path.join(stickerDir, filename);
          if (typeof body.dataUrl === "string" && body.dataUrl.startsWith("data:image/webp;base64,")) {
            const buffer = Buffer.from(body.dataUrl.slice("data:image/webp;base64,".length), "base64");
            if (buffer.length === 0 || buffer.length > 600_000) throw new Error("ukuran stiker maksimal 600KB");
            fs.writeFileSync(destPath, buffer);
          } else if (typeof body.mediaUrl === "string") {
            const match = body.mediaUrl.match(/^\/api\/media\/(?:([a-zA-Z0-9_-]+)\/)?([a-zA-Z0-9._-]+)$/);
            if (!match) throw new Error("sumber stiker tidak valid");
            const srcAccount = match[1] ? (getAccount(match[1])?.id ?? "utama") : accountId;
            const mediaDir = path.join(accountDir(srcAccount), "media");
            const srcPath = path.join(mediaDir, path.basename(match[2]));
            if (!isInsideDir(mediaDir, srcPath) || !fs.existsSync(srcPath)) throw new Error("file stiker tidak ditemukan");
            if (path.extname(srcPath).toLowerCase() !== ".webp") throw new Error("stiker harus format .webp");
            fs.copyFileSync(srcPath, destPath);
          } else {
            throw new Error("file stiker harus format .webp");
          }
          const sticker = addSticker(filename, tag);
          sendJson(response, 200, { ok: true, sticker, stickers: listStickers() });
          return;
        }
        if (method === "POST" && url.pathname === "/api/stickers/delete") {
          const body = await readJson(request);
          const id = Number(body.id);
          if (!Number.isFinite(id)) throw new Error("id stiker tidak valid");
          const removed = deleteSticker(id);
          if (removed) {
            const filePath = path.join(accountDir(currentAccountId()), "stickers", path.basename(removed.filename));
            try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
          }
          sendJson(response, 200, { ok: true, stickers: listStickers() });
          return;
        }
        const mediaMatch = method === "GET" ? url.pathname.match(/^\/api\/media\/(?:([a-zA-Z0-9_-]+)\/)?([a-zA-Z0-9._-]+)$/) : null;
        if (mediaMatch) {
          const targetAccount = mediaMatch[1] ? (getAccount(mediaMatch[1])?.id ?? "utama") : currentAccountId();
          const mediaDir = path.join(accountDir(targetAccount), "media");
          const filePath = path.join(mediaDir, path.basename(mediaMatch[2]));
          if (isInsideDir(mediaDir, filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            response.writeHead(200, {
              ...securityHeaders,
              "content-type": mimeTypes[path.extname(filePath).toLowerCase()] ?? "application/octet-stream",
              "cache-control": "private, max-age=86400"
            });
            fs.createReadStream(filePath).pipe(response);
            return;
          }
          sendJson(response, 404, { error: "gambar tidak ditemukan" });
          return;
        }
        if (method === "POST" && url.pathname === "/api/contacts") {
          const body = await readJson(request);
          let contact = createContact(contactInput(body));
          contact = await resolveContactLid(contact);
          addLog("info", `kontak ${contact.name} ditambahkan`);
          broadcastState();
          sendJson(response, 200, { contact, state: statePayload(request) });
          return;
        }

        const contactMatch = url.pathname.match(/^\/api\/contacts\/(\d+)(\/resolve|\/unpause)?$/);
        if (contactMatch) {
          const id = Number(contactMatch[1]);
          if (method === "POST" && contactMatch[2] === "/resolve") {
            const contact = getContact(id);
            if (!contact) throw new Error("kontak tidak ditemukan");
            const resolved = await resolveContactLid(contact);
            broadcastState();
            sendJson(response, 200, { contact: resolved, state: statePayload(request) });
            return;
          }
          if (method === "PUT") {
            const body = await readJson(request);
            const contact = updateContact(id, contactInput(body));
            broadcastState();
            sendJson(response, 200, { contact, state: statePayload(request) });
            return;
          }
          if (method === "DELETE") {
            deleteContact(id);
            broadcastState();
            sendJson(response, 200, { ok: true, state: statePayload(request) });
            return;
          }
        }


        if (method === "POST" && url.pathname === "/api/memories") {
          const body = await readJson(request);
          const contactId = Number(body.contactId);
          if (!getContact(contactId)) throw new Error("kontak tidak ditemukan");
          addMemory(contactId, String(body.text ?? ""), String(body.kind ?? "sepele"), "dashboard", typeof body.expiresDays === "number" ? body.expiresDays : 365);
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        const memoryMatch = url.pathname.match(/^\/api\/memories\/(\d+)$/);
        if (memoryMatch && method === "PUT") {
          const body = await readJson(request);
          updateMemory(Number(memoryMatch[1]), String(body.text ?? ""));
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (memoryMatch && method === "DELETE") {
          deleteMemory(Number(memoryMatch[1]));
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        const proposalMatch = url.pathname.match(/^\/api\/proposals\/(\d+)\/(approve|reject)$/);
        if (method === "POST" && proposalMatch) {
          if (proposalMatch[2] === "approve") approveProposal(Number(proposalMatch[1]));
          else rejectProposal(Number(proposalMatch[1]));
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }

        if (method === "POST" && url.pathname === "/api/simulator") {
          const body = await readJson(request);
          sendJson(response, 200, await runSimulator(body));
          return;
        }
        if (method === "POST" && url.pathname === "/api/simulator/examples") {
          const body = await readJson(request);
          const example = addSimulatorExample({
            name: String(body.name ?? "contoh tes"),
            contactId: typeof body.contactId === "number" ? body.contactId : null,
            level: asLevel(body.level, "akrab"),
            insideJokes: String(body.insideJokes ?? ""),
            status: String(body.status ?? ""),
            message: String(body.message ?? "")
          });
          broadcastState();
          sendJson(response, 200, { example, state: statePayload(request) });
          return;
        }
        const exampleMatch = url.pathname.match(/^\/api\/simulator\/examples\/(\d+)$/);
        if (method === "DELETE" && exampleMatch) {
          deleteSimulatorExample(Number(exampleMatch[1]));
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }

        if (method === "GET" && url.pathname === "/api/backup/download") {
          const data = JSON.stringify(createBackupData(), null, 2);
          response.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename=holdmychat-${currentAccountId()}-backup.json`
          });
          response.end(data);
          return;
        }
        if (method === "POST" && url.pathname === "/api/backup/run") {
          runBackup("manual");
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }
        if (method === "POST" && url.pathname === "/api/backup/restore") {
          const body = await readJson(request);
          restoreBackup((body.backup ?? body) as BackupData);
          broadcastState();
          sendJson(response, 200, statePayload(request));
          return;
        }

        if (method === "GET" && url.pathname === "/api/test-sent") {
          if (!config.allowTestMessages) {
            sendJson(response, 404, { error: "tidak ditemukan" });
            return;
          }
          sendJson(response, 200, { sent: testSent });
          return;
        }
        if (method === "POST" && url.pathname === "/api/test-message") {
          if (!config.allowTestMessages) {
            sendJson(response, 404, { error: "tidak ditemukan" });
            return;
          }
          const body = await readJson(request);
          if (body.group === true) {
            addLog("info", "pesan grup diabaikan");
            sendJson(response, 200, { ok: true, ignored: true });
            return;
          }
          const name = typeof body.name === "string" && body.name ? body.name : "Nomor kedua";
          const text = typeof body.text === "string" && body.text ? body.text : "halo, tes";
          const phone = normalizePhone(typeof body.phone === "string" ? body.phone : "6280000000000");
          const jid = typeof body.jid === "string" && body.jid ? body.jid : `${phone}@s.whatsapp.net`;
          const altJid = typeof body.altJid === "string" && body.altJid ? body.altJid : null;
          const waId = typeof body.waId === "string" && body.waId ? body.waId : `test-${Date.now()}-${Math.random()}`;
          const saved = saveMessage({
            waId,
            chatJid: jid,
            altJid,
            chatName: name,
            fromMe: false,
            senderName: name,
            text,
            createdAt: Date.now()
          });
          if (saved) queueIncoming({ jid, altJid, name, text, waId });
          sendJson(response, 200, { ok: true, duplicate: !saved });
          return;
        }

        if (method === "GET") {
          const requested = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
          const filePath = path.resolve(publicDir, requested);
          if (isInsideDir(publicDir, filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            response.writeHead(200, {
              ...securityHeaders,
              "content-type": mimeTypes[path.extname(filePath)] ?? "application/octet-stream",
              "cache-control": "no-cache"
            });
            fs.createReadStream(filePath).pipe(response);
            return;
          }
        }

        sendJson(response, 404, { error: "tidak ditemukan" });
      } catch (error) {
        sendJson(response, 500, { error: error instanceof Error ? error.message : "error tidak dikenal" });
      }
    });
  });

  server.listen(config.port, config.host, () => {
    runWithAccount("utama", () => {
      addLog("info", `dashboard jalan di http://${config.host}:${config.port}`);
      if (config.host !== "127.0.0.1" && config.host !== "localhost" && !dashboardPinSet()) {
        addLog("error", "dashboard dibuka di jaringan tanpa PIN, segera pasang PIN dashboard");
      }
    });
    console.log(`dashboard: http://${config.host}:${config.port}`);
  });
  return server;
}
