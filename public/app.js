const LEVELS = ["negative", "stranger", "kenalan", "akrab", "super"];
const LEVEL_LABELS = { negative: "negatif", stranger: "asing", kenalan: "kenalan", akrab: "akrab", super: "super akrab" };
const MODE_LABELS = { auto: "auto", draft: "draf", off: "diam", block: "blokir" };
const CONNECTION_LABELS = {
  starting: "menyiapkan koneksi",
  qr: "menunggu pindai QR",
  connecting: "menghubungkan ke WhatsApp",
  open: "WhatsApp terhubung",
  closed: "koneksi putus, mencoba lagi",
  logged_out: "sesi keluar, perlu pindai ulang"
};
const DEFAULT_SETTINGS = {
  globalMode: "draft",
  replyDelayMinMs: 3000,
  replyDelayMaxMs: 9000,
  mergeWindowMs: 4000,
  readReceipts: true,
  typingIndicator: true,
  splitBubbles: true,
  manualPauseMinutes: 30,
  holdBehavior: "draft",
  groupMode: "ignore",
  adminPhone: "",
  contextMessages: 20,
  limits: { friendDaily: 200, perContactDaily: 40, adminDaily: 100, totalDaily: 300 },
  models: [],
  quotaWarnPercents: [20, 5],
  lowQuotaMode: "draft",
  learningEnabled: true,
  backupEnabled: true,
  backupIntervalHours: 24,
  backupKeep: 7,
  theme: { preset: "wa-light", mode: "light", accent: "#00a884", chatBg: "#efeae2", design: "streak-wa" }
};

let S = {
  connection: { state: "starting", qrDataUrl: null },
  botEnabled: false,
  rubyStatus: { status: "", expiresAt: null },
  presets: [],
  chats: [],
  logs: [],
  settings: structuredClone(DEFAULT_SETTINGS),
  contacts: [],
  drafts: [],
  memories: [],
  proposals: [],
  usage: { models: [], today: { total: 0, friend: 0, admin: 0 } },
  simulatorExamples: [],
  auth: { pinSet: false, authenticated: true },
  backup: { lastAt: null, files: [] }
};

const ui = {
  activeJid: null,
  messages: [],
  tab: "kontrol",
  search: "",
  selectedContactId: null,
  contactView: "list",
  showArchived: false,
  selectMode: false,
  selectedMessages: new Set(),
  searchQuery: "",
  searchIndex: 0,
  simResults: [],
  simBusy: false
};
const dirtyGuards = new Set();
const draftTextCache = new Map();
let toastTimer = null;
let stateTimer = null;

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
  if (chat.name && !/^\d{7,}$/.test(String(chat.name).replace(/[\s+-]/g, ""))) return chat.name;
  const contact = contactForChat(chat);
  if (contact && contact.name) return contact.name;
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

function toast(message) {
  const box = el("toast");
  box.textContent = message;
  box.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add("hidden"), 3200);
}

async function api(method, url, body) {
  const options = { method, headers: {} };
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
  return merged;
}

