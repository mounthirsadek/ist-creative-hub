#!/usr/bin/env bash
# IST Creative Hub — restore a backup made by scripts/backup.sh.
#   ./scripts/restore.sh ./backups/20260101T020000Z --yes
# DESTRUCTIVE: replaces the current database contents and overwrites objects in the bucket.
# Always rehearse on a staging host first. Requires the same ENCRYPTION_KEYS that were in use when the backup was taken.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
SRC="${1:?usage: restore.sh <backup-directory> --yes}"
[ "${2:-}" = "--yes" ] || { echo "Refusing to restore without --yes (this overwrites the current data)."; exit 1; }
[ -d "$SRC" ] || { echo "Backup directory not found: $SRC"; exit 1; }

echo "[restore] Verifying checksums"
( cd "$SRC" && sha256sum --check --quiet SHA256SUMS )

DUMP="$SRC/database.dump"
CLEANUP=""
if [ ! -f "$DUMP" ] && [ -f "$SRC/database.dump.gpg" ]; then
  : "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required to decrypt this backup}"
  DUMP="$(mktemp)"; CLEANUP="$DUMP"
  gpg --batch --yes --decrypt --passphrase "$BACKUP_PASSPHRASE" -o "$DUMP" "$SRC/database.dump.gpg"
fi

echo "[restore] Stopping application containers"
docker compose stop web api worker

echo "[restore] Restoring PostgreSQL"
docker compose exec -T postgres pg_restore -U "${POSTGRES_USER:-ich}" -d "${POSTGRES_DB:-ich}" --clean --if-exists --no-owner --no-privileges --single-transaction < "$DUMP"
[ -n "$CLEANUP" ] && rm -f "$CLEANUP"

if [ -d "$SRC/objects" ]; then
  echo "[restore] Restoring object storage"
  docker compose run --rm --no-deps -T -v "$(cd "$SRC/objects" && pwd):/backup:ro" \
    -e S3_ACCESS_KEY -e S3_SECRET_KEY -e S3_BUCKET="${S3_BUCKET:-ich-assets}" --entrypoint /bin/sh minio-init \
    -c 'mc alias set local http://minio:9000 "$S3_ACCESS_KEY" "$S3_SECRET_KEY" >/dev/null && mc mirror --overwrite /backup local/$S3_BUCKET'
fi

echo "[restore] Applying any newer migrations and starting the application"
docker compose run --rm migrate
docker compose up -d api worker web
echo "[restore] Done. Check: docker compose ps  and  Administration → System Health."
