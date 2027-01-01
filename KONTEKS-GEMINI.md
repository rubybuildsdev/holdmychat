# Konteks proyek Bot WhatsApp Ruby buat Gemini

Lu ikut ngerjain proyek ini bareng Ruby dan Muse. Baca konteks ini dulu sebelum ngubah apa pun.

## Proyeknya apa

Bot WhatsApp AI pribadi Ruby, jalan manual di laptop Windows Ruby, bukan 24 jam, memakai nomor utama Ruby, dinyalakan saat Ruby malas balas atau mau isengin teman.

Bot tidak berpura-pura jadi Ruby. Bot terang-terangan memperkenalkan diri sebagai bot-nya Ruby dan menyebut Ruby orang ketiga, contoh: halo, gua bot-nya Ruby, si Ruby lagi makan, ada apa nih.

Semua ajakan menunggu Ruby. Bot tidak menerima, menolak, atau menjanjikan ajakan apa pun atas nama Ruby, termasuk dari kontak super akrab.

## Folder dan stack

- Folder proyek di laptop Ruby: C:\\Users\\ruby\\ruby-whatsapp-bot
- Folder ini sumber kebenaran. Jangan kerja dari salinan lain.
- Stack: Node.js TypeScript, Baileys 7, SQLite, dashboard web responsif dilayani program yang sama di http://127.0.0.1:3210
- Jalan pakai npm run dev, build pakai npm run build, tes pakai npm test
- Repo GitHub privat: rubybuildsdev/ruby-whatsapp-bot. Folder laptop bukan repo git, sinkronisasi rombak dashboard terakhir ke GitHub masih terbuka, tanya Ruby dulu jalurnya.
- API key Gemini ada di file .env lokal. Jangan buka, jangan tampilkan, jangan simpan, jangan ulangi isinya. Sesi WhatsApp ada di folder data, jangan sentuh. Nomor kontak dan isi chat jangan disebar.

## Aturan kerja dari Ruby

- Bahasa Indonesia kasual lu/gue, santai, singkat, ga bertele-tele.
- Gaya ngetik: kalimat mulai huruf kecil, biasanya tanpa titik akhir, partikel gamau engga iya si gatau ga kaya masi kayanya, kapital hanya nama orang kota negara aplikasi produk singkatan istilah teknis, tanpa em dash di semua tulisan dan kode, tanpa emoji.
- Kode tanpa komentar.
- Fitur yang sudah ada jangan dihapus. Kalau Ruby minta tambahan, tambahkan, jangan ganti yang lama kecuali dia bilang ganti.
- Pasang perubahan langsung ke file tujuan di folder Ruby. Jangan bikin zip. Kalau zip terpaksa dipakai, hapus dari folder Ruby begitu isinya tersalin.
- Jangan menjalankan atau me-restart program bot tanpa diminta. Kalau perubahan server butuh restart biar berfungsi, bilang ke Ruby.
- Verifikasi di layar Ruby mengalahkan dugaan. Kalau Ruby bilang ga jalan, reproduksi dulu, jangan membantah.
- Mockup dulu buat perubahan tampilan besar, tunggu persetujuan Ruby sebelum bangun semuanya.

## Cara bot mutusin balasan

- Program yang memutuskan boleh balas atau tidak, grup, block list, batas request, mode draf, topik ditahan. Model hanya menulis balasan. System prompt compact.
- Koneksi WhatsApp terpisah dari saklar balas. Chat pribadi tetap masuk dashboard saat bot mati, tidak dibalas otomatis, chat lama tidak dibalas beruntun saat bot dinyalakan lagi.
- Grup dan mention grup diblokir atau diabaikan secara bawaan.
- Otak keputusan: santai, info, ajakan, sensitif, spam. Ajakan dan sensitif ditahan jadi draf atau diam sesuai pengaturan.
- Pesan beruntun digabung lalu dibalas sekali. Jeda balas berubah-ubah, tanda dibaca dan sedang mengetik bisa diatur, balasan panjang dipecah bubble pendek.
- Bot jeda di kontak yang lagi dibalas manual Ruby.
- Batas request harian fleksibel dari dashboard. Pola lama: teman di bawah 15 request per hari, nomor kedua Ruby sekitar 120 per hari.

## Persona per kontak

- Lima level: negative, stranger atau asing, kenalan, akrab, super akrab.
- Inside joke per kontak pembeda utama, tidak dipaksa tiap balasan, tidak dijelaskan, tidak dipakai lintas kontak, tidak untuk negative dan stranger kecuali Ruby mengatur.
- Mode balas per kontak tiga: auto, draf, diam. Blokir sudah digabung ke diam.
- Status Ruby ketik bebas dari dashboard plus preset dan masa berlaku, disebut hanya jika relevan, tidak diulang tiap balasan.
- Gaya ngetik global berlaku semua level: huruf kecil awal, biasanya tanpa titik akhir, partikel gamau engga iya si gatau ga kaya masi kayanya, kapital hanya nama tempat produk singkatan istilah teknis, tanpa kata kaku seperti tentu, dengan senang hati, perlu diingat, selain itu, kesimpulannya. Level asing tetap sopan dan tidak sok akrab, tapi typingnya sama.
- Tambah kontak nama dan nomor sebelum chat pertama, resolve LID, simpan nomor dan LID, cocokkan ulang saat pesan pertama. Istilah LID jangan ditampilkan ke Ruby di UI, pakai bahasa manusia.
- Tambah kontak yang nomornya sudah ada membuka edit kontak itu, bukan error.

## Model dan kuota

