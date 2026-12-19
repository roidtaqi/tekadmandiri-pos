# POS Tekad Mandiri

Aplikasi kasir untuk satu toko retail. Kasir paling awam harus bisa bertransaksi
sendiri di hari pertama; pemilik memantau semuanya dari web.
Sumber kebenaran kebutuhan: PRD POS Tekad Mandiri v1 (Claude Doc, 10 Desember 2026).

## Isi repo

| Folder | Isi |
| --- | --- |
| `packages/core` | Logika bersama TypeScript: harga bertingkat (grosir), keranjang, pembayaran, struk 58 mm, pencarian barang, kalkulator modal/PPN/margin (disalin dari tm-pos) |
| `apps/kasir` | Aplikasi kasir: tampilan React + TypeScript, dibungkus Tauri. Bagian Rust (`src-tauri`) mengurus SQLite lokal, printer ESC/POS, dan laci kas |
| `apps/server` | API TypeScript (Fastify) + PostgreSQL: katalog untuk kasir, sinkronisasi transaksi |
| `apps/web` | Web admin dan dashboard pemilik (React + TypeScript) |

Aturan yang dipegang di semua bagian:

- Semua rupiah adalah bilangan bulat. Stok dihitung dalam satuan terkecil.
- Layar kasir: satu layar, tombol besar, bahasa sehari-hari, satu tombol F untuk tiap aksi.
- Kasir tidak pernah menerima modal atau laba dari server.

## Menjalankan

Butuh Node.js 22+. Untuk aplikasi kasir Tauri juga butuh Rust (stable) dan, di Windows, WebView2 (sudah ada di Windows 10/11).

```bash
npm install

# Layar kasir di browser dengan data contoh (tanpa printer)
npm run dev:kasir            # http://localhost:1420

# Aplikasi kasir desktop (Tauri)
npm run tauri -w @tm/kasir -- dev

# Server (butuh PostgreSQL; salin apps/server/.env.example)
DATABASE_URL=postgres://... npm run dev:server

# Web admin/pemilik
npm run dev:web
```

## Tes

```bash
npm run typecheck
npm test                                   # tes server dilewati tanpa TEST_DATABASE_URL
TEST_DATABASE_URL=postgres://postgres@localhost:5432/tm_test npm test
(cd apps/kasir/src-tauri && cargo test)
```

## Printer struk dan laci

Printer thermal 58 mm (ESC/POS), laci kas di port RJ11 printer. Pengaturan
printer disimpan di database lokal kasir (`settings.printer`):

- `{"kind":"windows","name":"POS-58"}`: nama printer seperti di Windows "Printers & scanners" (dikirim RAW, tanpa dialog).
- `{"kind":"port","path":"COM3"}`: port serial/USB langsung.

Laci dibuka otomatis bila ada pembayaran tunai.

## Tombol layar kasir

| Tombol | Aksi |
| --- | --- |
| Scan / ketik nama + Enter | Masukkan barang (nama membuka pencarian) |
| 12* lalu scan | Masukkan 12 barang sekaligus (bintang di numpad; bisa juga 12* lalu ketik nama) |
| F2 | Cari barang |
| F3 | Cetak ulang struk transaksi terakhir (tanpa buka laci) |
| F4 | Ubah jumlah barang terpilih (atau klik angkanya) |
| + / − (numpad) | Tambah / kurangi barang terpilih (numpad tetap jalan walau kolom scan berisi; tinggal 1 lalu − = peringatan hapus) |
| Backspace / Delete | Hapus barang terpilih (muncul peringatan; tekan Backspace lagi = hapus, Esc = batal) |
| F6 | Tahan transaksi; saat keranjang kosong, lanjutkan yang ditahan |
| F7 | Kas keluar |
| F8 | Bayar |
| F9 | Cek harga dan stok |
| Esc | Di layar jualan: hapus tulisan di kolom scan, atau bila sudah kosong tanya Hapus Semua (Y = ya). Di kotak lain: kembali / tutup |
| Ctrl+Z | Batalkan hapus barang terakhir |
| Enter di Cek Harga | Masukkan barang ke keranjang (panah atas/bawah pilih satuan) |
