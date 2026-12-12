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

Di aplikasi kasir, layar masuk, tekan **Pengaturan Server**. Isi alamat server dan kunci
perangkat, tekan **Tes Koneksi**, lalu admin mengetik PIN dan **Simpan**.

Tanda di kanan atas layar jualan:

- **● Online**: semua terkirim.
- **● Online, 3 menunggu dikirim**: sedang dikirim.
- **● Offline, 3 menunggu dikirim**: internet putus, berjualan tetap jalan.
- **● Gagal kirim**: ada yang ditolak server atau kunci salah, hubungi admin.

## Perawatan

- Perbarui server ke versi terbaru: masuk ke VPS lalu ketik `tmpos-update`.
- Lihat catatan server: `journalctl -u tekadmandiri-pos -n 100`.
- Lihat kunci perangkat lagi: `grep KASIR_DEVICE_KEY /etc/tekadmandiri-pos.env`.