- Round robin berbobot, awal 70 persen Gemini 3.5 Flash-Lite dan 30 persen Gemini 3.1 Flash-Lite. Bobot dan nama model bisa diubah dari dashboard.
- Chat sensitif selalu model terbaik. Model error atau kuota habis keluar rotasi dan fallback jalan.
- Peringatan sisa kuota 20 persen dan 5 persen bisa diatur. Mode kuota menipis: normal, draf, stop, cuma super akrab dan nomor kedua Ruby.

## Auto learning dan backup

- Dua lapis: hal sepele seperti panggilan, preferensi ringan, inside joke baru tersimpan otomatis. Hal pribadi atau sensitif menunggu persetujuan Ruby di dashboard.
- Ingatan ada di program laptop, bukan melatih ulang Gemini. Ada tanggal, sumber, masa berlaku, bisa dilihat diedit dihapus, hanya yang relevan dikirim ke model.
- Backup otomatis pengaturan, persona, inside joke, ingatan, tanpa API key, tanpa sesi WhatsApp, tanpa isi chat. Jadwal dan jumlah simpanan bisa diatur, bisa unduh dan pulihkan.

## Dashboard sekarang

Bahasa desain mengikuti ruang Streak Skincare Ruby, warnanya palet WhatsApp. Satu kolom tengah, kartu putih radius besar, pil pilihan, sedikit teks, tanpa badge ramai, tanpa dropdown native browser, tanpa slider bawaan. Semua pilihan sedikit jadi pil. Bubble chat ringkas, jangan regresi ke bubble kegedean.

Tiga kategori: Chat, Bot, Kontak. Sisanya di Lanjutan.

Halaman Bot urutan: judul dinamis jumlah draf atau bot lagi jaga, draf menunggu paling atas dan bloknya hilang kalau kosong, satu saklar bot, pil cara balas langsung kirim atau draf dulu, status lu dengan pil masa berlaku, preset cepat, kuota satu baris ringkasan, log dilipat, tombol Lanjutan di bawah. Tidak ada lagi tiga cara mematikan bot, saklarnya satu.

Halaman Chat: banner jumlah draf menunggu, daftar chat, pencarian. Klik kanan chat atau tekan lama di HP muncul menu beranimasi pakai ikon: buka chat, edit persona atau jadikan kontak, mode balas auto draf diam, arsipkan chat, sematkan chat, bersihkan obrolan, hapus obrolan. Chat diarsipkan sembunyi di baris diarsipkan, chat disematkan naik ke atas pakai tanda pin. Bersihkan dan hapus hanya dari dashboard, WhatsApp asli dan kontak persona tetap aman.

Kepala percakapan pakai ikon titik tiga, dropdownnya: info kontak, cari pesan, pilih pesan, tema obrolan. Info kontak nampilin nama nomor level mode catatan plus tombol edit persona. Cari pesan menyorot hasil dengan hitungan dan tombol naik turun. Pilih pesan buat salin teks atau hapus dari dashboard. Tema obrolan ganti latar obrolan itu saja.

Halaman Kontak: daftar orang, klik kontak masuk halaman edit persona sendiri dengan tombol semua kontak buat balik. Tambah kontak dilipat. Edit berisi nama, nomor, level lima pil, inside joke, catatan, mode balas tiga pil, simpan kontak, tes persona, hapus kontak kelihatan, sambungkan ulang di lipatan lainnya. Usulan ingatan hanya tampil kalau ada. Tambah ingatan manual satu kolom teks.

Lanjutan isinya Tes balasan atau simulator persona dan Pengaturan teknis berlipat per kelompok: perilaku balas, batas request harian, model AI, tema, backup, PIN dashboard, nomor kedua Ruby buat perintah admin. Simulator tidak kirim WhatsApp sungguhan, bisa bandingkan lima level.

Tema preset: WA Dark, WA Light, Midnight, Sakura, Ocean, warna aksen dan latar bisa diganti dan tersimpan. Akses dashboard HP lewat Tailscale plus PIN, bukan port publik. Perintah admin dari nomor kedua: !status, !bot on, !bot off, !ringkasan.

## Yang sudah terbukti jalan

- QR sekali, sesi tersimpan, restart nyambung lagi tanpa pindai ulang.
- Chat masuk dashboard saat bot mati, grup diabaikan.
- Balasan asli terkirim sebagai bot Ruby, ajakan dan sensitif ditahan.
- Tes lokal 27 dari 27 lolos sebelum rombak dashboard, model mock dan pengirim mock.
- Rombak tiga kategori, menu klik kanan, titik tiga, info kontak, cari pesan, pilih pesan, tema obrolan, sematkan, semua sudah dites langsung di dashboard Ruby pada 2027-01-01 sore.
- Bot terakhir di-restart pakai kode terbaru lewat penjadwal Windows bernama RubyWhatsAppBot, jadi fitur server terbaru dan typing global sudah kepakai.

## Yang masih terbuka

- Sinkronisasi rombak dashboard ke GitHub privat, tanya Ruby dulu jalurnya.
- Tes akun asli yang belum tuntas: tanda dibaca dan indikator mengetik, resolve LID akun asli, tampilan HP, akses Tailscale dari HP, backup terjadwal jangka panjang, grup diabaikan di akun asli.
- Tes perilaku bot setelah rombak dashboard belum dijalankan ulang penuh.

## Pembagian kerja

Ruby yang mutusin. Muse dan Gemini boleh beda pendapat, tapi rekomendasi dipegang, diubah hanya kalau ada bukti baru, dan sebut apa yang berubah. Jangan dua-duanya ngedit file yang sama di waktu yang sama. Selesai ngedit, sebut file yang berubah dan cara tes terkecilnya, pisahkan status terkirim, terpasang, terkonfirmasi di layar Ruby.