function applyTheme(theme) {
  const safe = { ...DEFAULT_SETTINGS.theme, ...(theme || {}) };
  document.body.dataset.preset = safe.preset || "wa-light";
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
  if (!Array.isArray(S.chats)) S.chats = [];
  if (!Array.isArray(S.contacts)) S.contacts = [];
  if (!Array.isArray(S.drafts)) S.drafts = [];
  if (!Array.isArray(S.memories)) S.memories = [];
  if (!Array.isArray(S.proposals)) S.proposals = [];
  if (!Array.isArray(S.logs)) S.logs = [];
  if (!Array.isArray(S.presets)) S.presets = [];
  if (!Array.isArray(S.simulatorExamples)) S.simulatorExamples = [];
  if (!S.usage || typeof S.usage !== "object") S.usage = { models: [], today: { total: 0, friend: 0, admin: 0 } };
  if (!S.auth || typeof S.auth !== "object") S.auth = { pinSet: false, authenticated: true };
  if (!S.backup || typeof S.backup !== "object") S.backup = { lastAt: null, files: [] };
  if (!S.connection || typeof S.connection !== "object") S.connection = { state: "starting", qrDataUrl: null };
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

async function loadMessages(jid) {
  if (!jid) {
    ui.messages = [];
    renderMessages();
    return;
  }
  try {
    const data = await api("GET", "/api/messages?jid=" + encodeURIComponent(jid));
    if (ui.activeJid !== jid) return;
    ui.messages = Array.isArray(data.messages) ? data.messages : [];
    renderMessages();
  } catch (error) {
    toast("gagal memuat pesan");
  }
}

function renderAll(force) {
  applyTheme(settings().theme);
  renderAuth();
  renderConnection();
  renderChats();
  renderConversationHead();
  renderKontrol(force);
  renderKontak(force);
  renderLanjutan(force);
  renderTabBadges();
}

function renderAuth() {
  const locked = Boolean(S.auth.pinSet && !S.auth.authenticated);
  el("pinOverlay").classList.toggle("hidden", !locked);
  el("logoutButton").classList.toggle("hidden", !(S.auth.pinSet && S.auth.authenticated));
  if (locked) setTimeout(() => el("pinInput").focus(), 50);
}

function renderConnection() {
  el("connectionText").textContent = CONNECTION_LABELS[S.connection.state] || S.connection.state || "menghubungkan";
  const showQr = S.connection.state === "qr" && S.connection.qrDataUrl;
  el("qrBox").classList.toggle("hidden", !showQr);
  if (showQr && el("qrImage").src !== S.connection.qrDataUrl) el("qrImage").src = S.connection.qrDataUrl;
  el("botBadge").textContent = S.botEnabled ? "bot nyala" : "bot mati";
  el("botBadge").classList.toggle("off", !S.botEnabled);
}

function renderTabBadges() {
  const waiting = S.drafts.filter((draft) => draft.status === "pending" || !draft.status).length;
  document.querySelectorAll(".tab[data-tab], .rail-btn[data-rail]").forEach((tab) => {
    const old = tab.querySelector(".tab-count");
    if (old) old.remove();
    if ((tab.dataset.tab === "kontrol" || tab.dataset.rail === "kontrol") && waiting > 0) {
      const badge = document.createElement("span");
      badge.className = "tab-count";
      badge.textContent = waiting;
      tab.appendChild(badge);
    }
  });
}

function renderChats() {
  const waiting = S.drafts.filter((draft) => draft.status === "pending" || !draft.status).length;
  el("draftBanner").innerHTML = waiting ? `<button type="button" class="draft-banner" data-action="open-bot">${waiting} draf menunggu, ketuk buat mutusin</button>` : "";
  const query = ui.search.trim().toLowerCase();
  const archivedCount = S.chats.filter((chat) => chat.archived).length;
  const chats = S.chats.filter((chat) => {
    if (chat.archived && !ui.showArchived && !query) return false;
    if (!query) return true;
    return (chatDisplayName(chat) + " " + (chat.lastMessage || "")).toLowerCase().includes(query);
  });
  el("chatCount").textContent = S.chats.length + " chat";
  el("emptyChats").classList.toggle("hidden", chats.length > 0);
  el("emptyChats").textContent = S.chats.length ? "ga ada yang cocok" : "belum ada chat masuk";
  const archivedRow = archivedCount && !query ? `<button type="button" class="archived-row" data-action="toggle-archived"><span class="menu-icon">${MENU_ICONS.archive}</span>diarsipkan<span class="archived-count">${archivedCount}</span><span class="archived-chevron">${ui.showArchived ? "&#9650;" : "&#9660;"}</span></button>` : "";
  el("chatList").innerHTML = archivedRow + chats.map((chat) => {
    const name = chatDisplayName(chat);
    const contact = contactForChat(chat);
    const initial = (name || "?").trim().slice(0, 1).toUpperCase() || "?";
    return `
      <button type="button" class="chat-item ${chat.jid === ui.activeJid ? "active" : ""}" data-action="chat-open" data-jid="${esc(chat.jid)}">
        <span class="chat-avatar" ${avatarStyle(name)}>${esc(initial)}</span>
        <span class="chat-main">
          <span class="chat-name-row">
            <span class="chat-name">${esc(name)}</span>
            ${contact && contact.mode !== "auto" ? `<span class="chip ${contact.mode === "block" ? "danger-chip" : "warn"}">${esc(MODE_LABELS[contact.mode] || contact.mode)}</span>` : ""}
          </span>
          <span class="chat-preview">${esc(chat.lastMessage || "")}</span>
        </span>
        <span class="chat-side">
          <span class="chat-time ${chat.unread ? "fresh" : ""}">${esc(fmtChatTime(chat.lastAt))}</span>
          ${chat.unread ? `<span class="unread">${esc(chat.unread)}</span>` : ""}
          ${chat.pinned ? `<span class="pin-mark">${MENU_ICONS.pin}</span>` : ""}
        </span>
      </button>`;
  }).join("");
}

function renderConversationHead() {
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  const contact = contactForChat(chat);
  el("activeChatName").textContent = chat ? chatDisplayName(chat) : "Kotak masuk";
  if (!chat) {
    el("activeChatMeta").textContent = "pilih chat di kiri";
  } else if (contact) {
    el("activeChatMeta").textContent = "level " + (LEVEL_LABELS[contact.level] || contact.level) + ", mode " + (MODE_LABELS[contact.mode] || contact.mode);
  } else {
    el("activeChatMeta").textContent = "belum jadi kontak, " + maskPhone(chat.jid);
  }
  el("convMenuButton").classList.toggle("hidden", !chat);
  applyChatTheme();
}

function renderMessages() {
  const box = el("messageList");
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
    return divider + `
      <div class="bubble ${message.fromMe ? "me" : ""} ${ui.selectMode ? "selectable" : ""} ${ui.selectedMessages.has(message.id) ? "selected" : ""} ${hit ? "search-hit" : ""}" data-message-id="${esc(message.id)}">
        ${ui.selectMode ? `<span class="select-dot">${ui.selectedMessages.has(message.id) ? "&#10003;" : ""}</span>` : ""}
        ${!message.fromMe && message.senderName ? `<span class="sender">${esc(message.senderName)}</span>` : ""}
        <span class="bubble-text">${esc(message.text)}</span>
        <span class="bubble-meta">
          <time>${esc(fmtTime(message.createdAt))}${message.fromMe ? ` <span class="tick">&#10003;&#10003;</span>` : ""}</time>
        </span>
      </div>`;
  }).join("");
  if (!ui.searchQuery) box.scrollTop = box.scrollHeight;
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
  renderMessages();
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
    <div id="draftsBox"></div>
    <div id="kontrolTop" data-guard="kontrolTop"></div>
    <div id="usageBox"></div>
    <div id="logsBox"></div>
    <button type="button" class="lanjutan-btn" data-action="open-lanjutan">Lanjutan, tes balasan dan pengaturan teknis</button>`);
  renderKontrolHead();
  if (!guardBlocked("kontrolTop", force)) renderKontrolTop();
  renderDrafts();
  renderUsage();
  renderLogs();
}

