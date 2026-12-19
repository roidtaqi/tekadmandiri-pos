#!/usr/bin/env bash
# Memperbarui server POS ke versi terbaru di GitHub (branch main). Jalankan sebagai root: tmpos-update
set -euo pipefail
APP_DIR=/opt/tekadmandiri-pos
cd "$APP_DIR"
/usr/local/bin/tmpos-backup
git pull -q --ff-only origin main
# --include=dev: vite dibutuhkan untuk membangun web, walau NODE_ENV=production terbawa dari shell.
npm ci --include=dev -w @tm/server -w @tm/web --no-audit --no-fund --loglevel=error
# Web pemilik (dibuka di HP) dibangun di sini dan dilayani oleh server yang sama.
npm run build:deploy -w @tm/web --silent
chmod -R a+rX "$APP_DIR"
install -m 755 deploy/backup.sh /usr/local/bin/tmpos-backup
install -m 755 deploy/update.sh /usr/local/bin/tmpos-update
install -m 755 deploy/owner.sh /usr/local/bin/tmpos-pemilik
install -m 755 deploy/reset.sh /usr/local/bin/tmpos-hapus-percobaan
systemctl restart tekadmandiri-pos
sleep 5
curl -fsS localhost:3000/health >/dev/null && echo "Server sudah versi terbaru: $(git log -1 --format='%h %s')"
