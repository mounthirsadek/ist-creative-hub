# System architecture

## 1. Overview
```mermaid
flowchart LR
  user([Employee browser]) -->|HTTPS| cf[Cloudflare Zero Trust / Tunnel]
  cf --> proxy[Reverse proxy<br/>Nginx or Traefik]
  proxy -->|/| web[Web app<br/>Next.js]
  proxy -->|/api, /health| api[API<br/>NestJS]
  web -. server-side rewrite .-> api
  api --> pg[(PostgreSQL 16)]
  api --> redis[(Redis 7)]
  api --> s3[(S3 storage)]
  api --> clam[ClamAV]
  worker[Worker<br/>NestJS context] --> pg
  worker --> redis
  worker --> s3
  api -->|official API, server-side key| magnific[(api.magnific.com<br/>Freepik stock + Magnific AI)]
  worker --> magnific
  user -. own seat, official site .-> envato[(elements.envato.com)]
  prom[Prometheus] -->|/metrics| api
  graf[Grafana] --> prom
```
The browser only ever talks to the hub. Provider API keys live encrypted in PostgreSQL and are used exclusively by the
API and the worker. For Envato Elements nothing is automated: the employee uses their own assigned seat on the official
website and the hub records the request, approval and licence.

## 2. Components
| Component | Technology | Responsibility |
| --- | --- | --- |
| `apps/web` | Next.js (App Router), React, TypeScript, Tailwind, TanStack Query, React Hook Form + Zod, Recharts | UI in English/Arabic, light/dark; proxies `/api/v1/*` to the API so everything is same-origin |
| `apps/api` (`main.ts`) | NestJS 11, Prisma 6, class-validator, Swagger | REST API, authentication, authorisation, business rules |
| `apps/api` (`worker.ts`) | Same code base, no HTTP API | Job consumer (AI submit/poll) and scheduler (reminders, expiry, monthly credits, reports, health checks, retention) |
| PostgreSQL | 16 | System of record; append-only ledger and audit log enforced by triggers |
| Redis | 7 | BullMQ queue, rate-limit counters, scheduler locks |
| Object storage | S3 API (VersityGW in compose) | Private bucket for assets, AI outputs, licence certificates; access by short-lived signed URL |
| ClamAV | clamd INSTREAM | Malware scan of every upload |
| Observability | pino JSON logs, prom-client, OpenTelemetry (optional), Prometheus, Grafana | Logs, metrics, traces, alerts |

## 3. Backend module map (`apps/api/src`)
| Folder | Contents |
| --- | --- |
| `config` | Validated environment (`env.ts`) with production safety checks |
| `common` | Prisma, crypto, guards, permissions, scope (tenant isolation), audit, errors, metrics, logging, throttling |
| `auth` | Password login, refresh rotation, TOTP 2FA, OIDC SSO |
| `org` | Companies, departments, users, roles, projects |
| `providers` | Adapter interface, adapters, connection wizard, access grants, policies |
| `subscriptions` | Subscription centre, seats, reminders, insights |
| `creative` | Resource search, downloads, AI generation jobs |
| `credits` | Credit accounts, ledger, budgets |
| `approvals` | Rules and requests |
| `assets` | Asset library, licence records |
| `reports` | Report engine, exporters, schedules |
| `notifications`, `settings`, `storage`, `queue`, `admin` | Cross-cutting services, dashboards, audit API, health, scheduler |

Request pipeline: `RequestContextMiddleware` (request id) → `JwtAuthGuard` (verifies the token **and reloads the
principal from the database**, so suspension and permission changes apply on the next request) → `AppThrottlerGuard`
(Redis, per user or IP) → `PermissionsGuard` → `ValidationPipe` (whitelist, unknown fields rejected) → controller →
`ScopeService` (tenant filter on every query) → `AllExceptionsFilter` (uniform error body, no internals leaked).

