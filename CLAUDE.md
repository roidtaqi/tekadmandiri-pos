# Catatan untuk Claude

- Bahasa: semua teks di layar, pesan error, dan komentar kode dalam bahasa Indonesia sehari-hari.
- Layar kasir untuk pengguna sangat awam: ikuti 10 prinsip UX di PRD (satu layar, fokus selalu di kolom scan, tombol >= 48px, huruf >= 18px, hijau/merah/abu-abu tetap, tanpa istilah Inggris).
- Uang selalu rupiah bulat (integer); stok dalam satuan terkecil.
- Logika bisnis yang dipakai kasir dan server ditaruh di `packages/core` beserta tesnya.
- Repo lama (tm-pos, tekad-mandiri-pos, integrated-pos-app, inventory-pricing-app) hanya referensi; jangan diubah.
- Cek sebelum PR: `npm run typecheck`, `npm test`, `cargo clippy --all-targets` dan `cargo test` di `apps/kasir/src-tauri`.
