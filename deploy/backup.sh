#!/usr/bin/env bash
# Backup database POS ke /var/backups/tekadmandiri-pos, simpan 14 hari terakhir.
set -euo pipefail
DIR=/var/backups/tekadmandiri-pos
DB=tekadmandiri
mkdir -p "$DIR"
FILE="$DIR/$DB-$(date +%Y%m%d-%H%M).sql.gz"
sudo -u postgres pg_dump --no-owner "$DB" | gzip > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
find "$DIR" -name "$DB-*.sql.gz" -mtime +14 -delete
