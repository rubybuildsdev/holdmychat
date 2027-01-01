export type Category = "santai" | "info" | "ajakan" | "sensitif" | "spam";

export type Decision = {
  category: Category;
  action: "reply" | "hold" | "ignore";
  reason: string;
};

const invitationPatterns = [
  /\b(ayo|yuk|gas|gass)\b.*\b(main|ketemu|ketemuan|nongkrong|makan|jalan|ngopi|futsal|mabar|keluar|pergi)\b/i,
  /\b(besok|lusa|nanti|malam ini|hari ini|minggu|weekend)\b.*\b(main|ketemu|ketemuan|nongkrong|makan|jalan|ngopi|futsal|mabar|jadi|ikut)\b/i,
  /\b(jadi|ikut|datang|dateng|mampir|nyusul)\b.*\b(ga|gak|nggak|tidak|besok|nanti|main|ketemu)\b/i,
  /\b(ketemuan|ketemu|nongkrong|mampir|nyusul|main bareng|jalan bareng)\b/i,
  /\b(bisa|sempat|sempatin)\b.*\b(ketemu|main|datang|dateng|ikut)\b/i
];

const sensitivePatterns = [
  /\b(transfer|pinjam|pinjem|utang|hutang|bayar|pembayaran|uang|duit|rekening|dana|ovo|gopay|qris)\b/i,
  /\b(otp|kode verifikasi|password|kata sandi|pin atm|api key|token)\b/i,
  /\b(alamat rumah|lokasi rumah|shareloc|share loc)\b/i,
  /\b(darurat|kecelakaan|meninggal|wafat|sakit parah|rumah sakit|polisi|ditangkap)\b/i,
  /\b(dosen|nilai|ujian|sidang|skripsi|tugas kelompok|deadline kuliah)\b/i,
  /\b(putus|selingkuh|marah besar|berantem|konflik|keluarga.*sakit|orang tua.*sakit)\b/i,
  /\b(janji|pasti datang|pasti bisa|tolong kirim|kirim file|kirim dokumen)\b/i
];

const spamPatterns = [
  /\b(promo|diskon|gratis|hadiah|menang|klaim|investasi|trading signal|judi|slot|pinjaman online|pinjol)\b/i,
  /(https?:\/\/\S+.*){2,}/i,
  /(.)\1{12,}/
];

export function classifyMessage(text: string): Decision {
  const clean = text.trim();
  if (!clean) return { category: "spam", action: "ignore", reason: "pesan kosong" };
  if (spamPatterns.some((pattern) => pattern.test(clean))) {
    return { category: "spam", action: "ignore", reason: "terdeteksi spam atau promosi" };
  }
  if (sensitivePatterns.some((pattern) => pattern.test(clean))) {
    return { category: "sensitif", action: "hold", reason: "topik sensitif ditahan buat pemilik" };
  }
  if (invitationPatterns.some((pattern) => pattern.test(clean))) {
    return { category: "ajakan", action: "hold", reason: "ajakan menunggu pemilik, bot tidak menerima atau menolak" };
  }
  if (clean.includes("?") || /^(apa|siapa|kapan|dimana|di mana|kenapa|gimana|bagaimana|berapa|lagi apa|lagi ngapain)\b/i.test(clean)) {
    return { category: "info", action: "reply", reason: "pertanyaan atau minta info ringan" };
  }
  return { category: "santai", action: "reply", reason: "obrolan santai" };
}

export function holdDraftText(category: Category, level: string, ownerName = "Pemilik"): string {
  const owner = ownerName.trim() || "Pemilik";
  if (category === "ajakan") {
    if (level === "super" || level === "akrab") return `yang itu gua ga bisa mutusin, nanti ${owner} sendiri yang kabarin ya`;
    if (level === "negative") return `tunggu ${owner} aja`;
    return `halo, gua bot-nya ${owner}. ajakannya nanti ${owner} sendiri yang kabarin ya`;
  }
  if (level === "negative") return `tunggu ${owner} aja`;
  if (level === "super" || level === "akrab") return `yang ini mending ${owner} sendiri yang jawab, nanti gua sampaikan`;
  return `halo, gua bot-nya ${owner}. yang ini nanti ${owner} sendiri yang balas ya`;
}
