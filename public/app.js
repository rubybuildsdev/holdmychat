const LEVELS = ["negative", "stranger", "kenalan", "akrab", "super"];
const LEVEL_LABELS = { negative: "negatif", stranger: "asing", kenalan: "kenalan", akrab: "akrab", super: "super akrab" };
const MODE_LABELS = { auto: "auto", draft: "auto", off: "diam", block: "blokir" };
const CONNECTION_LABELS = {
  disconnected: "belum tersambung",
  starting: "menyiapkan koneksi",
  qr: "menunggu pindai QR",
  connecting: "menghubungkan ke WhatsApp",
  open: "WhatsApp terhubung",
  closed: "koneksi putus, mencoba lagi",
  logged_out: "sesi keluar, perlu pindai ulang"
};
const DEFAULT_SETTINGS = {
  globalMode: "auto",
  replyScope: "everyone",
  replyAllowedContactIds: [],
  replyAllowedPhones: [],
  replyExcludedContactIds: [],
  replyExcludedPhones: [],
  replyDelayMinMs: 3000,
  replyDelayMaxMs: 9000,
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
  contextMessages: 20,
  limits: { friendDaily: 200, perContactDaily: 40, adminDaily: 100, totalDaily: 300 },
  models: [],
  quotaWarnPercents: [20, 5],
  lowQuotaMode: "normal",
  learningEnabled: true,
  backupEnabled: true,
  backupIntervalHours: 24,
  backupKeep: 7,
  theme: { preset: "whatsapp", mode: "light", accent: "", chatBg: "", design: "streak-wa" }
};

let S = {
  accountId: "utama",
  accounts: [],
  connection: { state: "disconnected", qrDataUrl: null },
  botEnabled: false,
  rubyStatus: { status: "", expiresAt: null },
  presets: [],
  chats: [],
  logs: [],
  settings: structuredClone(DEFAULT_SETTINGS),
  contacts: [],
  memories: [],
  proposals: [],
  usage: { models: [], today: { total: 0, friend: 0, admin: 0 } },
  simulatorExamples: [],
  auth: { pinSet: false, authenticated: true },
  backup: { lastAt: null, files: [] }
};

const ui = {
  accountId: localStorage.getItem("activeAccountId") || "utama",
  railCollapsed: localStorage.getItem("railCollapsed") === "1",
  activeJid: null,
  messages: [],
  tab: "kontrol",
  search: "",
  contactSearch: "",
  selectedContactId: null,
  contactView: "list",
  showArchived: false,
  selectMode: false,
  selectedMessages: new Set(),
  revealedViewOnce: new Set(),
  presenceByJid: new Map(),
  searchQuery: "",
  searchIndex: 0,
  globalSearch: { query: "", chats: [], messages: [], loading: false },
  simResults: [],
  simBusy: false
};
const dirtyGuards = new Set();
let toastTimer = null;
let stateTimer = null;
let eventSource = null;
let globalSearchTimer = null;
let globalSearchSeq = 0;

const el = (id) => document.getElementById(id);

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function fmtTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" }).format(date);
}

function fmtDateTime(value) {
  if (!value) return "belum pernah";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "belum pernah";
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}

function fmtChatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return fmtTime(value);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "kemarin";
  return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "2-digit", year: "2-digit" }).format(date);
}

function maskPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length <= 4) return "••" + digits;
  return "•••" + digits.slice(-4);
}

const AVATAR_COLORS = [["#d9fdd3", "#075e54"], ["#fde68a", "#92400e"], ["#bae6fd", "#075985"], ["#fbcfe8", "#9d174d"], ["#bbf7d0", "#166534"], ["#99f6e4", "#115e59"], ["#fed7aa", "#9a3412"], ["#ddd6fe", "#5b21b6"]];
function avatarStyle(name) {
  const text = String(name || "?");
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  const pair = AVATAR_COLORS[hash % AVATAR_COLORS.length];
  return `style="background:${pair[0]};color:${pair[1]}"`;
}

function chatDisplayName(chat) {
  const contact = contactForChat(chat);
  if (contact && contact.name) return contact.name;
  if (chat.name && !/^\d{7,}$/.test(String(chat.name).replace(/[\s+-]/g, ""))) return chat.name;
  return "Chat " + maskPhone(chat.jid);
}

function contactForChat(chat) {
  if (!chat) return null;
  if (chat.contactId) {
    const byId = S.contacts.find((item) => item.id === chat.contactId);
    if (byId) return byId;
  }
  return S.contacts.find((item) => item.pnJid === chat.jid || item.lidJid === chat.jid || item.pnJid === chat.altJid || item.lidJid === chat.altJid) || null;
}

function contactById(id) {
  return S.contacts.find((item) => String(item.id) === String(id)) || null;
}


function normalizePhoneJs(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.startsWith("0") ? "62" + digits.slice(1) : digits;
}

function findChatForContact(contact) {
  if (!contact) return null;
  const phone = normalizePhoneJs(contact.phone);
  return S.chats.find((chat) => {
    if (chat.contactId && String(chat.contactId) === String(contact.id)) return true;
    if (contact.pnJid && (chat.jid === contact.pnJid || chat.altJid === contact.pnJid)) return true;
    if (contact.lidJid && (chat.jid === contact.lidJid || chat.altJid === contact.lidJid)) return true;
    if (phone) {
      const jidDigits = chat.jid && chat.jid.endsWith("@s.whatsapp.net") ? normalizePhoneJs(chat.jid.split("@")[0]) : "";
      const altDigits = chat.altJid && chat.altJid.endsWith("@s.whatsapp.net") ? normalizePhoneJs(chat.altJid.split("@")[0]) : "";
      if (jidDigits === phone || altDigits === phone) return true;
    }
    return false;
  }) || null;
}

function targetJidForContact(contact) {
  if (!contact) return "";
  const chat = findChatForContact(contact);
  if (chat) return chat.jid;
  if (contact.pnJid) return contact.pnJid;
  if (contact.lidJid) return contact.lidJid;
  const phone = normalizePhoneJs(contact.phone);
  return phone ? phone + "@s.whatsapp.net" : "";
}

function isChatAllowedByScope(chat, contact) {
  const current = settings();
  if (current.replyScope === "everyone") return true;
  const phones = [
    contact ? contact.phone : "",
    chat && chat.jid && chat.jid.endsWith("@s.whatsapp.net") ? chat.jid.split("@")[0] : "",
    chat && chat.altJid && chat.altJid.endsWith("@s.whatsapp.net") ? chat.altJid.split("@")[0] : ""
  ].map(normalizePhoneJs).filter(Boolean);
  if (current.adminPhone && phones.includes(normalizePhoneJs(current.adminPhone))) return true;
  if (current.replyScope === "except") {
    if (contact && current.replyExcludedContactIds.includes(contact.id)) return false;
    return !phones.some((phone) => current.replyExcludedPhones.includes(phone));
  }
  if (contact && current.replyAllowedContactIds.includes(contact.id)) return true;
  return phones.some((phone) => current.replyAllowedPhones.includes(phone));
}

async function syncAllowedListWithMode(contactId, mode) {
  const current = settings();
  const contact = contactById(contactId);
  const phone = contact && contact.phone ? contact.phone : "";
  const inAllowed = current.replyAllowedContactIds.includes(contactId) || (Boolean(phone) && current.replyAllowedPhones.includes(phone));
  const inExcluded = current.replyExcludedContactIds.includes(contactId) || (Boolean(phone) && current.replyExcludedPhones.includes(phone));
  if ((mode === "off" || mode === "block") && inAllowed) {
    const next = {
      ...current,
      replyAllowedContactIds: current.replyAllowedContactIds.filter((item) => item !== contactId),
      replyAllowedPhones: phone ? current.replyAllowedPhones.filter((item) => item !== phone) : current.replyAllowedPhones
    };
    const data = await api("POST", "/api/settings", { settings: next });
    applyState(data, ["kontrolTop"]);
    return "removed_allowed";
  }
  if (mode === "auto" && current.replyScope === "selected" && !inAllowed) {
    const next = {
      ...current,
      replyAllowedContactIds: [...current.replyAllowedContactIds, contactId]
    };
    const data = await api("POST", "/api/settings", { settings: next });
    applyState(data, ["kontrolTop"]);
    return "added_allowed";
  }
  if ((mode === "off" || mode === "block") && current.replyScope === "except" && !inExcluded) {
    const next = {
      ...current,
      replyExcludedContactIds: [...current.replyExcludedContactIds, contactId]
    };
    const data = await api("POST", "/api/settings", { settings: next });
    applyState(data, ["kontrolTop"]);
    return "added_excluded";
  }
  if (mode === "auto" && current.replyScope === "except" && inExcluded) {
    const next = {
      ...current,
      replyExcludedContactIds: current.replyExcludedContactIds.filter((item) => item !== contactId),
      replyExcludedPhones: phone ? current.replyExcludedPhones.filter((item) => item !== phone) : current.replyExcludedPhones
    };
    const data = await api("POST", "/api/settings", { settings: next });
    applyState(data, ["kontrolTop"]);
    return "removed_excluded";
  }
  return "";
}

function modeChangeToast(name, nextMode, syncResult) {
  if (syncResult === "removed_excluded") return name + " dikeluarkan dari pengecualian, mode balas jadi auto";
  if (syncResult === "added_excluded") return name + " masuk pengecualian, mode balas jadi diam";
  if (syncResult === "added_allowed") return name + " masuk daftar terpilih, mode balas jadi auto";
  if (syncResult === "removed_allowed") return name + " dihapus dari daftar terpilih, mode balas jadi diam";
  return "mode balas " + name + " jadi " + MODE_LABELS[nextMode];
}

function botModeDetail() {
  const current = settings();
  if (current.globalMode === "off") return "mode global diam";
  const allowedCount = current.replyAllowedContactIds.length + current.replyAllowedPhones.length;
  const excludedCount = current.replyExcludedContactIds.length + current.replyExcludedPhones.length;
  if (current.replyScope === "selected") return "hanya terpilih (" + allowedCount + ")";
  if (current.replyScope === "except") return excludedCount > 0 ? "semua kecuali " + excludedCount : "semua orang (mode kecuali)";
  return "semua orang";
}

function botToggleToast(enabled) {
  return enabled ? "bot nyala · " + botModeDetail() : "bot mati · chat tetap masuk";
}

async function ensureContactAutoMode(contact) {
  if (!contact || (contact.mode !== "off" && contact.mode !== "draft")) return;
  const data = await api("PUT", "/api/contacts/" + encodeURIComponent(contact.id), {
    name: contact.name,
    phone: contact.phone || "",
    level: contact.level,
    insideJokes: contact.insideJokes || "",
    notes: contact.notes || "",
    mode: "auto"
  });
  applyState(data, ["kontakDetail"]);
}

function toast(message) {
  const box = el("toast");
  box.textContent = message;
  box.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add("hidden"), 3200);
}

async function api(method, url, body) {
  const options = { method, headers: { "x-account-id": ui.accountId || "utama" } };
  if (body !== undefined) {
    options.headers["content-type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    const message = data && data.error ? data.error : "permintaan gagal";
    const failure = new Error(message);
    failure.status = response.status;
    throw failure;
  }
  return data;
}

function settings() {
  const merged = { ...structuredClone(DEFAULT_SETTINGS), ...(S.settings || {}) };
  merged.limits = { ...DEFAULT_SETTINGS.limits, ...((S.settings && S.settings.limits) || {}) };
  const savedTheme = (S.settings && S.settings.theme) || {};
  merged.theme = savedTheme.design === "streak-wa" ? { ...DEFAULT_SETTINGS.theme, ...savedTheme } : { ...DEFAULT_SETTINGS.theme };
  if (!Array.isArray(merged.models)) merged.models = [];
  if (!Array.isArray(merged.quotaWarnPercents) || !merged.quotaWarnPercents.length) merged.quotaWarnPercents = [20, 5];
  merged.replyScope = merged.replyScope === "selected" ? "selected" : merged.replyScope === "except" ? "except" : "everyone";
  if (!Array.isArray(merged.replyAllowedContactIds)) merged.replyAllowedContactIds = [];
  if (!Array.isArray(merged.replyAllowedPhones)) merged.replyAllowedPhones = [];
  if (!Array.isArray(merged.replyExcludedContactIds)) merged.replyExcludedContactIds = [];
  if (!Array.isArray(merged.replyExcludedPhones)) merged.replyExcludedPhones = [];
  return merged;
}

const THEME_PRESET_LABELS = { whatsapp: "WhatsApp", midnight: "Midnight", sakura: "Sakura", ocean: "Ocean" };

function normalizeThemePreset(preset) {
  const raw = String(preset || "").trim().toLowerCase();
  if (raw === "midnight" || raw === "sakura" || raw === "ocean" || raw === "whatsapp") return raw;
  return "whatsapp";
}

function applyTheme(theme) {
  const safe = { ...DEFAULT_SETTINGS.theme, ...(theme || {}) };
  document.body.dataset.preset = normalizeThemePreset(safe.preset);
  document.body.dataset.mode = safe.mode === "dark" ? "dark" : "light";
  if (/^#[0-9a-f]{6}$/i.test(safe.accent || "")) {
    document.body.style.setProperty("--accent", safe.accent);
    document.body.style.setProperty("--accent-dark", `color-mix(in srgb, ${safe.accent} 82%, black)`);
  } else {
    document.body.style.removeProperty("--accent");
    document.body.style.removeProperty("--accent-dark");
  }
  if (/^#[0-9a-f]{6}$/i.test(safe.chatBg || "")) {
    document.body.style.setProperty("--chat-bg", safe.chatBg);
  } else {
    document.body.style.removeProperty("--chat-bg");
  }
}

function syncThemeControlsFromComputed() {
  const computed = getComputedStyle(document.body);
  const accent = computed.getPropertyValue("--accent").trim();
  const chatBg = computed.getPropertyValue("--chat-bg").trim();
  const accentInput = el("setThemeAccent");
  const chatBgInput = el("setThemeChatBg");
  const accentHex = el("setThemeAccentHex");
  const chatBgHex = el("setThemeChatBgHex");
  if (accentInput && /^#[0-9a-f]{6}$/i.test(accent)) {
    accentInput.value = accent;
    if (accentHex) accentHex.textContent = accent.toUpperCase();
  }
  if (chatBgInput && /^#[0-9a-f]{6}$/i.test(chatBg)) {
    chatBgInput.value = chatBg;
    if (chatBgHex) chatBgHex.textContent = chatBg.toUpperCase();
  }
}

async function saveThemePatch(nextTheme) {
  const normalized = {
    preset: normalizeThemePreset(nextTheme.preset),
    mode: nextTheme.mode === "dark" ? "dark" : "light",
    accent: /^#[0-9a-f]{6}$/i.test(nextTheme.accent || "") ? nextTheme.accent : "",
    chatBg: /^#[0-9a-f]{6}$/i.test(nextTheme.chatBg || "") ? nextTheme.chatBg : "",
    design: "streak-wa"
  };
  applyTheme(normalized);
  const preview = el("themeFoldPreview");
  if (preview) {
    preview.textContent = `${THEME_PRESET_LABELS[normalized.preset] || "WhatsApp"} · ${normalized.mode === "dark" ? "gelap" : "terang"}`;
  }
  if (S.settings) S.settings = { ...S.settings, theme: normalized };
  await api("POST", "/api/settings", { settings: { ...settings(), theme: normalized } });
  toast("tema disimpan");
}

function focusInside(id) {
  const box = el(id);
  if (!box || !document.activeElement) return false;
  return box.contains(document.activeElement) && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
}

function guardBlocked(id, force) {
  if (force && force.includes(id)) {
    dirtyGuards.delete(id);
    return false;
  }
  return dirtyGuards.has(id) || focusInside(id);
}

function ensureSkeleton(paneId, html) {
  const pane = el(paneId);
  if (!pane.dataset.ready) {
    pane.innerHTML = html;
    pane.dataset.ready = "1";
  }
}

function applyState(next, force) {
  if (!next || typeof next !== "object") return;
  const incoming = next.state && typeof next.state === "object" ? next.state : next;
  S = { ...S, ...incoming };
  if (incoming.accountId) {
    ui.accountId = incoming.accountId;
    localStorage.setItem("activeAccountId", ui.accountId);
  }
  if (!Array.isArray(S.accounts)) S.accounts = [];
  if (!Array.isArray(S.chats)) S.chats = [];
  if (!Array.isArray(S.contacts)) S.contacts = [];
  if (!Array.isArray(S.memories)) S.memories = [];
  if (!Array.isArray(S.proposals)) S.proposals = [];
  if (!Array.isArray(S.logs)) S.logs = [];
  if (!Array.isArray(S.presets)) S.presets = [];
  if (!Array.isArray(S.simulatorExamples)) S.simulatorExamples = [];
  if (!S.usage || typeof S.usage !== "object") S.usage = { models: [], today: { total: 0, friend: 0, admin: 0 } };
  if (!S.auth || typeof S.auth !== "object") S.auth = { pinSet: false, authenticated: true };
  if (!S.backup || typeof S.backup !== "object") S.backup = { lastAt: null, files: [] };
  if (!S.connection || typeof S.connection !== "object") S.connection = { state: "disconnected", qrDataUrl: null };
  if (!S.rubyStatus || typeof S.rubyStatus !== "object") S.rubyStatus = { status: "", expiresAt: null };
  if (ui.selectedContactId && !contactById(ui.selectedContactId)) ui.selectedContactId = null;
  if (!ui.selectedContactId && S.contacts.length) ui.selectedContactId = S.contacts[0].id;
  if (!ui.activeJid && S.chats.length && window.innerWidth > 760) {
    ui.activeJid = S.chats[0].jid;
    void loadMessages(ui.activeJid);
  }
  renderAll(force || []);
}

async function loadState(force) {
  try {
    const data = await api("GET", "/api/state");
    applyState(data, force || []);
  } catch (error) {
    if (error.status === 401) {
      S.auth = { pinSet: true, authenticated: false };
      renderAuth();
    }
  }
}

function scheduleLoadState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => void loadState([]), 350);
}

function formatLastSeen(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const time = fmtTime(ts);
  if (d.toDateString() === now.toDateString()) return "terakhir dilihat hari ini " + time;
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return "terakhir dilihat kemarin " + time;
  return "terakhir dilihat " + d.toLocaleDateString("id-ID", { day: "numeric", month: "short" }) + " " + time;
}

function presenceKeysFor(chat, contact) {
  const phone = contact && contact.phone ? normalizePhoneJs(contact.phone) : "";
  return [chat && chat.jid, chat && chat.altJid, contact && contact.pnJid, contact && contact.lidJid, phone ? phone + "@s.whatsapp.net" : ""].filter(Boolean);
}

function presenceForChat(chat, contact) {
  for (const key of presenceKeysFor(chat, contact)) {
    const found = ui.presenceByJid.get(key);
    if (found) return found;
  }
  return null;
}

let presenceCheckTimer = null;
const presenceCheckedEmpty = new Set();

function pingActivePresence(jid) {
  if (!jid || S.connection.state !== "open") return;
  const chat = S.chats.find((item) => item.jid === jid);
  const contact = chat ? contactForChat(chat) : S.contacts.find((item) => targetJidForContact(item) === jid) || null;
  const phone = contact && contact.phone ? normalizePhoneJs(contact.phone) : "";
  const altJid = (chat && chat.altJid) || (contact && contact.pnJid && contact.pnJid !== jid ? contact.pnJid : null) || (phone ? phone + "@s.whatsapp.net" : null);
  ui.presenceCheckingJid = jid;
  presenceCheckedEmpty.delete(jid);
  renderConversationHead();
  if (presenceCheckTimer) clearTimeout(presenceCheckTimer);
  presenceCheckTimer = setTimeout(() => {
    presenceCheckTimer = null;
    if (ui.presenceCheckingJid === jid) {
      ui.presenceCheckingJid = null;
      presenceCheckedEmpty.add(jid);
      renderConversationHead();
    }
  }, 4000);
  api("POST", "/api/presence/subscribe", { jid, altJid }).then((data) => {
    if (data && data.presence) {
      const list = Array.isArray(data.presence.jids) && data.presence.jids.length ? data.presence.jids : [data.presence.jid];
      list.filter(Boolean).forEach((key) => ui.presenceByJid.set(key, data.presence));
      if (ui.activeJid === jid) renderConversationHead();
    }
  }).catch(() => {
    if (ui.presenceCheckingJid === jid) {
      ui.presenceCheckingJid = null;
      renderConversationHead();
    }
  });
}

function renderTickHtml(status) {
  const n = Number(status || 0);
  if (n >= 4) return `<span class="tick read" title="dibaca">&#10003;&#10003;</span>`;
  if (n === 3) return `<span class="tick delivered" title="diterima">&#10003;&#10003;</span>`;
  return `<span class="tick sent" title="terkirim">&#10003;</span>`;
}

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

function renderReplyPreview() {
  const bar = el("replyPreview");
  if (!bar) return;
  const target = ui.replyTarget;
  if (!target || target.chatJid !== ui.activeJid) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  const label = target.fromMe ? (target.senderName || "kamu") : (target.senderName || (chat ? chatDisplayName(chat) : "kontak"));
  bar.classList.remove("hidden");
  bar.innerHTML = `<div class="reply-preview-text"><strong>membalas ${esc(label)}</strong><span>${esc(target.text || "")}</span></div><button type="button" class="ghost icon-btn" data-reply-cancel="1" aria-label="Batal balas">&#10005;</button>`;
}

function setReplyTarget(message) {
  ui.replyTarget = message || null;
  renderReplyPreview();
  if (message && el("chatComposerInput")) el("chatComposerInput").focus();
}

