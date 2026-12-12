# Panduan desain

Mockup dan panduan lengkap (disetujui Roid, 10 Des 2026):
https://claude.ai/artifact/ErdU59HuLefDLh2RciKiv4

Gaya: bersih, lega, sedikit warna. Kasir harus paham layar dalam 3 detik.

## Warna (tetap, satu warna satu arti)

| Nama | Kode | Dipakai untuk |
|---|---|---|
| Hijau | `#15803D` | Bayar, Selesai, Masuk, Simpan |
| Merah | `#B91C1C` | Hapus, Batal. Di layar utama hanya garis tepi (`#FCA5A5`); merah penuh hanya di jendela "yakin?" |
| Abu-abu | `#EEF0F3` | Tombol lainnya |
| Tinta | `#0F172A` | Teks, kotak total |
| Latar | `#F5F6F8` | Dasar layar |
| Putih | `#FFFFFF` | Kartu, tabel |
| Garis | `#E6E8EC` | Pemisah 1px |
| Teks samar | `#5B6472` | Keterangan |

Latar pesan: berhasil `#DCFCE7`/`#166534`, salah `#FEE2E2`/`#991B1B`, perhatian `#FEF3C7`/`#92400E`, baris dipilih `#EFF6FF`. Fokus keyboard: cincin biru `#2563EB`.

## Huruf

Inter (dibundel lewat `@fontsource-variable/inter`, jalan tanpa internet). Angka sejajar (`tabular-nums`).

- Kasir: total 52–56px tebal 800, judul 28px, tombol 22px, isi 20px, paling kecil 18px.
- Web: isi 15–16px, judul halaman 28px.

## Ukuran dan jarak

- Jarak kelipatan 8px. Tepi layar 24px, di dalam kartu 24px, antar kartu 16px.
- Sudut: tombol dan kolom isian 12px, kartu dan jendela 16–20px, label kecil bulat penuh.
- Tombol kasir 56px, tombol BAYAR 96px, tombol baris 48px. Web 44px, di HP paling kecil 48px.
- Bayangan hampir tidak dipakai.

## Layar

- Kasir (PC Windows 1366×768): satu layar jualan. Kanan: total, BAYAR (F8), Cari Barang (F2), Ubah Jumlah (F4), Tahan Dulu (F6), Cek Harga (F9), lalu Hapus Semua paling bawah. Tutup Shift (F10) di pojok kanan atas. Setiap tombol hanya muncul sekali.
- Web pemilik: dirancang untuk HP dulu (390px, satu kolom, menu di bawah), melebar di laptop (menu di samping). Notifikasi HP untuk harga yang menunggu persetujuan, lewat web push; di iPhone perlu iOS 16.4+ dan web ditambahkan ke Layar Utama dulu.
- Web admin: layar lebar.
