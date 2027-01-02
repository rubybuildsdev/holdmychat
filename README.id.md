# HoldMyChat

[English](README.md) | [Bahasa Indonesia](README.id.md)

Wakil balas WhatsApp lokal berbasis Gemini yang jalan di laptop atau PC lewat Node.js dan dashboard web. Mendukung banyak akun dalam satu aplikasi (misal akun utama buat harian dan akun kedua buat OTP, bisnis, atau testing). HoldMyChat mengaku terus terang sebagai bot milik pemilik akun dan menyebut pemiliknya sebagai orang ketiga. Untuk ajakan atau keputusan penting, bot tidak menerima atau menolak atas nama pemilik.

<p align="center">
  <img src="docs/preview-desktop.png" alt="Dashboard HoldMyChat di desktop" width="68%">
  <img src="docs/preview-mobile.png" alt="Dashboard HoldMyChat di mobile" width="24%">
</p>

## Quickstart

### 1. Yang perlu disiapkan

- Node.js 20 atau lebih baru
- Git
- Gemini API key dari Google AI Studio (login pakai akun Google, buka menu API keys, klik **Create API key**, lalu salin key-nya)

### 2. Clone dan isi konfigurasi

```powershell
git clone <HOLDMYCHAT_REPO_URL>
cd holdmychat
npm install
copy .env.example .env
```

Buka file `.env` pakai editor teks, lalu isi API key kamu:

```env
GEMINI_API_KEY=isi_api_key_kamu_di_sini
```

### 3. Jalankan bot

```powershell
npm run dev
```

Untuk build produksi TypeScript:

```powershell
npm run build
npm start
```

Buka `http://127.0.0.1:3210` di browser. Klik **sambungkan** (atau **pindai ulang** di Kelola akun), lalu pindai QR dari WhatsApp di HP lewat menu **Perangkat Tertaut**. Sesi login tersimpan lokal di folder `data`.

### 4. Setelan awal di dashboard

1. Buka **Kelola akun**, lalu ganti nama pemilik dengan nama kamu (dan label akun seperti Utama atau Kedua).
2. Buka **Pengaturan > Perilaku balas** untuk memilih **Gaya ngetik bot** (`lu/gue`, `aku/kamu`, `formal`, atau `custom`) dan **Zona waktu** (`WIB`, `WITA`, `WIT`, atau `otomatis`).
3. Nyalakan bot langsung dari tombol di top bar atau saklar di tab **Bot** saat sudah siap membalas otomatis.
4. Pasang PIN di **Pengaturan > PIN dashboard** kalau mau membuka dashboard dari HP lewat Tailscale.

## Fitur

- Multi-akun terpisah di `data/accounts/<id>/` dengan tombol nyala/mati bot satu klik di top bar yang terpisah dari koneksi WhatsApp. Chat pribadi tetap masuk dashboard walau bot mati, sedangkan pesan grup bisa diabaikan atau dicatat di log saja.
- Target balas punya tiga mode: `semua orang`, `hanya terpilih` (kontak dan nomor tambahan), dan `kecuali`, dengan pintasan status dan target balas langsung di sidebar Chat.
- Sinkronisasi riwayat WhatsApp saat offline: pesan yang dikirim atau masuk di HP ketika dashboard mati ikut tersinkron saat nyambung lagi tanpa memicu balasan otomatis pada pesan lama.
- Sinkronisasi kontak buku telepon dan LID otomatis dari WhatsApp (`messaging-history.set`, `contacts.upsert`, `contacts.update`, `lid-mapping.update`). Kontak LID dan nomor HP yang dobel otomatis digabung tanpa menimpa editan manual, sedangkan akun sistem (`0@s.whatsapp.net`) dan Meta AI (`13135550002`) otomatis disaring.
- Pencarian global di sidebar Chat untuk mencari nama chat, kontak, dan seluruh isi pesan di SQLite, dibagi ke bagian chat dan pesan dengan sorotan kata yang langsung melompat ke bubble pesannya saat diklik.
- Kotak cari di tab Kontak, daftar sidebar hingga 300 chat, dan index SQLite pada tabel `messages`, `chats`, dan `contacts` supaya buka chat dan pencarian tetap ringan.
- Gaya ngetik bisa dipilih langsung dari Pengaturan: santai (`lu/gue`), ramah (`aku/kamu`), formal/bisnis (`saya/Anda`), atau tulis instruksi gaya custom sendiri.
- Zona waktu bisa diatur ke `WIB`, `WITA`, `WIT`, atau otomatis mengikuti sistem supaya bot tahu jam dan tanggal saat ini ketika relevan.
- Prompt Gemini mendukung lima level kedekatan per kontak, catatan kontak, inside joke, ingatan relevan, dan batas prompt-injection untuk data kontak dari luar.
- Status pemilik (`Status lu`) bisa diganti cepat dari baris di sidebar Chat. Klik buat buka popup, pilih preset biar langsung aktif, atau ketik status custom dengan batas waktu.
- Otak keputusan memilah pesan santai, info, ajakan, sensitif, dan spam. Ajakan dan topik sensitif ditahan sesuai pengaturan.
- Pesan beruntun digabung, jeda balas diacak, tanda dibaca dan indikator mengetik bisa diatur. Saat pecah bubble aktif, baris baru (`\n`) otomatis dikirim sebagai bubble terpisah dan baris di atas 180 huruf dipecah per kalimat (maksimal 4 bubble).
- Dashboard mendukung balas (quote) pesan tertentu, reaksi emoji (tersinkron tanpa nyasar jadi bubble `[reaksi]`), simpan stiker masuk ke koleksi bot, dan cek status online singkat yang langsung kembali offline.
- Auto-stiker memakai koleksi lokal (`[stiker:ID]`) dengan cooldown 3 menit per chat dan otomatis dilewati kalau pesan masuk cuma tawa pendek (`wkwk`, `haha`, `ngakak`). Untuk stiker masuk tanpa teks, bot hanya memberi reaksi singkat tanpa mendeskripsikan gambarnya.
- Rasio bobot dan status aktif model AI diatur per akun, sementara kuota harian tersinkron secara global karena memakai satu API key.
- Auto-learning dua lapis: info ringan tersimpan otomatis, info pribadi menunggu persetujuan di dashboard.
- Keamanan dashboard: batas gagal login PIN (5 kali per 15 menit), sesi berlaku 7 hari, sesi lama otomatis keluar saat PIN diganti, media sekali lihat tidak ditulis ke disk, dan shutdown bersih saat `SIGINT`/`SIGTERM`.
- Menu Tema terpisah menjadi Mode (`terang` atau `gelap`) dan Palet (`WhatsApp`, `Midnight`, `Sakura`, `Ocean`) dengan color picker hex, tombol reset warna, dan auto-save.
- Backup otomatis menyimpan pengaturan, kontak, persona, dan ingatan tanpa menyertakan API key, sesi WhatsApp, atau isi chat.