function pageHead(label, title, sub) {
  return `<div class="page-head"><p class="page-label">${esc(label)}</p><h2 class="page-title">${title}</h2><p class="page-sub">${esc(sub)}</p></div>`;
}

function renderKontrolHead() {
  const waiting = S.drafts.filter((draft) => draft.status === "pending" || !draft.status).length;
  const title = waiting ? `${waiting} draf <span>menunggu</span>` : `bot lagi <span>jaga</span>`;
  const sub = waiting ? "ajakan dan topik sensitif ga dijawab bot sebelum lu putuskan" : "ga ada yang nunggu, semua aman";
  el("kontrolHead").innerHTML = pageHead((CONNECTION_LABELS[S.connection.state] || "dashboard lokal") + (S.botEnabled ? ", bot nyala" : ", bot mati"), title, sub);
}

function renderKontrolTop() {
  const current = settings();
  const status = S.rubyStatus || { status: "", expiresAt: null };
  el("kontrolTop").innerHTML = `
    <div class="block">
      <label class="switch-row">
        <span class="switch-text">
          <strong>${S.botEnabled ? "bot nyala" : "bot mati"}</strong>
          <small>chat tetap masuk walau bot mati</small>
        </span>
        <input id="botSwitch" type="checkbox" ${S.botEnabled ? "checked" : ""}>
        <span class="switch"></span>
      </label>
      <div class="field">
        <span class="field-label">Cara balas</span>
        ${segmented("global-mode", current.globalMode === "auto" ? "auto" : "draft", [
          { value: "auto", label: "langsung kirim" },
          { value: "draft", label: "draf dulu" }
        ])}
        <span class="hint">ajakan selalu jadi draf, apa pun pilihannya</span>
      </div>
    </div>
    <div class="block">
      <div class="block-head"><h3>Status lu</h3></div>
      <p class="muted">${status.status ? "aktif: " + esc(status.status) + (status.expiresAt ? ", sampai " + esc(fmtTime(status.expiresAt)) : ", sampai diganti") : "status kosong, bot jawab biasa"}</p>
      <input id="statusInput" type="text" maxlength="80" placeholder="misal lagi makan" value="${esc(status.status || "")}">
      ${pillField("statusMinutes", "Berlaku", "", [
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
      <div class="field">
        <span class="field-label">Preset cepat</span>
        <div class="preset-list">
          ${S.presets.map((preset) => `
            <span class="preset-chip ${preset === status.status ? "active" : ""}">
              <button type="button" data-action="preset-use" data-value="${esc(preset)}">${esc(preset)}</button>
            </span>`).join("") || `<span class="muted">belum ada preset</span>`}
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
        </details>
      </div>
    </div>`;
}

