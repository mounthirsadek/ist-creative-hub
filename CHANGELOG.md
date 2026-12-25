# Changelog

All notable changes to IST Creative Hub. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions
follow [Semantic Versioning](https://semver.org/).

## [1.2.0] — 2026-12-25
### Changed
- **Everything is set on the user account.** One form holds the account type (administrator or employee), what the person can use, their
  credits, an optional monthly renewal and download limits.
- Each person has one credit balance. Credits are typed into the user form; there are no pools above it.
- An approval rule names one person, or anyone who may approve.
- Licence records take their holder from the setting *Licence holder* (default: the organisation name).
- Extension 1.0.2: shows name and e-mail only, no project field.
### Removed
- Companies, departments, projects, roles, provider access grants, budgets and their pages, API routes and three reports.
### Database
- Migration `20261225120000_user_accounts` (runs automatically on deploy; deletes nothing). Every user keeps the permissions and provider access
  they had; full administrators become administrators. Credits held by the organisation or a company are divided equally among the active
  people in it who had no balance of their own. Role-based approval rules now accept any approver.
- People who could see only one company or department now see everyone's records if they hold a management permission. Per-account daily and
  monthly **credit** caps and per-grant AI model restrictions no longer apply. Scheduled reports filtered by company, and the removed
  reports, stop. The usage policies have a new version, so everybody accepts them once more.

## [1.1.2] — 2026-12-25
### Changed
- Extension 1.0.1 shows which account and company it is signed in with, and names the company when it has no credits.

## [1.1.1] — 2026-12-22
### Fixed
- A new installation had no way to create its first credit account, so every download was refused: **Credits & budgets → Add credits**, also
  linked from the error message.
- The preview in the item details was blank for real items.
- Existing installations now show the new stock provider name (migration `20261222180000_rename_stock_provider`).

## [1.1.0] — 2026-12-22
### Added
- **Chrome extension** (`apps/extension`, packaged into the web image, install page at **More → Chrome extension**): sign in once, then
  download the image on the current magnific.com / freepik.com page. Uses the same permissions, approvals, credits and licence records.
- Extension sessions (`/api/v1/auth/extension/*`): separate from web sessions and limited to the routes a download needs.
### Changed
- Simpler interface: one box for a keyword or a link, filters folded, a Download button on every result, the action before the details,
  the last project remembered, the file starts by itself, and a five-item menu with the rest folded.
- Signing in opens image search. The stock provider is shown as "Magnific Stock (Freepik)".
### Database
- Migration `20261222120000_extension_sessions` (adds one column with a default; runs automatically on deploy).

## [1.0.1] — 2026-12-22
### Added
- **Open from a link**: paste an item address from magnific.com or freepik.com to open it with its download button.
- Search loads 12 items per page (24 or 48 on request) and at most 10 pages; the provider's total is labelled as such.
### Fixed
- API image failed to build and `migrate` could not run: the Prisma CLI was missing from the production bundle and `npx`
  fetched an incompatible major version. It is now a pinned production dependency.
- Worker and ClamAV had no outbound network, so provider jobs, e-mail and signature updates could not work.
- Storage declares port 9000, so Coolify can route the files domain even when it drops the port from the URL.
- Stock previews were blank: `http` links from the provider are upgraded to `https` (downloads too) and the page policy allows them.
- Search no longer lists AI-only providers or shows an error for providers the user was never granted.
### Changed
- Bundled object storage is now VersityGW (services `storage`, `storage-init`; volume `storage-data`): the MinIO images are no longer
  available on Docker Hub. Backup and restore use the AWS CLI.
- Coolify guide: only the web and storage services need a domain.

## [1.0.0] — 2026-12-18
First release.

### Added
- **Organisation**: multi-company model (IST Group, IST Markets, IST Real Estate, IST Securities) with departments,
  projects and strict per-company data isolation.
- **Identity**: e-mail + password (argon2id), TOTP two-factor with recovery codes, OpenID Connect single sign-on
  (Microsoft Entra ID, Google Workspace and other OIDC providers), rotating refresh tokens with reuse detection, account
  lockout, immediate session revocation on suspension.
- **Access control**: 38 permissions, 11 predefined roles, custom roles, scope-aware backend enforcement, provider
  access grants per company / department / employee, versioned usage-policy acknowledgement.
- **Provider framework**: adapter interface with declared capabilities and a ten-step connection wizard.
  - Envato Elements — compliant manual workflow (seats, URL submission, approval, employee-reported download, licence record).
  - Freepik (stock) and Magnific AI — official API adapters; unverified models disabled by default.
  - Mock stock and AI adapters, clearly labelled, for demonstration and automated tests.
- **Subscription centre**: plans, seats, renewal reminders (30/15/7/3/1 days), cost insights, idle-seat detection,
  purchase requests.
- **Creative Resource Centre**: cross-provider search, resource details, favourites, recent items.
- **Downloads**: idempotent requests, duplicate detection, approvals, one-time provider links, licence records.
- **AI Workspace**: asynchronous jobs (image, video, upscale, background removal, expand, edit, prompt enhancement where
  the provider supports them), progress, cancellation before submission, manual retry only.
- **Credits and budgets**: hierarchical accounts with nested caps, reserve → settle / release, append-only ledger,
  monthly cycle, temporary allocations, transfers, adjustments, budgets with alerts, AED / USD / EUR.
- **Approvals**: rule engine, segregation of duties, expiry.
- **Assets and licences**: private object storage, content-type verification, malware scanning, signed links, licence
  register with certificates.
- **Dashboards and reports**: administrator and employee dashboards from live records; 13 reports with CSV / Excel /
  PDF export and scheduled delivery; demonstration data flagged and filterable.
- **Notifications**: in-app, e-mail, Slack / Teams webhook, de-duplicated.
- **Audit**: append-only audit log enforced by database triggers.
- **Web application**: English (LTR) and Arabic (RTL), light and dark themes, responsive layout.
- **Operations**: Dockerfiles, Compose stack (PostgreSQL, Redis, S3 storage, ClamAV, Nginx, Prometheus, Grafana), Traefik
  overlay, Coolify and Cloudflare Zero Trust instructions, health checks, metrics, OpenTelemetry tracing, backup and
  restore scripts, first-administrator CLI, CI workflow.
- **Documentation**: requirements, architecture, database design and ERD, provider integrations, subscriptions, credit
  accounting, security, UI/UX design system, API reference (OpenAPI), deployment, testing report, licence compliance,
  administrator, employee and troubleshooting guides.

### Known limitations
See `docs/TESTING-REPORT.md` and the "Known limitations" section of `README.md`.
