# IST Creative Hub

Internal platform that centralises the organisation's creative subscriptions, licensed digital assets and AI creative
services. Employees search, request, download and generate through one application; corporate credentials and API
keys never leave the server; every use is attributed to a person, company, department and project, charged against an
internal credit allocation and backed by a licence record.

Initial providers: **Envato Elements** (compliant manual workflow — it has no public API), **Freepik** stock and
**Magnific AI** (official API). New providers are added as adapters.

> **Before you rely on this in production, read [Known limitations](#known-limitations).** In particular: the live
> Freepik/Magnific integration is implemented from the published documentation but has **not been exercised with a real
> API key**, and the container images have not been built in the environment where this was developed.

## What is in the box
| Area | Summary |
| --- | --- |
| Organisation | IST Group, IST Markets, IST Real Estate, IST Securities — strict data isolation per company; departments; projects |
| Identity | Password + TOTP 2FA, OpenID Connect SSO (Entra ID, Google Workspace), session revocation, lockout |
| Access | 38 permissions, 11 predefined roles + custom roles, enforced on the server; provider access grants; policy acknowledgement |
| Providers | Adapter framework, capability matrix, 10-step connection wizard, 8 connection statuses, mock adapters for demos/tests |
| Subscriptions | Plans, seats, renewal reminders, cost insights, idle seats |
| Creative workspace | Cross-provider search, downloads with approvals and licence records, asynchronous AI jobs |
| Finance | Hierarchical credits (reserve → settle), append-only ledger, budgets, AED / USD / EUR |
| Compliance | Licence register, append-only audit log, usage policies |
| Analytics | Admin and employee dashboards from live data, 13 reports (CSV / Excel / PDF), scheduled delivery |
| UI | Next.js, English + Arabic (RTL), light + dark, responsive |
| Operations | Docker Compose, Coolify, Cloudflare Zero Trust, Prometheus / Grafana, OpenTelemetry, backup / restore |

## Repository layout
```
apps/api      NestJS REST API + BullMQ worker, Prisma schema and migrations, tests
apps/web      Next.js web application
docs/         Documentation set (see below), OpenAPI contract, ERD, screenshots
infra/        Nginx, Traefik overlay, Prometheus, Grafana
scripts/      Backup, restore, secret generation, dev database init
docker-compose.yml         Production stack        docker-compose.dev.yml   Local dependencies
.env.example               Full environment reference  .env.production.example  Minimal production template
```

## Quick start (development)
Requirements: Node 22, pnpm 10, Docker (for PostgreSQL, Redis, S3 storage, Mailpit).
```bash
docker compose -f docker-compose.dev.yml up -d
cp apps/api/.env.development.example apps/api/.env      # then replace the three "replace-with…" secrets
cp apps/web/.env.example apps/web/.env.local
pnpm install
pnpm db:deploy                                          # apply migrations
SEED_PASSWORD='<a password you choose>' pnpm db:seed    # demo organisation, users and MOCK providers
pnpm dev:api        # http://localhost:4000  (Swagger: /api/docs)
pnpm dev:web        # http://localhost:3000
```
The seed prints the demo accounts (`admin@demo.ist.local`, `designer@demo.ist.local`, …); they all use the password you
passed in `SEED_PASSWORD`. There are no built-in passwords. Demo data and mock providers are labelled as such in the UI
and must not be used in production.

## Production
See [`docs/DEPLOYMENT-GUIDE.md`](docs/DEPLOYMENT-GUIDE.md). In short:
```bash
cp .env.production.example .env && ./scripts/generate-secrets.sh >> .env   # then set domains, SMTP, OIDC
docker compose build && docker compose --profile proxy up -d
docker compose run --rm -e ADMIN_EMAIL=… -e ADMIN_NAME=… -e ADMIN_PASSWORD='…' api create-admin
```

## Checks
```bash
pnpm typecheck     pnpm lint     pnpm test     pnpm build
pnpm --filter @ich/web test:e2e          # Playwright; needs the API and web app running with seeded demo data
pnpm audit --prod
```
API tests need PostgreSQL and Redis (`TEST_DATABASE_URL`, default `…/ich_test`). All provider calls are mocked in tests.
Results of the last run: [`docs/TESTING-REPORT.md`](docs/TESTING-REPORT.md).

## Documentation
| Document | Content |
| --- | --- |
| [PROJECT-REQUIREMENTS](docs/PROJECT-REQUIREMENTS.md) | Scope, requirement traceability, assumptions |
| [SYSTEM-ARCHITECTURE](docs/SYSTEM-ARCHITECTURE.md) | Components, flows, design decisions |
| [DATABASE-DESIGN](docs/DATABASE-DESIGN.md) · [ERD](docs/ERD.md) | Tables, integrity rules, migrations |
| [PROVIDER-INTEGRATIONS](docs/PROVIDER-INTEGRATIONS.md) | Capability matrix, Envato workflow, Magnific/Freepik API, wizard, go-live checklist |
| [SUBSCRIPTION-MANAGEMENT](docs/SUBSCRIPTION-MANAGEMENT.md) | Plans, seats, reminders, insights |
| [CREDIT-ACCOUNTING](docs/CREDIT-ACCOUNTING.md) | Accounts, ledger, limits, budgets |
| [SECURITY-GUIDE](docs/SECURITY-GUIDE.md) | Controls, operator checklist, known gaps |
| [UI-UX-DESIGN-SYSTEM](docs/UI-UX-DESIGN-SYSTEM.md) | Tokens, components, RTL, accessibility |
| [API-DOCUMENTATION](docs/API-DOCUMENTATION.md) · [openapi.json](docs/openapi.json) | Conventions, examples, endpoint reference |
| [DEPLOYMENT-GUIDE](docs/DEPLOYMENT-GUIDE.md) | Compose, Coolify, Cloudflare Zero Trust, backup, upgrades |
| [TESTING-REPORT](docs/TESTING-REPORT.md) | What was run and the results |
| [LICENSE-COMPLIANCE](docs/LICENSE-COMPLIANCE.md) | Compliance model, provider notes, open decisions |
| [ADMIN-GUIDE](docs/ADMIN-GUIDE.md) · [EMPLOYEE-GUIDE](docs/EMPLOYEE-GUIDE.md) · [TROUBLESHOOTING](docs/TROUBLESHOOTING.md) | User and operations guides |
| [CHANGELOG](CHANGELOG.md) | Release notes |

## Compliance guard-rails (by design)
- No automated downloads from providers without an official API; no shared logins; no cookie or session reuse; no
  CAPTCHA handling. Envato Elements is used only by each employee with their own seat on the official site.
- Provider files are not cached to avoid download tracking or charges; third-party source files are not stored unless
  the licence permits it.
- A `POST` to a provider is never retried automatically, so a failure cannot cause a duplicate charge.
- Estimated costs are always labelled as estimates.
- Mock data is flagged in the database and in every screen and report that shows it.

## Known limitations
1. **Live provider API not verified end-to-end.** `docs.magnific.com` and `www.magnific.com` were not reachable from
   the development environment and no production key was available. Endpoints for `mystic` and the two upscalers follow
   the published documentation as indexed in December 2026; all other models are catalogued but disabled. Run the
   go-live checklist in `docs/PROVIDER-INTEGRATIONS.md` §7 before enabling a live connection.
2. **Provider balance and prices are not available through the API.** Credits are an internal unit; monetary values
   are estimates until Finance reconciles them manually.
3. **Containers**: Images were built and the full stack run on 2026-12-22 (sign-in, upload, malware rejection, signed download, backup and restore). The sandbox could not reach the Debian mirrors, so the API image was tested on `node:22-bookworm` without the `apt-get` steps; it has not been deployed on Coolify itself.
4. **Envato Elements is a manual workflow** by necessity. The hub cannot verify that a download really happened; it
   records the employee's confirmation.
5. **Identity**: one OIDC provider per deployment; no SAML, SCIM or WebAuthn.
6. **Credits do not roll over** between months; exchange rates are static values maintained by Finance.
7. **Retention**: only notifications, search/view usage rows and expired sessions are purged automatically.
8. **Dependencies**: `pnpm audit` reports 3 moderate advisories in transitive dependencies (via `exceljs`, `bullmq`).
9. No independent penetration test or formal WCAG audit has been performed.

## Licence
Proprietary — internal use by the IST group of companies. Third-party provider names are trademarks of their owners;
this product is not affiliated with or endorsed by them.
