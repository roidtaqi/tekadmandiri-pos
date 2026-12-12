#!/usr/bin/env bash
# Memperbarui server POS ke versi terbaru di GitHub (branch main). Jalankan sebagai root: tmpos-update
set -euo pipefail
APP_DIR=/opt/tekadmandiri-pos
cd "$APP_DIR"
/usr/local/bin/tmpos-backup
git pull -q --ff-only origin main
npm ci --omit=dev -w @tm/server --no-audit --no-fund --loglevel=error
chmod -R a+rX "$APP_DIR"
install -m 755 deploy/backup.sh /usr/local/bin/tmpos-backup
install -m 755 deploy/update.sh /usr/local/bin/tmpos-update
systemctl restart tekadmandiri-pos
sleep 5
curl -fsS localhost:3000/health >/dev/null && echo "Server sudah versi terbaru: $(git log -1 --format='%h %s')"
