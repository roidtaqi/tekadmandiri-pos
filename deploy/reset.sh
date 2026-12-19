#!/usr/bin/env bash
# Menghapus data percobaan (penjualan, shift, kas, stok, riwayat harga, log audit).
# Barang, harga, akun, dan PC kasir tetap. Jalankan sebagai root: tmpos-hapus-percobaan
set -euo pipefail
APP_DIR=/opt/tekadmandiri-pos
set -a
# shellcheck disable=SC1091
. /etc/tekadmandiri-pos.env
set +a
echo "Membuat cadangan database dulu..."
/usr/local/bin/tmpos-backup
echo "Cadangan tersimpan di /var/backups/tekadmandiri-pos: $(ls -t /var/backups/tekadmandiri-pos | head -1)"
echo
cd "$APP_DIR/apps/server"
# Ubuntu baru (sudo-rs) tidak mendukung "sudo -E", jadi alamat database dikirim lewat env.
exec sudo -u tmpos env "DATABASE_URL=$DATABASE_URL" "$APP_DIR/node_modules/.bin/tsx" src/resetTrial.ts