## Jalan otomatis di background Windows

Supaya HoldMyChat otomatis aktif saat login Windows tanpa jendela terminal terbuka:

1. Jalankan `npm run build`.
2. Buat file `scripts/run-hidden.vbs` yang menjalankan `node dist\index.js` di folder proyek.
3. Taruh shortcut ke `wscript.exe "C:\Users\<user-kamu>\holdmychat\scripts\run-hidden.vbs"` di folder Startup Windows (`shell:startup`).

## Akses dari HP lewat Tailscale

1. Pasang Tailscale di komputer dan HP dengan akun yang sama.
2. Di dashboard bagian Pengaturan, pasang PIN dashboard terlebih dulu.
3. Di file `.env`, ubah `HOST=127.0.0.1` menjadi `HOST=0.0.0.0`.
4. Restart program.
5. Dari HP, buka alamat Tailscale komputer di port 3210 (atau domain MagicDNS Tailscale), lalu masukkan PIN.

Cukup lewat jaringan pribadi Tailscale dan PIN, jangan buka port 3210 ke internet publik.

## Perintah admin

Isi nomor admin di Pengaturan. Dari nomor itu, kirim perintah berikut ke nomor bot:

- `!status makan` buat mengganti status aktif
- `!bot on` dan `!bot off` buat saklar bot
- `!ringkasan` buat hitungan request hari ini
- `!bantuan` buat daftar perintah

## Reset obrolan dan sesi WhatsApp

- Untuk mengosongkan riwayat chat di dashboard agar konteks bot mulai dari nol tanpa menghapus chat di WhatsApp HP, buka obrolan, klik ikon titik tiga di kanan atas (atau info kontak), lalu pilih bersihkan obrolan.
- Untuk memutus sesi WhatsApp dan pindai QR ulang, buka Kelola akun lalu klik pindai ulang di akun terkait.

## Backup dan pindah perangkat

Backup otomatis jalan sesuai jadwal di Pengaturan dan tersimpan di `data/backups`. Backup bisa diunduh dan dipulihkan dari dashboard, berisi pengaturan, kontak, persona, inside joke, ingatan, usulan ingatan, dan contoh simulator.

API key, sesi WhatsApp, dan isi chat tidak ikut masuk backup. Kalau pindah perangkat, salin folder `data` dan file `.env`, atau pulihkan backup lalu pindai QR dan isi ulang API key.

## Tes lokal

```powershell
npm run build
npm test
```

Tes memakai model mock dan pengirim mock, jadi tidak butuh API key asli dan tidak mengirim WhatsApp sungguhan.

## Uninstall bersih

1. Hentikan proses yang sedang berjalan dengan `Ctrl+C` (atau hentikan proses `node.exe` di background lalu hapus shortcut Startup / task Task Scheduler kalau sebelumnya dibuat otomatis).
2. Di HP, buka WhatsApp > **Perangkat Tertaut**, lalu keluar dari sesi HoldMyChat.
3. Hapus folder proyek beserta folder lokal `data`, file `.env`, dan `node_modules`:

```powershell
cd ..
Remove-Item -Recurse -Force holdmychat
```

4. Opsional: hapus atau cabut Gemini API key di Google AI Studio kalau sudah tidak dipakai lagi.

## Privasi data

Folder `data`, file `.env`, sesi WhatsApp, isi chat, nomor kontak, dan ingatan pribadi tidak masuk GitHub. Repositori hanya menyimpan kode sumber, contoh konfigurasi kosong, dan dokumentasi ini.

## Lisensi

MIT, lihat [LICENSE](LICENSE).
