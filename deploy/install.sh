#!/usr/bin/env bash
# Pasang server POS Tekad Mandiri di VPS Ubuntu 24.04/26.04 yang masih baru.
# Jalankan sebagai root:  bash install.sh
# Aman dijalankan ulang: langkah yang sudah selesai dilewati.
set -euo pipefail

APP_DIR=/opt/tekadmandiri-pos
ENV_FILE=/etc/tekadmandiri-pos.env
APP_USER=tmpos
DB_NAME=tekadmandiri
DB_USER=tmpos
BACKUP_DIR=/var/backups/tekadmandiri-pos

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mGAGAL: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Jalankan sebagai root (atau pakai sudo)."
. /etc/os-release
[ "${ID:-}" = ubuntu ] || die "Skrip ini untuk Ubuntu. Pilih Ubuntu 26.04 atau 24.04 saat membuat VPS."

# 1. Memori cadangan (swap) untuk VPS kecil 1 GB.
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ]; then
  say "Menambah swap 2 GB"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -q vm.swappiness=10 && echo 'vm.swappiness=10' > /etc/sysctl.d/90-tmpos.conf
fi

# 2. Paket sistem: PostgreSQL, Caddy (HTTPS otomatis), Node.js 22, update keamanan otomatis.
say "Memasang paket (beberapa menit)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl gnupg git ufw postgresql unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -y -q caddy
fi
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null

# 3. Firewall: hanya SSH dan web.
ufw allow OpenSSH >/dev/null && ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

# 4. Akun aplikasi (server berjalan tanpa hak root).
id "$APP_USER" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$APP_USER"
[ -f "$APP_DIR/apps/server/package.json" ] || die "Kode belum ada di $APP_DIR. Ikuti langkah git clone di docs/pasang-server.md."

# 5. Database, disetel untuk RAM kecil.
say "Menyiapkan database"
PG_CONF=$(sudo -u postgres psql -tAc 'SHOW config_file')
cat > "$(dirname "$PG_CONF")/conf.d/90-tmpos.conf" <<'PGCONF'
shared_buffers = 128MB
effective_cache_size = 384MB
work_mem = 4MB
maintenance_work_mem = 32MB
max_connections = 30
PGCONF
grep -q "^include_dir = 'conf.d'" "$PG_CONF" || echo "include_dir = 'conf.d'" >> "$PG_CONF"
systemctl restart postgresql

if [ ! -f "$ENV_FILE" ]; then
  DB_PASS=$(openssl rand -hex 16)
  DEVICE_KEY=$(openssl rand -hex 24)
  sudo -u postgres psql -q -c "CREATE USER $DB_USER WITH PASSWORD '$DB_PASS'" 2>/dev/null || \
    sudo -u postgres psql -q -c "ALTER USER $DB_USER WITH PASSWORD '$DB_PASS'"
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 || \
    sudo -u postgres createdb -O "$DB_USER" "$DB_NAME"
  IP=$(curl -fsS4 https://api.ipify.org || hostname -I | awk '{print $1}')
  read -r -p "Nama domain untuk server (kosongkan bila belum punya): " DOMAIN
  DOMAIN=${DOMAIN:-$(echo "$IP" | tr . -).sslip.io}
  # Hanya file rahasia ini yang dibuat tertutup; umask tidak boleh bocor ke langkah lain.
  (umask 077 && cat > "$ENV_FILE") <<ENV
DATABASE_URL=postgres://$DB_USER:$DB_PASS@localhost:5432/$DB_NAME
KASIR_DEVICE_KEY=$DEVICE_KEY
PORT=3000
NODE_ENV=production
DOMAIN=$DOMAIN
ENV
  chown root:"$APP_USER" "$ENV_FILE" && chmod 640 "$ENV_FILE"
fi
# shellcheck disable=SC1090
. "$ENV_FILE"

# 6. Pasang aplikasi server.
say "Memasang aplikasi server"
cd "$APP_DIR"
# --include=dev: vite dibutuhkan untuk membangun web, walau NODE_ENV=production terbawa dari shell.
npm ci --include=dev -w @tm/server -w @tm/web --no-audit --no-fund --loglevel=error
# Web pemilik (dibuka di HP) dibangun di sini dan dilayani oleh server yang sama.
npm run build:deploy -w @tm/web --silent
# Layanan berjalan sebagai $APP_USER: kode harus bisa dibaca semua (tidak ada rahasia di sini).
chmod -R a+rX "$APP_DIR"

cat > /etc/systemd/system/tekadmandiri-pos.service <<UNIT
[Unit]
Description=Server POS Tekad Mandiri
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR/apps/server
EnvironmentFile=$ENV_FILE
ExecStartPre=$APP_DIR/node_modules/.bin/tsx src/migrate.ts
ExecStart=$APP_DIR/node_modules/.bin/tsx src/index.ts
Restart=always
RestartSec=5
MemoryMax=400M

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q tekadmandiri-pos
systemctl restart tekadmandiri-pos

# 7. HTTPS otomatis lewat Caddy.
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
  encode gzip
  reverse_proxy localhost:3000
}
CADDY
systemctl reload caddy || systemctl restart caddy

# 8. Backup database tiap malam jam 23.30, disimpan 14 hari.
install -m 755 "$APP_DIR/deploy/backup.sh" /usr/local/bin/tmpos-backup
install -m 755 "$APP_DIR/deploy/update.sh" /usr/local/bin/tmpos-update
install -m 755 "$APP_DIR/deploy/owner.sh" /usr/local/bin/tmpos-pemilik
install -m 755 "$APP_DIR/deploy/reset.sh" /usr/local/bin/tmpos-hapus-percobaan
mkdir -p "$BACKUP_DIR" && chown postgres "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
echo "30 23 * * * root /usr/local/bin/tmpos-backup" > /etc/cron.d/tmpos-backup

# 9. Cek.
say "Memeriksa server"
for _ in $(seq 1 30); do
  curl -fsS localhost:3000/health >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS localhost:3000/health >/dev/null || die "Server belum jalan. Lihat: journalctl -u tekadmandiri-pos -n 50"

echo
echo "=================================================================="
echo " SELESAI. Isi ini di aplikasi kasir: layar masuk > Pengaturan Server"
echo
echo "   Alamat server  : https://$DOMAIN"
echo "   Kunci perangkat: $KASIR_DEVICE_KEY"
echo
echo " Simpan kunci ini di tempat aman. Lihat lagi kapan saja dengan:"
echo "   grep KASIR_DEVICE_KEY $ENV_FILE"
echo " Buat akun pemilik untuk web: tmpos-pemilik"
echo " Perbarui aplikasi server: tmpos-update"
echo "=================================================================="
