# Deployment guide

> **Status of this guide.** The Dockerfiles and compose files were written and validated with `docker compose config`,
> but **images were not built or started in the build environment** (no Docker daemon was available there). The API,
> worker and web app were run directly with Node against PostgreSQL 16 and Redis 7. Expect to do a first build on a
> staging host and fix anything environment-specific before production.

## 1. Topology
```
Browser ──► Cloudflare (Access policy) ──► cloudflared tunnel ──► reverse proxy (Nginx or Traefik/Coolify)
                                                                   ├─ /            → web    (Next.js, :3000)
                                                                   └─ /api, /health → api    (NestJS, :4000)
api, worker ──► postgres · redis · minio (S3) · clamav          [internal network only]
prometheus ──► api /metrics (bearer token) ──► grafana          [optional profile]
```
One public hostname serves both the web app and the API. Keeping them on the same origin is what allows the refresh
cookie to be `SameSite=Strict`; do not split them across unrelated domains.

## 2. Requirements
| Item | Minimum |
| --- | --- |
| Host | Linux x86-64, 4 vCPU, 8 GB RAM, 50 GB SSD (ClamAV alone needs ~1.5 GB RAM) |
| Software | Docker Engine 24+, Compose v2.20+ |
| DNS | One hostname for the app (e.g. `creative.example.com`); a second for object storage (e.g. `files.creative.example.com`) so browsers can use signed URLs |
| Mail | SMTP relay for notifications (optional but recommended) |
| Identity | OIDC application in Entra ID / Google Workspace (optional) |

## 3. Docker Compose
```bash
git clone <your repository> ist-creative-hub && cd ist-creative-hub
cp .env.production.example .env
./scripts/generate-secrets.sh >> .env          # then edit .env: APP_DOMAIN, WEB_ORIGIN, API_PUBLIC_URL, S3_PUBLIC_ENDPOINT, SMTP_*, OIDC_*
chmod 600 .env

docker compose build
docker compose --profile proxy up -d           # postgres, redis, minio, clamav, migrate (one-shot), api, worker, web, nginx
docker compose ps                              # everything "healthy"; "migrate" and "minio-init" exited 0
```
- Migrations run in the one-shot `migrate` service before the API starts (`prisma migrate deploy` — never destructive).
- Nginx listens on `127.0.0.1:8080` by default (`HTTP_BIND`); TLS is terminated by Cloudflare / your ingress.
- Without Cloudflare Tunnel, use the Traefik overlay for automatic certificates:
  `docker compose -f docker-compose.yml -f infra/traefik/docker-compose.traefik.yml up -d` (needs `ACME_EMAIL`).
- Monitoring: add `--profile monitoring` (Prometheus + Grafana on `127.0.0.1:3001`, dashboard "IST Creative Hub — overview").

## 4. First administrator
There is no default account and no default password.
```bash
docker compose run --rm \
  -e ADMIN_EMAIL=you@yourcompany.example -e ADMIN_NAME="Your Name" -e ADMIN_PASSWORD='<12+ chars, mixed>' \
  api create-admin
```
This creates the organisation (IST Group), the four companies (override with `ORG_NAME`, `ORG_COMPANIES`), the
permission catalogue, the eleven roles, the provider catalogue with usage policies, and one Super Administrator.
It is safe to re-run. Sign in, enable two-factor authentication, then create a second Super Administrator.

**Do not run `db:seed` in production** — it creates demonstration users, mock connections and sample usage.

## 5. Go-live configuration (in the application)
1. Administration → Settings: credit value, currencies, reminder days, Slack/Teams webhook, branding.
2. Management → Companies / Departments / Employees (or let people in through SSO after creating their records).
3. Administration → Integrations: connect providers with the wizard (`PROVIDER-INTEGRATIONS.md` §5 and §7).
4. Management → Subscriptions: enter plans, seats, renewal dates.
5. Credits & Budgets: allocate credits per company → department → employee; set budgets.
6. Approvals: review the rules (which downloads / jobs need approval, and by whom).

## 6. Coolify
1. **New resource → Docker Compose**, point it at the repository, compose file `docker-compose.yml`.
   Do **not** enable the `proxy` profile — Coolify's Traefik is the reverse proxy.
2. Environment: paste the variables from `.env.production.example`; mark the secrets as secret. Generate values with
   `scripts/generate-secrets.sh` locally.
3. Domains: assign `https://creative.example.com` to the **web** service (port 3000) and add a second route on the same
   host for the **api** service (port 4000) with path prefixes `/api`, `/health`. In Coolify this is done by giving the
   api service the domain `https://creative.example.com/api` (and `/health`), with "strip prefix" **off**.
   Assign `https://files.creative.example.com` to **minio** (port 9000) if you use the bundled MinIO.
