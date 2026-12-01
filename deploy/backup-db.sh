#!/usr/bin/env bash
# Nek Sathi — daily backup of the database (MongoDB).
#
# What it does:
#   1. reads the database address from backend/.env (it is never printed);
#   2. saves the whole database into one compressed file;
#   3. checks the file, then deletes backups older than KEEP_DAYS;
#   4. optionally copies the file to another place (see "Copy off the server");
#   5. writes backend/.backup-status.json so the admin Health page can show
#      "last backup: 3 hours ago".
#
# Run once by hand:      bash /var/www/neksathi/deploy/backup-db.sh
# Run every night 2:15:  see deploy/BACKUP.md (one line for crontab)
#
# Settings (all optional; set them before the command or in crontab):
#   BACKUP_DIR=/var/backups/neksathi   where the files are kept
#   KEEP_DAYS=14                       how many days of backups to keep
#   BACKUP_RCLONE_REMOTE=gdrive:neksathi-backups   copy with rclone (Google Drive, S3, ...)
#   BACKUP_SCP_TARGET=user@other-server:/backups/neksathi   copy with scp
set -euo pipefail

PROJECT="${1:-/var/www/neksathi}"
ENV_FILE="$PROJECT/backend/.env"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/neksathi}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STATUS_FILE="$PROJECT/backend/.backup-status.json"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
NOW_ISO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

status() {   # status <true|false> <text> [file] [bytes] [copied]
  {
    printf '{"ok": %s, "at": "%s", "message": "%s", "file": "%s", "bytes": %s, "copied": %s, "keep_days": %s}\n' \
      "$1" "$NOW_ISO" "$2" "${3:-}" "${4:-0}" "${5:-false}" "$KEEP_DAYS" > "$STATUS_FILE.tmp" \
      && mv "$STATUS_FILE.tmp" "$STATUS_FILE" && chmod 644 "$STATUS_FILE"
  } 2>/dev/null || true
}
fail() { echo "BACKUP FAILED: $1" >&2; status false "$1"; exit 1; }

# A value from backend/.env, without running the file (quotes around the value are removed).
env_value() {
  grep -E "^[[:space:]]*$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- \
    | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

[ -f "$ENV_FILE" ] || fail "backend/.env was not found at $ENV_FILE"
command -v mongodump >/dev/null 2>&1 || fail "mongodump is not installed (see deploy/BACKUP.md, step 1)"
MONGO_URL="$(env_value MONGO_URL)"
DB_NAME="$(env_value DB_NAME)"
[ -n "$MONGO_URL" ] || fail "MONGO_URL is empty in backend/.env"
[ -n "$DB_NAME" ] || fail "DB_NAME is empty in backend/.env"

umask 077
mkdir -p "$BACKUP_DIR" || fail "could not create $BACKUP_DIR"
OUT="$BACKUP_DIR/neksathi-$STAMP.archive.gz"
TMP="$OUT.part"
# The address goes in a private file, not on the command line, so the password
# cannot be seen in the list of running programs.
CFG="$(mktemp "$BACKUP_DIR/.dump-XXXXXX.yaml")"
trap 'rm -f "$CFG" "$TMP"' EXIT
printf 'uri: "%s"\n' "$MONGO_URL" > "$CFG"

if mongodump --help 2>&1 | grep -q -- '--config'; then
  mongodump --config="$CFG" --db="$DB_NAME" --gzip --archive="$TMP" --quiet || fail "mongodump could not read the database"
else   # a very old mongodump has no --config: the address has to go on the command line
  mongodump --uri="$MONGO_URL" --db="$DB_NAME" --gzip --archive="$TMP" --quiet || fail "mongodump could not read the database"
fi
rm -f "$CFG"
gzip -t "$TMP" 2>/dev/null || fail "the backup file is damaged"
BYTES="$(wc -c < "$TMP" | tr -d ' ')"
[ "$BYTES" -gt 1000 ] || fail "the backup file is almost empty ($BYTES bytes)"
mv "$TMP" "$OUT"

# Old backups go away; the newest one is always kept.
find "$BACKUP_DIR" -maxdepth 1 -name 'neksathi-*.archive.gz' -type f -mtime "+$KEEP_DAYS" ! -samefile "$OUT" -delete 2>/dev/null || true

# Copy off the server (a backup on the same disk does not help if the disk dies).
COPIED=false
if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
  if command -v rclone >/dev/null 2>&1 && rclone copy "$OUT" "$BACKUP_RCLONE_REMOTE" --quiet; then COPIED=true
  else echo "WARNING: the backup was made but could not be copied to $BACKUP_RCLONE_REMOTE" >&2; fi
elif [ -n "${BACKUP_SCP_TARGET:-}" ]; then
  if scp -q -o BatchMode=yes "$OUT" "$BACKUP_SCP_TARGET"; then COPIED=true
  else echo "WARNING: the backup was made but could not be copied to $BACKUP_SCP_TARGET" >&2; fi
fi

status true "Backup saved" "$(basename "$OUT")" "$BYTES" "$COPIED"
COUNT="$(find "$BACKUP_DIR" -maxdepth 1 -name 'neksathi-*.archive.gz' -type f | wc -l | tr -d ' ')"
echo "Backup saved: $OUT ($BYTES bytes). $COUNT backup(s) kept in $BACKUP_DIR. Copied off the server: $COPIED"
