#!/usr/bin/env bash
# Nightly SQLite backup (safe while the app is running). Keeps the last 30 days.
# Cron example (as the app user):  15 2 * * * /opt/tuition/scripts/backup.sh >> /opt/tuition/data/backup.log 2>&1
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DB="${DB_PATH:-$APP_DIR/data/tuition.db}"
DEST="${BACKUP_DIR:-$APP_DIR/backups}"
KEEP_DAYS="${KEEP_DAYS:-30}"
mkdir -p "$DEST"
STAMP="$(date +%Y-%m-%d_%H%M)"
OUT="$DEST/tuition-$STAMP.db"
if command -v sqlite3 >/dev/null; then
  sqlite3 "$DB" ".backup '$OUT'"
else
  DB="$DB" OUT="$OUT" node --disable-warning=ExperimentalWarning -e \
    "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.env.DB);d.exec(\"VACUUM INTO '\"+process.env.OUT.replace(/'/g,\"''\")+\"'\")"
fi
gzip -f "$OUT"
find "$DEST" -name 'tuition-*.db.gz' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) backup ok: $OUT.gz"