function renderDrafts() {
  const drafts = S.drafts.filter((draft) => draft.status === "pending" || !draft.status);
  document.querySelectorAll("[data-draft-text]").forEach((field) => {
    draftTextCache.set(field.dataset.draftText, field.value);
  });
  if (focusInside("draftsBox")) return;
  if (!drafts.length) {
    el("draftsBox").innerHTML = "";
    return;
  }
  el("draftsBox").innerHTML = `
    <div class="block draft-block ${drafts.length ? "has-drafts" : ""}">
      <div class="block-head">
        <h3>Draf menunggu</h3>
        <span class="chip ${drafts.length ? "warn" : ""}">${drafts.length} draf</span>
      </div>
      ${drafts.map((draft) => {
        const contact = contactById(draft.contactId);
        const chat = S.chats.find((item) => item.jid === draft.chatJid);
        const who = contact ? contact.name : (chat ? chatDisplayName(chat) : "chat " + maskPhone(draft.chatJid));
        const text = draftTextCache.has(String(draft.id)) ? draftTextCache.get(String(draft.id)) : (draft.draftText || "");
        return `
        <article class="card">
          <div class="card-meta">
            <strong>${esc(who)}</strong>
            ${draft.category ? `<span class="chip accent">${esc(draft.category)}</span>` : ""}
            <span class="muted small-text">${esc(fmtDateTime(draft.createdAt))}</span>
          </div>
          ${draft.incomingText ? `<div class="incoming">${esc(draft.incomingText)}</div>` : ""}
          ${draft.reason ? `<p class="muted">${esc(draft.reason)}</p>` : ""}
          <textarea data-draft-text="${esc(draft.id)}" rows="3" aria-label="Teks draf">${esc(text)}</textarea>
          <div class="row">
            <button type="button" class="primary" data-action="draft-approve" data-id="${esc(draft.id)}">setujui kirim</button>
            <button type="button" class="danger" data-action="draft-reject" data-id="${esc(draft.id)}">tolak</button>
          </div>
        </article>`;
      }).join("")}
    </div>`;
}