function renderReactionsHtml(message) {
  const map = message && message.reactions && typeof message.reactions === "object" ? message.reactions : {};
  const entries = Object.entries(map).filter(([, emoji]) => Boolean(emoji));
  if (!entries.length) return "";
  const counts = new Map();
  const mineSet = new Set();
  for (const [reactor, emoji] of entries) {
    counts.set(emoji, (counts.get(emoji) || 0) + 1);
    if (reactor === "me") mineSet.add(emoji);
  }
  return `<div class="bubble-reactions">${[...counts.entries()].map(([emoji, count]) => `<button type="button" class="react-chip ${mineSet.has(emoji) ? "mine" : ""}" data-react-toggle="${esc(emoji)}" data-wa-id="${esc(message.waId)}">${esc(emoji)}${count > 1 ? ` <span>${count}</span>` : ""}</button>`).join("")}</div>`;
}

async function sendReactionFor(waId, emoji) {
  if (!ui.activeJid || !waId) return;
  const target = ui.messages.find((item) => item.waId === waId);
  const prev = target && target.reactions ? { ...target.reactions } : {};
  const currentMine = target && target.reactions ? target.reactions.me || "" : "";
  const nextEmoji = emoji && emoji === currentMine ? "" : emoji;
  if (target) {
    const nextMap = { ...(target.reactions || {}) };
    if (nextEmoji) nextMap.me = nextEmoji;
    else delete nextMap.me;
    target.reactions = nextMap;
    ui.reactPickerWaId = null;
    renderMessages(true);
  }
  try {
    await api("POST", "/api/messages/react", { jid: ui.activeJid, waId, emoji: nextEmoji });
  } catch (error) {
    if (target) {
      target.reactions = prev;
      renderMessages(true);
    }
    toast(error.message || "gagal kirim reaksi");
  }
}

async function loadMessages(jid, limit = 200) {
  if (!jid) {
    ui.messages = [];
    ui.replyTarget = null;
    ui.reactPickerWaId = null;
    renderReplyPreview();
    renderMessages();
    return;
  }
  if (ui.replyTarget && ui.replyTarget.chatJid !== jid) {
    ui.replyTarget = null;
    renderReplyPreview();
  }
  ui.reactPickerWaId = null;
  try {
    const queryLimit = limit > 200 ? "&limit=" + encodeURIComponent(String(limit)) : "";
    const data = await api("GET", "/api/messages?jid=" + encodeURIComponent(jid) + queryLimit);
    if (ui.activeJid !== jid) return;
    ui.messages = Array.isArray(data.messages) ? data.messages : [];
    renderMessages();
  } catch (error) {
    if (error && error.status === 401) {
      S.auth = { pinSet: true, authenticated: false };
      renderAuth();
      return;
    }
    toast(error && error.message ? error.message : "gagal memuat pesan");
  }
}

function renderAll(force) {
  applyTheme(settings().theme);
  renderAuth();
  renderAccounts();
  renderConnection();
  renderChats();
  const statusModal = el("statusModal");
  if (statusModal && !statusModal.classList.contains("hidden") && !focusInside("statusModalBody")) {
    renderStatusModal();
  }
  renderConversationHead();
  renderKontrol(force);
  renderKontak(force);
  renderSimulasi(force);
  renderLanjutan(force);
  renderTabBadges();
}

function resizeAvatarDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("gagal baca file foto"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("file bukan gambar valid"));
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.88));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function accountAvatarHtml(acc, sizeClass = "") {
  const initial = ((acc.label || acc.ownerName || "A").trim().slice(0, 1) || "A").toUpperCase();
  const inner = acc.avatarUrl
    ? `<img class="account-avatar-img" src="${esc(acc.avatarUrl)}" alt="${esc(acc.label || "")}">`
    : `<span class="account-avatar-fallback" ${avatarStyle(acc.label || acc.ownerName || "A")}>${esc(initial)}</span>`;
  return `<span class="account-avatar-wrap ${sizeClass}">${inner}<span class="account-dot ${esc(acc.connectionState || "disconnected")}"></span></span>`;
}

function renderAccounts() {
  const box = el("accountSwitcher");
  if (!box) return;
  const accounts = S.accounts.length ? S.accounts : [{ id: "utama", label: "Utama", ownerName: "Pemilik", avatarUrl: "", hasCustomAvatar: false, connectionState: S.connection.state }];
  const active = accounts.find((item) => item.id === ui.accountId) || accounts[0];
  const owner = (active && active.ownerName) || "Pemilik";
  const titleEl = el("brandTitle");
  if (titleEl) titleEl.textContent = "HoldMyChat";
  box.innerHTML = accounts.map((acc) => `
    <button type="button" class="account-pill ${acc.id === ui.accountId ? "active" : ""}" data-action="account-switch" data-id="${esc(acc.id)}">
      ${accountAvatarHtml(acc)}
      <span class="account-pill-label">${esc(acc.label)}</span>
    </button>`).join("") + `<button type="button" class="account-pill add-pill" data-action="account-modal-open">+ akun</button>`;
  const modal = el("accountModal");
  if (modal && !modal.classList.contains("hidden") && !focusInside("accountModalList")) {
    renderAccountModal();
  }
}

function renderAccountModal() {
  const list = el("accountModalList");
  if (!list) return;
  const accounts = S.accounts.length ? S.accounts : [{ id: "utama", label: "Utama", ownerName: "Pemilik", avatarUrl: "", hasCustomAvatar: false, connectionState: S.connection.state }];
  list.innerHTML = accounts.map((acc) => `
    <div class="account-modal-row">
      <div class="account-modal-top">
        <div class="account-modal-id">
          ${accountAvatarHtml(acc, "lg")}
          <strong>${esc(acc.label)}</strong>
        </div>
        <span class="account-modal-status"><span class="account-dot ${esc(acc.connectionState || "disconnected")}"></span>${esc(CONNECTION_LABELS[acc.connectionState] || "belum tersambung")}</span>
      </div>
      <div class="account-modal-avatar-bar">
        <label class="file-label small-file">ganti foto<input type="file" accept="image/*" data-acc-avatar-file="${esc(acc.id)}"></label>
        ${acc.hasCustomAvatar ? `<button type="button" class="ghost small" data-action="account-avatar-reset" data-id="${esc(acc.id)}">reset ke PP WA</button>` : `<span class="hint">${acc.avatarUrl ? "pakai PP WhatsApp otomatis" : "otomatis ambil PP saat tersambung"}</span>`}
      </div>
      <div class="account-modal-inputs">
        <input type="text" data-acc-label="${esc(acc.id)}" value="${esc(acc.label)}" placeholder="nama akun" maxlength="40">
        <input type="text" data-acc-owner="${esc(acc.id)}" value="${esc(acc.ownerName || "Pemilik")}" placeholder="nama pemilik" maxlength="40">
      </div>
      <div class="account-modal-actions">
        <button type="button" class="small" data-action="account-reset-session" data-id="${esc(acc.id)}">pindai ulang</button>
        ${acc.id !== "utama" ? `<button type="button" class="danger small" data-action="account-delete" data-id="${esc(acc.id)}">hapus</button>` : ""}
        <button type="button" class="small" data-action="account-save" data-id="${esc(acc.id)}">simpan</button>
      </div>
    </div>`).join("");
}

let mobileReturnTimer = null;
let handlingPopstate = false;

function isMobileViewport() {
  return window.innerWidth <= 760;
}

function pushMobileLayer(layer) {
  if (!isMobileViewport() || handlingPopstate) return;
  if (history.state && history.state.mobileLayer === layer) return;
  try {
    history.pushState({ mobileLayer: layer }, "");
  } catch {}
}

function popMobileLayer(layer) {
  if (handlingPopstate) return;
  if (history.state && history.state.mobileLayer === layer) {
    try {
      history.back();
    } catch {}
  }
}

function enterMobileChat() {
  document.body.classList.remove("chat-returning");
  document.body.classList.add("chat-open");
  pushMobileLayer("chat");
}

function leaveMobileChat(fromPopstate) {
  closeInfoDrawer(true);
  if (!document.body.classList.contains("chat-open")) return;
  document.body.classList.remove("chat-open");
  document.body.classList.add("chat-returning");
  clearTimeout(mobileReturnTimer);
  mobileReturnTimer = setTimeout(() => document.body.classList.remove("chat-returning"), 260);
  if (!fromPopstate) popMobileLayer("chat");
}

function openAccountModal() {
  renderAccountModal();
  const modal = el("accountModal");
  if (modal) {
    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden", "false");
    pushMobileLayer("account-modal");
  }
}

function closeAccountModal(fromPopstate) {
  const modal = el("accountModal");
  if (modal && !modal.classList.contains("hidden")) {
    modal.classList.add("hidden");
    modal.setAttribute("aria-hidden", "true");
    if (!fromPopstate) popMobileLayer("account-modal");
  }
}

async function switchAccount(nextId) {
  if (!nextId || nextId === ui.accountId) return;
  ui.accountId = nextId;
  localStorage.setItem("activeAccountId", nextId);
  ui.activeJid = null;
  ui.messages = [];
  ui.selectedContactId = null;
  ui.contactView = "list";
  ui.selectMode = false;
  ui.selectedMessages.clear();
  ui.searchQuery = "";
  ui.search = "";
  ui.contactSearch = "";
  ui.globalSearch = { query: "", chats: [], messages: [], loading: false };
  if (el("chatSearch")) el("chatSearch").value = "";
  ui.simResults = [];
  dirtyGuards.clear();
  closeInfoDrawer();
  closeChatMenu();
  closeConvPanel();
  document.body.classList.remove("chat-open");
  connectEvents();
  await loadState(["kontrolTop", "kontakAdd", "kontakDetail", "kontakMemory", "simForm", "settingsBox"]);
}

function renderAuth() {
  const locked = Boolean(S.auth.pinSet && !S.auth.authenticated);
  el("pinOverlay").classList.toggle("hidden", !locked);
  el("logoutButton").classList.toggle("hidden", !(S.auth.pinSet && S.auth.authenticated));
  if (locked) setTimeout(() => el("pinInput").focus(), 50);
}

function renderConnection() {
  const state = S.connection.state || "disconnected";
  el("connectionText").textContent = CONNECTION_LABELS[state] || state;
  const showQr = state === "qr" && S.connection.qrDataUrl;
  el("qrBox").classList.toggle("hidden", !showQr);
  if (showQr && el("qrImage").src !== S.connection.qrDataUrl) el("qrImage").src = S.connection.qrDataUrl;
  const badge = el("botBadge");
  badge.textContent = S.botEnabled ? "bot nyala" : "bot mati";
  badge.classList.toggle("off", !S.botEnabled);
  badge.setAttribute("aria-pressed", S.botEnabled ? "true" : "false");
  badge.title = S.botEnabled ? "Klik untuk matikan bot" : "Klik untuk nyalakan bot";
  const btn = el("connectToggleBtn");
  if (btn) {
    const isActive = ["open", "connecting", "qr", "starting"].includes(state);
    btn.textContent = isActive ? "putuskan" : state === "logged_out" ? "pindai ulang" : "sambungkan";
    btn.classList.toggle("connected", isActive);
  }
}

function renderTabBadges() {
  document.querySelectorAll(".tab[data-tab], .rail-btn[data-rail]").forEach((tab) => {
    const old = tab.querySelector(".tab-count");
    if (old) old.remove();
  });
}

function renderChats() {
  const statusQuick = el("statusQuickBar");
  if (statusQuick) {
    const current = settings();
    const allowedCount = current.replyAllowedContactIds.length + current.replyAllowedPhones.length;
    const excludedCount = current.replyExcludedContactIds.length + current.replyExcludedPhones.length;
    const scopeLabel = current.replyScope === "selected"
      ? "terpilih (" + allowedCount + ")"
      : current.replyScope === "except"
        ? "kecuali (" + excludedCount + ")"
        : "semua";
    const st = S.rubyStatus || { status: "", expiresAt: null };
    const hasStatus = Boolean(st.status);
    const statusText = hasStatus
      ? `status: <strong>${esc(st.status)}</strong>${st.expiresAt ? ` <span class="muted">(${esc(fmtTime(st.expiresAt))})</span>` : ""}`
      : `status: <span class="muted">kosong</span>`;
    statusQuick.innerHTML = `<div class="status-quick-row"><button type="button" class="status-quick-main" data-action="status-modal-open"><span class="status-quick-dot ${hasStatus ? "is-active" : ""}" aria-hidden="true"></span><span class="status-quick-text">${statusText}</span></button><button type="button" class="status-quick-scope" data-action="open-bot" title="Atur target balas">${esc(scopeLabel)} &#8250;</button></div>`;
  }
  const rawQuery = ui.search.trim();
  const query = rawQuery.toLowerCase();
  const archivedCount = S.chats.filter((chat) => chat.archived).length;
  el("chatCount").textContent = S.chats.length + " chat";

  const renderChatRow = (chat) => {
    const name = chatDisplayName(chat);
    const contact = contactForChat(chat);
    const initial = (name || "?").trim().slice(0, 1).toUpperCase() || "?";
    const replyState = chat.replyState || (contact && contact.mode === "block" ? "block" : (contact && contact.mode === "off") || !isChatAllowedByScope(chat, contact) ? "silent" : "auto");
    const stateTag = replyState === "block"
      ? `<span class="chat-state is-block" title="Kontak diblokir" aria-label="Kontak diblokir">${MENU_ICONS.block}</span>`
      : replyState === "silent"
        ? `<span class="chat-state" title="Bot diam" aria-label="Bot diam">${MENU_ICONS.mute}</span>`
        : "";
    return `
      <button type="button" class="chat-item ${chat.jid === ui.activeJid ? "active" : ""}" data-action="chat-open" data-jid="${esc(chat.jid)}">
        <span class="chat-avatar" ${avatarStyle(name)}>${esc(initial)}</span>
        <span class="chat-main">
          <span class="chat-name-row">
            <span class="chat-name">${esc(name)}</span>
            ${stateTag}
          </span>
          <span class="chat-preview">${esc(chat.lastMessage || "")}</span>
        </span>
        <span class="chat-side">
          <span class="chat-time ${chat.unread ? "fresh" : ""}">${esc(fmtChatTime(chat.lastAt))}</span>
          ${chat.unread ? `<span class="unread">${esc(chat.unread)}</span>` : ""}
          ${chat.pinned ? `<span class="pin-mark">${MENU_ICONS.pin}</span>` : ""}
        </span>
      </button>`;
  };

  if (!query) {
    const chats = S.chats.filter((chat) => !chat.archived || ui.showArchived);
    el("emptyChats").classList.toggle("hidden", chats.length > 0);
    el("emptyChats").textContent = S.chats.length ? "ga ada yang cocok" : "belum ada chat masuk";
    const archivedRow = archivedCount ? `<button type="button" class="archived-row" data-action="toggle-archived"><span class="menu-icon">${MENU_ICONS.archive}</span>diarsipkan<span class="archived-count">${archivedCount}</span><span class="archived-chevron">${ui.showArchived ? "&#9650;" : "&#9660;"}</span></button>` : "";
    el("chatList").innerHTML = archivedRow + chats.map(renderChatRow).join("");
    return;
  }

  const remoteReady = ui.globalSearch.query === rawQuery && !ui.globalSearch.loading;
  const matchedChats = remoteReady
    ? ui.globalSearch.chats
    : S.chats.filter((chat) => chatDisplayName(chat).toLowerCase().includes(query));
  const matchedMessages = remoteReady ? ui.globalSearch.messages : [];
  const totalHits = matchedChats.length + matchedMessages.length;

  if (ui.globalSearch.loading && !totalHits) {
    el("emptyChats").classList.remove("hidden");
    el("emptyChats").textContent = "mencari pesan...";
    el("chatList").innerHTML = "";
    return;
  }

  el("emptyChats").classList.toggle("hidden", totalHits > 0);
  el("emptyChats").textContent = "ga ada yang cocok";

  const parts = [];
  if (matchedChats.length) {
    parts.push(`<div class="search-group-title">chat</div>`);
    parts.push(matchedChats.map(renderChatRow).join(""));
  }
  if (matchedMessages.length) {
    parts.push(`<div class="search-group-title">pesan</div>`);
    parts.push(matchedMessages.map((msg) => {
      const name = msg.chatName || msg.chatJid;
      const initial = (name || "?").trim().slice(0, 1).toUpperCase() || "?";
      const prefix = msg.fromMe ? "kamu: " : "";
      return `
        <button type="button" class="chat-item" data-action="search-open-msg" data-jid="${esc(msg.chatJid)}" data-message-id="${esc(msg.id)}" data-wa-id="${esc(msg.waId)}">
          <span class="chat-avatar" ${avatarStyle(name)}>${esc(initial)}</span>
          <span class="chat-main">
            <span class="chat-name-row">
              <span class="chat-name">${esc(name)}</span>
            </span>
            <span class="chat-preview">${prefix}${highlightSnippet(msg.text, rawQuery)}</span>
          </span>
          <span class="chat-side">
            <span class="chat-time">${esc(fmtChatTime(msg.createdAt))}</span>
          </span>
        </button>`;
    }).join(""));
  }
  el("chatList").innerHTML = parts.join("");
}

function highlightSnippet(text, query) {
  const raw = String(text || "");
  const q = String(query || "").trim();
  if (!q) return esc(raw);
  const idx = raw.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return esc(raw);
  let start = 0;
  let prefix = "";
  if (idx > 28) {
    start = Math.max(0, idx - 22);
    prefix = "...";
  }
  const sliced = raw.slice(start, start + 140);
  const relIdx = idx - start;
  const before = sliced.slice(0, relIdx);
  const match = sliced.slice(relIdx, relIdx + q.length);
  const after = sliced.slice(relIdx + q.length);
  return prefix + esc(before) + `<mark class="search-mark">${esc(match)}</mark>` + esc(after);
}

function runGlobalSearch(rawValue) {
  const q = String(rawValue || "").trim();
  clearTimeout(globalSearchTimer);
  if (!q) {
    globalSearchSeq += 1;
    ui.globalSearch = { query: "", chats: [], messages: [], loading: false };
    renderChats();
    return;
  }
  ui.globalSearch = { query: q, chats: ui.globalSearch.query === q ? ui.globalSearch.chats : [], messages: ui.globalSearch.query === q ? ui.globalSearch.messages : [], loading: true };
  renderChats();
  const seq = ++globalSearchSeq;
  globalSearchTimer = setTimeout(async () => {
    try {
      const data = await api("GET", "/api/search?q=" + encodeURIComponent(q));
      if (seq !== globalSearchSeq || ui.search.trim() !== q) return;
      ui.globalSearch = {
        query: q,
        chats: Array.isArray(data.chats) ? data.chats : [],
        messages: Array.isArray(data.messages) ? data.messages : [],
        loading: false
      };
      renderChats();
    } catch {
      if (seq !== globalSearchSeq) return;
      ui.globalSearch.loading = false;
      renderChats();
    }
  }, 180);
}

function flashBubbleById(messageId, waId) {
  const nodes = [...document.querySelectorAll(".bubble[data-message-id]")];
  const targetNode = nodes.find((node) => (messageId && node.dataset.messageId === String(messageId)) || (waId && node.dataset.waId === waId));
  if (!targetNode) return false;
  targetNode.scrollIntoView({ behavior: "smooth", block: "center" });
  targetNode.classList.remove("quote-flash");
  void targetNode.offsetWidth;
  targetNode.classList.add("quote-flash");
  setTimeout(() => targetNode.classList.remove("quote-flash"), 1600);
  return true;
}

function renderConversationHead() {
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  const contact = chat
    ? contactForChat(chat)
    : (ui.activeJid ? S.contacts.find((item) => targetJidForContact(item) === ui.activeJid) || null : null);
  const hasTarget = Boolean(chat || contact);
  el("activeChatName").textContent = chat ? chatDisplayName(chat) : contact ? contact.name : "Kotak masuk";
  const metaEl = el("activeChatMeta");
  if (!hasTarget) {
    metaEl.classList.remove("presence-live", "presence-pingable");
    metaEl.title = "";
    metaEl.textContent = "pilih chat di kiri";
  } else {
    const canPing = S.connection.state === "open";
    const presence = presenceForChat(chat, contact);
    let presenceText = "";
    let isLive = false;
    if (ui.presenceCheckingJid && ui.presenceCheckingJid === ui.activeJid) {
      presenceText = "mengecek status...";
    } else if (presence) {
      if (presence.state === "composing") { presenceText = "sedang mengetik..."; isLive = true; }
      else if (presence.state === "recording") { presenceText = "merekam audio..."; isLive = true; }
      else if (presence.state === "available") { presenceText = "online"; isLive = true; }
      else if (presence.lastSeen) { presenceText = formatLastSeen(presence.lastSeen); }
      else { presenceText = "offline"; }
    } else if (!canPing) {
      presenceText = "belum tersambung";
    } else if (presenceCheckedEmpty.has(ui.activeJid)) {
      presenceText = "status disembunyikan / offline, ketuk cek lagi";
    } else {
      presenceText = "ketuk untuk cek status";
    }
    metaEl.classList.toggle("presence-live", isLive);
    metaEl.classList.toggle("presence-pingable", canPing);
    metaEl.title = canPing ? "ketuk untuk ping status online / terakhir dilihat" : "";
    metaEl.textContent = presenceText;
  }
  el("convMenuButton").classList.toggle("hidden", !chat);
  if (el("chatComposer")) el("chatComposer").classList.toggle("hidden", !hasTarget);
  const titleBox = document.querySelector(".conv-title");
  if (titleBox) titleBox.classList.toggle("clickable", Boolean(chat));
  applyChatTheme();
  if (el("contactInfoDrawer") && el("contactInfoDrawer").classList.contains("open")) {
    if (chat) renderInfoKontak();
    else closeInfoDrawer();
  }
}

