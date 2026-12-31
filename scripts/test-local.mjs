import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;

function check(name, condition) {
  console.log(`${condition ? "OK" : "GAGAL"} ${name}`);
  if (!condition) failures += 1;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startServer(port, dataDir) {
  const child = spawn("node", ["--import", "tsx", "src/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      DATA_DIR: dataDir,
      ALLOW_TEST_MESSAGES: "1",
      MOCK_MODEL: "1",
      DISABLE_WHATSAPP: "1",
      GEMINI_API_KEY: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/state`);
      if (response.ok) return { child, base, output: () => output };
    } catch {}
    await sleep(250);
  }
  child.kill();
  throw new Error(`server tidak jalan di ${port}: ${output}`);
}

async function api(base, route, options = {}) {
  const response = await fetch(`${base}${route}`, {
    method: options.method ?? (options.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(options.cookie ? { cookie: options.cookie } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: response.status, data, headers: response.headers };
}

async function sentCount(base) {
  const result = await api(base, "/api/test-sent");
  return result.data.sent.length;
}

async function sendTest(base, body) {
  return api(base, "/api/test-message", { body });
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ruby-wa-test-"));
const dataDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "ruby-wa-restore-"));
let server = await startServer(3219, dataDir);
const base = server.base;

try {
  let state = (await api(base, "/api/state")).data;
  check("state awal jalan", Boolean(state.settings && state.contacts));
  await api(base, "/api/settings", { body: { settings: {
    mergeWindowMs: 80,
    replyDelayMinMs: 0,
    replyDelayMaxMs: 0,
    limits: { friendDaily: 100, perContactDaily: 100, adminDaily: 100, totalDaily: 500 },
    backupEnabled: false
  } } });
  await api(base, "/api/bot", { body: { enabled: true } });
  await api(base, "/api/status", { body: { status: "makan", minutes: 30 } });

  const created = await api(base, "/api/contacts", { body: {
    name: "Dimas", phone: "6281111111111", level: "akrab", insideJokes: "kopi pahit", notes: "", mode: "auto"
  } });
  check("kontak dibuat dari nama dan nomor", created.data.contact?.phone === "6281111111111");

  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "woi lagi apa" });
  await sleep(700);
  let sent = (await api(base, "/api/test-sent")).data.sent;
  check("chat santai dibalas sebagai bot Ruby", sent.length === 1 && sent[0].text.includes("bot-nya Ruby") && sent[0].text.includes("makan"));

  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "besok main yuk, jadi ga" });
  await sleep(500);
  state = (await api(base, "/api/state")).data;
  check("ajakan ditahan jadi draf", state.drafts.some((draft) => draft.category === "ajakan") && await sentCount(base) === 1);

  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "tolong transfer uang sekarang" });
  await sleep(500);
  state = (await api(base, "/api/state")).data;
  check("chat sensitif ditahan jadi draf", state.drafts.some((draft) => draft.category === "sensitif") && await sentCount(base) === 1);

  await sendTest(base, { group: true, text: "halo grup" });
  await sleep(300);
  check("grup diabaikan", await sentCount(base) === 1);

  await sendTest(base, { name: "Spam", phone: "6282222222222", text: "promo judi slot gratis klaim hadiah" });
  await sleep(500);
  check("spam diabaikan", await sentCount(base) === 1);

  const blocked = await api(base, "/api/contacts", { body: {
    name: "Blokir", phone: "6283333333333", level: "akrab", insideJokes: "", notes: "", mode: "block"
  } });
  await sendTest(base, { name: "Blokir", phone: "6283333333333", text: "halo" });
  await sleep(500);
  check("block list bekerja", blocked.data.contact?.mode === "block" && await sentCount(base) === 1);

  await sendTest(base, { name: "Lid", jid: "123456789@lid", altJid: "6281111111111@s.whatsapp.net", text: "halo lagi" });
  await sleep(700);
  state = (await api(base, "/api/state")).data;
  const dimas = state.contacts.find((contact) => contact.phone === "6281111111111");
  check("pencocokan LID lewat remoteJidAlt", dimas?.lidJid === "123456789@lid" && await sentCount(base) === 2);

  await api(base, "/api/settings", { body: { settings: { globalMode: "draft" } } });
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "lagi ngapain" });
  await sleep(700);
  state = (await api(base, "/api/state")).data;
  const draft = state.drafts.find((item) => item.category === "info" || item.category === "santai");
  check("mode draf membuat draf", Boolean(draft) && await sentCount(base) === 2);
  await api(base, `/api/drafts/${draft.id}/approve`, { body: { text: draft.draftText } });
  await sleep(300);
  check("draf disetujui terkirim", await sentCount(base) === 3);
  await api(base, "/api/settings", { body: { settings: { globalMode: "auto", mergeWindowMs: 350 } } });

  const beforeMerge = await sentCount(base);
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "woi" });
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "lagi apa" });
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "jawab dong" });
  await sleep(1200);
  check("pesan beruntun digabung sekali balas", await sentCount(base) === beforeMerge + 1);

  const beforeDuplicate = await sentCount(base);
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "pesan unik", waId: "duplikat-1" });
  await sleep(900);
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "pesan unik", waId: "duplikat-1" });
  await sleep(900);
  check("pesan sama diproses sekali", await sentCount(base) === beforeDuplicate + 1);

  await api(base, "/api/settings", { body: { settings: { mergeWindowMs: 80 } } });
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "panggil aku Dims, aku suka kopi pahit, aku tinggal di Garut" });
  await sleep(700);
  state = (await api(base, "/api/state")).data;
  check("auto learning sepele tersimpan", state.memories.some((item) => item.text.includes("Dims")) && state.memories.some((item) => item.text.includes("kopi")));
  check("auto learning pribadi jadi usulan", state.proposals.some((item) => item.text.includes("Garut")));

  const simulator = await api(base, "/api/simulator", { body: {
    level: "akrab", insideJokes: "kopi pahit", status: "makan", message: "woi lagi apa", compare: true
  } });
  check("simulator bandingkan lima level", simulator.data.results?.length === 5 && simulator.data.results.every((item) => item.reply));
  const simulatorHold = await api(base, "/api/simulator", { body: { level: "super", message: "besok ketemuan yuk" } });
  check("simulator ajakan ditahan", simulatorHold.data.results?.[0]?.action === "hold");
  await api(base, "/api/simulator/examples", { body: { name: "tes santai", level: "akrab", message: "woi lagi apa" } });
  state = (await api(base, "/api/state")).data;
  check("contoh simulator tersimpan", state.simulatorExamples.length === 1);

  await api(base, "/api/settings", { body: { settings: {
    adminPhone: "6289999999999",
    models: [
      { name: "mock-a", label: "Mock A", weight: 70, enabled: true, dailyQuota: 500 },
      { name: "mock-b", label: "Mock B", weight: 30, enabled: true, dailyQuota: 500 }
    ]
  } } });
  server.child.kill();
  await sleep(500);
  server = await startServer(3219, dataDir);
  const usageBefore = (await api(base, "/api/state")).data.usage.models;
  const beforeA = usageBefore.find((model) => model.name === "mock-a")?.usedToday ?? 0;
  const beforeB = usageBefore.find((model) => model.name === "mock-b")?.usedToday ?? 0;
  for (let index = 0; index < 10; index += 1) {
    await sendTest(base, { name: "Dimas", phone: "6281111111111", text: `halo nomor ${index}` });
    await sleep(450);
  }
  state = (await api(base, "/api/state")).data;
  const afterA = state.usage.models.find((model) => model.name === "mock-a")?.usedToday ?? 0;
  const afterB = state.usage.models.find((model) => model.name === "mock-b")?.usedToday ?? 0;
  check("round robin berbobot 70 banding 30", afterA - beforeA === 7 && afterB - beforeB === 3);

  await api(base, "/api/settings", { body: { settings: {
    models: [
      { name: "mock-fail", label: "Mock Gagal", weight: 70, enabled: true, dailyQuota: 500 },
      { name: "mock-good", label: "Mock Bagus", weight: 30, enabled: true, dailyQuota: 500 }
    ]
  } } });
  const beforeFallback = await sentCount(base);
  await sendTest(base, { name: "Dimas", phone: "6281111111111", text: "tes fallback" });
  await sleep(800);
  state = (await api(base, "/api/state")).data;
  check("fallback model jalan", await sentCount(base) === beforeFallback + 1 && state.usage.models.find((model) => model.name === "mock-fail")?.errorsToday >= 1);

  await api(base, "/api/bot", { body: { enabled: false } });
  const beforeAdmin = await sentCount(base);
  await sendTest(base, { name: "Admin", phone: "6289999999999", text: "!status kuliah" });
  await sleep(700);
  state = (await api(base, "/api/state")).data;
  check("perintah admin nomor kedua jalan saat bot mati", state.rubyStatus.status === "kuliah" && await sentCount(base) === beforeAdmin + 1);

  const backupResponse = await fetch(`${base}/api/backup/download`);
  const backup = await backupResponse.json();
  check("backup bisa diunduh tanpa isi chat", backup.version === 2 && Array.isArray(backup.contacts) && !JSON.stringify(backup).includes("pesan unik"));
  await api(base, "/api/backup/run", { body: {} });
  state = (await api(base, "/api/state")).data;
  check("backup manual tercatat", state.backup.files.length >= 1);

  const restoreServer = await startServer(3220, dataDir2);
  try {
    await api(restoreServer.base, "/api/backup/restore", { body: { backup } });
    const restored = (await api(restoreServer.base, "/api/state")).data;
    check("restore ke folder bersih", restored.contacts.some((contact) => contact.name === "Dimas") && restored.memories.length >= 2);
  } finally {
    restoreServer.child.kill();
  }

  await api(base, "/api/pin", { body: { pin: "1234" } });
  const unauthenticated = await api(base, "/api/state");
  check("PIN dashboard menolak tanpa login", unauthenticated.status === 401);
  const wrongLogin = await api(base, "/api/login", { body: { pin: "9999" } });
  check("PIN salah ditolak", wrongLogin.status === 401);
  const login = await api(base, "/api/login", { body: { pin: "1234" } });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const authenticated = await api(base, "/api/state", { cookie });
  check("PIN benar bisa masuk", login.status === 200 && authenticated.status === 200);
} finally {
  server.child.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(dataDir2, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`${failures} tes gagal`);
  process.exit(1);
}
console.log("semua tes lokal lolos");
