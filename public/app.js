const LEVELS = ["negative", "stranger", "kenalan", "akrab", "super"];
const LEVEL_LABELS = { negative: "negatif", stranger: "asing", kenalan: "kenalan", akrab: "akrab", super: "super akrab" };
const MODE_LABELS = { auto: "auto", draft: "draf", off: "mati", block: "blokir" };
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
  return S.contacts.find((item) => item.id === id) || null;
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
  renderSimulator(force);
  renderPengaturan(force);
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
  const query = ui.search.trim().toLowerCase();
  const chats = S.chats.filter((chat) => {
    if (!query) return true;
    return (chatDisplayName(chat) + " " + (chat.lastMessage || "")).toLowerCase().includes(query);
  });
  el("chatCount").textContent = S.chats.length + " chat";
  el("emptyChats").classList.toggle("hidden", chats.length > 0);
  el("emptyChats").textContent = S.chats.length ? "ga ada yang cocok" : "belum ada chat masuk";
  el("chatList").innerHTML = chats.map((chat) => {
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
  el("openContactButton").classList.toggle("hidden", !contact);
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
    return divider + `
      <div class="bubble ${message.fromMe ? "me" : ""}">
        ${!message.fromMe && message.senderName ? `<span class="sender">${esc(message.senderName)}</span>` : ""}
        <span class="bubble-text">${esc(message.text)}</span>
        <span class="bubble-meta">
          ${message.category ? `<span class="chip">${esc(message.category)}</span>` : ""}
          <time>${esc(fmtTime(message.createdAt))}${message.fromMe ? ` <span class="tick">&#10003;&#10003;</span>` : ""}</time>
        </span>
      </div>`;
  }).join("");
  box.scrollTop = box.scrollHeight;
}

function segmented(name, value, options) {
  return `<div class="segmented" role="group">${options.map((option) => `
    <button type="button" class="${option.value === value ? "active" : ""}" data-action="${esc(name)}" data-value="${esc(option.value)}">${esc(option.label)}</button>`).join("")}</div>`;
}

function renderKontrol(force) {
  ensureSkeleton("pane-kontrol", `
    <div id="kontrolHead"></div>
    <div id="kontrolTop" data-guard="kontrolTop"></div>
    <div id="draftsBox"></div>
    <div id="usageBox"></div>
    <div id="logsBox"></div>`);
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
          <strong>Saklar bot</strong>
          <small>koneksi WhatsApp tetap hidup walau ini mati, chat tetap masuk kotak masuk</small>
        </span>
        <input id="botSwitch" type="checkbox" ${S.botEnabled ? "checked" : ""}>
        <span class="switch"></span>
      </label>
      <div class="field">
        <span class="field-label">Mode global</span>
        ${segmented("global-mode", current.globalMode, [
          { value: "auto", label: "auto kirim" },
          { value: "draft", label: "draf dulu" },
          { value: "off", label: "mati" }
        ])}
        <span class="hint">mode per kontak bisa menimpa ini, blokir selalu menang</span>
      </div>
    </div>
    <div class="block">
      <div class="block-head"><h3>Status lu</h3></div>
      <p class="muted">${status.status ? "aktif: " + esc(status.status) + (status.expiresAt ? ", sampai " + esc(fmtTime(status.expiresAt)) : ", sampai diganti") : "status kosong, bot jawab biasa"}</p>
      <div class="row">
        <input id="statusInput" type="text" maxlength="80" placeholder="misal lagi makan" value="${esc(status.status || "")}">
        <select id="statusMinutes" aria-label="Masa berlaku status" style="flex:0 0 128px">
          <option value="">sampai diganti</option>
          <option value="15">15 menit</option>
          <option value="30">30 menit</option>
          <option value="60">1 jam</option>
          <option value="180">3 jam</option>
        </select>
      </div>
      <div class="row">
        <button type="button" class="primary" data-action="status-save">simpan status</button>
        <button type="button" data-action="status-clear">kosongkan</button>
      </div>
      <div class="field">
        <span class="field-label">Preset cepat</span>
        <div class="preset-list">
          ${S.presets.map((preset) => `
            <span class="preset-chip ${preset === status.status ? "active" : ""}">
              <button type="button" data-action="preset-use" data-value="${esc(preset)}">${esc(preset)}</button>
              <button type="button" class="preset-del" data-action="preset-del" data-value="${esc(preset)}" aria-label="Hapus preset">&#10005;</button>
            </span>`).join("") || `<span class="muted">belum ada preset</span>`}
        </div>
        <div class="row">
          <input id="presetInput" type="text" maxlength="40" placeholder="preset baru, misal kuliah">
          <button type="button" data-action="preset-add">tambah</button>
        </div>
      </div>
    </div>`;
}

function renderDrafts() {
  const drafts = S.drafts.filter((draft) => draft.status === "pending" || !draft.status);
  document.querySelectorAll("[data-draft-text]").forEach((field) => {
    draftTextCache.set(field.dataset.draftText, field.value);
  });
  if (focusInside("draftsBox")) return;
  el("draftsBox").innerHTML = `
    <div class="block draft-block ${drafts.length ? "has-drafts" : ""}">
      <div class="block-head">
        <h3>Draf menunggu</h3>
        <span class="chip ${drafts.length ? "warn" : ""}">${drafts.length} draf</span>
      </div>
      ${drafts.length ? drafts.map((draft) => {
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
      }).join("") : `<p class="muted">ga ada draf, semua aman</p>`}
    </div>`;
}

function renderUsage() {
  const usage = S.usage || { models: [], today: {} };
  const models = Array.isArray(usage.models) ? usage.models : [];
  const today = usage.today || {};
  const thresholds = [...settings().quotaWarnPercents].map(Number).filter((item) => item > 0).sort((a, b) => b - a);
  const warnAt = thresholds[0] ?? 20;
  const dangerAt = thresholds[thresholds.length - 1] ?? 5;
  el("usageBox").innerHTML = `
    <div class="block">
      <div class="block-head"><h3>Kuota hari ini</h3></div>
      <div class="stat-grid">
        <div class="stat"><strong>${esc(today.total ?? 0)}</strong><span>total</span></div>
        <div class="stat"><strong>${esc(today.friend ?? 0)}</strong><span>teman</span></div>
        <div class="stat"><strong>${esc(today.admin ?? 0)}</strong><span>admin</span></div>
        <div class="stat"><strong>${esc(models.filter((model) => model.enabled).length)}</strong><span>model aktif</span></div>
      </div>
      ${models.length ? models.map((model) => {
        const remaining = Math.max(0, Math.min(100, Number(model.remainingPercent ?? 100)));
        const level = remaining <= dangerAt ? "danger-bar" : remaining <= warnAt ? "warn" : "";
        return `
        <div class="usage-row">
          <div class="usage-top">
            <strong>${esc(model.label || model.name)}</strong>
            <span class="muted">${model.enabled ? "aktif" : "mati"}, bobot ${esc(model.weight ?? 0)}</span>
          </div>
          <div class="bar ${level}"><span style="width:${remaining}%"></span></div>
          <div class="usage-top">
            <span class="muted">terpakai ${esc(model.usedToday ?? 0)} dari ${esc(model.dailyQuota ?? 0)}, error ${esc(model.errorsToday ?? 0)}</span>
            <span class="usage-big">${esc(Math.round(remaining))}<span>%</span></span>
          </div>
          ${remaining <= warnAt ? `<span class="chip ${remaining <= dangerAt ? "danger-chip" : "warn"}">peringatan, sisa kuota tinggal ${esc(Math.round(remaining))}%</span>` : ""}
        </div>`;
      }).join("") : `<p class="muted">belum ada data model</p>`}
    </div>`;
}

function renderLogs() {
  const logs = [...S.logs].slice(-120).reverse();
  el("logsBox").innerHTML = `
    <div class="block">
      <div class="block-head"><h3>Riwayat log</h3><span class="muted">${S.logs.length} baris</span></div>
      <div class="log-list">
        ${logs.length ? logs.map((log) => `
          <div class="log-item ${log.level === "error" ? "error" : log.level === "warn" ? "warn" : ""}">
            <time>${esc(fmtTime(log.createdAt))}</time>${esc(log.message)}
          </div>`).join("") : `<p class="muted">belum ada log</p>`}
      </div>
    </div>`;
}

function levelOptions(selected) {
  return LEVELS.map((level) => `<option value="${level}" ${level === selected ? "selected" : ""}>${LEVEL_LABELS[level]}</option>`).join("");
}

function modeOptions(selected, includeBlock) {
  const modes = includeBlock ? ["auto", "draft", "off", "block"] : ["auto", "draft", "off"];
  return modes.map((mode) => `<option value="${mode}" ${mode === selected ? "selected" : ""}>${MODE_LABELS[mode]}</option>`).join("");
}

function levelSlider(id, level) {
  const index = Math.max(0, LEVELS.indexOf(level));
  return `
    <div class="field">
      <span class="field-label">Level kedekatan: <span class="level-now" id="${id}Label">${esc(LEVEL_LABELS[LEVELS[index]])}</span></span>
      <input id="${id}" type="range" min="0" max="4" step="1" value="${index}" data-level-slider="${id}">
      <div class="level-scale">${LEVELS.map((item, itemIndex) => `<span class="${itemIndex === index ? "active" : ""}">${esc(LEVEL_LABELS[item])}</span>`).join("")}</div>
    </div>`;
}

function sliderLevel(id) {
  const field = el(id);
  if (!field) return "kenalan";
  return LEVELS[Math.max(0, Math.min(4, Number(field.value) || 0))];
}

function renderKontak(force) {
  ensureSkeleton("pane-kontak", `
    <div id="kontakHead"></div>
    <div id="kontakAdd" data-guard="kontakAdd"></div>
    <div id="kontakList"></div>
    <div id="kontakDetail" data-guard="kontakDetail"></div>
    <div id="kontakMemory" data-guard="kontakMemory"></div>`);
  el("kontakHead").innerHTML = pageHead(S.contacts.length + " kontak tersimpan", `kontak <span>lu</span>`, "level kedekatan dan inside joke tiap orang diatur di sini");
  if (!guardBlocked("kontakAdd", force)) renderKontakAdd();
  renderKontakList();
  if (!guardBlocked("kontakDetail", force)) renderKontakDetail();
  if (!guardBlocked("kontakMemory", force)) renderKontakMemory();
}

function renderKontakAdd() {
  el("kontakAdd").innerHTML = `
    <form class="block" data-form="contact-add">
      <div class="block-head"><h3>Tambah kontak</h3></div>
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
      <div class="grid-2">
        <div class="field">
          <label for="newContactLevel">Level</label>
          <select id="newContactLevel">${levelOptions("kenalan")}</select>
        </div>
        <div class="field">
          <label for="newContactMode">Mode</label>
          <select id="newContactMode">${modeOptions("auto", true)}</select>
        </div>
      </div>
      <button type="submit" class="primary">tambah kontak</button>
    </form>`;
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
        </button>`).join("") : `<p class="muted">belum ada kontak, tambah di atas ya</p>`}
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
      ${levelSlider("editContactLevel", contact.level)}
      <div class="field">
        <label for="editContactJokes">Inside joke</label>
        <textarea id="editContactJokes" rows="2" placeholder="candaan internal yang boleh dipakai bot">${esc(contact.insideJokes || "")}</textarea>
      </div>
      <div class="field">
        <label for="editContactNotes">Catatan</label>
        <textarea id="editContactNotes" rows="2" placeholder="hal penting soal orang ini">${esc(contact.notes || "")}</textarea>
      </div>
      <div class="field">
        <label for="editContactMode">Mode balas</label>
        <select id="editContactMode">${modeOptions(contact.mode, true)}</select>
        <span class="hint">blokir artinya bot diam total ke orang ini</span>
      </div>
      <p class="muted">
        ${contact.pnJid ? "nomor terhubung" : "nomor belum terhubung"},
        ${contact.lidJid ? "LID sudah ketemu" : "LID belum ketemu"}
      </p>
      <div class="row wrap">
        <button type="submit" class="primary">simpan kontak</button>
        <button type="button" data-action="contact-resolve" data-id="${esc(contact.id)}">cari LID</button>
        <button type="button" class="danger" data-action="contact-delete" data-id="${esc(contact.id)}">hapus</button>
      </div>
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
    <div class="block">
      <div class="block-head"><h3>Usulan ingatan</h3><span class="chip ${proposals.length ? "warn" : ""}">${proposals.length}</span></div>
      ${proposals.length ? proposals.map((proposal) => `
        <article class="proposal-item">
          <div class="card-meta">
            ${proposal.kind ? `<span class="chip accent">${esc(proposal.kind)}</span>` : ""}
            ${proposal.source ? `<span class="chip">${esc(proposal.source)}</span>` : ""}
            <span class="muted small-text">${esc(fmtDateTime(proposal.createdAt))}</span>
          </div>
          <p>${esc(proposal.text)}</p>
          <div class="row">
            <button type="button" class="primary small" data-action="proposal-approve" data-id="${esc(proposal.id)}">setujui</button>
            <button type="button" class="danger small" data-action="proposal-reject" data-id="${esc(proposal.id)}">tolak</button>
          </div>
        </article>`).join("") : `<p class="muted">ga ada usulan buat ${esc(contact.name)}</p>`}
    </div>
    <div class="block">
      <div class="block-head"><h3>Ingatan ${esc(contact.name)}</h3><span class="muted">${memories.length} catatan</span></div>
      ${memories.length ? memories.map((memory) => `
        <article class="memory-item">
          <div class="card-meta">
            ${memory.kind ? `<span class="chip accent">${esc(memory.kind)}</span>` : ""}
            ${memory.source ? `<span class="chip">${esc(memory.source)}</span>` : ""}
            <span class="muted small-text">${esc(fmtDateTime(memory.createdAt))}${memory.expiresAt ? ", kedaluwarsa " + esc(fmtDateTime(memory.expiresAt)) : ""}</span>
          </div>
          <textarea data-memory-text="${esc(memory.id)}" rows="2" aria-label="Teks ingatan">${esc(memory.text)}</textarea>
          <div class="row">
            <button type="button" class="small" data-action="memory-save" data-id="${esc(memory.id)}">simpan edit</button>
            <button type="button" class="danger small" data-action="memory-delete" data-id="${esc(memory.id)}">hapus</button>
          </div>
        </article>`).join("") : `<p class="muted">belum ada ingatan tersimpan</p>`}
      <form data-form="memory-add" class="field">
        <label for="newMemoryText">Tambah ingatan manual</label>
        <textarea id="newMemoryText" rows="2" required placeholder="misal lagi skripsi, jangan diajak main dulu"></textarea>
        <div class="grid-2">
          <select id="newMemoryKind" aria-label="Jenis ingatan">
            <option value="fact">fakta</option>
            <option value="preference">kesukaan</option>
            <option value="event">kejadian</option>
            <option value="inside_joke">inside joke</option>
            <option value="note">catatan</option>
          </select>
          <input id="newMemoryDays" type="number" min="0" max="3650" placeholder="kedaluwarsa, hari (kosong = selamanya)">
        </div>
        <button type="submit" class="primary">simpan ingatan</button>
      </form>
    </div>`;
}

function renderSimulator(force) {
  ensureSkeleton("pane-simulator", `
    <div id="simHead"></div>
    <div id="simForm" data-guard="simForm"></div>
    <div id="simResults"></div>
    <div id="simExamples"></div>`);
  el("simHead").innerHTML = pageHead("simulasi doang, ga ngirim apa pun", `coba <span>balasan</span>`, "tes persona dan level kedekatan tanpa ganggu siapa pun");
  if (!guardBlocked("simForm", force)) renderSimForm();
  renderSimResults();
  renderSimExamples();
}

function renderSimForm() {
  const status = S.rubyStatus ? S.rubyStatus.status || "" : "";
  el("simForm").innerHTML = `
    <div class="block">
      <div class="block-head"><h3>Pesan contoh</h3></div>
      <div class="field">
        <label for="simContact">Kontak contoh</label>
        <select id="simContact">
          <option value="">manual, tanpa kontak</option>
          ${S.contacts.map((contact) => `<option value="${esc(contact.id)}">${esc(contact.name)} (${esc(LEVEL_LABELS[contact.level] || contact.level)})</option>`).join("")}
        </select>
      </div>
      ${levelSlider("simLevel", "kenalan")}
      <div class="field">
        <label for="simJokes">Inside joke</label>
        <textarea id="simJokes" rows="2" placeholder="candaan internal"></textarea>
      </div>
      <div class="field">
        <label for="simNotes">Catatan kontak</label>
        <textarea id="simNotes" rows="2" placeholder="konteks tambahan"></textarea>
      </div>
      <div class="field">
        <label for="simStatus">Status lu</label>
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
            ${result.category ? `<span class="chip">${esc(result.category)}</span>` : ""}
            ${result.action ? `<span class="chip ${result.action === "send" || result.action === "reply" ? "accent" : "warn"}">${esc(result.action)}</span>` : ""}
            ${result.model ? `<span class="chip">${esc(result.model)}</span>` : ""}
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
    <div class="block">
      <div class="block-head"><h3>Contoh tes tersimpan</h3><span class="muted">${S.simulatorExamples.length}</span></div>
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
    </div>`;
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
  return `
    <div class="field">
      <label for="${id}">${esc(label)}</label>
      <select id="${id}">${options.map((option) => `<option value="${esc(option.value)}" ${option.value === value ? "selected" : ""}>${esc(option.label)}</option>`).join("")}</select>
      ${hint ? `<span class="hint">${esc(hint)}</span>` : ""}
    </div>`;
}

function renderPengaturan(force) {
  ensureSkeleton("pane-pengaturan", `<div id="settingsHead"></div><div id="settingsBox" data-guard="settingsBox"></div>`);
  if (guardBlocked("settingsBox", force)) return;
  el("settingsHead").innerHTML = pageHead("semua aturan bisa diubah", `atur <span>botnya</span>`, "perilaku, batas, model, tema, backup, dan PIN");
  const current = settings();
  const models = [...current.models];
  while (models.length < 2) models.push({ name: "", label: "", weight: 1, enabled: true, dailyQuota: 100 });
  const warn = [...current.quotaWarnPercents].map(Number).sort((a, b) => b - a);
  const theme = current.theme;
  const backupFiles = S.backup && Array.isArray(S.backup.files) ? S.backup.files : [];
  el("settingsBox").innerHTML = `
    <form data-form="settings">
      <div class="block">
        <div class="block-head"><h3>Perilaku balas</h3></div>
        ${selectField("setGlobalMode", "Mode global", current.globalMode, [
          { value: "auto", label: "auto kirim" },
          { value: "draft", label: "draf dulu, lu yang setujui" },
          { value: "off", label: "mati" }
        ])}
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
            <label for="setAdminPhone">Nomor admin (lu)</label>
            <input id="setAdminPhone" type="tel" value="${esc(current.adminPhone || "")}" placeholder="08xxxxxxxxxx" autocomplete="off">
            <span class="hint">chat dari nomor ini dianggap perintah admin</span>
          </div>
        </div>
      </div>
      <div class="block">
        <div class="block-head"><h3>Batas request harian</h3></div>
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
          { value: "selected", label: "cuma kontak terpilih" }
        ])}
        ${switchField("setLearning", "Auto learning", "bot ngusulin ingatan baru dari obrolan, tetap lu yang setujui", current.learningEnabled)}
      </div>
      <div class="block">
        <div class="block-head"><h3>Model AI</h3></div>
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
      </div>
      <div class="block">
        <div class="block-head"><h3>Tema</h3></div>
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
        <p class="hint muted">tema langsung kelihatan, jangan lupa simpan pengaturan</p>
      </div>
      <div class="block">
        <div class="block-head"><h3>Backup</h3></div>
        ${switchField("setBackupEnabled", "Backup otomatis", "simpan salinan data berkala", current.backupEnabled)}
        <div class="grid-2">
          ${numberField("setBackupInterval", "Tiap berapa jam", current.backupIntervalHours, "", 1, 720)}
          ${numberField("setBackupKeep", "Simpan berapa file", current.backupKeep, "", 1, 100)}
        </div>
        <p class="muted">backup terakhir: ${esc(fmtDateTime(S.backup ? S.backup.lastAt : null))}</p>
        ${backupFiles.length ? `<p class="muted small-text">${backupFiles.map((file) => esc(typeof file === "string" ? file : file.name || "")).join(", ")}</p>` : ""}
        <div class="row wrap">
          <button type="button" data-action="backup-run">backup sekarang</button>
          <a class="button-link" href="/api/backup/download">unduh backup</a>
          <label class="file-label">pulihkan dari file<input id="restoreFile" type="file" accept="application/json,.json"></label>
        </div>
      </div>
      <div class="block">
        <div class="block-head"><h3>PIN dashboard</h3></div>
        <p class="muted">${S.auth.pinSet ? "PIN sudah terpasang" : "belum ada PIN, dashboard kebuka bebas"}</p>
        <div class="row">
          <input id="newPin" type="password" inputmode="numeric" autocomplete="new-password" placeholder="PIN baru">
          <button type="button" data-action="pin-set">pasang PIN</button>
        </div>
        ${S.auth.pinSet ? `<div class="row wrap">
          <button type="button" class="danger" data-action="pin-remove">hapus PIN</button>
          <button type="button" data-action="logout">keluar dari dashboard</button>
        </div>` : ""}
      </div>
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
    globalMode: el("setGlobalMode").value,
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
    await saveSettings({ ...settings(), globalMode: target.dataset.value }, ["kontrolTop"], "mode global diganti");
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
    dirtyGuards.delete("kontakDetail");
    dirtyGuards.delete("kontakMemory");
    renderKontak(["kontakDetail", "kontakMemory"]);
  },
  "contact-resolve": async (target) => {
    target.disabled = true;
    target.textContent = "lagi nyari";
    const data = await api("POST", "/api/contacts/" + encodeURIComponent(target.dataset.id) + "/resolve", {});
    applyState(data, ["kontakDetail"]);
    toast(data && data.contact && data.contact.lidJid ? "LID ketemu" : "LID belum ketemu, coba lagi nanti");
  },
  "contact-delete": async (target) => {
    const contact = contactById(target.dataset.id);
    if (!window.confirm("hapus kontak " + (contact ? contact.name : "") + "? ingatannya ikut hilang")) return;
    const data = await api("DELETE", "/api/contacts/" + encodeURIComponent(target.dataset.id));
    if (ui.selectedContactId === target.dataset.id) ui.selectedContactId = null;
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
    el("simContact").value = example.contactId || "";
    const index = Math.max(0, LEVELS.indexOf(example.level));
    el("simLevel").value = index;
    el("simLevelLabel").textContent = LEVEL_LABELS[LEVELS[index]];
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
    const data = await api("POST", "/api/contacts", {
      name: el("newContactName").value.trim(),
      phone: el("newContactPhone").value.trim(),
      level: el("newContactLevel").value,
      insideJokes: "",
      notes: "",
      mode: el("newContactMode").value
    });
    if (data && data.contact) ui.selectedContactId = data.contact.id;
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
    const days = el("newMemoryDays").value ? Number(el("newMemoryDays").value) : null;
    const data = await api("POST", "/api/memories", {
      contactId: contact.id,
      text: el("newMemoryText").value.trim(),
      kind: el("newMemoryKind").value,
      expiresDays: days
    });
    applyState(data, ["kontakMemory"]);
    toast("ingatan ditambah");
  },
  "settings": async () => {
    await saveSettings(collectSettings(), ["settingsBox", "kontrolTop"], "pengaturan disimpan");
  }
};

document.addEventListener("click", (event) => {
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
  const slider = event.target.closest("[data-level-slider]");
  if (slider) {
    const label = el(slider.dataset.levelSlider + "Label");
    if (label) label.textContent = LEVEL_LABELS[LEVELS[Number(slider.value)]] || "";
    const scale = slider.parentElement.querySelectorAll(".level-scale span");
    scale.forEach((item, index) => item.classList.toggle("active", index === Number(slider.value)));
  }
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
  if (event.target.id === "simContact") {
    const contact = contactById(event.target.value);
    if (contact) {
      const index = Math.max(0, LEVELS.indexOf(contact.level));
      el("simLevel").value = index;
      el("simLevelLabel").textContent = LEVEL_LABELS[LEVELS[index]];
      el("simJokes").value = contact.insideJokes || "";
      el("simNotes").value = contact.notes || "";
    }
  }
  if (["setThemePreset", "setThemeMode"].includes(event.target.id)) {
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

document.querySelectorAll(".tab[data-tab]").forEach((tab) => {
  tab.addEventListener("click", () => setTab(tab.dataset.tab));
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
el("drawerButton").addEventListener("click", () => openPanel(ui.tab));
el("drawerClose").addEventListener("click", closeDrawer);
el("drawerBackdrop").addEventListener("click", closeDrawer);
el("backButton").addEventListener("click", () => document.body.classList.remove("chat-open"));
el("openContactButton").addEventListener("click", () => {
  const chat = S.chats.find((item) => item.jid === ui.activeJid);
  const contact = contactForChat(chat);
  if (contact) {
    ui.selectedContactId = contact.id;
    dirtyGuards.delete("kontakDetail");
    dirtyGuards.delete("kontakMemory");
    renderKontak(["kontakDetail", "kontakMemory"]);
  }
  openPanel("kontak");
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