function mediaKindFor(message) {
  const mime = String(message.mediaMime || "").toLowerCase();
  const url = String(message.mediaUrl || "").toLowerCase();
  if (mime.startsWith("video/") || /\.(mp4|webm|mov)(\?|$)/.test(url)) return "video";
  if (mime.startsWith("audio/") || /\.(ogg|opus|mp3|m4a|aac)(\?|$)/.test(url)) return "audio";
  return "image";
}

function renderMessageMedia(message, isSticker) {
  if (message.viewOnce) {
    const idKey = String(message.id);
    const revealed = ui.revealedViewOnce.has(idKey);
    const kind = mediaKindFor(message);
    const badge = `<span class="view-once-badge"><span class="vo-dot">1</span>sekali lihat</span>`;
    if (!message.mediaUrl) {
      return `${badge}<div class="view-once-empty">hanya bisa dibuka di HP (dibatasi WhatsApp di perangkat tertaut)</div>`;
    }
    if (kind === "video") {
      if (!revealed) {
        return `
          ${badge}
          <button type="button" class="view-once-box blurred" data-action="view-once-toggle" data-id="${esc(idKey)}">
            <video class="view-once-media bubble-video" src="${esc(message.mediaUrl)}" preload="metadata" muted playsinline></video>
            <span class="view-once-overlay">ketuk untuk buka video</span>
          </button>`;
      }
      return `
        <div class="view-once-head-row">${badge}<button type="button" class="view-once-close-btn" data-action="view-once-toggle" data-id="${esc(idKey)}">tutup</button></div>
        <div class="view-once-box revealed">
          <video class="bubble-video" src="${esc(message.mediaUrl)}" controls playsinline></video>
        </div>`;
    }
    if (kind === "audio") {
      if (!revealed) {
        return `
          ${badge}
          <button type="button" class="view-once-audio-cover" data-action="view-once-toggle" data-id="${esc(idKey)}">
            <span>ketuk untuk dengar audio sekali lihat</span>
          </button>`;
      }
      return `
        <div class="view-once-head-row">${badge}<button type="button" class="view-once-close-btn" data-action="view-once-toggle" data-id="${esc(idKey)}">tutup</button></div>
        <audio class="bubble-audio" src="${esc(message.mediaUrl)}" controls></audio>`;
    }
    if (!revealed) {
      return `
        ${badge}
        <button type="button" class="view-once-box blurred" data-action="view-once-toggle" data-id="${esc(idKey)}">
          <img class="view-once-media bubble-media" src="${esc(message.mediaUrl)}" alt="foto sekali lihat" loading="lazy">
          <span class="view-once-overlay">ketuk untuk buka</span>
        </button>`;
    }
    return `
      <div class="view-once-head-row">${badge}<button type="button" class="view-once-close-btn" data-action="view-once-toggle" data-id="${esc(idKey)}">tutup</button></div>
      <div class="view-once-box revealed">
        <a class="bubble-media-link" href="${esc(message.mediaUrl)}" target="_blank" rel="noopener"><img class="bubble-media" src="${esc(message.mediaUrl)}" alt="foto sekali lihat" loading="lazy"></a>
      </div>`;
  }
  if (!message.mediaUrl) return "";
  const kind = mediaKindFor(message);
  if (kind === "audio") {
    return `<audio class="bubble-audio" src="${esc(message.mediaUrl)}" controls preload="metadata"></audio>`;
  }
  if (kind === "video") {
    const isVideoNote = message.text === "[video note]";
    return `<video class="${isVideoNote ? "bubble-video-note" : "bubble-video"}" src="${esc(message.mediaUrl)}" controls playsinline preload="metadata"></video>`;
  }
  return `<a class="bubble-media-link" href="${esc(message.mediaUrl)}" target="_blank" rel="noopener"><img class="${isSticker ? "bubble-sticker" : "bubble-media"}" src="${esc(message.mediaUrl)}" alt="${isSticker ? "stiker" : "gambar"}" loading="lazy"></a>`;
}

function renderMessages(preserveScroll = false) {
  const box = el("messageList");
  const prevScroll = box.scrollTop;
  if (!ui.messages.length) {
    box.innerHTML = `<p class="empty">${ui.activeJid ? "belum ada pesan di chat ini" : "chat pribadi yang masuk bakal tampil di sini"}</p>`;
    return;
  }
  let lastDay = "";
  box.innerHTML = ui.messages.map((message) => {
    const date = new Date(message.createdAt);
    const day = Number.isNaN(date.getTime()) ? "" : date.toDateString();
    let divider = "";
    if (day && day !== lastDay) {
      lastDay = day;
      const label = fmtChatTime(message.createdAt);
      divider = `<div class="day-divider">${esc(label === fmtTime(message.createdAt) ? "hari ini" : label)}</div>`;
    }
    const query = ui.searchQuery.trim().toLowerCase();
    const hit = query && String(message.text || "").toLowerCase().includes(query);
    const isAdminMsg = message.fromMe && (message.senderName === "admin" || message.category === "admin");
    const isSticker = Boolean(message.mediaUrl) && message.text === "[stiker]";
    let displayText = message.text || "";
    if (message.mediaUrl) {
      if (["[gambar]", "[stiker]", "[video]", "[video note]", "[voice note]", "[voice note atau audio]", "[foto sekali lihat]", "[video sekali lihat]", "[video note sekali lihat]", "[audio sekali lihat]", "[media sekali lihat]"].includes(displayText)) {
        displayText = "";
      } else {
        displayText = displayText.replace(/^\[(gambar|video|foto sekali lihat|video sekali lihat)\]\s*/, "");
      }
    }
    const mediaOnly = Boolean(message.mediaUrl) && !displayText && !message.viewOnce;
    const quoteHtml = (message.quotedText || message.quotedWaId)
      ? `<button type="button" class="bubble-quote" data-quote-jump="${esc(message.quotedWaId)}"><strong>${esc(message.quotedSender || "pesan")}</strong><span>${esc(message.quotedText || "pesan dikutip")}</span></button>`
      : "";
    const reactionsHtml = renderReactionsHtml(message);
    const pickerOpen = ui.reactPickerWaId === message.waId;
    const actionsHtml = !ui.selectMode
      ? `<div class="bubble-actions">
          <button type="button" class="bubble-act-btn" data-reply-id="${esc(message.id)}">balas</button>
          <button type="button" class="bubble-act-btn" data-react-open="${esc(message.waId)}">reaksi</button>
          ${isSticker ? `<button type="button" class="bubble-act-btn" data-save-sticker="${esc(message.mediaUrl)}">simpan stiker</button>` : ""}
        </div>`
      : "";
    const pickerHtml = pickerOpen
      ? `<div class="react-picker">${QUICK_REACTIONS.map((emoji) => `<button type="button" data-react-pick="${esc(emoji)}" data-wa-id="${esc(message.waId)}">${esc(emoji)}</button>`).join("")}</div>`
      : "";
    return divider + `
      <div class="bubble-wrap ${message.fromMe ? "me" : ""} ${pickerOpen ? "picker-open" : ""}">
        <div class="bubble ${message.fromMe ? "me" : ""} ${mediaOnly ? "media-only" : ""} ${message.viewOnce ? "has-view-once" : ""} ${message.deletedBySender ? "deleted-remote" : ""} ${ui.selectMode ? "selectable" : ""} ${ui.selectedMessages.has(message.id) ? "selected" : ""} ${hit ? "search-hit" : ""}" data-message-id="${esc(message.id)}" data-wa-id="${esc(message.waId)}">
          ${ui.selectMode ? `<span class="select-dot">${ui.selectedMessages.has(message.id) ? "&#10003;" : ""}</span>` : ""}
          ${!message.fromMe && message.senderName ? `<span class="sender">${esc(message.senderName)}</span>` : ""}
          ${quoteHtml}
          ${message.deletedBySender ? `<span class="bubble-deleted-note"><span class="bubble-deleted-icon">${MENU_ICONS.trash}</span>dihapus di WhatsApp</span>` : ""}
          ${renderMessageMedia(message, isSticker)}
          ${displayText ? `<span class="bubble-text">${esc(displayText)}</span>` : ""}
          <span class="bubble-meta">
            ${isAdminMsg ? `<span class="bubble-admin-tag">admin</span>` : ""}
            <time>${esc(fmtTime(message.createdAt))}${message.fromMe ? ` ${renderTickHtml(message.receiptStatus)}` : ""}</time>
          </span>
        </div>
        ${reactionsHtml}
        ${actionsHtml}
        ${pickerHtml}
      </div>`;
  }).join("");
  if (preserveScroll || ui.selectMode) box.scrollTop = prevScroll;
  else if (!ui.searchQuery) box.scrollTop = box.scrollHeight;
  updateSearchCount();
}

function updateSearchCount() {
  const count = el("convSearchCount");
  if (!count) return;
  const query = ui.searchQuery.trim().toLowerCase();
  if (!query) {
    count.textContent = "";
    return;
  }
  const hits = ui.messages.filter((message) => String(message.text || "").toLowerCase().includes(query)).length;
  count.textContent = hits ? (ui.searchIndex + 1) + " dari " + hits : "ga ketemu";
}

function jumpSearch(step) {
  const hits = [...document.querySelectorAll(".bubble.search-hit")];
  if (!hits.length) return;
  ui.searchIndex = (ui.searchIndex + step + hits.length) % hits.length;
  hits.forEach((item, index) => item.classList.toggle("search-current", index === ui.searchIndex));
  hits[ui.searchIndex].scrollIntoView({ behavior: "smooth", block: "center" });
  updateSearchCount();
}

function chatThemes() {
  try {
    return JSON.parse(localStorage.getItem("chatThemes") || "{}");
  } catch {
    return {};
  }
}

function applyChatTheme() {
  const box = el("messageList");
  if (!box) return;
  const color = ui.activeJid ? chatThemes()[ui.activeJid] : "";
  box.style.background = color || "";
}

function setSelectMode(on) {
  ui.selectMode = on;
  if (!on) ui.selectedMessages.clear();
  el("selectBar").classList.toggle("hidden", !on);
  updateSelectCount();
  renderMessages(true);
}

function updateSelectCount() {
  el("selectCount").textContent = ui.selectedMessages.size + " dipilih";
}

function segmented(name, value, options, target) {
  return `<div class="segmented" role="group">${options.map((option) => `
    <button type="button" class="${option.value === value ? "active" : ""}" data-action="${esc(name)}" data-value="${esc(option.value)}"${target ? ` data-target="${esc(target)}"` : ""}>${esc(option.label)}</button>`).join("")}</div>`;
}

function pillField(id, label, value, options, hint) {
  return `
    <div class="field">
      <span class="field-label">${esc(label)}</span>
      <input id="${id}" type="hidden" value="${esc(value)}">
      ${segmented("pill-set", value, options, id)}
      ${hint ? `<span class="hint">${esc(hint)}</span>` : ""}
    </div>`;
}

function setPill(id, value) {
  const field = el(id);
  if (!field) return;
  field.value = value;
  document.querySelectorAll(`[data-action="pill-set"][data-target="${id}"]`).forEach((button) => {
    button.classList.toggle("active", button.dataset.value === value);
  });
}

function renderKontrol(force) {
  ensureSkeleton("pane-kontrol", `
    <div id="kontrolHead"></div>
    <div id="kontrolTop" data-guard="kontrolTop"></div>
    <div id="usageBox"></div>
    <div id="stickersBox"></div>
    <div id="logsBox"></div>`);
  renderKontrolHead();
  if (!guardBlocked("kontrolTop", force)) renderKontrolTop();
  renderUsage();
  renderStickers();
  renderLogs();
}

let stickerCache = null;
let stickerLoading = false;

async function loadStickers(forceReload) {
  if (stickerLoading) return;
  if (stickerCache !== null && !forceReload) return;
  stickerLoading = true;
  try {
    const data = await api("GET", "/api/stickers");
    stickerCache = Array.isArray(data.stickers) ? data.stickers : [];
  } catch {
    stickerCache = [];
  } finally {
    stickerLoading = false;
    renderStickers();
  }
}

function renderStickers() {
  const box = el("stickersBox");
  if (!box) return;
  if (stickerCache === null) {
    void loadStickers(false);
    box.innerHTML = `<div class="block"><div class="block-head"><h3>Koleksi stiker bot</h3></div><p class="muted">memuat koleksi...</p></div>`;
    return;
  }
  const itemsHtml = stickerCache.length
    ? `<div class="sticker-grid">${stickerCache.map((item) => `
        <div class="sticker-item">
          <img src="${esc(item.url)}" alt="${esc(item.tag)}" loading="lazy">
          <span class="sticker-tag">${esc(item.tag)}</span>
          <button type="button" class="sticker-del" data-sticker-del="${esc(item.id)}" aria-label="Hapus stiker">&#10005;</button>
        </div>`).join("")}</div>`
    : `<p class="muted">belum ada stiker. klik <b>simpan stiker</b> di bubble stiker masuk atau upload file .webp di bawah</p>`;
  box.innerHTML = `
    <div class="block">
      <div class="block-head">
        <h3>Koleksi stiker bot</h3>
        <span class="muted">${stickerCache.length} stiker</span>
      </div>
      <p class="muted">bot boleh otomatis kirim salah satu stiker ini kalau momennya cocok sesuai label</p>
      ${itemsHtml}
      <form id="stickerUploadForm" class="sticker-upload-form">
        <input id="stickerTagInput" type="text" placeholder="label, mis: ketawa, santai" maxlength="60" required>
        <input id="stickerFileInput" type="file" accept="image/webp" required>
        <button type="submit" class="primary small">upload .webp</button>
      </form>
    </div>`;
}

function pageHead(label, title, sub) {
  return `<div class="page-head"><p class="page-label">${esc(label)}</p><h2 class="page-title">${title}</h2><p class="page-sub">${esc(sub)}</p></div>`;
}

function renderKontrolHead() {
  const title = S.botEnabled ? `bot lagi <span>jaga</span>` : `bot lagi <span>mati</span>`;
  const sub = S.botEnabled ? "balasan langsung dikirim sesuai aturan aktif" : "nyalakan bot buat mulai balas otomatis";
  const current = settings();
  const allowedCount = current.replyAllowedContactIds.length + current.replyAllowedPhones.length;
  const excludedCount = current.replyExcludedContactIds.length + current.replyExcludedPhones.length;
  const card = `
    <div class="block status-card">
      <div class="block-head">
        <h3>Ringkasan aturan aktif</h3>
        <button type="button" class="ghost small" data-action="open-lanjutan">ubah di pengaturan</button>
      </div>
      <div class="status-grid">
        <div class="status-tile ${S.botEnabled ? "accent" : ""}">
          <span>Status bot</span>
          <strong>${S.botEnabled ? "nyala (langsung kirim)" : "mati"}</strong>
        </div>
        <div class="status-tile">
          <span>Target balas</span>
          <strong>${current.replyScope === "selected" ? "hanya terpilih (" + allowedCount + ")" : current.replyScope === "except" ? "kecuali (" + excludedCount + ")" : "semua orang"}</strong>
        </div>
      </div>
    </div>`;
  el("kontrolHead").innerHTML = pageHead((CONNECTION_LABELS[S.connection.state] || "dashboard lokal") + (S.botEnabled ? ", bot nyala" : ", bot mati"), title, sub) + card;
}

function renderKontrolTop() {
  const current = settings();
  const scopeHint = current.replyScope === "selected"
    ? "cuma kontak atau nomor di bawah ini yang bakal dibalas bot"
    : current.replyScope === "except"
      ? "semua chat pribadi dibalas bot kecuali kontak atau nomor di bawah ini"
      : "semua chat pribadi yang masuk bisa dibalas bot";
  el("kontrolTop").innerHTML = `
    <div class="block">
      <label class="switch-row">
        <span class="switch-text">
          <strong>${S.botEnabled ? "bot nyala" : "bot mati"}</strong>
          <small>${S.botEnabled ? "aktif membalas: " + esc(botModeDetail()) : "chat tetap masuk walau bot mati"}</small>
        </span>
        <input id="botSwitch" type="checkbox" ${S.botEnabled ? "checked" : ""}>
        <span class="switch"></span>
      </label>
      <div class="field">
        <span class="field-label">Siapa yang dibalas</span>
        ${segmented("reply-scope", current.replyScope, [
          { value: "everyone", label: "semua orang" },
          { value: "selected", label: "hanya terpilih" },
          { value: "except", label: "kecuali" }
        ])}
        <span class="hint">${scopeHint}</span>
      </div>
      ${current.replyScope === "selected" ? `
      <div class="field">
        <span class="field-label">Kontak dipilih</span>
        <div class="preset-list">
          ${S.contacts.map((contact) => {
            const selected = current.replyAllowedContactIds.includes(contact.id);
            return `<span class="preset-chip ${selected ? "active" : ""}"><button type="button" data-action="allowed-contact-toggle" data-id="${esc(contact.id)}">${esc(contact.name)}</button></span>`;
          }).join("") || `<span class="muted">belum ada kontak tersimpan</span>`}
        </div>
      </div>
      <div class="field">
        <span class="field-label">Nomor tambahan</span>
        <div class="preset-list">
          ${current.replyAllowedPhones.map((phone) => `
            <span class="preset-chip active">
              <button type="button">+${esc(phone)}</button>
              <button type="button" class="preset-del" data-action="allowed-phone-del" data-value="${esc(phone)}" aria-label="Hapus nomor">&#10005;</button>
            </span>`).join("") || `<span class="muted">belum ada nomor tambahan</span>`}
        </div>
        <div class="row">
          <input id="allowedPhoneInput" type="tel" maxlength="20" placeholder="contoh: 081234567890">
          <button type="button" data-action="allowed-phone-add">tambah</button>
        </div>
      </div>` : ""}
      ${current.replyScope === "except" ? `
      <div class="field">
        <span class="field-label">Kontak dikecualikan</span>
        <div class="preset-list">
          ${S.contacts.map((contact) => {
            const excluded = current.replyExcludedContactIds.includes(contact.id);
            return `<span class="preset-chip ${excluded ? "active" : ""}"><button type="button" data-action="excluded-contact-toggle" data-id="${esc(contact.id)}">${esc(contact.name)}</button></span>`;
          }).join("") || `<span class="muted">belum ada kontak tersimpan</span>`}
        </div>
      </div>
      <div class="field">
        <span class="field-label">Nomor dikecualikan</span>
        <div class="preset-list">
          ${current.replyExcludedPhones.map((phone) => `
            <span class="preset-chip active">
              <button type="button">+${esc(phone)}</button>
              <button type="button" class="preset-del" data-action="excluded-phone-del" data-value="${esc(phone)}" aria-label="Hapus nomor">&#10005;</button>
            </span>`).join("") || `<span class="muted">belum ada nomor dikecualikan</span>`}
        </div>
        <div class="row">
          <input id="excludedPhoneInput" type="tel" maxlength="20" placeholder="contoh: 081234567890">
          <button type="button" data-action="excluded-phone-add">tambah</button>
        </div>
      </div>` : ""}
    </div>`;
}

function renderStatusModal() {
  const body = el("statusModalBody");
  if (!body) return;
  const status = S.rubyStatus || { status: "", expiresAt: null };
  const currentMinutes = el("statusMinutes") ? el("statusMinutes").value : "";
  body.innerHTML = `
    <p class="status-modal-current">${status.status ? "aktif: <strong>" + esc(status.status) + "</strong>" + (status.expiresAt ? " · sampai " + esc(fmtTime(status.expiresAt)) : " · sampai diganti") : "status kosong, bot jawab biasa"}</p>
    <div class="field">
      <span class="field-label">Preset cepat (klik langsung aktif)</span>
      <div class="preset-list">
        ${S.presets.map((preset) => `
          <span class="preset-chip ${preset === status.status ? "active" : ""}">
            <button type="button" data-action="preset-use" data-value="${esc(preset)}">${esc(preset)}</button>
          </span>`).join("") || `<span class="muted">belum ada preset</span>`}
      </div>
    </div>
    <div class="field">
      <label for="statusInput">Status custom</label>
      <input id="statusInput" type="text" maxlength="80" placeholder="misal lagi makan" value="${esc(status.status || "")}">
    </div>
    ${pillField("statusMinutes", "Berlaku", currentMinutes, [
      { value: "", label: "sampai diganti" },
      { value: "15", label: "15 menit" },
      { value: "30", label: "30 menit" },
      { value: "60", label: "1 jam" },
      { value: "180", label: "3 jam" }
    ])}
    <div class="row">
      <button type="button" class="primary" data-action="status-save">pakai status ini</button>
      <button type="button" data-action="status-clear">kosongkan</button>
    </div>
    <details class="fold-inline">
      <summary>edit preset</summary>
      <div class="preset-list">
        ${S.presets.map((preset) => `
          <span class="preset-chip">
            <button type="button" data-action="preset-use" data-value="${esc(preset)}">${esc(preset)}</button>
            <button type="button" class="preset-del" data-action="preset-del" data-value="${esc(preset)}" aria-label="Hapus preset">&#10005;</button>
          </span>`).join("")}
      </div>
      <div class="row">
        <input id="presetInput" type="text" maxlength="40" placeholder="preset baru, misal kuliah">
        <button type="button" data-action="preset-add">tambah</button>
      </div>
    </details>`;
}

function openStatusModal() {
  renderStatusModal();
  const modal = el("statusModal");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
  if (window.matchMedia("(max-width: 760px)").matches) pushHistoryLayer("status-modal");
}

function closeStatusModal(fromPopstate) {
  const modal = el("statusModal");
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  if (!fromPopstate && !handlingPopstate && history.state && history.state.layer === "status-modal") {
    history.back();
  }
}


