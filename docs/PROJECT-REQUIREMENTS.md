# Project requirements — IST Creative Hub

> **Changed in 1.2.0 at the owner's request:** the multi-company model, departments, projects, roles, provider grants and budgets described
> below (F4, F6, F11 and assumption 1) were removed. Access, credits and limits are set on each user account. See `ADMIN-GUIDE.md`.

## 1. Purpose
IST Creative Hub is an internal enterprise platform that gives employees of IST Group, IST Markets, IST Real Estate and
IST Securities one governed place to use the company's creative subscriptions, licensed digital assets and AI creative
services — **without ever exposing corporate credentials or API keys to employees** — and gives management control over
access, cost, licensing and audit.

## 2. Stakeholders and roles
| Stakeholder | What they need |
| --- | --- |
| Employees (designers, video editors, marketers, developers) | Find resources, download what they are entitled to, run AI jobs, see their balance and history |
| Department managers | Approve requests, watch department usage and projects |
| Finance | Budgets, credits, subscription cost, financial reports |
| IT | Integrations, accounts, SSO, system health |
| Compliance / audit | Licence records, policy acknowledgements, immutable audit log |
| Group management | Cross-company oversight with strict separation between legal entities |

## 3. Scope
**In scope (delivered):** authentication (password, TOTP 2FA, OpenID Connect SSO), multi-company organisation model, RBAC
with 11 predefined and custom roles, subscription centre, provider adapters (Envato Elements manual workflow, Freepik
stock API, Magnific AI API, mock adapters), creative resource search, download management, AI workspace with asynchronous
jobs, credit and budget accounting, approval engine, asset library, licence management, dashboards, 13 reports with
CSV/Excel/PDF export and scheduling, notifications (in-app, e-mail, Slack/Teams webhook), audit log, system health,
settings, English/Arabic UI with light/dark themes, Docker deployment, monitoring, backups, automated tests, documentation.

**Out of scope (by design):**
- Any automated access to a provider that the provider does not offer through an official API: no scraping, no shared
  account sessions, no cookie extraction, no CAPTCHA bypass, no credential sharing.
- Acting as a replacement, mirror or redistribution library for a provider's catalogue.
- Just-in-time account creation from SSO (accounts are provisioned by an administrator first).
- Payment processing: purchases are requested and approved in the hub, then bought through the provider.

## 4. Functional requirements and where they are implemented
| # | Requirement | Implementation |
| --- | --- | --- |
| F1 | Modular provider adapters with explicit capabilities | `apps/api/src/providers` — `ProviderAdapter`, `CapabilityMap` (supported / unsupported / manual) |
| F2 | Envato Elements compliant manual workflow | `EnvatoElementsAdapter`, download requests, seats, licence records |
| F3 | Freepik + Magnific via official API, backend only | `FreepikStockAdapter`, `MagnificAiAdapter`, `MagnificClient` |
| F4 | Multi-company isolation | `ScopeService`, role scopes ORGANIZATION / COMPANY / DEPARTMENT / SELF |
| F5 | Authentication, SSO, 2FA, lifecycle, instant revocation | `apps/api/src/auth`, `users.controller.ts` |
| F6 | RBAC, permission matrix, custom roles | `common/permissions.ts`, `roles.controller.ts`, `PermissionsGuard` |
| F7 | Subscription centre, reminders, seat management, insights | `apps/api/src/subscriptions` |
| F8 | Creative resource centre | `creative/resources.controller.ts`, web `Creative Resources` |
| F9 | Download management with idempotency and duplicate detection | `creative/downloads.service.ts` |
| F10 | AI workspace, asynchronous jobs, no automatic paid retries | `creative/generations.service.ts`, `queue` |
| F11 | Hierarchical credits, ledger, budgets, multi-currency | `apps/api/src/credits` |
| F12 | Approval engine with rules, comments, history, expiry | `apps/api/src/approvals` |
| F13 | Asset library and licence records | `apps/api/src/assets` |
| F14 | Admin and employee dashboards from real data | `admin/dashboard.controller.ts` |
| F15 | 13 reports, exports, schedules | `apps/api/src/reports` |
| F16 | Notifications | `apps/api/src/notifications` |
| F17 | Provider connection wizard (10 steps, 8 statuses) | `providers.service.ts`, web `Integrations` |
| F18 | Audit log, policy acknowledgement | `common/audit.service.ts`, `ProviderPolicy`, `PolicyAcknowledgement` |

## 5. Non-functional requirements
| Area | Requirement | How it is met |
| --- | --- | --- |
| Security | OWASP ASVS / API Security Top 10 | See `SECURITY-GUIDE.md` |
| Privacy | Least privilege, tenant isolation, secrets encrypted | AES-256-GCM, argon2id, scoped queries |
| Integrity | Credits can never be oversold; ledger and audit are append-only | Row locks, DB triggers and CHECK constraints |
| Availability | Health checks, stateless API, separate worker | `/health/*`, Docker health checks |
| Performance | Paginated lists, indexed queries, async jobs, caching of provider reads where licensing allows | 71 indexes/unique constraints, BullMQ |
| Accessibility | WCAG 2.2 AA | See `UI-UX-DESIGN-SYSTEM.md` |
| Internationalisation | English (LTR) and Arabic (RTL) | Web i18n dictionaries |
| Operability | Structured logs, metrics, tracing, backups | pino JSON, Prometheus, OpenTelemetry, `scripts/backup.sh` |

## 6. Assumptions (documented defaults)
1. **One organisation, four companies.** IST Group is the parent; the other three are sibling companies. A user belongs to
   exactly one company.
2. **Credits are an internal unit.** One credit has a configurable money value (`credits.unitCost` setting). Internal
   balances are allocations, never the provider's real balance.
3. **Costs shown are estimates** unless a provider confirms them; the Magnific/Freepik API exposes no balance or
   per-call cost endpoint, so provider balance is reconciled manually.
4. **Envato Elements has no public API** (the Envato Market API is a different product), so only the manual workflow exists.
5. **Base currency AED**, with USD and EUR; exchange rates are maintained by Finance in Settings (no live FX feed).
6. **Accounts are provisioned by administrators**; SSO only signs in accounts that already exist and match an allowed domain.
7. **Third-party source files are not stored** unless an administrator records, per connection, that the licence permits it.
8. **Time zone:** timestamps are stored in UTC; monthly cycles use UTC month boundaries.

## 7. Decisions that need the business owner
These do not block deployment but must be confirmed before go-live (see the final delivery report):
- Which provider plans are held and what their licence terms say about use across the four legal entities.
- Whether Magnific/Freepik must be told that the API key is used inside an internal multi-user tool (the wizard requires
  an explicit confirmation before a live connection can be enabled).
- The money value of one credit and each company's opening allocation.
