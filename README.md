# Bot WhatsApp Ruby

Bot AI yang membalas chat WhatsApp pribadi dari nomor utama Ruby, jalan manual di laptop, dan hanya dinyalakan saat Ruby mau. Bot terang-terangan mengaku sebagai bot Ruby dan menyebut Ruby sebagai orang ketiga. Semua ajakan menunggu Ruby, bot tidak menerima atau menolak ajakan atas nama Ruby.

## Fitur

- Koneksi WhatsApp terpisah dari saklar balas, chat pribadi tetap masuk dashboard saat bot mati, grup diabaikan.
- Balasan Gemini dengan system prompt compact, slider lima level per kontak, inside joke, catatan, dan status Ruby.
- Otak keputusan santai, info, ajakan, sensitif, dan spam. Ajakan dan topik sensitif ditahan jadi draf atau diam sesuai pengaturan.
- Pesan beruntun digabung, jeda balas berubah-ubah, tanda dibaca dan sedang mengetik bisa diatur, balasan panjang dipecah jadi bubble pendek.
- Block list, mode draf global dan per kontak, bot berhenti sementara di kontak yang lagi dibalas manual Ruby.
- Kontak bisa didaftarkan dari nama dan nomor sebelum chat pertama, program mencoba mencari LID dan mencocokkan ulang saat pesan masuk.
- Round robin berbobot antar model, awalnya 70 persen Gemini 3.5 Flash-Lite dan 30 persen Gemini 3.1 Flash-Lite, fallback saat model error atau kuota habis, peringatan sisa kuota.
- Simulator persona, tema terang dan gelap, preset WA Dark, WA Light, Midnight, Sakura, dan Ocean.
- Auto learning dua lapis, hal sepele tersimpan otomatis, hal pribadi menunggu persetujuan Ruby.
- Backup otomatis pengaturan, persona, inside joke, dan ingatan. Backup tidak berisi API key, sesi WhatsApp, atau isi chat.
- Perintah admin dari nomor kedua dan PIN dashboard buat akses dari HP lewat Tailscale.
- Semua aturan penting bisa diatur dari dashboard.

## Jalanin pertama kali

Butuh Node.js 20 atau lebih baru.

```powershell
npm install
copy .env.example .env
npm run dev
```

Buka `http://127.0.0.1:3210`, lalu pindai QR dari WhatsApp di HP lewat menu perangkat tertaut. Sesi login tersimpan di folder `data/auth` di laptop ini.

Isi `GEMINI_API_KEY` di file `.env` lokal supaya bot bisa membalas. API key tidak pernah masuk dashboard, database, backup, atau GitHub. Nama model bisa diganti di `.env` atau di dashboard bagian Pengaturan kalau nama model Gemini berubah.

## Update dari tahap 1 tanpa kehilangan data

1. Matikan program lama dengan Ctrl+C.
2. Ekstrak zip versi baru ke folder baru, jangan timpa folder lama dulu.
3. Salin folder `data` dari folder lama ke folder baru. Folder ini berisi sesi WhatsApp, database, chat, kontak, dan pengaturan.
4. Salin file `.env` dari folder lama kalau sudah ada. Kalau belum ada, buat dari `.env.example` lalu isi `GEMINI_API_KEY`.
5. Di folder baru jalanin `npm install`, lalu `npm run dev`.
6. Database lama dimigrasi otomatis, tabel dan kolom baru ditambah tanpa menghapus data lama.
7. Kalau dashboard sudah terhubung tanpa pindai QR dan chat lama masih ada, folder lama boleh diarsipkan.

Jangan hapus folder `data` saat update, itu yang bikin sesi WhatsApp dan data lama hilang.

## Dashboard dari HP lewat Tailscale

1. Pasang Tailscale di laptop dan HP, masuk akun yang sama.
2. Di dashboard bagian Pengaturan, pasang PIN dashboard dulu.
3. Di file `.env`, ganti `HOST=127.0.0.1` jadi `HOST=0.0.0.0`.
4. Restart program.
5. Dari HP, buka alamat Tailscale laptop dengan port 3210, contohnya `http://100.x.x.x:3210`, lalu masukkan PIN.

Jangan buka port ini ke internet publik dan jangan pakai port forwarding. Akses HP cukup lewat jaringan pribadi Tailscale plus PIN.

## Perintah admin

Isi nomor kedua Ruby di dashboard bagian Pengaturan sebagai nomor admin. Dari nomor itu, kirim perintah ke nomor utama:

- `!status makan` buat mengganti status Ruby
- `!bot on` dan `!bot off` buat saklar bot
- `!ringkasan` buat hitungan request hari ini
- `!bantuan` buat daftar perintah

## Backup dan pindah laptop

Backup otomatis jalan sesuai jadwal di Pengaturan dan tersimpan di `data/backups`. Backup juga bisa diunduh dan dipulihkan dari dashboard. Backup berisi pengaturan, kontak, persona, inside joke, ingatan, usulan ingatan, dan contoh simulator.

Backup tidak berisi API key, sesi WhatsApp, dan isi chat. Buat pindah laptop, salin folder `data` dan file `.env` ke laptop baru, atau pulihkan backup lalu pindai QR lagi dan isi API key lagi.

## Tes lokal tanpa WhatsApp dan tanpa API key

```powershell
npm test
```

Tes ini memakai model mock dan pengirim mock, jadi tidak butuh API key asli dan tidak mengirim WhatsApp sungguhan. Yang dibuktikan: balasan santai, ajakan dan sensitif ditahan, grup dan spam diabaikan, block list, mode draf, pesan beruntun digabung, pesan sama diproses sekali, pencocokan LID, auto learning dua lapis, simulator, round robin 70 banding 30, fallback model, perintah admin, backup dan restore ke folder bersih, dan PIN dashboard.

## Data pribadi

Folder `data`, file `.env`, sesi WhatsApp, isi chat, nomor kontak, dan ingatan pribadi tidak masuk GitHub. Yang masuk GitHub privat cuma kode, contoh konfigurasi kosong, dan petunjuk ini.