function renderUsage() {
  const usage = S.usage || { models: [], today: {} };
  const models = Array.isArray(usage.models) ? usage.models : [];
  const today = usage.today || {};
  const current = settings();
  const thresholds = [...current.quotaWarnPercents].map(Number).filter((item) => item > 0).sort((a, b) => b - a);
  const warnAt = thresholds[0] ?? 20;
  const lowest = models.length ? Math.min(...models.map((model) => Number(model.remainingPercent ?? 100))) : 100;
  const quotaText = lowest <= warnAt ? `jatah kuota sisa ${Math.round(lowest)}%` : "kuota aman";
  el("usageBox").innerHTML = `<p class="summary-line">hari ini ${esc(today.total ?? 0)}/${esc(current.limits.totalDaily)} total · ${esc(today.friend ?? 0)}/${esc(current.limits.friendDaily)} teman · maks ${esc(current.limits.perContactDaily)}/kontak · ${quotaText}</p>`;
  renderQuotaRings();
}

function quotaSummary() {
  const usage = S.usage || { models: [], today: {} };
  const models = Array.isArray(usage.models) ? usage.models : [];
  const current = settings();
  const thresholds = [...current.quotaWarnPercents].map(Number).filter((item) => item > 0).sort((a, b) => b - a);
  const warnFirst = thresholds[0] ?? 20;
  const warnSecond = thresholds[1] ?? 5;
  const pct = models.length ? Math.max(0, Math.min(100, Math.min(...models.map((model) => Number(model.remainingPercent ?? 100))))) : 100;
  const level = pct <= warnSecond ? "danger" : (pct <= warnFirst ? "warn" : "ok");
  return { models, today: usage.today || {}, pct, level, warnFirst, warnSecond };
}

function renderQuotaRings() {
  const info = quotaSummary();
  const circumference = 100.53;
  const offset = circumference * (1 - info.pct / 100);
  ["railQuotaProgress", "mobileQuotaProgress"].forEach((id) => {
    const circle = el(id);
    if (circle) circle.setAttribute("stroke-dashoffset", offset.toFixed(2));
  });
  ["railQuotaBtn", "mobileQuotaBtn"].forEach((id) => {
    const btn = el(id);
    if (!btn) return;
    btn.classList.toggle("quota-warn", info.level === "warn");
    btn.classList.toggle("quota-danger", info.level === "danger");
  });
  const pctLabel = el("railQuotaPct");
  if (pctLabel) pctLabel.textContent = Math.round(info.pct) + "% sisa";
  const pop = el("quotaPopover");
  if (pop && !pop.classList.contains("hidden")) renderQuotaPopoverContent();
}

function renderQuotaPopoverContent() {
  const pop = el("quotaPopover");
  if (!pop) return;
  const info = quotaSummary();
  const rows = info.models.length ? info.models.map((model) => {
    const pct = Math.max(0, Math.min(100, Number(model.remainingPercent ?? 100)));
    const barClass = pct <= info.warnSecond ? "danger-bar" : (pct <= info.warnFirst ? "warn" : "");
    return `
      <div class="quota-pop-item">
        <div class="quota-pop-row">
          <strong>${esc(model.label || model.name)}</strong>
          <span>${esc(model.usedToday ?? model.used ?? 0)}/${esc(model.dailyQuota ?? 0)} · ${Math.round(pct)}%</span>
        </div>
        <div class="bar ${barClass}"><span style="width:${pct}%"></span></div>
      </div>`;
  }).join("") : `<p class="muted">belum ada data pemakaian model hari ini</p>`;
  pop.innerHTML = `
    <div class="quota-pop-head">
      <strong>Kuota model hari ini</strong>
      <button type="button" class="ghost icon-btn" data-action="quota-popover-close" aria-label="Tutup">&#10005;</button>
    </div>
    <div class="quota-pop-list">${rows}</div>
    <div class="quota-pop-foot">
      <span>total ${esc(info.today.total ?? 0)} request</span>
      <button type="button" class="ghost small" data-action="open-models-settings">atur model AI</button>
    </div>`;
}

function closeQuotaPopover() {
  const pop = el("quotaPopover");
  if (!pop || pop.classList.contains("hidden") || pop.classList.contains("closing")) return;
  pop.classList.add("closing");
  setTimeout(() => {
    pop.classList.add("hidden");
    pop.classList.remove("closing");
    pop.setAttribute("aria-hidden", "true");
  }, 140);
}

function openQuotaPopover(anchor) {
  const pop = el("quotaPopover");
  if (!pop) return;
  if (!pop.classList.contains("hidden")) {
    closeQuotaPopover();
    return;
  }
  renderQuotaPopoverContent();
  pop.classList.remove("hidden", "closing");
  pop.setAttribute("aria-hidden", "false");
  const rect = anchor.getBoundingClientRect();
  const isMobile = window.innerWidth <= 760;
  if (isMobile) {
    pop.style.left = Math.max(12, Math.min(window.innerWidth - pop.offsetWidth - 12, rect.right - pop.offsetWidth)) + "px";
    pop.style.top = (rect.bottom + 8) + "px";
    pop.style.bottom = "auto";
    pop.style.transformOrigin = "top right";
  } else {
    pop.style.left = Math.min(window.innerWidth - pop.offsetWidth - 16, rect.right + 12) + "px";
    pop.style.top = "auto";
    pop.style.bottom = Math.max(16, window.innerHeight - rect.bottom) + "px";
    pop.style.transformOrigin = "bottom left";
  }
}

function applyRailState() {
  document.body.classList.toggle("rail-collapsed", Boolean(ui.railCollapsed));
  const btn = el("railToggleBtn");
  if (btn) {
    const label = ui.railCollapsed ? "Lebarkan sidebar" : "Kecilkan sidebar";
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
  }
}

function renderLogs() {
  const logs = [...S.logs].slice(-20).reverse();
  el("logsBox").innerHTML = `
    <details class="block fold">
      <summary>Riwayat log</summary>
      <div class="log-list">
        ${logs.length ? logs.map((log) => `
          <div class="log-item ${log.level === "error" ? "error" : log.level === "warn" ? "warn" : ""}">
            <time>${esc(fmtTime(log.createdAt))}</time>${esc(log.message)}
          </div>`).join("") : `<p class="muted">belum ada log</p>`}
      </div>
    </details>`;
}

function levelPills(id, level) {
  return pillField(id, "Level kedekatan", level || "kenalan", LEVELS.map((item) => ({ value: item, label: LEVEL_LABELS[item] })));
}

function modePills(id, mode) {
  const value = mode === "block" ? "off" : mode === "draft" ? "auto" : (mode || "auto");
  return pillField(id, "Mode balas", value, ["auto", "off"].map((item) => ({ value: item, label: MODE_LABELS[item] })), "diam artinya bot ga balas orang ini sama sekali");
}

function sliderLevel(id) {
  const field = el(id);
  if (!field) return "kenalan";
  return LEVELS.includes(field.value) ? field.value : "kenalan";
}

function renderKontak(force) {
  ensureSkeleton("pane-kontak", `
    <div id="kontakHead"></div>
    <div id="kontakList"></div>
    <div id="kontakDetail" data-guard="kontakDetail"></div>
    <div id="kontakAdd" data-guard="kontakAdd"></div>
    <div id="kontakMemory" data-guard="kontakMemory"></div>`);
  const editing = ui.contactView === "edit" && contactById(ui.selectedContactId);
  el("kontakHead").innerHTML = editing
    ? `<button type="button" class="back-link" data-action="contact-back">&#8592; semua kontak</button>` + pageHead("edit persona", `edit <span>${esc(contactById(ui.selectedContactId).name)}</span>`, "level, inside joke, dan mode balas orang ini")
    : pageHead(S.contacts.length + " kontak tersimpan", `kontak <span>lu</span>`, "ketuk orangnya buat edit persona");
  el("kontakList").classList.toggle("hidden", Boolean(editing));
  el("kontakAdd").classList.toggle("hidden", Boolean(editing));
  el("kontakDetail").classList.toggle("hidden", !editing);
  el("kontakMemory").classList.toggle("hidden", !editing);
  if (!editing && !guardBlocked("kontakAdd", force)) renderKontakAdd();
  if (!editing) renderKontakList();
  if (editing && !guardBlocked("kontakDetail", force)) renderKontakDetail();
  if (editing && !guardBlocked("kontakMemory", force)) renderKontakMemory();
}

function renderKontakAdd() {
  el("kontakAdd").innerHTML = `
    <details class="block fold" id="kontakAddDetails">
      <summary>tambah kontak</summary>
    <form data-form="contact-add">
      <div class="grid-2">
        <div class="field">
          <label for="newContactName">Nama</label>
          <input id="newContactName" type="text" required maxlength="60" placeholder="nama panggilan">
        </div>
        <div class="field">
          <label for="newContactPhone">Nomor WhatsApp</label>
          <input id="newContactPhone" type="tel" required placeholder="08xxxxxxxxxx" autocomplete="off">
        </div>
      </div>
      ${levelPills("newContactLevel", "kenalan")}
      ${modePills("newContactMode", "auto")}
      <button type="submit" class="primary">tambah kontak</button>
    </form>
    </details>`;
}

function renderKontakList() {
  const existingInput = el("contactSearch");
  if (!existingInput) {
    el("kontakList").innerHTML = `
      <div class="block">
        <div class="block-head"><h3>Kontak tersimpan</h3><span id="kontakCount" class="muted"></span></div>
        <div class="contact-search-wrap">
          <input id="contactSearch" type="search" placeholder="cari nama atau nomor kontak" value="${esc(ui.contactSearch)}" autocomplete="off">
        </div>
        <div id="kontakRows"></div>
      </div>`;
  } else if (existingInput.value !== ui.contactSearch) {
    existingInput.value = ui.contactSearch;
  }
  renderKontakRows();
}

function renderKontakRows() {
  const rowsBox = el("kontakRows");
  const countEl = el("kontakCount");
  if (!rowsBox) return;
  const q = ui.contactSearch.trim().toLowerCase();
  const filtered = q
    ? S.contacts.filter((contact) => ((contact.name || "") + " " + (contact.phone || "")).toLowerCase().includes(q))
    : S.contacts;
  if (countEl) {
    countEl.textContent = q ? `${filtered.length} dari ${S.contacts.length} orang` : `${S.contacts.length} orang`;
  }
  rowsBox.innerHTML = filtered.length ? filtered.map((contact) => {
    const subParts = [
      maskPhone(contact.phone),
      LEVEL_LABELS[contact.level] || contact.level,
      "mode " + (MODE_LABELS[contact.mode] || contact.mode)
    ].filter(Boolean);
    return `
      <div class="contact-item ${contact.id === ui.selectedContactId ? "active" : ""}">
        <span class="chat-avatar" ${avatarStyle(contact.name)}>${esc((contact.name || "?").trim().slice(0, 1).toUpperCase() || "?")}</span>
        <span class="chat-main">
          <span class="chat-name-row">
            <span class="chat-name">${esc(contact.name)}</span>
            ${S.proposals.some((item) => item.contactId === contact.id) ? `<span class="chip warn">usulan</span>` : ""}
          </span>
          <span class="contact-sub">${esc(subParts.join(", "))}</span>
        </span>
        <div class="contact-actions">
          <button type="button" class="small contact-chat-btn" data-action="contact-open-chat" data-id="${esc(contact.id)}">buka chat</button>
          <button type="button" class="small" data-action="contact-select" data-id="${esc(contact.id)}">edit kontak</button>
        </div>
      </div>`;
  }).join("") : `<p class="muted">${S.contacts.length ? "ga ada kontak yang cocok" : "belum ada kontak"}</p>`;
}

function renderKontakDetail() {
  const contact = contactById(ui.selectedContactId);
  if (!contact) {
    el("kontakDetail").innerHTML = "";
    return;
  }
  el("kontakDetail").innerHTML = `
    <form class="block" data-form="contact-edit">
      <div class="block-head">
        <h3>Edit ${esc(contact.name)}</h3>
        <span class="chip ${contact.mode === "block" ? "danger-chip" : "accent"}">${esc(MODE_LABELS[contact.mode] || contact.mode)}</span>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="editContactName">Nama</label>
          <input id="editContactName" type="text" required maxlength="60" value="${esc(contact.name)}">
        </div>
        <div class="field">
          <label for="editContactPhone">Nomor WhatsApp</label>
          <input id="editContactPhone" type="tel" value="${esc(contact.phone || "")}" autocomplete="off">
        </div>
      </div>
      ${levelPills("editContactLevel", contact.level)}
      <div class="field">
        <label for="editContactJokes">Inside joke</label>
        <textarea id="editContactJokes" rows="2" placeholder="candaan internal yang boleh dipakai bot">${esc(contact.insideJokes || "")}</textarea>
      </div>
      <div class="field">
        <label for="editContactNotes">Catatan</label>
        <textarea id="editContactNotes" rows="2" placeholder="hal penting soal orang ini">${esc(contact.notes || "")}</textarea>
      </div>
      ${modePills("editContactMode", contact.mode)}
      ${!contact.pnJid && !contact.lidJid ? `<p class="muted">kontak ini belum nyambung, persona mungkin belum kepakai sampai dia chat duluan</p>` : ""}
      <div class="row wrap">
        <button type="submit" class="primary">simpan kontak</button>
        <button type="button" class="contact-chat-btn" data-action="contact-open-chat" data-id="${esc(contact.id)}">buka chat</button>
        <button type="button" data-action="contact-test" data-id="${esc(contact.id)}">tes persona</button>
        <button type="button" class="danger" data-action="contact-delete" data-id="${esc(contact.id)}">hapus kontak</button>
      </div>
      <details class="fold-inline">
        <summary>lainnya</summary>
        <div class="row wrap">
          <button type="button" data-action="contact-resolve" data-id="${esc(contact.id)}">sambungkan ulang</button>
        </div>
      </details>
    </form>`;
}

function renderKontakMemory() {
  const contact = contactById(ui.selectedContactId);
  if (!contact) {
    el("kontakMemory").innerHTML = "";
    return;
  }
  const memories = S.memories.filter((item) => item.contactId === contact.id);
  const proposals = S.proposals.filter((item) => item.contactId === contact.id);
  el("kontakMemory").innerHTML = `
    ${proposals.length ? `
    <div class="block">
      <div class="block-head"><h3>bot ingat hal baru, setujui?</h3><span class="chip warn">${proposals.length}</span></div>
      ${proposals.map((proposal) => `
        <article class="proposal-item">
          <p>${esc(proposal.text)}</p>
          <div class="row">
            <button type="button" class="primary small" data-action="proposal-approve" data-id="${esc(proposal.id)}">setujui</button>
            <button type="button" class="danger small" data-action="proposal-reject" data-id="${esc(proposal.id)}">tolak</button>
          </div>
        </article>`).join("")}
    </div>` : ""}
    <div class="block">
      <div class="block-head"><h3>yang bot ingat soal ${esc(contact.name)}</h3><span class="muted">${memories.length}</span></div>
      ${memories.map((memory) => `
        <article class="memory-item">
          <textarea data-memory-text="${esc(memory.id)}" rows="2" aria-label="Teks ingatan">${esc(memory.text)}</textarea>
          <div class="row">
            <button type="button" class="small" data-action="memory-save" data-id="${esc(memory.id)}">simpan edit</button>
            <button type="button" class="danger small" data-action="memory-delete" data-id="${esc(memory.id)}">hapus</button>
          </div>
        </article>`).join("")}
      <form data-form="memory-add" class="field">
        <label for="newMemoryText">Tambah ingatan</label>
        <textarea id="newMemoryText" rows="2" required placeholder="misal lagi skripsi, jangan diajak main dulu"></textarea>
        <button type="submit" class="primary">simpan ingatan</button>
      </form>
    </div>`;
}

function renderSimulasi(force) {
  ensureSkeleton("pane-simulasi", `
    <div id="simulasiHead"></div>
    <div id="simHead"></div>
    <div id="simForm" data-guard="simForm"></div>
    <div id="simResults"></div>
    <div id="simExamples"></div>`);
  el("simulasiHead").innerHTML = pageHead("tes tanpa kirim", `simu<span>lasi</span>`, "coba balasan bot dan bandingkan level tanpa ngirim WhatsApp");
  renderSimulator(force);
}

function renderLanjutan(force) {
  ensureSkeleton("pane-lanjutan", `
    <div id="lanjutanHead"></div>
    <div id="settingsHead"></div>
    <div id="settingsBox" data-guard="settingsBox"></div>`);
  el("lanjutanHead").innerHTML = pageHead("pengaturan teknis", `penga<span>turan</span>`, "atur perilaku balas, batas harian, model AI, tema, backup, dan PIN");
  renderPengaturan(force);
}

function renderSimulator(force) {
  el("simHead").innerHTML = `<div class="block-head"><h3>Tes balasan</h3><span class="muted">simulasi doang, ga ngirim apa pun</span></div>`;
  if (!guardBlocked("simForm", force)) renderSimForm();
  renderSimResults();
  renderSimExamples();
}

function renderSimForm() {
  const status = S.rubyStatus ? S.rubyStatus.status || "" : "";
  el("simForm").innerHTML = `
    <div class="block">
      <div class="block-head"><h3>Pesan contoh</h3></div>
      ${pillField("simContact", "Kontak contoh", "", [{ value: "", label: "manual" }, ...S.contacts.map((contact) => ({ value: String(contact.id), label: contact.name }))])}
      ${levelPills("simLevel", "kenalan")}
      <div class="field">
        <label for="simJokes">Inside joke</label>
        <textarea id="simJokes" rows="2" placeholder="candaan internal"></textarea>
      </div>
      <div class="field">
        <label for="simNotes">Catatan kontak</label>
        <textarea id="simNotes" rows="2" placeholder="konteks tambahan"></textarea>
      </div>
      <div class="field">
        <label for="simStatus">Status contoh</label>
        <input id="simStatus" type="text" maxlength="80" value="${esc(status)}" placeholder="misal lagi makan">
      </div>
      <div class="field">
        <label for="simMessage">Pesan masuk contoh</label>
        <textarea id="simMessage" rows="3" placeholder="misal woi lagi apa, main yuk"></textarea>
      </div>
      <div class="row wrap">
        <button type="button" class="primary" data-action="sim-run" ${ui.simBusy ? "disabled" : ""}>jalankan</button>
        <button type="button" data-action="sim-compare" ${ui.simBusy ? "disabled" : ""}>bandingkan semua level</button>
      </div>
      <div class="field">
        <label for="simExampleName">Simpan jadi contoh tes</label>
        <div class="row">
          <input id="simExampleName" type="text" maxlength="60" placeholder="nama contoh">
          <button type="button" data-action="sim-example-save">simpan</button>
        </div>
      </div>
    </div>`;
}

