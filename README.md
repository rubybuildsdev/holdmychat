# Bot WhatsApp Ruby

Bot AI buat membalas chat WhatsApp pribadi dari laptop. Jalan lokal dengan Node.js dan dashboard web, serta mendukung multi-akun (`Utama` buat sehari-hari dan `Kedua` buat OTP, verifikasi, bisnis, course, atau testing). Bot terang-terangan mengaku sebagai bot pemilik akun dan menyebut pemiliknya sebagai orang ketiga. Untuk ajakan atau keputusan penting, bot tidak menerima atau menolak atas nama pemiliknya.

## Fitur yang aktif

- Multi-akun terpisah (`data/accounts/<id>/`) dengan saklar bot yang terpisah dari koneksi WhatsApp. Chat pribadi tetap masuk dashboard walau bot mati, sementara pesan grup bisa diabaikan atau dicatat di log saja.
- Target balas punya tiga mode: `semua orang`, `hanya terpilih` (kontak dan nomor tambahan), dan `kecuali`.
- Prompt Gemini ringan dengan lima level kedekatan per kontak, catatan, inside joke, ingatan relevan, dan info jam serta tanggal WIB saat dibutuhkan.
- Status pemilik (`Status lu`) gampang diakses langsung dari sidebar Chat. Klik bar status buat buka popup cepat, pilih preset biar langsung aktif, atau ketik status custom dengan batas waktu.
- Otak keputusan memilah pesan santai, info, ajakan, sensitif, dan spam. Ajakan dan topik sensitif ditahan sesuai pengaturan.
- Pesan beruntun digabung, jeda balas diacak, indikator mengetik dan centang biru bisa diatur. Saat **Pecah bubble** aktif, baris baru (`\n`) otomatis dikirim jadi bubble terpisah dan baris panjang di atas 180 huruf dipecah per kalimat (maksimal 4 bubble).
- Fitur chat lengkap di dashboard: balas (quote) pesan tertentu, reaksi emoji, simpan stiker masuk ke koleksi bot, dan cek status online singkat yang langsung balik offline lagi.
- Auto-stiker pakai koleksi lokal (`[stiker:ID]`) dengan cooldown 3 menit per chat dan otomatis dilewati kalau pesan masuk cuma tawa pendek (`wkwk`, `haha`, `ngakak`). Untuk stiker masuk tanpa teks, bot dibatasi biar tidak mendeskripsikan ekspresi atau gambar stikernya.
- Rasio bobot dan aktif/nonaktif model AI bisa diatur terpisah per akun, sedangkan kuota harian tetap tersinkron secara global karena memakai satu API key.
- Auto-learning dua lapis: hal sepele tersimpan otomatis, hal pribadi menunggu persetujuan di dashboard.
- Tema dipisah jelas jadi **Mode** (`terang` / `gelap`) dan **Palet** (`WhatsApp`, `Midnight`, `Sakura`, `Ocean`) lengkap dengan color picker hex kompak, tombol reset warna, dan auto-save.
- Backup otomatis pengaturan, kontak, persona, dan ingatan tanpa menyimpan API key, sesi WhatsApp, atau isi chat.

## Jalanin pertama kali

Butuh Node.js 20 atau lebih baru.

```powershell
npm install
copy .env.example .env
npm run dev
```

Untuk build produksi TypeScript:

```powershell
npm run build
npm start
```

Buka `http://127.0.0.1:3210`, lalu pindai QR dari WhatsApp di HP lewat menu Perangkat Tertaut. Sesi login tersimpan lokal di folder `data`.

Isi `GEMINI_API_KEY` di file `.env` lokal supaya bot bisa membalas. API key tidak pernah masuk dashboard, database, backup, atau GitHub. Nama model bisa diganti di `.env` atau di menu Pengaturan dashboard.

## Akses dari HP lewat Tailscale

1. Pasang Tailscale di laptop dan HP dengan akun yang sama.
2. Di dashboard bagian Pengaturan, pasang PIN dashboard terlebih dulu.
3. Di file `.env`, ubah `HOST=127.0.0.1` menjadi `HOST=0.0.0.0`.
4. Restart program.
5. Dari HP, buka alamat Tailscale laptop di port 3210 (atau domain MagicDNS Tailscale), lalu masukkan PIN.

Cukup lewat jaringan pribadi Tailscale plus PIN, jangan buka port 3210 ke internet publik.

## Perintah admin

Isi nomor kedua di Pengaturan sebagai nomor admin. Dari nomor itu, kirim perintah ini ke nomor utama:

- `!status makan` buat mengganti status aktif
- `!bot on` dan `!bot off` buat saklar bot
- `!ringkasan` buat hitungan request hari ini
- `!bantuan` buat daftar perintah

## Reset obrolan dan sesi WhatsApp

- Untuk mengosongkan riwayat chat di dashboard agar konteks bot mulai dari nol (tanpa menghapus chat di WhatsApp HP), buka obrolan lalu klik ikon titik tiga di kanan atas (atau **info kontak**) dan pilih **bersihkan obrolan**.
- Untuk memutus sesi WhatsApp dan pindai QR ulang, buka **Kelola akun** lalu klik **pindai ulang** di akun terkait.

## Backup dan pindah laptop

Backup otomatis jalan sesuai jadwal di Pengaturan dan tersimpan di `data/backups`. Backup bisa diunduh dan dipulihkan dari dashboard, berisi pengaturan, kontak, persona, inside joke, ingatan, usulan ingatan, dan contoh simulator.

API key, sesi WhatsApp, dan isi chat tidak ikut masuk backup. Kalau pindah laptop, salin folder `data` dan file `.env`, atau pulihkan backup lalu pindai QR dan isi ulang API key.

## Tes lokal

```powershell
npm run build
npm test
```

Tes memakai model mock dan pengirim mock, jadi tidak butuh API key asli dan tidak mengirim WhatsApp sungguhan.

## Data pribadi

Folder `data`, file `.env`, sesi WhatsApp, isi chat, nomor kontak, dan ingatan pribadi tidak masuk GitHub. Repositori hanya menyimpan kode sumber, contoh konfigurasi kosong, dan dokumentasi ini.