## 4. Provider adapter architecture
```mermaid
classDiagram
  class ProviderAdapter {
    <<interface>>
    +key
    +isMock
    +capabilities() CapabilityMap
    +verifyConnection(ctx)
    +models()
    +search?(ctx, query)
    +getResource?(ctx, id)
    +getDownload?(ctx, id)
    +generate?(ctx, request)
    +getTask?(ctx, type, model, taskId)
    +parseResourceUrl?(url)
    +estimateDownloadCredits(ctx, type)
    +estimateGenerationCredits(ctx, model, n)
    +licenseInfo()
    +restrictions()
  }
  ProviderAdapter <|.. EnvatoElementsAdapter
  ProviderAdapter <|.. FreepikStockAdapter
  ProviderAdapter <|.. MagnificAiAdapter
  ProviderAdapter <|.. MockStockAdapter
  ProviderAdapter <|.. MockAiAdapter
  FreepikStockAdapter --> MagnificClient
  MagnificAiAdapter --> MagnificClient
```
Every capability is declared as `supported`, `unsupported` or `manual`; callers check before acting, and optional methods
simply do not exist on adapters that cannot perform them. `ProvidersService.adapterFor()` is the single place where a
provider is wired in — adding a provider means one adapter class, one `case`, and one catalogue entry
(`cli/bootstrap-data.ts`). See `PROVIDER-INTEGRATIONS.md`.

## 5. Key flows
### API download (Freepik)
```mermaid
sequenceDiagram
  participant E as Employee
  participant A as API
  participant P as Provider API
  E->>A: POST /downloads (Idempotency-Key)
  A->>A: permission, access grant, connection, policy ack
  A->>P: GET resource detail (server-side key)
  A->>A: project, duplicate check, limits, approval rules
  A->>A: reserve credits (row locks)
  alt approval required
    A-->>E: PENDING_APPROVAL
    Note over A: approver decides → APPROVED or REJECTED (credits released)
  end
  A->>P: GET download (once, never retried)
  A->>A: record transaction, usage, licence · settle credits
  A-->>E: one-time provider URL
```
### AI generation
`POST /generations` validates and reserves credits, stores the job and enqueues **SUBMIT** (attempts = 1). The worker
claims the job atomically, calls the provider once, stores the task id and enqueues **POLL** jobs with back-off until the
provider reports completion or failure. Success → outputs are copied to private storage, credits settled. Failure →
credits released, the user is notified and may start an explicit retry (a new job with a new idempotency key).
A job is never re-submitted automatically; `recoverStuck` only re-polls jobs that already have a provider task id and
fails orphaned submissions so the user decides.

### Manual workflow (Envato Elements)
Employee submits the official item URL → the hub validates host and path, checks the employee holds an assigned seat →
approval (if a rule requires it) → the employee opens the official link and downloads with their own login → reports the
download → the hub creates the licence record and completes the request. The hub never touches Envato.

## 6. Data and tenancy
One organisation, many companies. Every business row carries `companyId` (and `departmentId` / `userId` where relevant).
`ScopeService` turns the caller's highest role scope into a Prisma filter and is used by every list and every
load-by-id; cross-tenant access returns **404**. Shared resources (provider connections, subscriptions covering several
entities) are explicit: `ProviderConnection.companyId = NULL` means organisation-wide, and a subscription can only seat
another company's employee when `coveredCompanyIds` contains it **and** `multiEntityLicenseConfirmed` is true.

## 7. Scalability and resilience
- API and web are stateless; run several replicas behind the proxy. Rate limits and scheduler locks live in Redis.
- The worker is separate; several replicas are safe (atomic job claims, Redis locks per scheduled task).
- Expensive or slow work never runs in a request: provider generations, polling, report e-mails.
- Database: all list endpoints paginate (max 100), all filters are indexed, aggregate reports use `groupBy`.
- Failure isolation: a provider outage degrades only that provider (status shown in the UI), and never blocks sign-in,
  the manual workflow or other providers.

## 8. Technology decisions
| Decision | Reason |
| --- | --- |
| Modular monolith instead of microservices | One team, strong transactional needs (credits + approvals + downloads) |
| PostgreSQL row locks for credits | Correctness under concurrency without distributed transactions |
| Access token in memory + httpOnly refresh cookie | No token in `localStorage`; XSS cannot steal a long-lived credential |
| Same-origin deployment | `SameSite=Strict` cookie, no CORS exposure in production |
| Queue with attempts = 1 | A retried paid call can double-charge; continuation is explicit and idempotent |
| Mock adapters as first-class, labelled citizens | The product can be demonstrated and tested without credentials and without fabricating a "working" integration |