function renderSimResults() {
  const box = el("simResults");
  if (!box) return;
  if (!ui.simResults.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `
    <div class="block">
      <div class="block-head"><h3>Hasil simulasi</h3><span class="muted">${ui.simResults.length} hasil</span></div>
      ${ui.simResults.map((result) => `
        <article class="card">
          <div class="card-meta">
            <span class="chip accent">${esc(LEVEL_LABELS[result.level] || result.level || "level")}</span>
          </div>
          ${result.reply ? `<div class="result-reply">${esc(result.reply)}</div>` : `<p class="muted">bot milih diam</p>`}
          ${result.reason ? `<p class="muted">alasan: ${esc(result.reason)}</p>` : ""}
        </article>`).join("")}
    </div>`;
}

function renderSimExamples() {
  const box = el("simExamples");
  if (!box) return;
  box.innerHTML = `
    <details class="block fold">
      <summary>Contoh tes tersimpan (${S.simulatorExamples.length})</summary>
      ${S.simulatorExamples.length ? S.simulatorExamples.map((example) => {
        const contact = contactById(example.contactId);
        return `
        <article class="example-item">
          <div class="card-meta">
            <strong>${esc(example.name)}</strong>
            <span class="chip">${esc(LEVEL_LABELS[example.level] || example.level || "kenalan")}</span>
            ${contact ? `<span class="chip">${esc(contact.name)}</span>` : ""}
          </div>
          <p>${esc(example.message)}</p>
          ${example.status ? `<p class="muted">status: ${esc(example.status)}</p>` : ""}
          <div class="row">
            <button type="button" class="small" data-action="sim-example-load" data-id="${esc(example.id)}">muat</button>
            <button type="button" class="danger small" data-action="sim-example-delete" data-id="${esc(example.id)}">hapus</button>
          </div>
        </article>`;
      }).join("") : `<p class="muted">belum ada contoh, simpan dari form di atas</p>`}
    </details>`;
}

function simPayload(compare) {
  return {
    contactId: el("simContact").value || null,
    level: sliderLevel("simLevel"),
    insideJokes: el("simJokes").value,
    notes: el("simNotes").value,
    status: el("simStatus").value,
    message: el("simMessage").value,
    compare: Boolean(compare)
  };
}

function switchField(id, title, hint, checked) {
  return `
    <label class="switch-row">
      <span class="switch-text"><strong>${esc(title)}</strong><small>${esc(hint)}</small></span>
      <input id="${id}" type="checkbox" ${checked ? "checked" : ""}>
      <span class="switch"></span>
    </label>`;
}

function numberField(id, label, value, hint, min, max) {
  return `
    <div class="field">
      <label for="${id}">${esc(label)}</label>
      <input id="${id}" type="number" value="${esc(value)}" ${min !== undefined ? `min="${min}"` : ""} ${max !== undefined ? `max="${max}"` : ""}>
      ${hint ? `<span class="hint">${esc(hint)}</span>` : ""}
    </div>`;
}

function selectField(id, label, value, options, hint) {
  return pillField(id, label, value, options, hint);
}

function renderPengaturan(force) {
  if (guardBlocked("settingsBox", force)) return;
  el("settingsHead").innerHTML = `<div class="block-head"><h3>Pengaturan teknis</h3></div>`;
  const current = settings();
  const models = [...current.models];
  while (models.length < 2) models.push({ name: "", label: "", weight: 1, enabled: true, dailyQuota: 100 });
  const warn = [...current.quotaWarnPercents].map(Number).sort((a, b) => b - a);
  const theme = current.theme || DEFAULT_SETTINGS.theme;
  const normPreset = normalizeThemePreset(theme.preset);
  const normMode = theme.mode === "dark" ? "dark" : "light";
  const computedTheme = getComputedStyle(document.body);
  const accentHexVal = /^#[0-9a-f]{6}$/i.test(theme.accent || "") ? theme.accent : (computedTheme.getPropertyValue("--accent").trim() || "#00a884");
  const chatBgHexVal = /^#[0-9a-f]{6}$/i.test(theme.chatBg || "") ? theme.chatBg : (computedTheme.getPropertyValue("--chat-bg").trim() || "#efeae2");
  const hasCustomAccent = /^#[0-9a-f]{6}$/i.test(theme.accent || "");
  const hasCustomChatBg = /^#[0-9a-f]{6}$/i.test(theme.chatBg || "");
  const backupFiles = S.backup && Array.isArray(S.backup.files) ? S.backup.files : [];
  const activeModelNames = current.models.filter((item) => item.enabled).map((item) => item.label || item.name).filter(Boolean).join(", ") || "belum ada";
  const behaviorPreview = `jeda ${Math.round(current.replyDelayMinMs / 1000)}-${Math.round(current.replyDelayMaxMs / 1000)} dtk · gabung ${Math.round(current.mergeWindowMs / 1000)} dtk · konteks ${current.contextMessages}`;
  const limitPreview = `teman ${current.limits.friendDaily} · kontak ${current.limits.perContactDaily} · total ${current.limits.totalDaily}`;
  const themePreview = `${THEME_PRESET_LABELS[normPreset] || "WhatsApp"} · ${normMode === "dark" ? "gelap" : "terang"}`;
  el("settingsBox").innerHTML = `
    <form data-form="settings">
      <details class="block fold">
        <summary><span class="fold-label"><span>Perilaku balas</span><span class="fold-preview">${esc(behaviorPreview)}</span></span></summary>
        <div class="grid-2">
          ${numberField("setDelayMin", "Jeda balas minimum (detik)", Math.round(current.replyDelayMinMs / 1000), "bot nunggu dulu biar ga kaya robot", 0, 120)}
          ${numberField("setDelayMax", "Jeda balas maksimum (detik)", Math.round(current.replyDelayMaxMs / 1000), "acak di antara dua angka ini", 0, 180)}
        </div>
        <div class="grid-2">
          ${numberField("setMergeWindow", "Gabung pesan (detik)", Math.round(current.mergeWindowMs / 1000), "pesan beruntun digabung jadi satu konteks", 0, 60)}
          ${numberField("setContextMessages", "Pesan konteks terakhir", current.contextMessages, "yang dikirim ke model tiap balas", 1, 100)}
        </div>
        ${switchField("setReadReceipts", "Tanda dibaca", "centang biru pas bot baca pesan", current.readReceipts)}
        ${switchField("setTyping", "Indikator mengetik", "tampil lagi mengetik sebelum balas", current.typingIndicator)}
        ${switchField("setSplitBubbles", "Pecah bubble", "baris baru dan balasan panjang dipecah jadi beberapa bubble", current.splitBubbles)}
        ${selectField("setWritingStyle", "Gaya ngetik bot", current.writingStyle || "casual", [
          { value: "casual", label: "santai (lu/gue)" },
          { value: "friendly", label: "ramah (aku/kamu)" },
          { value: "formal", label: "formal / bisnis" },
          { value: "custom", label: "custom" }
        ])}
        <div id="customStyleWrap" class="field ${current.writingStyle === "custom" ? "" : "hidden"}">
          <label for="setCustomStylePrompt">Instruksi gaya ngetik custom</label>
          <textarea id="setCustomStylePrompt" rows="3" placeholder="contoh: pakai bahasa Inggris santai, maksimal 2 kalimat pendek">${esc(current.customStylePrompt || "")}</textarea>
        </div>
        ${selectField("setTimezone", "Zona waktu", current.timezone || "Asia/Jakarta", [
          { value: "Asia/Jakarta", label: "WIB" },
          { value: "Asia/Makassar", label: "WITA" },
          { value: "Asia/Jayapura", label: "WIT" },
          { value: "auto", label: "otomatis" }
        ])}
        ${selectField("setHoldBehavior", "Kalau ada ajakan ketemuan atau telepon", current.holdBehavior === "reply" ? "reply" : "silent", [
          { value: "silent", label: "diam, ga dibalas" },
          { value: "reply", label: "tetap balas normal" }
        ])}
        ${selectField("setGroupMode", "Pesan grup", current.groupMode, [
          { value: "ignore", label: "abaikan total" },
          { value: "log", label: "catat di log aja" }
        ])}
        <div class="field">
          <label for="setAdminPhone">Nomor admin</label>
          <input id="setAdminPhone" type="tel" value="${esc(current.adminPhone || "")}" placeholder="08xxxxxxxxxx" autocomplete="off">
          <span class="hint">chat dari nomor ini bisa perintah bot</span>
        </div>
      </details>
      <details class="block fold">
        <summary><span class="fold-label"><span>Batas request harian</span><span class="fold-preview">${esc(limitPreview)}</span></span></summary>
        <div class="grid-2">
          ${numberField("setLimitFriend", "Semua teman", current.limits.friendDaily, "", 0, 100000)}
          ${numberField("setLimitPerContact", "Per kontak", current.limits.perContactDaily, "", 0, 100000)}
          ${numberField("setLimitAdmin", "Admin", current.limits.adminDaily, "", 0, 100000)}
          ${numberField("setLimitTotal", "Total semua", current.limits.totalDaily, "", 0, 100000)}
        </div>
        <div class="grid-2">
          ${numberField("setWarnFirst", "Peringatan kuota pertama (sisa %)", warn[0] ?? 20, "", 1, 99)}
          ${numberField("setWarnSecond", "Peringatan kuota kedua (sisa %)", warn[1] ?? 5, "", 1, 99)}
        </div>
        ${selectField("setLowQuotaMode", "Kalau kuota hampir habis", current.lowQuotaMode === "draft" ? "normal" : current.lowQuotaMode, [
          { value: "normal", label: "tetap normal" },
          { value: "stop", label: "berhenti balas" },
          { value: "selected", label: "cuma super akrab dan nomor kedua lu" }
        ])}
        ${switchField("setLearning", "Auto learning", "bot ngusulin ingatan baru dari obrolan, tetap lu yang setujui", current.learningEnabled)}
      </details>
      <details class="block fold">
        <summary><span class="fold-label"><span>Model AI</span><span class="fold-preview">${esc(activeModelNames)}</span></span></summary>
        ${(() => {
          const w0 = Math.max(0, Number(models[0].weight) || 0);
          const w1 = Math.max(0, Number(models[1].weight) || 0);
          const totalW = w0 + w1;
          const splitVal = totalW > 0 ? Math.min(100, Math.max(0, Math.round(((w0 / totalW) * 100) / 5) * 5)) : 70;
          const m0Label = models[0].label || models[0].name || "Model 1";
          const m1Label = models[1].label || models[1].name || "Model 2";
          const bothOn = Boolean(models[0].enabled && models[1].enabled);
          const m0Pct = bothOn ? splitVal : models[0].enabled ? 100 : 0;
          const m1Pct = bothOn ? 100 - splitVal : models[1].enabled ? 100 : 0;
          const badgeText = bothOn ? "total 100%" : (models[0].enabled || models[1].enabled) ? "100% otomatis" : "semua mati";
          return `
            <div class="model-split-card">
              <div class="slider-head">
                <label for="modelSplitSlider">Pembagian panggil model</label>
                <strong class="slider-val" id="modelSplitStatus">${esc(badgeText)}</strong>
              </div>
              <div class="split-labels">
                <div class="split-side left">
                  <span id="splitLabel0">${esc(m0Label)}</span>
                  <strong class="slider-val" id="splitPct0">${m0Pct}%</strong>
                </div>
                <div class="split-side right">
                  <strong class="slider-val split-val-alt" id="splitPct1">${m1Pct}%</strong>
                  <span id="splitLabel1">${esc(m1Label)}</span>
                </div>
              </div>
              <input id="modelSplitSlider" class="custom-slider split-slider" type="range" min="0" max="100" step="5" value="${splitVal}" ${bothOn ? "" : "disabled"} style="--split:${m0Pct}%">
              <span class="hint" id="modelSplitHint">${bothOn ? `geser buat atur rasio, saat ini ${esc(m0Label)} ${m0Pct}% dan ${esc(m1Label)} ${m1Pct}%` : (models[0].enabled || models[1].enabled) ? "cuma 1 model aktif, semua panggilan masuk ke model itu" : "nyalakan minimal 1 model di bawah"}</span>
            </div>`;
        })()}
        ${models.map((model, index) => `
          <div class="model-card compact" data-model-row="${index}">
            <div class="model-row-head">
              <div class="model-row-meta">
                <strong id="modelTitle${index}">${esc(model.label || model.name || `Model ${index + 1}`)}</strong>
                <span class="quota-fixed-badge">${esc(model.dailyQuota ?? 500)}/hari (free tier)</span>
              </div>
              <label class="switch-inline">
                <span>Aktif</span>
                <input class="m-enabled" data-model-index="${index}" type="checkbox" ${model.enabled ? "checked" : ""}>
                <span class="switch"></span>
              </label>
            </div>
            <input class="m-quota" type="hidden" value="${esc(model.dailyQuota ?? 500)}">
            <details class="fold-inline">
              <summary>ubah nama model</summary>
              <div class="grid-2">
                <div class="field">
                  <label>Nama model</label>
                  <input class="m-name" type="text" value="${esc(model.name || "")}" placeholder="nama teknis model">
                </div>
                <div class="field">
                  <label>Label tampil</label>
                  <input class="m-label" data-model-title-for="${index}" type="text" value="${esc(model.label || "")}" placeholder="nama enak dibaca">
                </div>
              </div>
            </details>
          </div>`).join("")}
      </details>
      <details class="block fold">
        <summary><span class="fold-label"><span>Tema</span><span id="themeFoldPreview" class="fold-preview">${esc(themePreview)}</span></span></summary>
        <div class="grid-2">
          ${selectField("setThemeMode", "Mode", normMode, [
            { value: "light", label: "terang" },
            { value: "dark", label: "gelap" }
          ])}
          ${selectField("setThemePreset", "Palet", normPreset, [
            { value: "whatsapp", label: "WhatsApp" },
            { value: "midnight", label: "Midnight" },
            { value: "sakura", label: "Sakura" },
            { value: "ocean", label: "Ocean" }
          ])}
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="setThemeAccent">Warna aksen</label>
            <label class="color-control">
              <input id="setThemeAccent" type="color" data-custom="${hasCustomAccent ? "1" : "0"}" value="${esc(accentHexVal)}">
              <span id="setThemeAccentHex" class="color-hex">${esc(accentHexVal.toUpperCase())}</span>
            </label>
          </div>
          <div class="field">
            <label for="setThemeChatBg">Latar chat</label>
            <label class="color-control">
              <input id="setThemeChatBg" type="color" data-custom="${hasCustomChatBg ? "1" : "0"}" value="${esc(chatBgHexVal)}">
              <span id="setThemeChatBgHex" class="color-hex">${esc(chatBgHexVal.toUpperCase())}</span>
            </label>
          </div>
        </div>
        <div class="theme-footer">
          <span class="hint">perubahan tema otomatis tersimpan</span>
          <button type="button" class="ghost small" data-action="theme-reset-colors">reset warna</button>
        </div>
      </details>
      <details class="block fold">
        <summary>Backup</summary>
        ${switchField("setBackupEnabled", "Backup otomatis", "simpan salinan data berkala", current.backupEnabled)}
        <div class="grid-2">
          ${numberField("setBackupInterval", "Tiap berapa jam", current.backupIntervalHours, "", 1, 720)}
          ${numberField("setBackupKeep", "Simpan berapa file", current.backupKeep, "", 1, 100)}
        </div>
        <p class="muted">backup terakhir: ${esc(fmtDateTime(S.backup ? S.backup.lastAt : null))}</p>
        <div class="row wrap">
          <button type="button" data-action="backup-run">backup sekarang</button>
          <a class="button-link" href="/api/backup/download?account=${encodeURIComponent(ui.accountId || "utama")}">unduh backup</a>
          <label class="file-label">pulihkan dari file<input id="restoreFile" type="file" accept="application/json,.json"></label>
        </div>
      </details>
      <details class="block fold">
        <summary>PIN dashboard</summary>
        <p class="muted">${S.auth.pinSet ? "PIN sudah terpasang" : "belum ada PIN, dashboard kebuka bebas"}</p>
        <div class="row">
          <input id="newPin" type="password" inputmode="numeric" autocomplete="new-password" placeholder="PIN baru">
          <button type="button" data-action="pin-set">pasang PIN</button>
        </div>
        ${S.auth.pinSet ? `<div class="row wrap">
          <button type="button" data-action="logout">keluar dari dashboard</button>
          <button type="button" class="danger" data-action="pin-remove">hapus PIN</button>
        </div>` : ""}
      </details>
      <div class="sticky-save">
        <button type="submit" class="primary wide">simpan pengaturan</button>
      </div>
    </form>`;
}

function numValue(id, fallback) {
  const field = el(id);
  const value = field ? Number(field.value) : NaN;
  return Number.isFinite(value) ? value : fallback;
}

function syncModelSplitUI() {
  const slider = el("modelSplitSlider");
  if (!slider) return;
  const rows = [...document.querySelectorAll("[data-model-row]")];
  const getLabel = (idx) => {
    const row = rows[idx];
    if (!row) return `Model ${idx + 1}`;
    return row.querySelector(".m-label").value.trim() || row.querySelector(".m-name").value.trim() || `Model ${idx + 1}`;
  };
  const m0On = rows[0] ? rows[0].querySelector(".m-enabled").checked : false;
  const m1On = rows[1] ? rows[1].querySelector(".m-enabled").checked : false;
  const m0Label = getLabel(0);
  const m1Label = getLabel(1);
  const bothOn = m0On && m1On;
  const rawVal = Math.min(100, Math.max(0, Number(slider.value) || 0));
  const m0Pct = bothOn ? rawVal : m0On ? 100 : 0;
  const m1Pct = bothOn ? 100 - rawVal : m1On ? 100 : 0;
  slider.disabled = !bothOn;
  slider.style.setProperty("--split", `${m0Pct}%`);
  if (el("splitLabel0")) el("splitLabel0").textContent = m0Label;
  if (el("splitLabel1")) el("splitLabel1").textContent = m1Label;
  if (el("modelTitle0")) el("modelTitle0").textContent = m0Label;
  if (el("modelTitle1")) el("modelTitle1").textContent = m1Label;
  if (el("splitPct0")) el("splitPct0").textContent = `${m0Pct}%`;
  if (el("splitPct1")) el("splitPct1").textContent = `${m1Pct}%`;
  if (el("modelSplitStatus")) el("modelSplitStatus").textContent = bothOn ? "total 100%" : (m0On || m1On) ? "100% otomatis" : "semua mati";
  if (el("modelSplitHint")) el("modelSplitHint").textContent = bothOn ? `geser buat atur rasio, saat ini ${m0Label} ${m0Pct}% dan ${m1Label} ${m1Pct}%` : (m0On || m1On) ? "cuma 1 model aktif, semua panggilan masuk ke model itu" : "nyalakan minimal 1 model di bawah";
}

function collectSettings() {
  const current = settings();
  const slider = el("modelSplitSlider");
  const splitVal = slider ? Math.min(100, Math.max(0, Math.round(Number(slider.value) || 0))) : 70;
  const models = [...document.querySelectorAll("[data-model-row]")].map((row, index) => {
    const fallbackWeight = index === 0 ? splitVal : index === 1 ? 100 - splitVal : 0;
    return {
      name: row.querySelector(".m-name").value.trim(),
      label: row.querySelector(".m-label").value.trim(),
      weight: fallbackWeight,
      enabled: row.querySelector(".m-enabled").checked,
      dailyQuota: Math.max(0, Math.round(Number(row.querySelector(".m-quota").value) || 0))
    };
  }).filter((model) => model.name);
  return {
    ...current,
    globalMode: "auto",
    replyScope: current.replyScope,
    replyAllowedContactIds: current.replyAllowedContactIds,
    replyAllowedPhones: current.replyAllowedPhones,
    replyExcludedContactIds: current.replyExcludedContactIds,
    replyExcludedPhones: current.replyExcludedPhones,
    replyDelayMinMs: Math.max(0, Math.round(numValue("setDelayMin", 3) * 1000)),
    replyDelayMaxMs: Math.max(0, Math.round(numValue("setDelayMax", 9) * 1000)),
    mergeWindowMs: Math.max(0, Math.round(numValue("setMergeWindow", 4) * 1000)),
    readReceipts: el("setReadReceipts").checked,
    typingIndicator: el("setTyping").checked,
    splitBubbles: el("setSplitBubbles").checked,
    writingStyle: el("setWritingStyle") ? el("setWritingStyle").value : "casual",
    customStylePrompt: el("setCustomStylePrompt") ? el("setCustomStylePrompt").value.trim() : "",
    timezone: el("setTimezone") ? el("setTimezone").value : "Asia/Jakarta",
    holdBehavior: el("setHoldBehavior").value,
    groupMode: el("setGroupMode").value,
    adminPhone: el("setAdminPhone").value.trim(),
    contextMessages: Math.max(1, Math.round(numValue("setContextMessages", 20))),
    limits: {
      friendDaily: Math.max(0, Math.round(numValue("setLimitFriend", 200))),
      perContactDaily: Math.max(0, Math.round(numValue("setLimitPerContact", 40))),
      adminDaily: Math.max(0, Math.round(numValue("setLimitAdmin", 100))),
      totalDaily: Math.max(0, Math.round(numValue("setLimitTotal", 300)))
    },
    models,
    quotaWarnPercents: [
      Math.min(99, Math.max(1, Math.round(numValue("setWarnFirst", 20)))),
      Math.min(99, Math.max(1, Math.round(numValue("setWarnSecond", 5))))
    ],
    lowQuotaMode: el("setLowQuotaMode").value,
    learningEnabled: el("setLearning").checked,
    backupEnabled: el("setBackupEnabled").checked,
    backupIntervalHours: Math.max(1, Math.round(numValue("setBackupInterval", 24))),
    backupKeep: Math.max(1, Math.round(numValue("setBackupKeep", 7))),
    theme: {
      preset: normalizeThemePreset(el("setThemePreset").value),
      mode: el("setThemeMode").value === "dark" ? "dark" : "light",
      accent: el("setThemeAccent").dataset.custom === "1" ? el("setThemeAccent").value : "",
      chatBg: el("setThemeChatBg").dataset.custom === "1" ? el("setThemeChatBg").value : "",
      design: "streak-wa"
    }
  };
}

async function saveSettings(next, force, message) {
  const data = await api("POST", "/api/settings", { settings: next });
  applyState(data, force || []);
  if (message) toast(message);
}

function setTab(tab) {
  ui.tab = tab;
  document.body.dataset.view = tab;
  document.querySelectorAll(".rail-btn[data-rail]").forEach((item) => item.classList.toggle("active", item.dataset.rail === tab));
  document.querySelectorAll(".tab[data-tab]").forEach((item) => item.classList.toggle("active", item.dataset.tab === tab));
  document.querySelectorAll(".pane").forEach((pane) => pane.classList.toggle("active", pane.id === "pane-" + tab));
}

function setMobileView(view) {
  document.body.dataset.mobileView = view;
  document.querySelectorAll(".bottom-nav button").forEach((item) => item.classList.toggle("active", item.dataset.nav === view));
  if (view === "chat") {
    document.querySelectorAll(".rail-btn[data-rail]").forEach((item) => item.classList.toggle("active", item.dataset.rail === "chat"));
  } else {
    setTab(view);
  }
}

function openPanel(tab) {
  setTab(tab);
  if (window.innerWidth <= 760) {
    setMobileView(tab);
  }
}

function closeDrawer() {
  document.body.classList.remove("drawer-open");
  el("drawerBackdrop").classList.add("hidden");
}

async function runAction(work) {
  try {
    await work();
  } catch (error) {
    if (error.status === 401) {
      S.auth = { pinSet: true, authenticated: false };
      renderAuth();
    } else {
      toast(error.message || "gagal, coba lagi");
    }
  }
}

const actions = {
  "pill-set": async (target) => {
    setPill(target.dataset.target, target.dataset.value);
    dirtyGuards.add((target.closest("[data-guard]") || {}).dataset?.guard || "");
    if (target.dataset.target === "simContact") {
      const contact = contactById(target.dataset.value);
      if (contact) {
        setPill("simLevel", contact.level);
        el("simJokes").value = contact.insideJokes || "";
        el("simNotes").value = contact.notes || "";
      }
    }
    if (target.dataset.target === "setWritingStyle") {
      const wrap = el("customStyleWrap");
      if (wrap) wrap.classList.toggle("hidden", el("setWritingStyle").value !== "custom");
    }
    if (["setThemePreset", "setThemeMode"].includes(target.dataset.target)) {
      const accentInput = el("setThemeAccent");
      const chatBgInput = el("setThemeChatBg");
      if (accentInput) accentInput.dataset.custom = "0";
      if (chatBgInput) chatBgInput.dataset.custom = "0";
      const nextTheme = {
        preset: normalizeThemePreset(el("setThemePreset").value),
        mode: el("setThemeMode").value === "dark" ? "dark" : "light",
        accent: "",
        chatBg: ""
      };
      applyTheme(nextTheme);
      syncThemeControlsFromComputed();
      await saveThemePatch(nextTheme);
    }
  },
  "bot-toggle": async (target) => {
    const enabled = !S.botEnabled;
    target.disabled = true;
    try {
      const data = await api("POST", "/api/bot", { enabled });
      applyState(data, []);
      toast(botToggleToast(enabled));
    } finally {
      target.disabled = false;
    }
  },
  "open-bot": async () => {
    openPanel("kontrol");
  },
  "open-lanjutan": async () => {
    openPanel("lanjutan");
  },
  "contact-test": async (target) => {
    const contact = contactById(target.dataset.id);
    openPanel("simulasi");
    dirtyGuards.delete("simForm");
    renderSimulator(["simForm"]);
    if (contact) {
      setPill("simContact", String(contact.id));
      setPill("simLevel", contact.level);
      el("simJokes").value = contact.insideJokes || "";
      el("simNotes").value = contact.notes || "";
    }
  },
  "toggle-archived": async () => {
    ui.showArchived = !ui.showArchived;
    renderChats();
  },
  "chat-open": async (target) => {
    ui.activeJid = target.dataset.jid;
    closeInfoDrawer(true);
    enterMobileChat();
    renderChats();
    renderConversationHead();
    await loadMessages(ui.activeJid);
    await runAction(async () => {
      const data = await api("POST", "/api/read", { jid: ui.activeJid });
      if (data) applyState(data, []);
    });
  },
  "search-open-msg": async (target) => {
    const jid = target.dataset.jid;
    const messageId = target.dataset.messageId || "";
    const waId = target.dataset.waId || "";
    if (!jid) return;
    ui.activeJid = jid;
    closeInfoDrawer(true);
    enterMobileChat();
    renderChats();
    renderConversationHead();
    await loadMessages(jid, 200);
    if (ui.activeJid !== jid) return;
    if (!flashBubbleById(messageId, waId)) {
      await loadMessages(jid, 2000);
      if (ui.activeJid === jid) flashBubbleById(messageId, waId);
    }
    await runAction(async () => {
      const data = await api("POST", "/api/read", { jid: ui.activeJid });
      if (data) applyState(data, []);
    });
  },
  "global-mode": async (target) => {
    await saveSettings({ ...settings(), globalMode: target.dataset.value }, ["kontrolTop"], "cara balas diganti");
  },
  "reply-scope": async (target) => {
    const val = target.dataset.value;
    const nextScope = val === "selected" ? "selected" : val === "except" ? "except" : "everyone";
    const msg = nextScope === "selected" ? "mode hanya terpilih aktif" : nextScope === "except" ? "mode kecuali aktif" : "mode semua orang aktif";
    await saveSettings({ ...settings(), replyScope: nextScope }, ["kontrolTop"], msg);
  },
  "allowed-contact-toggle": async (target) => {
    const id = Number(target.dataset.id);
    if (!Number.isFinite(id) || id <= 0) return;
    const current = settings();
    const exists = current.replyAllowedContactIds.includes(id);
    const nextIds = exists
      ? current.replyAllowedContactIds.filter((item) => item !== id)
      : [...current.replyAllowedContactIds, id];
    await saveSettings({ ...current, replyAllowedContactIds: nextIds }, ["kontrolTop"], exists ? "kontak dihapus dari daftar" : "kontak ditambah ke daftar");
    if (!exists) await ensureContactAutoMode(contactById(id));
  },
  "allowed-phone-add": async () => {
    const field = el("allowedPhoneInput");
    const raw = field ? field.value.replace(/\D/g, "").replace(/^0/, "62") : "";
    if (!raw || raw.length < 8) {
      toast("nomor belum valid");
      return;
    }
    const current = settings();
    if (current.replyAllowedPhones.includes(raw)) {
      toast("nomor itu sudah ada");
      return;
    }
    await saveSettings({ ...current, replyAllowedPhones: [...current.replyAllowedPhones, raw] }, ["kontrolTop"], "nomor ditambah ke daftar");
  },
  "allowed-phone-del": async (target) => {
    const current = settings();
    const nextPhones = current.replyAllowedPhones.filter((item) => item !== target.dataset.value);
    await saveSettings({ ...current, replyAllowedPhones: nextPhones }, ["kontrolTop"], "nomor dihapus dari daftar");
  },
  "excluded-contact-toggle": async (target) => {
    const id = Number(target.dataset.id);
    if (!Number.isFinite(id) || id <= 0) return;
    const current = settings();
    const exists = current.replyExcludedContactIds.includes(id);
    const nextIds = exists
      ? current.replyExcludedContactIds.filter((item) => item !== id)
      : [...current.replyExcludedContactIds, id];
    await saveSettings({ ...current, replyExcludedContactIds: nextIds }, ["kontrolTop"], exists ? "kontak dihapus dari pengecualian" : "kontak dikecualikan");
  },
  "excluded-phone-add": async () => {
    const field = el("excludedPhoneInput");
    const raw = field ? field.value.replace(/\D/g, "").replace(/^0/, "62") : "";
    if (!raw || raw.length < 8) {
      toast("nomor belum valid");
      return;
    }
    const current = settings();
    if (current.replyExcludedPhones.includes(raw)) {
      toast("nomor itu sudah ada");
      return;
    }
    await saveSettings({ ...current, replyExcludedPhones: [...current.replyExcludedPhones, raw] }, ["kontrolTop"], "nomor dikecualikan");
  },
  "excluded-phone-del": async (target) => {
    const current = settings();
    const nextPhones = current.replyExcludedPhones.filter((item) => item !== target.dataset.value);
    await saveSettings({ ...current, replyExcludedPhones: nextPhones }, ["kontrolTop"], "nomor dihapus dari pengecualian");
  },
  "status-modal-open": async () => {
    openStatusModal();
  },
  "status-modal-close": async () => {
    closeStatusModal();
  },
  "theme-reset-colors": async () => {
    const accentInput = el("setThemeAccent");
    const chatBgInput = el("setThemeChatBg");
    if (accentInput) accentInput.dataset.custom = "0";
    if (chatBgInput) chatBgInput.dataset.custom = "0";
    const nextTheme = {
      preset: normalizeThemePreset(el("setThemePreset") ? el("setThemePreset").value : settings().theme.preset),
      mode: (el("setThemeMode") ? el("setThemeMode").value : settings().theme.mode) === "dark" ? "dark" : "light",
      accent: "",
      chatBg: ""
    };
    applyTheme(nextTheme);
    syncThemeControlsFromComputed();
    await saveThemePatch(nextTheme);
  },
  "status-save": async () => {
    const minutesField = el("statusMinutes");
    const minutes = minutesField && minutesField.value ? Number(minutesField.value) : null;
    const data = await api("POST", "/api/status", { status: el("statusInput").value.trim(), minutes });
    applyState(data, []);
    renderStatusModal();
    toast("status disimpan");
  },
  "status-clear": async () => {
    const data = await api("POST", "/api/status", { status: "", minutes: null });
    applyState(data, []);
    renderStatusModal();
    toast("status dikosongkan");
  },
  "preset-use": async (target) => {
    const minutesField = el("statusMinutes");
    const minutes = minutesField && minutesField.value ? Number(minutesField.value) : null;
    const data = await api("POST", "/api/status", { status: target.dataset.value, minutes });
    applyState(data, []);
    renderStatusModal();
    toast("status: " + target.dataset.value);
  },
  "preset-add": async () => {
    const value = el("presetInput").value.trim();
    if (!value) return;
    if (S.presets.includes(value)) {
      toast("preset itu sudah ada");
      return;
    }
    const data = await api("POST", "/api/presets", { presets: [...S.presets, value] });
    applyState(data, []);
    renderStatusModal();
    toast("preset ditambah");
  },
  "preset-del": async (target) => {
    const data = await api("POST", "/api/presets", { presets: S.presets.filter((item) => item !== target.dataset.value) });
    applyState(data, []);
    renderStatusModal();
    toast("preset dihapus");
  },
  "contact-open-chat": async (target) => {
    const contact = contactById(target.dataset.id);
    if (!contact) return;
    const chat = findChatForContact(contact);
    const jid = targetJidForContact(contact);
    if (!jid) {
      toast("kontak belum punya nomor atau chat");
      return;
    }
    openPanel("chat");
    ui.activeJid = jid;
    closeInfoDrawer(true);
    enterMobileChat();
    renderChats();
    renderConversationHead();
    if (chat) {
      await loadMessages(jid);
      await runAction(async () => {
        const data = await api("POST", "/api/read", { jid });
        if (data) applyState(data, []);
      });
    } else {
      ui.messages = [];
      renderMessages();
      const input = el("chatComposerInput");
      if (input) input.focus();
    }
  },
  "contact-select": async (target) => {
    ui.selectedContactId = target.dataset.id;
    ui.contactView = "edit";
    dirtyGuards.delete("kontakDetail");
    dirtyGuards.delete("kontakMemory");
    renderKontak(["kontakDetail", "kontakMemory"]);
    window.scrollTo({ top: 0 });
  },
  "contact-back": async () => {
    ui.contactView = "list";
    renderKontak([]);
  },
  "contact-resolve": async (target) => {
    target.disabled = true;
    target.textContent = "lagi nyari";
    const data = await api("POST", "/api/contacts/" + encodeURIComponent(target.dataset.id) + "/resolve", {});
    applyState(data, ["kontakDetail"]);
    toast(data && data.contact && (data.contact.lidJid || data.contact.pnJid) ? "kontak nyambung" : "belum nyambung, coba lagi nanti");
  },
  "contact-delete": async (target) => {
    const contact = contactById(target.dataset.id);
    if (!window.confirm("hapus kontak " + (contact ? contact.name : "") + "? ingatannya ikut hilang")) return;
    const data = await api("DELETE", "/api/contacts/" + encodeURIComponent(target.dataset.id));
    if (ui.selectedContactId === target.dataset.id) ui.selectedContactId = null;
    ui.contactView = "list";
    applyState(data, ["kontakDetail", "kontakMemory"]);
    toast("kontak dihapus");
  },
  "memory-save": async (target) => {
    const field = document.querySelector(`[data-memory-text="${CSS.escape(target.dataset.id)}"]`);
    const data = await api("PUT", "/api/memories/" + encodeURIComponent(target.dataset.id), { text: field ? field.value : "" });
    applyState(data, ["kontakMemory"]);
    toast("ingatan disimpan");
  },
  "memory-delete": async (target) => {
    const data = await api("DELETE", "/api/memories/" + encodeURIComponent(target.dataset.id));
    applyState(data, ["kontakMemory"]);
    toast("ingatan dihapus");
  },
  "proposal-approve": async (target) => {
    const data = await api("POST", "/api/proposals/" + encodeURIComponent(target.dataset.id) + "/approve", {});
    applyState(data, ["kontakMemory"]);
    toast("usulan diterima");
  },
  "proposal-reject": async (target) => {
    const data = await api("POST", "/api/proposals/" + encodeURIComponent(target.dataset.id) + "/reject", {});
    applyState(data, ["kontakMemory"]);
    toast("usulan ditolak");
  },
  "sim-run": async () => {
    if (!el("simMessage").value.trim()) {
      toast("isi pesan contohnya dulu");
      return;
    }
    ui.simBusy = true;
    renderSimFormButtons();
    try {
      const data = await api("POST", "/api/simulator", simPayload(false));
      ui.simResults = Array.isArray(data.results) ? data.results : [];
      renderSimResults();
    } finally {
      ui.simBusy = false;
      renderSimFormButtons();
    }
  },
  "sim-compare": async () => {
    if (!el("simMessage").value.trim()) {
      toast("isi pesan contohnya dulu");
      return;
    }
    ui.simBusy = true;
    renderSimFormButtons();
    try {
      const data = await api("POST", "/api/simulator", simPayload(true));
      ui.simResults = Array.isArray(data.results) ? data.results : [];
      renderSimResults();
    } finally {
      ui.simBusy = false;
      renderSimFormButtons();
    }
  },
  "sim-example-save": async () => {
    const payload = simPayload(false);
    const name = el("simExampleName").value.trim();
    if (!name) {
      toast("kasih nama contohnya dulu");
      return;
    }
    if (!payload.message.trim()) {
      toast("isi pesan contohnya dulu");
      return;
    }
    const data = await api("POST", "/api/simulator/examples", {
      name,
      contactId: payload.contactId,
      level: payload.level,
      insideJokes: payload.insideJokes,
      status: payload.status,
      message: payload.message
    });
    applyState(data, []);
    el("simExampleName").value = "";
    toast("contoh tes disimpan");
  },
  "sim-example-load": async (target) => {
    const example = S.simulatorExamples.find((item) => String(item.id) === target.dataset.id);
    if (!example) return;
    dirtyGuards.delete("simForm");
    renderSimulator(["simForm"]);
    setPill("simContact", example.contactId ? String(example.contactId) : "");
    setPill("simLevel", example.level || "kenalan");
    el("simJokes").value = example.insideJokes || "";
    el("simStatus").value = example.status || "";
    el("simMessage").value = example.message || "";
    const contact = contactById(example.contactId);
    el("simNotes").value = contact ? contact.notes || "" : "";
    toast("contoh dimuat: " + example.name);
  },
  "sim-example-delete": async (target) => {
    const data = await api("DELETE", "/api/simulator/examples/" + encodeURIComponent(target.dataset.id));
    applyState(data, []);
    toast("contoh dihapus");
  },
  "backup-run": async (target) => {
    target.disabled = true;
    target.textContent = "lagi backup";
    const data = await api("POST", "/api/backup/run", {});
    applyState(data, ["settingsBox"]);
    toast("backup beres");
  },
  "pin-set": async () => {
    const pin = el("newPin").value.trim();
    if (pin.length < 4) {
      toast("PIN minimal 4 angka");
      return;
    }
    const data = await api("POST", "/api/pin", { pin });
    el("newPin").value = "";
    applyState(data, ["settingsBox"]);
    toast("PIN terpasang");
  },
  "pin-remove": async () => {
    if (!window.confirm("hapus PIN? dashboard jadi kebuka bebas")) return;
    const data = await api("POST", "/api/pin", { pin: "" });
    applyState(data, ["settingsBox"]);
    toast("PIN dihapus");
  },
  "logout": async () => {
    const data = await api("POST", "/api/logout", {});
    applyState(data, []);
    toast("sudah keluar");
  },
  "account-switch": async (target) => {
    await switchAccount(target.dataset.id);
  },
  "connection-toggle": async (target) => {
    const state = S.connection.state;
    const isActive = ["open", "connecting", "qr", "starting"].includes(state);
    target.disabled = true;
    try {
      if (state === "logged_out") {
        const data = await api("POST", "/api/accounts/" + encodeURIComponent(ui.accountId || "utama") + "/reset-session", {});
        if (data && Array.isArray(data.accounts)) S.accounts = data.accounts;
        await refreshState();
        toast("sesi direset, tunggu QR baru");
      } else {
        const endpoint = isActive ? "/api/connection/disconnect" : "/api/connection/connect";
        const data = await api("POST", endpoint, {});
        applyState(data, []);
        toast(isActive ? "koneksi diputus, sesi tetap aman" : "menghubungkan ke WhatsApp");
      }
    } finally {
      target.disabled = false;
    }
  },
  "account-modal-open": async () => {
    openAccountModal();
  },
  "account-modal-close": async () => {
    closeAccountModal();
  },
  "account-save": async (target) => {
    const id = target.dataset.id;
    const labelField = document.querySelector(`[data-acc-label="${CSS.escape(id)}"]`);
    const ownerField = document.querySelector(`[data-acc-owner="${CSS.escape(id)}"]`);
    const label = labelField ? labelField.value.trim() : "";
    const ownerName = ownerField ? ownerField.value.trim() : "Pemilik";
    if (!label) {
      toast("nama akun ga boleh kosong");
      return;
    }
    const data = await api("PUT", "/api/accounts/" + encodeURIComponent(id), { label, ownerName });
    if (data && Array.isArray(data.accounts)) S.accounts = data.accounts;
    renderAccounts();
    renderAccountModal();
    toast("akun disimpan");
  },
  "account-delete": async (target) => {
    const id = target.dataset.id;
    if (!window.confirm("hapus akun ini beserta semua chat, kontak, dan sesinya?")) return;
    const data = await api("DELETE", "/api/accounts/" + encodeURIComponent(id));
    if (data && Array.isArray(data.accounts)) S.accounts = data.accounts;
    if (ui.accountId === id) {
      await switchAccount("utama");
    } else {
      renderAccounts();
    }
    renderAccountModal();
    toast("akun dihapus");
  },
  "account-reset-session": async (target) => {
    const id = target.dataset.id;
    if (!window.confirm("reset sesi WhatsApp akun ini dan pindai QR ulang? chat dan kontak tetap aman")) return;
    target.disabled = true;
    try {
      const data = await api("POST", "/api/accounts/" + encodeURIComponent(id) + "/reset-session", {});
      if (data && Array.isArray(data.accounts)) S.accounts = data.accounts;
      closeAccountModal();
      if (ui.accountId !== id) {
        await switchAccount(id);
      } else {
        await refreshState();
      }
      toast("sesi direset, tunggu QR baru");
    } finally {
      target.disabled = false;
    }
  },
  "account-avatar-reset": async (target) => {
    const id = target.dataset.id;
    const data = await api("DELETE", "/api/accounts/" + encodeURIComponent(id) + "/avatar");
    if (data && Array.isArray(data.accounts)) S.accounts = data.accounts;
    renderAccounts();
    renderAccountModal();
    toast("foto dikembalikan ke PP WhatsApp");
  },
  "view-once-toggle": async (target) => {
    const id = String(target.dataset.id || "");
    if (!id) return;
    if (ui.revealedViewOnce.has(id)) ui.revealedViewOnce.delete(id);
    else ui.revealedViewOnce.add(id);
    renderMessages(true);
  },
  "rail-toggle": async () => {
    ui.railCollapsed = !ui.railCollapsed;
    localStorage.setItem("railCollapsed", ui.railCollapsed ? "1" : "0");
    applyRailState();
    closeQuotaPopover();
  },
  "quota-popover-toggle": async (target) => {
    openQuotaPopover(target);
  },
  "quota-popover-close": async () => {
    closeQuotaPopover();
  },
  "open-models-settings": async () => {
    closeQuotaPopover();
    openPanel("lanjutan");
    const folds = [...document.querySelectorAll("#settingsBox details.fold")];
    const modelFold = folds[2];
    if (modelFold) {
      modelFold.open = true;
      const scroller = modelFold.closest(".tab-body");
      if (scroller) {
        const targetTop = scroller.scrollTop + (modelFold.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - 16;
        scroller.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
      }
    }
  }
};

function renderSimFormButtons() {
  document.querySelectorAll('[data-action="sim-run"], [data-action="sim-compare"]').forEach((button) => {
    button.disabled = ui.simBusy;
  });
}

const forms = {
  "contact-add": async () => {
    const phoneDigits = el("newContactPhone").value.replace(/\D/g, "").replace(/^0/, "62");
    const existing = S.contacts.find((item) => String(item.phone || "").replace(/\D/g, "") === phoneDigits || String(item.pnJid || "").split("@")[0] === phoneDigits);
    if (existing) {
      ui.selectedContactId = existing.id;
      ui.contactView = "edit";
      dirtyGuards.delete("kontakDetail");
      dirtyGuards.delete("kontakMemory");
      renderKontak(["kontakDetail", "kontakMemory"]);
      toast(existing.name + " sudah ada di kontak, ini editnya");
      return;
    }
    const data = await api("POST", "/api/contacts", {
      name: el("newContactName").value.trim(),
      phone: el("newContactPhone").value.trim(),
      level: el("newContactLevel").value,
      insideJokes: "",
      notes: "",
      mode: el("newContactMode").value
    });
    if (data && data.contact) {
      ui.selectedContactId = data.contact.id;
      ui.contactView = "edit";
    }
    applyState(data, ["kontakAdd", "kontakDetail", "kontakMemory"]);
    toast("kontak ditambah");
  },
  "contact-edit": async () => {
    const contact = contactById(ui.selectedContactId);
    if (!contact) return;
    const nextMode = el("editContactMode").value;
    const data = await api("PUT", "/api/contacts/" + encodeURIComponent(contact.id), {
      name: el("editContactName").value.trim(),
      phone: el("editContactPhone").value.trim(),
      level: sliderLevel("editContactLevel"),
      insideJokes: el("editContactJokes").value,
      notes: el("editContactNotes").value,
      mode: nextMode
    });
    applyState(data, ["kontakDetail"]);
    await syncAllowedListWithMode(contact.id, nextMode);
    toast("kontak disimpan");
  },
  "memory-add": async () => {
    const contact = contactById(ui.selectedContactId);
    if (!contact) return;
    const data = await api("POST", "/api/memories", {
      contactId: contact.id,
      text: el("newMemoryText").value.trim(),
      kind: "note",
      expiresDays: null
    });
    applyState(data, ["kontakMemory"]);
    toast("ingatan ditambah");
  },
  "settings": async () => {
    await saveSettings(collectSettings(), ["settingsBox", "kontrolTop"], "pengaturan disimpan");
  },
  "account-add": async () => {
    const labelField = el("newAccountLabel");
    const ownerField = el("newAccountOwner");
    const label = labelField ? labelField.value.trim() : "";
    const ownerName = ownerField && ownerField.value.trim() ? ownerField.value.trim() : "Pemilik";
    if (!label) {
      toast("isi nama akun dulu");
      return;
    }
    const data = await api("POST", "/api/accounts", { label, ownerName });
    if (labelField) labelField.value = "";
    if (ownerField) ownerField.value = "";
    if (data && Array.isArray(data.accounts)) S.accounts = data.accounts;
    closeAccountModal();
    if (data && data.account && data.account.id) {
      await switchAccount(data.account.id);
    } else {
      renderAccounts();
    }
    toast("akun baru dibuat, klik sambungkan buat scan QR");
  }
};

const MENU_ICONS = {
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>',
  persona: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 3h6l1 7 3 3H5l3-3z"/></svg>',
  clear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
  block: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>'
};

function closeChatMenu() {
  const menu = el("chatMenu");
  if (!menu || menu.classList.contains("closing")) return;
  menu.classList.add("closing");
  setTimeout(() => menu.remove(), 140);
}

function openChatMenu(jid, x, y) {
  closeChatMenu();
  const chat = S.chats.find((item) => item.jid === jid);
  if (!chat) return;
  const contact = contactForChat(chat);
  const menu = document.createElement("div");
  menu.id = "chatMenu";
  menu.className = "chat-menu";
  const baseMode = contact ? (contact.mode === "block" ? "off" : contact.mode === "draft" ? "auto" : contact.mode) : "";
  const normMode = contact && (settings().replyScope === "selected" || settings().replyScope === "except") && !isChatAllowedByScope(chat, contact) ? "off" : baseMode;
  const modeRow = contact ? `<div class="chat-menu-label">mode balas ${esc(contact.name)}</div><div class="chat-menu-modes">${["auto", "off"].map((mode) => `<button type="button" class="${normMode === mode ? "active" : ""}" data-menu-mode="${mode}">${MODE_LABELS[mode]}</button>`).join("")}</div>` : "";
  menu.innerHTML = `
    <button type="button" data-menu="open"><span class="menu-icon">${MENU_ICONS.open}</span>buka chat</button>
    <button type="button" data-menu="persona"><span class="menu-icon">${MENU_ICONS.persona}</span>${contact ? "edit persona" : "jadikan kontak"}</button>
    ${modeRow}
    <div class="chat-menu-sep"></div>
    <button type="button" data-menu="archive"><span class="menu-icon">${MENU_ICONS.archive}</span>${chat.archived ? "buka arsip" : "arsipkan chat"}</button>
    <button type="button" data-menu="pin"><span class="menu-icon">${MENU_ICONS.pin}</span>${chat.pinned ? "lepas sematan" : "sematkan chat"}</button>
    <button type="button" data-menu="export-chat"><span class="menu-icon">${CONV_ICONS.export}</span>ekspor obrolan</button>
    <button type="button" data-menu="clear-messages"><span class="menu-icon">${MENU_ICONS.clear}</span>bersihkan obrolan</button>
    <button type="button" class="danger" data-menu="delete-chat"><span class="menu-icon">${MENU_ICONS.trash}</span>hapus obrolan</button>`;
  document.body.appendChild(menu);
  const width = 230;
  menu.style.left = Math.min(x, window.innerWidth - width - 12) + "px";
  menu.style.top = Math.min(y, window.innerHeight - menu.offsetHeight - 12) + "px";
  menu.addEventListener("click", async (event) => {
    const modeButton = event.target.closest("[data-menu-mode]");
    const button = event.target.closest("[data-menu]");
    if (modeButton && contact) {
      closeChatMenu();
      const nextMode = modeButton.dataset.menuMode;
      await runAction(async () => {
        const data = await api("PUT", "/api/contacts/" + contact.id, {
          name: contact.name,
          phone: contact.phone || "",
          level: contact.level,
          insideJokes: contact.insideJokes || "",
          notes: contact.notes || "",
          mode: nextMode
        });
        applyState(data);
        const syncResult = await syncAllowedListWithMode(contact.id, nextMode);
        toast(modeChangeToast(contact.name, nextMode, syncResult));
      });
      return;
    }
    if (!button) return;
    const action = button.dataset.menu;
    closeChatMenu();
    if (action === "open") {
      ui.activeJid = jid;
      closeInfoDrawer(true);
      enterMobileChat();
      openPanel("chat");
      renderChats();
      renderConversationHead();
      await loadMessages(jid);
      const data = await api("POST", "/api/read", { jid });
      if (data) applyState(data, []);
    } else if (action === "persona") {
      ui.activeJid = jid;
      renderChats();
      renderConversationHead();
      openPersonaForActiveChat();
    } else if (action === "export-chat") {
      await runAction(() => exportChat(jid));
    } else if (action === "archive" || action === "pin" || action === "clear-messages" || action === "delete-chat") {
      const serverAction = action === "archive" ? (chat.archived ? "unarchive" : "archive")
        : action === "pin" ? (chat.pinned ? "unpin" : "pin")
        : action === "clear-messages" ? "clear" : "delete";
      if (serverAction === "clear" && !confirm("bersihkan semua pesan obrolan ini dari dashboard? chatnya tetap ada, WhatsApp asli ga ikut bersih")) return;
      if (serverAction === "delete" && !confirm("hapus obrolan ini dari dashboard? kontak dan personanya tetap ada, chat WhatsApp asli ga ikut kehapus")) return;
      const data = await api("POST", "/api/chats/action", { jid, action: serverAction });
      if ((serverAction === "delete" || serverAction === "archive") && ui.activeJid === jid) {
        ui.activeJid = null;
        ui.messages = [];
        document.body.classList.remove("chat-open");
      }
      if (serverAction === "clear" && ui.activeJid === jid) ui.messages = [];
      if (data && data.state) applyState(data.state);
      renderChats();
      renderConversationHead();
      toast(serverAction === "archive" ? "chat diarsipkan"
        : serverAction === "unarchive" ? "arsip dibuka"
        : serverAction === "pin" ? "chat disematkan"
        : serverAction === "unpin" ? "sematan dilepas"
        : serverAction === "clear" ? "obrolan dibersihkan" : "obrolan dihapus dari dashboard");
    }
  });
}

document.addEventListener("contextmenu", (event) => {
  const item = event.target.closest(".chat-item");
  if (!item) return;
  event.preventDefault();
  openChatMenu(item.dataset.jid, event.clientX, event.clientY);
});

let chatPressTimer = null;
document.addEventListener("touchstart", (event) => {
  const item = event.target.closest(".chat-item");
  if (!item) return;
  const touch = event.touches[0];
  chatPressTimer = setTimeout(() => openChatMenu(item.dataset.jid, touch.clientX, touch.clientY), 550);
}, { passive: true });
document.addEventListener("touchend", () => clearTimeout(chatPressTimer));
document.addEventListener("touchmove", () => clearTimeout(chatPressTimer));

document.addEventListener("click", (event) => {
  if (!event.target.closest("#chatMenu")) closeChatMenu();
  if (!event.target.closest("#quotaPopover") && !event.target.closest("[data-action='quota-popover-toggle']")) closeQuotaPopover();
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const handler = actions[target.dataset.action];
  if (handler) void runAction(() => handler(target));
});

document.addEventListener("submit", (event) => {
  const form = event.target.closest("[data-form]");
  if (!form) return;
  event.preventDefault();
  const handler = forms[form.dataset.form];
  if (handler) void runAction(handler);
});

document.addEventListener("input", (event) => {
  const guard = event.target.closest("[data-guard]");
  if (guard) dirtyGuards.add(guard.dataset.guard);
  if (event.target.id === "modelSplitSlider" || event.target.classList.contains("m-label") || event.target.classList.contains("m-name")) {
    syncModelSplitUI();
  }
  if (event.target.dataset && event.target.dataset.sliderTarget) {
    const badge = document.querySelector(`[data-val-for="${CSS.escape(event.target.dataset.sliderTarget)}"]`);
    if (badge) badge.textContent = event.target.value;
  }
  if (event.target.id === "chatSearch") {
    ui.search = event.target.value;
    runGlobalSearch(ui.search);
  }
  if (event.target.id === "contactSearch") {
    ui.contactSearch = event.target.value;
    renderKontakRows();
  }
  if (["setThemeAccent", "setThemeChatBg"].includes(event.target.id)) {
    event.target.dataset.custom = "1";
    const hexEl = el(event.target.id + "Hex");
    if (hexEl) hexEl.textContent = event.target.value.toUpperCase();
    applyTheme({
      preset: normalizeThemePreset(el("setThemePreset").value),
      mode: el("setThemeMode").value === "dark" ? "dark" : "light",
      accent: el("setThemeAccent").dataset.custom === "1" ? el("setThemeAccent").value : "",
      chatBg: el("setThemeChatBg").dataset.custom === "1" ? el("setThemeChatBg").value : ""
    });
  }
});

document.addEventListener("change", (event) => {
  const guard = event.target.closest("[data-guard]");
  if (guard) dirtyGuards.add(guard.dataset.guard);
  if (event.target.classList.contains("m-enabled")) {
    syncModelSplitUI();
  }
  if (["setThemeAccent", "setThemeChatBg"].includes(event.target.id)) {
    event.target.dataset.custom = "1";
    const hexEl = el(event.target.id + "Hex");
    if (hexEl) hexEl.textContent = event.target.value.toUpperCase();
    void runAction(() => saveThemePatch({
      preset: normalizeThemePreset(el("setThemePreset").value),
      mode: el("setThemeMode").value === "dark" ? "dark" : "light",
      accent: el("setThemeAccent").dataset.custom === "1" ? el("setThemeAccent").value : "",
      chatBg: el("setThemeChatBg").dataset.custom === "1" ? el("setThemeChatBg").value : ""
    }));
  }
  if (event.target.dataset && event.target.dataset.accAvatarFile && event.target.files.length) {
    const id = event.target.dataset.accAvatarFile;
    const file = event.target.files[0];
    event.target.value = "";
    void runAction(async () => {
      const dataUrl = await resizeAvatarDataUrl(file);
      const data = await api("POST", "/api/accounts/" + encodeURIComponent(id) + "/avatar", { dataUrl });
      if (data && Array.isArray(data.accounts)) S.accounts = data.accounts;
      renderAccounts();
      renderAccountModal();
      toast("foto akun disimpan");
    });
  }
  if (event.target.id === "botSwitch") {
    const enabled = event.target.checked;
    void runAction(async () => {
      const data = await api("POST", "/api/bot", { enabled });
      applyState(data, ["kontrolTop"]);
      toast(botToggleToast(enabled));
    });
  }
  if (event.target.id === "restoreFile" && event.target.files.length) {
    const file = event.target.files[0];
    void runAction(async () => {
      const text = await file.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        toast("file itu bukan JSON backup");
        return;
      }
      if (!window.confirm("pulihkan backup ini? data sekarang bakal ketimpa")) return;
      const data = await api("POST", "/api/backup/restore", { backup: parsed.backup || parsed });
      applyState(data, ["settingsBox", "kontrolTop", "kontakDetail", "kontakMemory", "simForm"]);
      toast("backup dipulihkan");
    });
    event.target.value = "";
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.id === "presetInput") {
    event.preventDefault();
    void runAction(() => actions["preset-add"]());
  }
  if (event.key === "Enter" && event.target.id === "allowedPhoneInput") {
    event.preventDefault();
    void runAction(() => actions["allowed-phone-add"]());
  }
  if (event.key === "Escape") closeDrawer();
});

document.querySelectorAll(".rail-btn[data-rail]").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.rail === "chat") {
      document.body.dataset.view = "chat";
      document.querySelectorAll(".rail-btn[data-rail]").forEach((item) => item.classList.toggle("active", item.dataset.rail === "chat"));
      document.body.classList.remove("chat-open");
      setMobileView("chat");
      closeDrawer();
    } else {
      openPanel(button.dataset.rail);
    }
  });
});
document.querySelectorAll(".bottom-nav button").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.nav === "chat") document.body.classList.remove("chat-open");
    setMobileView(button.dataset.nav);
  });
});
el("drawerBackdrop").addEventListener("click", closeDrawer);
el("backButton").addEventListener("click", () => {
  leaveMobileChat(false);
});
window.addEventListener("popstate", () => {
  handlingPopstate = true;
  const statusModal = el("statusModal");
  const modal = el("accountModal");
  const drawer = el("contactInfoDrawer");
  if (statusModal && !statusModal.classList.contains("hidden")) {
    closeStatusModal(true);
  } else if (modal && !modal.classList.contains("hidden")) {
    closeAccountModal(true);
  } else if (drawer && drawer.classList.contains("open")) {
    closeInfoDrawer(true);
  } else if (document.body.classList.contains("chat-open")) {
    leaveMobileChat(true);
  }
  handlingPopstate = false;
});
function openPersonaForActiveChat() {
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  const contact = contactForChat(chat);
  if (contact) {
    ui.selectedContactId = contact.id;
    ui.contactView = "edit";
    dirtyGuards.delete("kontakDetail");
    dirtyGuards.delete("kontakMemory");
    renderKontak(["kontakDetail", "kontakMemory"]);
  } else if (chat) {
    const phoneDigits = String(chat.jid || "").split("@")[0];
    const existing = S.contacts.find((item) => String(item.phone || "").replace(/\D/g, "") === phoneDigits || String(item.pnJid || "").split("@")[0] === phoneDigits);
    if (existing) {
      ui.selectedContactId = existing.id;
      ui.contactView = "edit";
      dirtyGuards.delete("kontakDetail");
      dirtyGuards.delete("kontakMemory");
      renderKontak(["kontakDetail", "kontakMemory"]);
      openPanel("kontak");
      return;
    }
    ui.contactView = "list";
    dirtyGuards.delete("kontakAdd");
    renderKontak(["kontakAdd"]);
    const details = el("kontakAddDetails");
    if (details) details.open = true;
    const nameField = el("newContactName");
    const phoneField = el("newContactPhone");
    if (nameField) nameField.value = chatDisplayName(chat).replace(/^Chat /, "");
    if (phoneField) phoneField.value = String(chat.jid || "").split("@")[0];
  }
  openPanel("kontak");
}