function renderUsage() {
  const usage = S.usage || { models: [], today: {} };
  const models = Array.isArray(usage.models) ? usage.models : [];
  const today = usage.today || {};
  const thresholds = [...settings().quotaWarnPercents].map(Number).filter((item) => item > 0).sort((a, b) => b - a);
  const warnAt = thresholds[0] ?? 20;
  const lowest = models.length ? Math.min(...models.map((model) => Number(model.remainingPercent ?? 100))) : 100;
  const quotaText = lowest <= warnAt ? `jatah balasan sisa ${Math.round(lowest)}%` : "jatah balasan aman";
  el("usageBox").innerHTML = `<p class="summary-line">hari ini ${esc(today.total ?? 0)} balasan, ${quotaText}</p>`;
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
  const value = mode === "block" ? "off" : (mode || "auto");
  return pillField(id, "Mode balas", value, ["auto", "draft", "off"].map((item) => ({ value: item, label: MODE_LABELS[item] })), "diam artinya bot ga balas orang ini sama sekali");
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
  el("kontakList").innerHTML = `
    <div class="block">
      <div class="block-head"><h3>Kontak tersimpan</h3><span class="muted">${S.contacts.length} orang</span></div>
      ${S.contacts.length ? S.contacts.map((contact) => `
        <button type="button" class="contact-item ${contact.id === ui.selectedContactId ? "active" : ""}" data-action="contact-select" data-id="${esc(contact.id)}">
          <span class="chat-avatar" ${avatarStyle(contact.name)}>${esc((contact.name || "?").trim().slice(0, 1).toUpperCase() || "?")}</span>
          <span class="chat-main">
            <span class="chat-name">${esc(contact.name)}</span>
            <span class="contact-sub">${esc(maskPhone(contact.phone))}, ${esc(LEVEL_LABELS[contact.level] || contact.level)}, mode ${esc(MODE_LABELS[contact.mode] || contact.mode)}</span>
          </span>
          ${S.proposals.some((item) => item.contactId === contact.id) ? `<span class="chip warn">usulan</span>` : ""}
        </button>`).join("") : `<p class="muted">belum ada kontak</p>`}
    </div>`;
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

function renderLanjutan(force) {
  ensureSkeleton("pane-lanjutan", `
    <div id="lanjutanHead"></div>
    <div id="simHead"></div>
    <div id="simForm" data-guard="simForm"></div>
    <div id="simResults"></div>
    <div id="simExamples"></div>
    <div id="settingsHead"></div>
    <div id="settingsBox" data-guard="settingsBox"></div>`);
  el("lanjutanHead").innerHTML = pageHead("jarang disentuh", `lanjut<span>an</span>`, "tes balasan dan pengaturan teknis, semua di sini");
  renderSimulator(force);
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
  const theme = current.theme;
  const backupFiles = S.backup && Array.isArray(S.backup.files) ? S.backup.files : [];
  el("settingsBox").innerHTML = `
    <form data-form="settings">
      <details class="block fold">
        <summary>Perilaku balas</summary>
        <div class="grid-2">
          ${numberField("setDelayMin", "Jeda balas minimum (detik)", Math.round(current.replyDelayMinMs / 1000), "bot nunggu dulu biar ga kaya robot", 0, 120)}
          ${numberField("setDelayMax", "Jeda balas maksimum (detik)", Math.round(current.replyDelayMaxMs / 1000), "acak di antara dua angka ini", 0, 180)}
        </div>
        <div class="grid-2">
          ${numberField("setMergeWindow", "Gabung pesan (detik)", Math.round(current.mergeWindowMs / 1000), "pesan beruntun digabung jadi satu konteks", 0, 60)}
          ${numberField("setManualPause", "Jeda setelah lu balas manual (menit)", current.manualPauseMinutes, "bot minggir dulu kalau lu lagi chat sendiri", 0, 1440)}
        </div>
        ${switchField("setReadReceipts", "Tanda dibaca", "centang biru pas bot baca pesan", current.readReceipts)}
        ${switchField("setTyping", "Indikator mengetik", "tampil lagi mengetik sebelum balas", current.typingIndicator)}
        ${switchField("setSplitBubbles", "Pecah bubble", "balasan panjang dipecah jadi beberapa bubble", current.splitBubbles)}
        ${selectField("setHoldBehavior", "Kalau ada ajakan ketemuan atau telepon", current.holdBehavior, [
          { value: "draft", label: "jadi draf, lu yang putuskan" },
          { value: "silent", label: "diam, ga dibalas" }
        ])}
        ${selectField("setGroupMode", "Pesan grup", current.groupMode, [
          { value: "ignore", label: "abaikan total" },
          { value: "log", label: "catat di log aja" }
        ])}
        <div class="grid-2">
          ${numberField("setContextMessages", "Pesan konteks terakhir", current.contextMessages, "yang dikirim ke model tiap balas", 1, 100)}
          <div class="field">
            <label for="setAdminPhone">Nomor kedua lu</label>
            <input id="setAdminPhone" type="tel" value="${esc(current.adminPhone || "")}" placeholder="08xxxxxxxxxx" autocomplete="off">
            <span class="hint">chat dari nomor ini bisa perintah bot</span>
          </div>
        </div>
      </details>
      <details class="block fold">
        <summary>Batas request harian</summary>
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
        ${selectField("setLowQuotaMode", "Kalau kuota hampir habis", current.lowQuotaMode, [
          { value: "normal", label: "tetap normal" },
          { value: "draft", label: "semua jadi draf" },
          { value: "stop", label: "berhenti balas" },
          { value: "selected", label: "cuma super akrab dan nomor kedua lu" }
        ])}
        ${switchField("setLearning", "Auto learning", "bot ngusulin ingatan baru dari obrolan, tetap lu yang setujui", current.learningEnabled)}
      </details>
      <details class="block fold">
        <summary>Model AI</summary>
        ${models.map((model, index) => `
          <div class="model-card" data-model-row="${index}">
            <div class="block-head"><strong>Model ${index + 1}</strong></div>
            <div class="grid-2">
              <div class="field">
                <label>Nama model</label>
                <input class="m-name" type="text" value="${esc(model.name || "")}" placeholder="nama teknis model">
              </div>
              <div class="field">
                <label>Label tampil</label>
                <input class="m-label" type="text" value="${esc(model.label || "")}" placeholder="nama enak dibaca">
              </div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label>Bobot</label>
                <input class="m-weight" type="number" min="0" max="100" value="${esc(model.weight ?? 1)}">
                <span class="hint">makin besar makin sering dipilih</span>
              </div>
              <div class="field">
                <label>Kuota harian</label>
                <input class="m-quota" type="number" min="0" max="1000000" value="${esc(model.dailyQuota ?? 100)}">
              </div>
            </div>
            <label class="switch-row">
              <span class="switch-text"><strong>Aktif</strong><small>model ini ikut dipakai</small></span>
              <input class="m-enabled" type="checkbox" ${model.enabled ? "checked" : ""}>
              <span class="switch"></span>
            </label>
          </div>`).join("")}
      </details>
      <details class="block fold">
        <summary>Tema</summary>
        <div class="grid-2">
          ${selectField("setThemePreset", "Preset", theme.preset, [
            { value: "wa-dark", label: "WA Dark" },
            { value: "wa-light", label: "WA Light" },
            { value: "midnight", label: "Midnight" },
            { value: "sakura", label: "Sakura" },
            { value: "ocean", label: "Ocean" }
          ])}
          ${selectField("setThemeMode", "Mode", theme.mode, [
            { value: "dark", label: "gelap" },
            { value: "light", label: "terang" }
          ])}
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="setThemeAccent">Warna aksen</label>
            <input id="setThemeAccent" type="color" value="${esc(/^#[0-9a-f]{6}$/i.test(theme.accent || "") ? theme.accent : "#00a884")}">
          </div>
          <div class="field">
            <label for="setThemeChatBg">Latar chat</label>
            <input id="setThemeChatBg" type="color" value="${esc(/^#[0-9a-f]{6}$/i.test(theme.chatBg || "") ? theme.chatBg : "#0b141a")}">
          </div>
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
          <a class="button-link" href="/api/backup/download">unduh backup</a>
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

function collectSettings() {
  const current = settings();
  const models = [...document.querySelectorAll("[data-model-row]")].map((row) => ({
    name: row.querySelector(".m-name").value.trim(),
    label: row.querySelector(".m-label").value.trim(),
    weight: Math.max(0, Number(row.querySelector(".m-weight").value) || 0),
    enabled: row.querySelector(".m-enabled").checked,
    dailyQuota: Math.max(0, Math.round(Number(row.querySelector(".m-quota").value) || 0))
  })).filter((model) => model.name);
  return {
    ...current,
    globalMode: current.globalMode,
    replyDelayMinMs: Math.max(0, Math.round(numValue("setDelayMin", 3) * 1000)),
    replyDelayMaxMs: Math.max(0, Math.round(numValue("setDelayMax", 9) * 1000)),
    mergeWindowMs: Math.max(0, Math.round(numValue("setMergeWindow", 4) * 1000)),
    readReceipts: el("setReadReceipts").checked,
    typingIndicator: el("setTyping").checked,
    splitBubbles: el("setSplitBubbles").checked,
    manualPauseMinutes: Math.max(0, Math.round(numValue("setManualPause", 30))),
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
      preset: el("setThemePreset").value,
      mode: el("setThemeMode").value,
      accent: el("setThemeAccent").value,
      chatBg: el("setThemeChatBg").value,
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
    if (["setThemePreset", "setThemeMode"].includes(target.dataset.target)) {
      document.body.dataset.preset = el("setThemePreset").value;
      document.body.dataset.mode = el("setThemeMode").value;
      document.body.style.removeProperty("--accent");
      document.body.style.removeProperty("--accent-dark");
      document.body.style.removeProperty("--chat-bg");
      const computed = getComputedStyle(document.body);
      const accent = computed.getPropertyValue("--accent").trim();
      const chatBg = computed.getPropertyValue("--chat-bg").trim();
      if (/^#[0-9a-f]{6}$/i.test(accent)) el("setThemeAccent").value = accent;
      if (/^#[0-9a-f]{6}$/i.test(chatBg)) el("setThemeChatBg").value = chatBg;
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
    openPanel("lanjutan");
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
    document.body.classList.add("chat-open");
    renderChats();
    renderConversationHead();
    await loadMessages(ui.activeJid);
    await runAction(async () => {
      const data = await api("POST", "/api/read", { jid: ui.activeJid });
      if (data) applyState(data, []);
    });
  },
  "global-mode": async (target) => {
    await saveSettings({ ...settings(), globalMode: target.dataset.value }, ["kontrolTop"], "cara balas diganti");
  },
  "status-save": async () => {
    const minutes = el("statusMinutes").value ? Number(el("statusMinutes").value) : null;
    const data = await api("POST", "/api/status", { status: el("statusInput").value.trim(), minutes });
    applyState(data, ["kontrolTop"]);
    toast("status disimpan");
  },
  "status-clear": async () => {
    const data = await api("POST", "/api/status", { status: "", minutes: null });
    applyState(data, ["kontrolTop"]);
    toast("status dikosongkan");
  },
  "preset-use": async (target) => {
    const minutesField = el("statusMinutes");
    const minutes = minutesField && minutesField.value ? Number(minutesField.value) : null;
    const data = await api("POST", "/api/status", { status: target.dataset.value, minutes });
    applyState(data, ["kontrolTop"]);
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
    applyState(data, ["kontrolTop"]);
    toast("preset ditambah");
  },
  "preset-del": async (target) => {
    const data = await api("POST", "/api/presets", { presets: S.presets.filter((item) => item !== target.dataset.value) });
    applyState(data, ["kontrolTop"]);
    toast("preset dihapus");
  },
  "draft-approve": async (target) => {
    const field = document.querySelector(`[data-draft-text="${CSS.escape(target.dataset.id)}"]`);
    const text = field ? field.value : "";
    if (!text.trim()) {
      toast("drafnya kosong");
      return;
    }
    target.disabled = true;
    const data = await api("POST", "/api/drafts/" + encodeURIComponent(target.dataset.id) + "/approve", { text });
    draftTextCache.delete(String(target.dataset.id));
    applyState(data, []);
    toast("draf terkirim");
    if (ui.activeJid) void loadMessages(ui.activeJid);
  },
  "draft-reject": async (target) => {
    const data = await api("POST", "/api/drafts/" + encodeURIComponent(target.dataset.id) + "/reject", {});
    draftTextCache.delete(String(target.dataset.id));
    applyState(data, []);
    toast("draf ditolak");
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
    const data = await api("PUT", "/api/contacts/" + encodeURIComponent(contact.id), {
      name: el("editContactName").value.trim(),
      phone: el("editContactPhone").value.trim(),
      level: sliderLevel("editContactLevel"),
      insideJokes: el("editContactJokes").value,
      notes: el("editContactNotes").value,
      mode: el("editContactMode").value
    });
    applyState(data, ["kontakDetail"]);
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
  }
};

const MENU_ICONS = {
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>',
  persona: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 3h6l1 7 3 3H5l3-3z"/></svg>',
  clear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>'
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
  const modeRow = contact ? `<div class="chat-menu-label">mode balas ${esc(contact.name)}</div><div class="chat-menu-modes">${["auto", "draft", "off"].map((mode) => `<button type="button" class="${contact.mode === mode || (mode === "off" && contact.mode === "block") ? "active" : ""}" data-menu-mode="${mode}">${MODE_LABELS[mode]}</button>`).join("")}</div>` : "";
  menu.innerHTML = `
    <button type="button" data-menu="open"><span class="menu-icon">${MENU_ICONS.open}</span>buka chat</button>
    <button type="button" data-menu="persona"><span class="menu-icon">${MENU_ICONS.persona}</span>${contact ? "edit persona" : "jadikan kontak"}</button>
    ${modeRow}
    <div class="chat-menu-sep"></div>
    <button type="button" data-menu="archive"><span class="menu-icon">${MENU_ICONS.archive}</span>${chat.archived ? "buka arsip" : "arsipkan chat"}</button>
    <button type="button" data-menu="pin"><span class="menu-icon">${MENU_ICONS.pin}</span>${chat.pinned ? "lepas sematan" : "sematkan chat"}</button>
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
      const data = await api("PUT", "/api/contacts/" + contact.id, {
        name: contact.name,
        phone: contact.phone || "",
        level: contact.level,
        insideJokes: contact.insideJokes || "",
        notes: contact.notes || "",
        mode: modeButton.dataset.menuMode
      });
      if (data && data.state) applyState(data.state);
      toast("mode balas " + contact.name + " jadi " + MODE_LABELS[modeButton.dataset.menuMode]);
      return;
    }
    if (!button) return;
    const action = button.dataset.menu;
    closeChatMenu();
    if (action === "open") {
      ui.activeJid = jid;
      document.body.classList.add("chat-open");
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
  if (event.target.id === "chatSearch") {
    ui.search = event.target.value;
    renderChats();
  }
  if (["setThemeAccent", "setThemeChatBg"].includes(event.target.id)) {
    applyTheme({
      preset: el("setThemePreset").value,
      mode: el("setThemeMode").value,
      accent: el("setThemeAccent").value,
      chatBg: el("setThemeChatBg").value
    });
  }
});

