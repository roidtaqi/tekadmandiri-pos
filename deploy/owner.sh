#!/usr/bin/env bash
# Membuat (atau mengganti password) akun pemilik untuk web. Jalankan sebagai root: tmpos-pemilik
set -euo pipefail
APP_DIR=/opt/tekadmandiri-pos
set -a
# shellcheck disable=SC1091
. /etc/tekadmandiri-pos.env
set +a
cd "$APP_DIR/apps/server"
exec sudo -E -u tmpos "$APP_DIR/node_modules/.bin/tsx" src/owner.ts