4. Health checks are defined in the images/compose file; leave Coolify's on.
5. Deploy. Then run the first-administrator command from the Coolify terminal of the api service:
   `ADMIN_EMAIL=… ADMIN_NAME=… ADMIN_PASSWORD=… node dist/cli/create-admin.js`.
6. Persistent volumes (`postgres-data`, `minio-data`, `redis-data`, `clamav-data`) must be included in Coolify's backup
   plan, or use managed PostgreSQL / S3 and set `DATABASE_URL`, `S3_*` accordingly.

## 7. Cloudflare Zero Trust
1. Zero Trust → Networks → Tunnels → create a tunnel; run `cloudflared` on the host (or as a container on the `edge`
   network). Public hostname `creative.example.com` → `http://nginx:8080` (or Coolify's proxy). Add
   `files.creative.example.com` → `http://minio:9000` if needed.
2. Access → Applications → Self-hosted → `creative.example.com`. Policy: allow your identity provider group(s) or e-mail
   domain(s); session duration 8–24 h; require MFA at the IdP.
3. Add a **bypass** policy for nothing. Health probes are internal; Prometheus scrapes on the internal network. If a
   provider webhook is used, create a separate Access application for the path `/api/v1/webhooks/*` with a *Bypass*
   policy (the URL contains a per-job HMAC token and the body is not trusted).
4. For `files.creative.example.com`, either protect it with the same Access policy (browser downloads carry the Access
   cookie) or leave it reachable and rely on the short-lived signed URLs; the bucket is private either way.
5. Firewall the origin so that ports 80/443/8080 are not reachable except through the tunnel.
6. `TRUST_PROXY`: 1 with the bundled Nginx (which reads `CF-Connecting-IP`); adjust if you add hops.

## 8. Health, metrics, logs
| Endpoint | Purpose |
| --- | --- |
| `GET /health/live` | Process is up |
| `GET /health/ready` | Database and Redis reachable (used by container health checks) |
| `GET /api/v1/system/health` | Detailed component status for administrators (`system.health`) |
| `GET /metrics` | Prometheus metrics; requires `Authorization: Bearer $METRICS_TOKEN` |
| Worker `:4001/` | Worker liveness |
| Web `/healthz` | Web container liveness |

Logs are JSON on stdout with a request id; set `OTEL_EXPORTER_OTLP_ENDPOINT` to export traces. Alert rules:
`infra/prometheus/alerts.yml`.

## 9. Backup and recovery
```bash
BACKUP_PASSPHRASE='…' ./scripts/backup.sh /var/backups/ich     # database dump (encrypted) + bucket mirror + SHA256SUMS
./scripts/restore.sh /var/backups/ich/20270101T020000Z --yes   # DESTRUCTIVE — rehearse on staging first
```
- Schedule the backup daily and copy it off-host (object-lock bucket, restic, …). `BACKUP_RETENTION_DAYS` defaults to 30.
- Keep `ENCRYPTION_KEYS` in your secret manager. Without them the restored provider credentials and 2FA secrets are
  unreadable (providers must be re-connected, 2FA reset).
- Recovery objective guidance: with daily backups RPO is 24 h; enable PostgreSQL WAL archiving or a managed database
  for a tighter RPO.
- Test a restore at least quarterly; record the result.

## 10. Upgrades and rollback
```bash
./scripts/backup.sh
git pull && docker compose build
docker compose up -d            # migrate runs first; api/worker/web restart
```
Rollback: redeploy the previous image tag (`APP_VERSION`). Migrations are forward-only; if a release included a
migration, roll back by restoring the pre-upgrade backup.

## 11. Scaling
- `api` and `web` are stateless — run several replicas behind the proxy. Scheduler tasks take a Redis lock, so only one
  replica runs each task.
- `worker`: raise `WORKER_CONCURRENCY` or add replicas; job submission to a provider is claimed atomically, so a job is
  never submitted twice.
- PostgreSQL is the consistency anchor for credits (row locks); use a managed instance with a connection pooler when
  API replicas grow.

## 12. Local development
```bash
docker compose -f docker-compose.dev.yml up -d        # postgres, redis, minio, mailpit
cp apps/api/.env.development.example apps/api/.env && cp apps/web/.env.example apps/web/.env.local
pnpm install && pnpm db:deploy
SEED_PASSWORD='<choose one>' pnpm db:seed             # demo data + mock providers (development only)
pnpm dev:api & pnpm dev:web                           # http://localhost:3000 (the dev API runs the worker in-process)
```
