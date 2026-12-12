#!/usr/bin/env bash
# Membuat (atau mengganti password) akun pemilik untuk web. Jalankan sebagai root: tmpos-pemilik
set -euo pipefail
APP_DIR=/opt/tekadmandiri-pos
set -a
# shellcheck disable=SC1091
. /etc/tekadmandiri-pos.env
set +a
cd "$APP_DIR/apps/server"
# Ubuntu baru (sudo-rs) tidak mendukung "sudo -E", jadi alamat database dikirim lewat env.
exec sudo -u tmpos env "DATABASE_URL=$DATABASE_URL" "$APP_DIR/node_modules/.bin/tsx" src/owner.ts
