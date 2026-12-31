import { addMemory, addProposal, getSettings } from "./db.js";

export function learnFromMessage(contactId: number, text: string): void {
  if (!getSettings().learningEnabled) return;
  const clean = text.trim();
  const nickname = clean.match(/\b(?:panggil|panggilin)\s+(?:aku|gue|saya)\s+([a-zA-Z0-9_.-]{2,30})/i);
  if (nickname) {
    addMemory(contactId, `minta dipanggil ${nickname[1]}`, "sepele", "chat", 365);
  }
  const joke = clean.match(/inside joke\s*[:=-]\s*(.+)/i);
  if (joke) {
    addMemory(contactId, `inside joke: ${joke[1].trim().slice(0, 200)}`, "sepele", "chat", 365);
  }
  const preference = clean.match(/\b(?:aku|gue|saya)\s+(?:suka|senang|doyan)\s+(.{3,80})/i);
  if (preference) {
    addMemory(contactId, `suka ${preference[1].trim().replace(/[.!?]+$/, "")}`, "sepele", "chat", 180);
  }
  const personalPatterns: Array<[RegExp, string]> = [
    [/\b(?:aku|gue|saya)\s+(?:tinggal|kos|ngekos)\s+di\s+(.{3,80})/i, "tinggal di"],
    [/\b(?:aku|gue|saya)\s+(?:kerja|kuliah|sekolah)\s+di\s+(.{3,80})/i, "kerja atau kuliah di"],
    [/\b(?:pacar|istri|suami|orang tua|ibu|ayah|keluarga)\s+(?:aku|gue|saya)\s+(.{3,100})/i, "keluarga atau pasangan"],
    [/\b(?:aku|gue|saya)\s+(?:sakit|punya penyakit|alergi)\s+(.{3,80})/i, "kesehatan"],
    [/\b(?:aku|gue|saya)\s+(?:lagi|sedang)\s+(?:sedih|stres|depresi|cemas|kesepian)\b/i, "kondisi perasaan"]
  ];
  for (const [pattern, label] of personalPatterns) {
    const match = clean.match(pattern);
    if (match) {
      const detail = match[1] ? `: ${match[1].trim().replace(/[.!?]+$/, "")}` : "";
      addProposal(contactId, `${label}${detail}`, "pribadi", "chat");
    }
  }
}