const CONV_ICONS = {
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
  select: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
  theme: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="8.5" cy="10.5" r="1" fill="currentColor"/><circle cx="15.5" cy="10.5" r="1" fill="currentColor"/><circle cx="12" cy="15.5" r="1" fill="currentColor"/></svg>',
  export: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>'
};

async function exportChat(jid) {
  if (!jid) return;
  const chat = S.chats.find((item) => item.jid === jid);
  const chatName = chat ? chatDisplayName(chat) : jid.split("@")[0];
  const data = await api("GET", "/api/messages?jid=" + encodeURIComponent(jid) + "&limit=10000");
  const list = data && Array.isArray(data.messages) ? data.messages : [];
  if (!list.length) {
    toast("belum ada pesan untuk diekspor");
    return;
  }
  const lines = list.map((msg) => {
    const stamp = new Date(msg.createdAt).toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const sender = msg.senderName || (msg.fromMe ? (activeAccount()?.ownerName || "Pemilik") : chatName);
    const suffix = msg.deletedBySender ? " (dihapus pengirim)" : "";
    return `[${stamp}] ${sender}: ${msg.text || ""}${suffix}`;
  });
  const safeName = chatName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "obrolan";
  const today = new Date().toISOString().slice(0, 10);
  const blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `chat-${safeName}-${today}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("obrolan diekspor (" + list.length + " pesan)");
}

function closeConvPanel() {
  el("convPanel").classList.add("hidden");
  el("convPanel").innerHTML = "";
}

function closeInfoDrawer(fromPopstate) {
  const drawer = el("contactInfoDrawer");
  const backdrop = el("infoDrawerBackdrop");
  const wasOpen = Boolean(drawer && drawer.classList.contains("open"));
  if (drawer) {
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
  }
  if (backdrop) {
    backdrop.classList.remove("open");
    backdrop.setAttribute("aria-hidden", "true");
  }
  if (wasOpen && !fromPopstate) popMobileLayer("info");
}

function renderInfoKontak() {
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  const drawer = el("contactInfoDrawer");
  if (!chat || !drawer) return false;
  const contact = contactForChat(chat);
  const name = chatDisplayName(chat);
  const initial = (name || "?").trim().slice(0, 1).toUpperCase() || "?";
  const phoneText = contact && contact.phone ? "+" + contact.phone : maskPhone(chat.jid);
  const memories = contact ? S.memories.filter((item) => item.contactId === contact.id) : [];
  const proposals = contact ? S.proposals.filter((item) => item.contactId === contact.id) : [];
  const connected = contact ? Boolean(contact.pnJid || contact.lidJid) : true;
  const modeValue = contact ? (contact.mode === "block" ? "off" : contact.mode === "draft" ? "auto" : contact.mode) : "";
  const allowedByScope = isChatAllowedByScope(chat, contact);
  drawer.innerHTML = `
    <div class="info-drawer-head">
      <button type="button" class="ghost icon-btn" data-info-close aria-label="Tutup">&#10005;</button>
      <h3>info kontak</h3>
    </div>
    <div class="info-drawer-body">
      <div class="info-card info-hero">
        <div class="info-avatar" ${avatarStyle(name)}>${esc(initial)}</div>
        <div class="info-hero-name">${esc(name)}</div>
        <div class="info-hero-phone">${esc(phoneText)}</div>
        <div class="info-pills">
          ${contact ? `<span class="chip accent">${esc(LEVEL_LABELS[contact.level] || contact.level)}</span>
          <span class="chip ${modeValue === "off" ? "danger-chip" : ""}">mode ${esc(MODE_LABELS[modeValue] || modeValue)}</span>` : `<span class="chip">belum jadi kontak</span>`}
          ${!allowedByScope ? `<span class="chip warn">di luar daftar balas</span>` : ""}
          ${chat.pinned ? `<span class="chip">disematkan</span>` : ""}
          ${chat.archived ? `<span class="chip">diarsipkan</span>` : ""}
        </div>
      </div>
      ${!allowedByScope ? `
      <div class="info-card info-notice">
        <div class="info-section-title">di luar daftar balas</div>
        <p>mode hanya terpilih lagi aktif, orang ini belum masuk daftar yang boleh dibalas bot</p>
        <button type="button" class="primary" data-info-allow-chat>masukkan ke daftar</button>
      </div>` : ""}
      ${contact ? `
      <div class="info-card">
        <div class="info-section-title">mode balas</div>
        <div class="info-mode-pills">
          ${["auto", "off"].map((mode) => `<button type="button" class="${modeValue === mode ? "active" : ""}" data-info-mode="${mode}">${esc(MODE_LABELS[mode])}</button>`).join("")}
        </div>
      </div>` : ""}
      <div class="info-card">
        <div class="info-section-title">tentang kontak</div>
        <div class="info-kv-list">
          <div class="info-kv">
            <span class="info-kv-label">level</span>
            <span class="info-kv-value ${contact ? "" : "muted"}">${esc(contact ? (LEVEL_LABELS[contact.level] || contact.level) : "belum diatur")}</span>
          </div>
          <div class="info-kv">
            <span class="info-kv-label">inside joke</span>
            <span class="info-kv-value ${contact && contact.insideJokes ? "" : "muted"}">${esc(contact && contact.insideJokes ? contact.insideJokes : "belum diisi")}</span>
          </div>
          <div class="info-kv">
            <span class="info-kv-label">catatan</span>
            <span class="info-kv-value ${contact && contact.notes ? "" : "muted"}">${esc(contact && contact.notes ? contact.notes : "belum ada catatan")}</span>
          </div>
          ${contact ? `
          <div class="info-kv">
            <span class="info-kv-label">koneksi kontak</span>
            <span class="info-kv-value ${connected ? "" : "muted"}">${connected ? "tersambung" : "belum nyambung, tunggu dia chat duluan"}</span>
          </div>` : ""}
        </div>
      </div>
      <div class="info-card">
        <div class="info-section-title">ringkasan obrolan</div>
        <div class="info-stats">
          <div class="info-stat-box"><span>pesan tersimpan</span><strong>${esc(ui.messages.length)}</strong></div>
          <div class="info-stat-box"><span>chat terakhir</span><strong>${esc(chat.lastAt ? fmtChatTime(chat.lastAt) : "belum ada")}</strong></div>
        </div>
      </div>
      ${contact ? `
      <div class="info-card">
        <div class="info-section-title">yang bot ingat (${memories.length})</div>
        ${memories.length ? `<div class="info-memory-list">${memories.map((memory) => `<div class="info-memory-item">${esc(memory.text)}</div>`).join("")}</div>` : `<p class="muted">belum ada ingatan tersimpan</p>`}
        ${proposals.length ? `<p class="muted" style="margin-top:8px">${proposals.length} usulan ingatan menunggu persetujuan di menu edit persona</p>` : ""}
      </div>` : ""}
      <div class="info-card info-actions">
        <button type="button" class="primary" data-info-persona style="margin-bottom:6px">${contact ? "edit persona" : "jadikan kontak"}</button>
        ${contact ? `<button type="button" class="info-action-btn" data-info-test="${esc(contact.id)}"><span class="menu-icon">${CONV_ICONS.info}</span>tes persona</button>` : ""}
        <button type="button" class="info-action-btn" data-info-chat-action="${chat.pinned ? "unpin" : "pin"}"><span class="menu-icon">${MENU_ICONS.pin}</span>${chat.pinned ? "lepas sematan" : "sematkan chat"}</button>
        <button type="button" class="info-action-btn" data-info-chat-action="${chat.archived ? "unarchive" : "archive"}"><span class="menu-icon">${MENU_ICONS.archive}</span>${chat.archived ? "buka arsip" : "arsipkan chat"}</button>
        <button type="button" class="info-action-btn" data-info-export-chat><span class="menu-icon">${CONV_ICONS.export}</span>ekspor obrolan</button>
        <button type="button" class="info-action-btn" data-info-chat-action="clear"><span class="menu-icon">${MENU_ICONS.clear}</span>bersihkan obrolan</button>
        <button type="button" class="info-action-btn danger" data-info-chat-action="delete"><span class="menu-icon">${MENU_ICONS.trash}</span>hapus obrolan</button>
      </div>
    </div>`;
  return true;
}

function openInfoKontak() {
  closeConvPanel();
  closeChatMenu();
  if (!renderInfoKontak()) return;
  const drawer = el("contactInfoDrawer");
  const backdrop = el("infoDrawerBackdrop");
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  if (backdrop) {
    backdrop.classList.add("open");
    backdrop.setAttribute("aria-hidden", "false");
  }
  pushMobileLayer("info");
}

function openTemaObrolan() {
  const panel = el("convPanel");
  const colors = [
    ["bawaan", ""], ["krem", "#efeae2"], ["hijau muda", "#d9fdd3"], ["biru muda", "#dff2f7"],
    ["pink muda", "#fbe9f0"], ["ungu muda", "#e4e9fb"], ["gelap", "#0b141a"], ["hitam", "#000000"]
  ];
  const current = chatThemes()[ui.activeJid] || "";
  panel.innerHTML = `
    <div class="conv-panel-head"><strong>tema obrolan</strong><button type="button" class="ghost icon-btn" data-conv-close aria-label="Tutup">&#10005;</button></div>
    <p class="muted">latar obrolan ini saja, chat lain ga ikut berubah</p>
    <div class="theme-swatches">${colors.map(([label, color]) => `<button type="button" class="${current === color ? "active" : ""}" data-theme-color="${esc(color)}"><span style="background:${color || "var(--panel-softer)"}"></span>${esc(label)}</button>`).join("")}</div>`;
  panel.classList.remove("hidden");
}

el("convPanel").addEventListener("click", (event) => {
  if (event.target.closest("[data-conv-close]")) closeConvPanel();
  if (event.target.closest("[data-conv-persona]")) {
    closeConvPanel();
    openPersonaForActiveChat();
  }
  const swatch = event.target.closest("[data-theme-color]");
  if (swatch && ui.activeJid) {
    const themes = chatThemes();
    if (swatch.dataset.themeColor) themes[ui.activeJid] = swatch.dataset.themeColor;
    else delete themes[ui.activeJid];
    localStorage.setItem("chatThemes", JSON.stringify(themes));
    applyChatTheme();
    openTemaObrolan();
  }
});

el("infoDrawerBackdrop").addEventListener("click", closeInfoDrawer);

const activeMetaEl = el("activeChatMeta");
if (activeMetaEl) {
  activeMetaEl.addEventListener("click", (event) => {
    if (!ui.activeJid || S.connection.state !== "open") return;
    event.stopPropagation();
    pingActivePresence(ui.activeJid);
  });
}

const convTitleEl = document.querySelector(".conv-title");
if (convTitleEl) {
  convTitleEl.addEventListener("click", () => {
    if (!ui.activeJid) return;
    const drawer = el("contactInfoDrawer");
    if (drawer && drawer.classList.contains("open")) closeInfoDrawer();
    else openInfoKontak();
  });
}

if (el("accountModal")) {
  el("accountModal").addEventListener("click", (event) => {
    if (event.target.id === "accountModal") closeAccountModal();
  });
}

if (el("statusModal")) {
  el("statusModal").addEventListener("click", (event) => {
    if (event.target.id === "statusModal") closeStatusModal();
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeInfoDrawer();
    closeChatMenu();
    closeAccountModal();
    closeStatusModal();
    closeQuotaPopover();
  }
});

el("contactInfoDrawer").addEventListener("click", async (event) => {
  if (event.target.closest("[data-info-close]")) {
    closeInfoDrawer();
    return;
  }
  if (event.target.closest("[data-info-persona]")) {
    closeInfoDrawer();
    openPersonaForActiveChat();
    return;
  }
  if (event.target.closest("[data-info-allow-chat]") && ui.activeJid) {
    const chat = S.chats.find((item) => item.jid === ui.activeJid);
    const contact = contactForChat(chat);
    const current = settings();
    await runAction(async () => {
      if (contact) {
        const nextIds = [...new Set([...current.replyAllowedContactIds, contact.id])];
        await saveSettings({ ...current, replyAllowedContactIds: nextIds }, ["kontrolTop"], "dimasukkan ke daftar balas");
        await ensureContactAutoMode(contact);
      } else if (chat) {
        const rawPhone = (chat.jid && chat.jid.endsWith("@s.whatsapp.net") ? chat.jid.split("@")[0] : (chat.altJid && chat.altJid.endsWith("@s.whatsapp.net") ? chat.altJid.split("@")[0] : ""));
        const phone = normalizePhoneJs(rawPhone);
        if (!phone) {
          toast("simpan sebagai kontak dulu biar bisa dimasukkan");
          return;
        }
        const nextPhones = [...new Set([...current.replyAllowedPhones, phone])];
        await saveSettings({ ...current, replyAllowedPhones: nextPhones }, ["kontrolTop"], "nomor dimasukkan ke daftar balas");
      }
      renderInfoKontak();
    });
    return;
  }
  const testButton = event.target.closest("[data-info-test]");
  if (testButton) {
    closeInfoDrawer();
    void runAction(() => actions["contact-test"]({ dataset: { id: testButton.dataset.infoTest } }));
    return;
  }
  const modeButton = event.target.closest("[data-info-mode]");
  if (modeButton && ui.activeJid) {
    const chat = S.chats.find((item) => item.jid === ui.activeJid);
    const contact = contactForChat(chat);
    if (!contact) return;
    const nextMode = modeButton.dataset.infoMode;
    await runAction(async () => {
      const data = await api("PUT", "/api/contacts/" + contact.id, {
        name: contact.name,
        phone: contact.phone || "",
        level: contact.level,
        insideJokes: contact.insideJokes || "",
        notes: contact.notes || "",
        mode: nextMode
      });
      applyState(data);
      const syncResult = await syncAllowedListWithMode(contact.id, nextMode);
      renderInfoKontak();
      toast(modeChangeToast(contact.name, nextMode, syncResult));
    });
    return;
  }
  if (event.target.closest("[data-info-export-chat]") && ui.activeJid) {
    void runAction(() => exportChat(ui.activeJid));
    return;
  }
  const actionButton = event.target.closest("[data-info-chat-action]");
  if (actionButton && ui.activeJid) {
    const jid = ui.activeJid;
    const serverAction = actionButton.dataset.infoChatAction;
    if (serverAction === "clear" && !confirm("bersihkan semua pesan obrolan ini dari dashboard? chatnya tetap ada, WhatsApp asli ga ikut bersih")) return;
    if (serverAction === "delete" && !confirm("hapus obrolan ini dari dashboard? kontak dan personanya tetap ada, chat WhatsApp asli ga ikut kehapus")) return;
    await runAction(async () => {
      const data = await api("POST", "/api/chats/action", { jid, action: serverAction });
      if ((serverAction === "delete" || serverAction === "archive") && ui.activeJid === jid) {
        closeInfoDrawer();
        ui.activeJid = null;
        ui.messages = [];
        document.body.classList.remove("chat-open");
      }
      if (serverAction === "clear" && ui.activeJid === jid) ui.messages = [];
      if (data && data.state) applyState(data.state);
      renderChats();
      renderConversationHead();
      if (ui.activeJid === jid && el("contactInfoDrawer").classList.contains("open")) renderInfoKontak();
      toast(serverAction === "archive" ? "chat diarsipkan"
        : serverAction === "unarchive" ? "arsip dibuka"
        : serverAction === "pin" ? "chat disematkan"
        : serverAction === "unpin" ? "sematan dilepas"
        : serverAction === "clear" ? "obrolan dibersihkan" : "obrolan dihapus dari dashboard");
    });
  }
});

el("convMenuButton").addEventListener("click", (event) => {
  event.stopPropagation();
  closeChatMenu();
  const button = el("convMenuButton");
  const rect = button.getBoundingClientRect();
  const menu = document.createElement("div");
  menu.id = "chatMenu";
  menu.className = "chat-menu";
  menu.innerHTML = `
    <button type="button" data-conv="info"><span class="menu-icon">${CONV_ICONS.info}</span>info kontak</button>
    <button type="button" data-conv="search"><span class="menu-icon">${CONV_ICONS.search}</span>cari pesan</button>
    <button type="button" data-conv="select"><span class="menu-icon">${CONV_ICONS.select}</span>pilih pesan</button>
    <button type="button" data-conv="theme"><span class="menu-icon">${CONV_ICONS.theme}</span>tema obrolan</button>
    <button type="button" data-conv="export"><span class="menu-icon">${CONV_ICONS.export}</span>ekspor obrolan</button>`;
  document.body.appendChild(menu);
  menu.style.left = Math.max(12, rect.right - 240) + "px";
  menu.style.top = (rect.bottom + 6) + "px";
  menu.addEventListener("click", (event) => {
    const item = event.target.closest("[data-conv]");
    if (!item) return;
    closeChatMenu();
    if (item.dataset.conv === "info") openInfoKontak();
    else if (item.dataset.conv === "theme") openTemaObrolan();
    else if (item.dataset.conv === "select") setSelectMode(true);
    else if (item.dataset.conv === "export") void runAction(() => exportChat(ui.activeJid));
    else if (item.dataset.conv === "search") {
      el("convSearch").classList.remove("hidden");
      el("convSearchInput").focus();
    }
  });
});

el("convSearchInput").addEventListener("input", (event) => {
  ui.searchQuery = event.target.value;
  ui.searchIndex = 0;
  renderMessages();
  const hits = [...document.querySelectorAll(".bubble.search-hit")];
  hits.forEach((item, index) => item.classList.toggle("search-current", index === 0));
  if (hits[0]) hits[0].scrollIntoView({ block: "center" });
});
el("convSearchNext").addEventListener("click", () => jumpSearch(1));
el("convSearchPrev").addEventListener("click", () => jumpSearch(-1));
el("convSearchClose").addEventListener("click", () => {
  ui.searchQuery = "";
  el("convSearchInput").value = "";
  el("convSearch").classList.add("hidden");
  renderMessages();
});

el("messageList").addEventListener("click", (event) => {
  if (!ui.selectMode) return;
  const bubble = event.target.closest(".bubble[data-message-id]");
  if (!bubble) return;
  const id = Number(bubble.dataset.messageId);
  if (ui.selectedMessages.has(id)) ui.selectedMessages.delete(id);
  else ui.selectedMessages.add(id);
  updateSelectCount();
  renderMessages();
});
el("selectCancel").addEventListener("click", () => setSelectMode(false));
el("selectCopy").addEventListener("click", async () => {
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  const fallbackSender = chat ? chatDisplayName(chat) : "kontak";
  const lines = ui.messages.filter((message) => ui.selectedMessages.has(message.id)).map((message) => {
    const isAdminMsg = message.fromMe && (message.senderName === "admin" || message.category === "admin");
    const sender = message.fromMe ? (isAdminMsg ? "admin" : (message.senderName || "bot")) : (message.senderName || fallbackSender);
    const stamp = fmtDateTime(message.createdAt);
    return `[${stamp}] ${sender}: ${message.text}`;
  });
  if (!lines.length) return toast("belum ada pesan dipilih");
  await navigator.clipboard.writeText(lines.join("\n"));
  toast(lines.length + " pesan disalin");
});

if (el("replyPreview")) {
  el("replyPreview").addEventListener("click", (event) => {
    if (event.target.closest("[data-reply-cancel]")) setReplyTarget(null);
  });
}

if (el("messageList")) {
  el("messageList").addEventListener("click", (event) => {
    const replyBtn = event.target.closest("[data-reply-id]");
    if (replyBtn) {
      const id = Number(replyBtn.dataset.replyId);
      const msg = ui.messages.find((item) => item.id === id);
      if (msg) setReplyTarget(msg);
      return;
    }
    const saveStickerBtn = event.target.closest("[data-save-sticker]");
    if (saveStickerBtn) {
      const mediaUrl = saveStickerBtn.dataset.saveSticker || "";
      if (!mediaUrl) return;
      const tag = prompt("kasih label stiker ini (contoh: ketawa, santai, kaget):");
      if (!tag || !tag.trim()) return;
      void runAction(async () => {
        const data = await api("POST", "/api/stickers", { mediaUrl, tag: tag.trim() });
        stickerCache = Array.isArray(data.stickers) ? data.stickers : [];
        renderStickers();
        toast("stiker disimpan ke koleksi bot");
      });
      return;
    }
    const reactOpenBtn = event.target.closest("[data-react-open]");
    if (reactOpenBtn) {
      const waId = reactOpenBtn.dataset.reactOpen || "";
      ui.reactPickerWaId = ui.reactPickerWaId === waId ? null : waId;
      renderMessages(true);
      return;
    }
    const reactPickBtn = event.target.closest("[data-react-pick]");
    if (reactPickBtn) {
      void sendReactionFor(reactPickBtn.dataset.waId || "", reactPickBtn.dataset.reactPick || "");
      return;
    }
    const reactToggleBtn = event.target.closest("[data-react-toggle]");
    if (reactToggleBtn) {
      void sendReactionFor(reactToggleBtn.dataset.waId || "", reactToggleBtn.dataset.reactToggle || "");
      return;
    }
    const jumpBtn = event.target.closest("[data-quote-jump]");
    if (jumpBtn) {
      const waId = jumpBtn.dataset.quoteJump || "";
      if (!waId) return;
      const nodes = [...document.querySelectorAll(".bubble[data-wa-id]")];
      const targetNode = nodes.find((node) => node.dataset.waId === waId);
      if (targetNode) {
        targetNode.scrollIntoView({ behavior: "smooth", block: "center" });
        targetNode.classList.remove("quote-flash");
        void targetNode.offsetWidth;
        targetNode.classList.add("quote-flash");
        setTimeout(() => targetNode.classList.remove("quote-flash"), 1400);
      }
    }
  });
}

if (el("chatComposer")) {
  el("chatComposer").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = el("chatComposerInput");
    const text = input ? input.value.trim() : "";
    if (!ui.activeJid || !text) return;
    const quotedWaId = ui.replyTarget && ui.replyTarget.chatJid === ui.activeJid ? ui.replyTarget.waId : null;
    void runAction(async () => {
      const sendBtn = el("chatComposerSend");
      if (sendBtn) sendBtn.disabled = true;
      try {
        const data = await api("POST", "/api/chats/send", { jid: ui.activeJid, text, quotedWaId });
        if (input) input.value = "";
        setReplyTarget(null);
        if (data && data.state) applyState(data.state);
        await loadMessages(ui.activeJid);
      } finally {
        if (sendBtn) sendBtn.disabled = false;
      }
    });
  });
}
el("selectDelete").addEventListener("click", async () => {
  const ids = [...ui.selectedMessages];
  if (!ids.length) return toast("belum ada pesan dipilih");
  if (!confirm("hapus " + ids.length + " pesan ini dari dashboard? WhatsApp asli ga ikut kehapus")) return;
  const data = await api("POST", "/api/messages/delete", { ids });
  ui.messages = ui.messages.filter((message) => !ui.selectedMessages.has(message.id));
  setSelectMode(false);
  if (data && data.state) applyState(data.state);
  renderMessages();
  toast(ids.length + " pesan dihapus dari dashboard");
});

el("logoutButton").addEventListener("click", () => void runAction(() => actions.logout()));

el("pinForm").addEventListener("submit", (event) => {
  event.preventDefault();
  void runAction(async () => {
    try {
      const data = await api("POST", "/api/login", { pin: el("pinInput").value });
      el("pinInput").value = "";
      el("pinError").classList.add("hidden");
      if (data && (data.chats || data.state)) {
        applyState(data, []);
      } else {
        await loadState([]);
      }
      toast("masuk, selamat datang lagi");
    } catch (error) {
      el("pinError").classList.remove("hidden");
      el("pinInput").select();
    }
  });
});

function connectEvents() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  const events = new EventSource("/api/events?account=" + encodeURIComponent(ui.accountId || "utama"));
  eventSource = events;
  const refresh = () => scheduleLoadState();
  events.addEventListener("state", (event) => {
    try {
      applyState(JSON.parse(event.data), []);
    } catch (error) {
      refresh();
    }
  });
  events.addEventListener("accounts", (event) => {
    try {
      const accounts = JSON.parse(event.data);
      if (Array.isArray(accounts)) {
        S.accounts = accounts;
        renderAccounts();
      }
    } catch {}
  });
  events.addEventListener("connection", (event) => {
    try {
      const data = JSON.parse(event.data);
      const conn = data.connection || data;
      const targetAccount = data.accountId || ui.accountId;
      if (targetAccount === ui.accountId) {
        S.connection = { state: conn.state, qrDataUrl: conn.qrDataUrl ?? null };
        renderConnection();
        renderConversationHead();
      }
      if (Array.isArray(S.accounts)) {
        const found = S.accounts.find((item) => item.id === targetAccount);
        if (found) {
          found.connectionState = conn.state;
          renderAccounts();
        }
      }
    } catch (error) {
      refresh();
    }
  });
  events.addEventListener("presence", (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data && data.jid) {
        const incomingKeys = Array.isArray(data.jids) && data.jids.length ? data.jids : [data.jid];
        incomingKeys.filter(Boolean).forEach((key) => ui.presenceByJid.set(key, data));
        const activeChat = S.chats.find((item) => item.jid === ui.activeJid);
        const activeContact = activeChat ? contactForChat(activeChat) : null;
        const activeKeys = presenceKeysFor(activeChat, activeContact);
        if (incomingKeys.some((key) => activeKeys.includes(key))) {
          if (presenceCheckTimer) { clearTimeout(presenceCheckTimer); presenceCheckTimer = null; }
          ui.presenceCheckingJid = null;
          presenceCheckedEmpty.delete(ui.activeJid);
          renderConversationHead();
        }
      }
    } catch {}
  });
  events.addEventListener("receipt", (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data && data.waId && data.chatJid === ui.activeJid) {
        const found = ui.messages.find((item) => item.waId === data.waId);
        if (found && Number(data.receiptStatus) > Number(found.receiptStatus || 0)) {
          found.receiptStatus = Number(data.receiptStatus);
          renderMessages(true);
        }
      }
    } catch {}
  });
  events.addEventListener("reaction", (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data && data.waId && data.chatJid === ui.activeJid) {
        const found = ui.messages.find((item) => item.waId === data.waId);
        if (found && data.reactions && typeof data.reactions === "object") {
          found.reactions = data.reactions;
          renderMessages(true);
        }
      }
    } catch {}
  });
  events.addEventListener("message_deleted", (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data && data.waId && data.chatJid === ui.activeJid) {
        const found = ui.messages.find((item) => item.waId === data.waId);
        if (found) {
          found.deletedBySender = true;
          renderMessages(true);
        }
      }
    } catch {}
  });
  events.addEventListener("chats", (event) => {
    try {
      const data = JSON.parse(event.data);
      const chats = Array.isArray(data) ? data : data.chats;
      if (Array.isArray(chats)) {
        S.chats = chats;
        renderChats();
        renderConversationHead();
      } else {
        refresh();
      }
    } catch (error) {
      refresh();
    }
  });
  events.addEventListener("message", (event) => {
    try {
      const data = JSON.parse(event.data);
      const message = data.message || data;
      if (message && message.chatJid === ui.activeJid && message.text !== undefined) {
        if (!ui.messages.some((item) => item.id === message.id)) {
          ui.messages.push(message);
          renderMessages();
        }
      }
    } catch (error) {
      refresh();
    }
    refresh();
  });
  events.addEventListener("log", (event) => {
    try {
      const data = JSON.parse(event.data);
      const log = data.log || data;
      if (log && log.message) {
        S.logs.push(log);
        S.logs = S.logs.slice(-200);
        renderLogs();
      } else {
        refresh();
      }
    } catch (error) {
      refresh();
    }
  });
  events.addEventListener("contacts", refresh);
  events.onerror = () => {
    el("connectionText").textContent = "dashboard lagi nyambung ulang";
  };
}

document.addEventListener("click", (event) => {
  const delBtn = event.target.closest("[data-sticker-del]");
  if (!delBtn) return;
  const id = Number(delBtn.dataset.stickerDel);
  if (!Number.isFinite(id)) return;
  void runAction(async () => {
    const data = await api("POST", "/api/stickers/delete", { id });
    stickerCache = Array.isArray(data.stickers) ? data.stickers : [];
    renderStickers();
    toast("stiker dihapus dari koleksi");
  });
});

document.addEventListener("submit", (event) => {
  if (event.target.id !== "stickerUploadForm") return;
  event.preventDefault();
  const tagInput = el("stickerTagInput");
  const fileInput = el("stickerFileInput");
  const tag = tagInput ? tagInput.value.trim() : "";
  const file = fileInput && fileInput.files ? fileInput.files[0] : null;
  if (!tag || !file) return;
  if (file.size > 600000) return toast("ukuran file .webp maksimal 600KB");
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = String(reader.result || "");
    if (!dataUrl.startsWith("data:image/webp;base64,")) return toast("file harus format .webp");
    void runAction(async () => {
      const data = await api("POST", "/api/stickers", { dataUrl, tag });
      stickerCache = Array.isArray(data.stickers) ? data.stickers : [];
      renderStickers();
      toast("stiker ditambahkan ke koleksi bot");
    });
  };
  reader.readAsDataURL(file);
});

applyRailState();
renderAll([]);
void loadState([]);
connectEvents();
