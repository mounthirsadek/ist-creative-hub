#!/usr/bin/env bash
# IST Creative Hub — backup of PostgreSQL and object storage.
#   ./scripts/backup.sh [backup-dir]            (run from the repository root, next to docker-compose.yml)
# Schedule daily with cron or a systemd timer, and copy the result off-host (restic, rclone, S3 with object lock…).
# Optional:  BACKUP_PASSPHRASE=…  encrypts the database dump with AES-256 (gpg symmetric).
#            BACKUP_RETENTION_DAYS=30
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
DEST="${1:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$DEST/$STAMP"
RETENTION="${BACKUP_RETENTION_DAYS:-30}"
umask 077
mkdir -p "$OUT"

echo "[backup] PostgreSQL → $OUT/database.dump"
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-ich}" -d "${POSTGRES_DB:-ich}" --format=custom --no-owner --no-privileges > "$OUT/database.dump"
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  gpg --batch --yes --symmetric --cipher-algo AES256 --passphrase "$BACKUP_PASSPHRASE" -o "$OUT/database.dump.gpg" "$OUT/database.dump"
  rm -f "$OUT/database.dump"
fi

echo "[backup] Object storage → $OUT/objects"
mkdir -p "$OUT/objects"
docker compose run --rm --no-deps -T -v "$(cd "$OUT/objects" && pwd):/backup" \
  -e S3_ACCESS_KEY -e S3_SECRET_KEY -e S3_BUCKET="${S3_BUCKET:-ich-assets}" --entrypoint /bin/sh minio-init \
  -c 'mc alias set local http://minio:9000 "$S3_ACCESS_KEY" "$S3_SECRET_KEY" >/dev/null && mc mirror --overwrite --remove local/$S3_BUCKET /backup'

( cd "$OUT" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS )
echo "$STAMP" > "$DEST/LATEST"

echo "[backup] Removing backups older than $RETENTION days"
find "$DEST" -mindepth 1 -maxdepth 1 -type d -mtime "+$RETENTION" -exec rm -rf {} +

echo "[backup] Done: $OUT"
echo "[backup] REMINDER: the backup does NOT contain ENCRYPTION_KEYS / JWT secrets. Keep .env in your secret manager —"
echo "         without ENCRYPTION_KEYS the stored provider credentials and 2FA secrets cannot be decrypted."
