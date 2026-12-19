#!/usr/bin/env bash
# Prints freshly generated values for every REQUIRED secret in .env.example. Nothing is written to disk.
#   ./scripts/generate-secrets.sh >> .env    (then fill in the non-secret values)
set -euo pipefail
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "REDIS_PASSWORD=$(openssl rand -hex 24)"
echo "JWT_ACCESS_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
echo "ENCRYPTION_KEYS=1:$(openssl rand -base64 32 | tr -d '\n')"
echo "STORAGE_SIGNING_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
echo "WEBHOOK_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
echo "METRICS_TOKEN=$(openssl rand -hex 32)"
echo "S3_ACCESS_KEY=ich$(openssl rand -hex 6)"
echo "S3_SECRET_KEY=$(openssl rand -hex 24)"
echo "GRAFANA_ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '\n')"
