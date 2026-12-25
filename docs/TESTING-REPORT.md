# Testing report

> **1.2.0 (2026-12-25):** 132 API tests, 39 web unit tests and 18 browser tests pass. The suites were rewritten for permissions and credits on
> the user account; `apps/web/e2e/06-users.spec.ts` creates a user with access and credits and downloads as that user. The upgrade migration was
> run on a copy of a pre-1.2 development database. Counts in the tables below are from 1.0.

Date of run: 2026-12-18 · Environment: Linux container, Node 22, PostgreSQL 16, Redis 7, Chromium (Playwright).
All figures below are from commands actually executed on the final code. External providers were **never called**:
adapters are tested against a scripted `fetch`, and workflow tests use the mock adapters.

## 1. Summary
| Check | Command | Result |
| --- | --- | --- |
| Prisma schema | `prisma validate` | pass |
| Migrations apply from empty database | Jest global setup (`prisma migrate deploy` on `ich_test`) | pass (3 migrations) |
| API type check | `pnpm --filter @ich/api typecheck` | pass, 0 errors |
| API lint | `pnpm --filter @ich/api lint` | pass, 0 errors |
| API unit + integration tests | `pnpm --filter @ich/api test` | **125 / 125 pass**, 8 suites, ~27 s |
| API production build | `pnpm --filter @ich/api build` | pass |
| OpenAPI export | `pnpm --filter @ich/api openapi` | pass (99 paths, 129 operations) |
| Web type check | `pnpm --filter @ich/web typecheck` | pass, 0 errors |
| Web lint | `pnpm --filter @ich/web lint` | pass, 0 errors, 0 warnings |
| Web unit tests | `pnpm --filter @ich/web test` | **32 / 32 pass**, 4 files |
| Web production build | `pnpm --filter @ich/web build` | pass, 32 routes, standalone output |
| End-to-end (browser) | `pnpm --filter @ich/web test:e2e` | **14 / 14 pass**, ~1 min, against the production build and the real API with mock providers |
| Dependency audit | `pnpm audit --prod` | 0 critical, 0 high, **3 moderate** (transitive: `uuid` and `glob` via `exceljs`, `semver` via `bullmq`) |
| Compose files | `docker compose config -q` (base, proxy + monitoring profiles, Traefik overlay, dev) | pass |
| Shell scripts | `bash -n` | pass |
| **Docker image build / container run** | `docker build`, `docker compose up` | pass, with one limit: Images were built and the full stack run on 2026-12-22 (sign-in, upload, malware rejection, signed download, backup and restore). The sandbox could not reach the Debian mirrors, so the API image was tested on `node:22-bookworm` without the `apt-get` steps; it has not been deployed on Coolify itself. |
| **Live provider calls** | — | **not run** (no credentials; provider documentation hosts unreachable) |

## 2. API test suites
| Suite | Tests | Covers |
| --- | --- | --- |
| `test/auth.e2e-spec.ts` | 13 | Sign-in, generic failures, lockout, refresh rotation and reuse detection, CSRF header/origin, 2FA and recovery codes, password change, suspension revoking sessions |
| `test/access-control.e2e-spec.ts` | 22 | Every role's permissions, cross-company and cross-department isolation (404), role-escalation guards, provider access grants, policy acknowledgement, cost-field redaction |
| `test/credits.e2e-spec.ts` | 11 | Nested caps, reserve/settle/release, **concurrent spending cannot overdraw**, daily limits, transfers, adjustments, monthly cycle idempotency, temporary credit expiry, ledger immutability (database trigger) |
| `test/workflows.e2e-spec.ts` | 24 | API download, idempotent replay, duplicate detection, approvals and segregation of duties, Envato manual workflow (seat, URL validation, report, licence), AI job lifecycle, failure releases credits, cancellation, no automatic retry, mock flagging |
| `test/platform.e2e-spec.ts` | 26 | Subscriptions and seats (incl. multi-entity guard), reminders sent once, assets (magic-byte validation, scan), licences, all 13 reports and three export formats, scheduled reports, dashboards, settings (validation, secret masking), audit immutability, security headers, health, metrics token |
| `test/rate-limit.e2e-spec.ts` | 2 | Global and auth rate limits |
| `src/providers/adapters/adapters.spec.ts` | 18 | Envato adapter makes no network calls; Freepik and Magnific request mapping, error mapping, POST never retried, download never retried, GET retried once, key never logged |
| `src/common/common.spec.ts` | 9 | AES-256-GCM envelope and key rotation, redaction, approval rule matching, permission catalogue, upload type detection |

## 3. Web tests
- **Unit (32)**: API client (single-flight token refresh, error envelope), navigation filtering by permission, locale
  key parity and "every used key exists", formatters.
- **End-to-end (14)**: redirect of anonymous visitors; wrong password; sign-in → reload → sign-out with no token in
  web storage; different navigation for administrator, employee and designer plus blocked direct URLs; mock stock
  search → download; mock AI generation to completion; Envato manual request → manager approval; dashboard with
  demonstration banner; dark mode persisting; Arabic RTL with mirrored layout; integrations list, 8 statuses and the
  10-step wizard; no horizontal overflow at 390×844, 820×1180 and 1440×900 across 12 routes.
- **Visual inspection**: screenshots in `docs/screenshots/` (light, dark, Arabic RTL, mobile, tablet, AI workspace,
  integrations wizard) were reviewed; layout defects found during review were fixed before the final run.

## 4. Defects found by testing and fixed
| Defect | Found by | Fix |
| --- | --- | --- |
| Audit log could not serialise decimal amounts | workflow tests | Redactor handles `toJSON` values |
| Slack/Teams reminders re-posted on every scheduler run | platform tests | Channel post only when a new notification was created |
| Usage rows did not distinguish mock from real data | review + tests | `usage_records.isMock`, report `dataMode`, notices |
| `GET /settings` returned stored webhook URLs in clear text | web integration review | Secret fields are masked on read; sending the mask back keeps the stored value (test added) |
| Approval rule on a resource type never matched AI jobs | seed review | Rule corrected / removed |
| Web image would proxy to `localhost` because Next.js bakes rewrites at build time | deployment review | `API_INTERNAL_URL` is now a build argument (default `http://api:4000`) |
| Table pages overflowed at tablet width; several smaller layout issues | responsive e2e + screenshots | Fixed |

## 5. Not tested — do this on staging
1. Build both unmodified images and deploy on the target host (Coolify).
2. Live Freepik/Magnific connection with a real key (checklist in `PROVIDER-INTEGRATIONS.md` §7).
3. OIDC sign-in against the real identity provider (only the protocol logic is covered, with a simulated provider).
4. SMTP delivery, Slack/Teams webhooks, ClamAV with real signatures, S3 signed URLs through the public hostname.
5. Backup and restore rehearsal.
6. In the browser, these flows were not driven end-to-end (they are covered at API level): live-provider wizard steps
   3–10, 2FA enrolment, file upload, report export download, saving organisation settings.
7. Load testing, an independent penetration test and a formal accessibility audit.

## 6. Reproducing
```bash
docker compose -f docker-compose.dev.yml up -d
pnpm install && pnpm typecheck && pnpm lint && pnpm test && pnpm build
# e2e: seeded dev database + API (with worker) + web on :3000
SEED_PASSWORD='<pw>' pnpm db:seed
RUN_WORKER_IN_API=true pnpm dev:api &
E2E_DEMO_PASSWORD='<pw>' pnpm --filter @ich/web test:e2e
```
