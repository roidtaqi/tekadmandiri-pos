# Pasang server POS di VPS DomaiNesia

Server dipakai untuk menyimpan semua transaksi, shift, dan kas keluar dari PC kasir,
supaya owner bisa memantau dari HP. Kasir tetap bisa berjualan walau server atau internet mati;
data menunggu di PC kasir dan terkirim otomatis saat tersambung lagi.

## 1. Beli VPS

- DomaiNesia **Cloud VPS Lite 1GB** (bisa naik ke 2GB kapan saja dari member area).
- Sistem operasi: **Ubuntu 26.04 LTS** (terbaru). Ubuntu 24.04 juga bisa.
- Catat **alamat IP** dan **password root** yang dikirim DomaiNesia.

## 2. Masuk ke VPS

Buka **Terminal** (Ubuntu) atau **PowerShell** (Windows), lalu ketik (ganti dengan IP VPS):

```
ssh root@103.xxx.xxx.xxx
```

Ketik `yes` bila ditanya, lalu password root.

## 3. Beri VPS izin membaca kode di GitHub (sekali saja)

Salin-tempel perintah ini di VPS:

```
ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519 -C server-pos && cat ~/.ssh/id_ed25519.pub
```

Salin baris yang muncul (diawali `ssh-ed25519`). Buka
https://github.com/roidtaqi/tekadmandiri-pos/settings/keys/new, isi Title `Server POS`,
tempel di Key, **jangan** centang *Allow write access*, lalu Add key.

## 4. Ambil kode dan pasang

```
ssh-keyscan github.com >> ~/.ssh/known_hosts && git clone git@github.com:roidtaqi/tekadmandiri-pos.git /opt/tekadmandiri-pos && bash /opt/tekadmandiri-pos/deploy/install.sh
```

Skrip berjalan sekitar 5 sampai 10 menit. Saat ditanya nama domain, tekan Enter saja bila
belum punya domain (alamat sementara `xxx.sslip.io` dipakai, sudah HTTPS).

Di akhir muncul **Alamat server** dan **Kunci perangkat**. Simpan keduanya.

Yang dipasang skrip: PostgreSQL, Node.js 22, Caddy (HTTPS otomatis), firewall (hanya SSH dan web),
swap 2 GB, update keamanan otomatis, dan backup database tiap malam jam 23.30 (disimpan 14 hari di
`/var/backups/tekadmandiri-pos`).

## 5. Sambungkan PC kasir

**PC kasir baru atau pengganti (cara mudah):**

1. Di HP, buka web pemilik, menu **Lainnya**, tekan **Sambungkan PC Kasir** lalu **Buat kode**.
   Muncul kode 6 angka, berlaku 10 menit dan sekali pakai.
2. Pasang aplikasi kasir di PC baru dan buka. Layar pertama meminta kode: ketik kodenya, tekan Enter.
   Alamat server sudah terisi dari installer.
3. Selesai. Nama dan PIN semua kasir dan admin ikut terpasang, data barang turun dari server.

Bila mengganti PC lama, buka dulu aplikasi di PC lama sampai tanda di kanan atas menunjukkan
semua terkirim. Struk PC kedua dan seterusnya bernomor `TM2-...`, `TM3-...` supaya tidak sama
dengan struk PC lain. Kasir yang ditambah di satu PC ikut muncul di PC lain dalam 5 menit.

Bila alamat server pindah (misalnya ke domain toko), isi variabel `KASIR_SERVER_URL` di GitHub
(Settings > Secrets and variables > Actions > Variables), lalu buat installer baru.

**Cara manual (PC pertama, atau bila kode tidak bisa dipakai):** di layar masuk, pilih nama
admin (tombol **Pengaturan Server** di kanan atas hanya muncul saat nama admin dipilih), lalu tekan
**Pengaturan Server**. Isi alamat server dan kunci perangkat, tekan **Tes Koneksi**, lalu admin
mengetik PIN dan **Simpan**.

Tanda di kanan atas layar jualan:

- **● Online**: semua terkirim.
- **● Online, 3 menunggu dikirim**: sedang dikirim.
- **● Offline, 3 menunggu dikirim**: internet putus, berjualan tetap jalan.
- **● Gagal kirim**: ada yang ditolak server atau kunci salah, hubungi admin.

## Perawatan

- Perbarui server ke versi terbaru: masuk ke VPS lalu ketik `tmpos-update`.
- Lihat catatan server: `journalctl -u tekadmandiri-pos -n 100`.
- Lihat kunci perangkat lagi: `grep KASIR_DEVICE_KEY /etc/tekadmandiri-pos.env`.

### Hapus data percobaan (sebelum toko mulai memakai aplikasi)

Ketik `tmpos-hapus-percobaan` di VPS (sesudah `tmpos-update`; bila perintah belum ada,
jalankan `tmpos-update` sekali lagi). Perintah ini:

1. Membuat cadangan database dulu di `/var/backups/tekadmandiri-pos`.
2. Menampilkan berapa banyak data yang akan dihapus, lalu meminta Anda mengetik `HAPUS`.
3. Menghapus penjualan, shift, kas masuk/keluar, barang datang, hitung stok, riwayat stok,
   riwayat perubahan harga, dan catatan siapa mengubah apa. Stok semua barang jadi 0,
   isi lewat Hitung stok pertama. Modal yang berubah karena barang datang percobaan
   dikembalikan ke modal sebelumnya.

Yang tetap: barang, harga, satuan, kategori, persen untung, pengaturan toko, akun
pemilik/admin/kasir, PC kasir yang tersambung, dan notifikasi HP.

PC kasir yang menyala ikut menghapus penjualan, shift, dan kas percobaannya dalam
beberapa detik, lalu kembali ke layar masuk. PC yang mati ikut membersihkan saat dinyalakan.
Jalankan saat toko tutup: penjualan yang dibuat sebelum perintah ini dianggap percobaan.

## Web pemilik (HP)

Web pemilik dibuka di alamat server yang sama, misalnya `https://202-155-14-129.sslip.io`.

1. Buat akun pemilik sekali di VPS: ketik `tmpos-pemilik`, lalu isi nama, email, dan password
   (minimal 8 huruf). Perintah yang sama dipakai untuk mengganti password.
2. Buka alamat server di HP, masuk dengan email dan password tadi.
3. Supaya seperti aplikasi: iPhone (Safari) ketuk Bagikan lalu **Tambahkan ke Layar Utama**;
   Android (Chrome) ketuk menu titik tiga lalu **Tambahkan ke layar utama**.

Isi web: Ringkasan (penjualan hari ini, 7 hari, bulan ini, cara bayar, kasir, barang terlaris,
kas keluar), Penjualan (daftar transaksi per hari), Shift & Kas (selisih laci dan alasannya).
Data diperbarui otomatis tiap menit.