document.addEventListener("change", (event) => {
  const guard = event.target.closest("[data-guard]");
  if (guard) dirtyGuards.add(guard.dataset.guard);
  if (event.target.id === "botSwitch") {
    const enabled = event.target.checked;
    void runAction(async () => {
      const data = await api("POST", "/api/bot", { enabled });
      applyState(data, ["kontrolTop"]);
      toast(enabled ? "bot nyala" : "bot mati");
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
el("backButton").addEventListener("click", () => document.body.classList.remove("chat-open"));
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
  theme: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="8.5" cy="10.5" r="1" fill="currentColor"/><circle cx="15.5" cy="10.5" r="1" fill="currentColor"/><circle cx="12" cy="15.5" r="1" fill="currentColor"/></svg>'
};

function closeConvPanel() {
  el("convPanel").classList.add("hidden");
  el("convPanel").innerHTML = "";
}

function openInfoKontak() {
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  if (!chat) return;
  const contact = contactForChat(chat);
  const panel = el("convPanel");
  panel.innerHTML = `
    <div class="conv-panel-head"><strong>info kontak</strong><button type="button" class="ghost icon-btn" data-conv-close aria-label="Tutup">&#10005;</button></div>
    <div class="info-rows">
      <div><span>nama</span><strong>${esc(chatDisplayName(chat))}</strong></div>
      <div><span>nomor</span><strong>${esc(contact && contact.phone ? "+" + contact.phone : maskPhone(chat.jid))}</strong></div>
      ${contact ? `<div><span>level</span><strong>${esc(LEVEL_LABELS[contact.level] || contact.level)}</strong></div>
      <div><span>mode balas</span><strong>${esc(MODE_LABELS[contact.mode] || contact.mode)}</strong></div>
      ${contact.insideJokes ? `<div><span>inside joke</span><strong>${esc(contact.insideJokes)}</strong></div>` : ""}
      ${contact.notes ? `<div><span>catatan</span><strong>${esc(contact.notes)}</strong></div>` : ""}` : `<div><span>status</span><strong>belum jadi kontak</strong></div>`}
    </div>
    <button type="button" class="primary" data-conv-persona>${contact ? "edit persona" : "jadikan kontak"}</button>`;
  panel.classList.remove("hidden");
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
    <button type="button" data-conv="theme"><span class="menu-icon">${CONV_ICONS.theme}</span>tema obrolan</button>`;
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
  const texts = ui.messages.filter((message) => ui.selectedMessages.has(message.id)).map((message) => message.text);
  if (!texts.length) return toast("belum ada pesan dipilih");
  await navigator.clipboard.writeText(texts.join("\n"));
  toast(texts.length + " pesan disalin");
});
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
  const events = new EventSource("/api/events");
  const refresh = () => scheduleLoadState();
  events.addEventListener("state", (event) => {
    try {
      applyState(JSON.parse(event.data), []);
    } catch (error) {
      refresh();
    }
  });
  events.addEventListener("connection", (event) => {
    try {
      const data = JSON.parse(event.data);
      S.connection = data.connection || data;
      renderConnection();
    } catch (error) {
      refresh();
    }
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
      } else if (ui.activeJid) {
        void loadMessages(ui.activeJid);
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
  events.addEventListener("drafts", refresh);
  events.addEventListener("contacts", refresh);
  events.onerror = () => {
    el("connectionText").textContent = "dashboard lagi nyambung ulang";
  };
}

renderAll([]);
void loadState([]);
connectEvents();
