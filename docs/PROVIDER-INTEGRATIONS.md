# Provider integrations

> **Verification status — read this first.** The provider facts below were researched from official public sources in
> December 2026. The build environment could **not** reach `docs.magnific.com` or `www.magnific.com` directly (network
> allow-list), so endpoint paths and response field names were taken from search-indexed copies of the official
> documentation and **have not been exercised against the live API** — no production API key was available. Every model
> whose endpoint could not be confirmed is shipped **disabled** (`docsVerified: false`). Before go-live an administrator
> must run the checklist in §7 with a real key. Nothing in this product claims a live integration works until that is done.

## 1. Capability matrix
Values are exactly what each adapter's `capabilities()` returns (`supported` · `manual` · `unsupported`).

| Capability | Envato Elements | Freepik (stock) | Magnific AI | Mock adapters |
| --- | --- | --- | --- | --- |
| Integration type | **Manual workflow** | Official API | Official API | Simulator |
| Verify connection / authentication | manual | supported | supported | supported |
| Search, previews | unsupported → link to the official site | supported | unsupported | supported (labelled MOCK) |
| Resource details | manual (from the submitted URL) | supported | unsupported | supported |
| Download | **manual** (employee, own seat) | supported | unsupported | supported (placeholder file) |
| AI image | unsupported | unsupported | supported (`mystic`) | supported (placeholder) |
| AI video | unsupported | unsupported | supported in the adapter, but the only catalogued model is **unverified → disabled** | supported (placeholder) |
| Upscale | unsupported | unsupported | supported (creative, precision v2) | supported (placeholder) |
| Remove background / expand / prompt enhance | unsupported | unsupported | supported in the adapter, models **unverified → disabled** | supported (placeholder) |
| Image edit | unsupported | unsupported | unsupported | supported (placeholder) |
| Credit balance | unsupported | manual (no endpoint found — reconcile by hand) | manual | unsupported |
| Usage tracking | manual | manual (hub records its own usage) | manual | unsupported |
| Webhooks | unsupported | unsupported | supported — per-job HMAC-tokenised callback URL (needs `WEBHOOK_SECRET`); the body is not trusted, it only triggers an immediate status poll. Polling is the fallback | unsupported |
| Job cancellation | unsupported | unsupported | unsupported (no documented endpoint) | unsupported |
| Licence information | manual | supported | supported | supported |

The matrix is not documentation only: it is the `capabilities()` result of each adapter, stored on the provider and
connection rows and rendered in **Management → Providers**. The API refuses an operation whose capability is not
`supported` (or `manual` for the request workflow).

## 2. Envato Elements — compliant manual workflow
**Finding:** Envato Elements offers no public API on any plan. The *Envato Market API* (`build.envato.com`) belongs to
ThemeForest/CodeCanyon/etc. and does **not** grant access to Elements items; the two must not be confused.

**Therefore the hub never contacts Envato.** There is no HTTP client in `EnvatoElementsAdapter`. What the hub does:
1. **Seat management** — an administrator records the subscription and assigns each seat to one named employee.
2. **URL submission** — the employee pastes the official item URL. Only `https://elements.envato.com/<name>-<ITEMID>`
   is accepted (exact host match, https only); the URL is canonicalised.
3. **Entitlement checks** — role permission, company/department/employee access grant, acknowledged usage policy, an
   active assigned seat, project assignment, duplicate detection, download limits.
4. **Approval** — when a rule requires it, or always for employees who may only *request*.
5. **Official link** — after approval the hub shows the official link; the employee signs in **with their own seat** and
   downloads on Envato's site.
6. **Employee-reported download** — the employee confirms the download; the hub creates the **licence record** (holder,
   item, licence type, date, project, source URL, optional certificate upload) and closes the request.
7. **Renewal monitoring** — reminders 30/15/7/3/1 days before expiry; idle-seat detection.

Explicitly not implemented: automated downloads, shared logins, cookie or session reuse, CAPTCHA handling, storing the
Envato password, mirroring source files.

**Before go-live:** confirm with Envato which plan is held (Individual, Teams, Enterprise) and whether its licence covers
use by more than one legal entity. Until that is confirmed in writing, keep each subscription assigned to one company
(the hub blocks cross-company seats unless coverage is recorded and explicitly confirmed).

## 3. Freepik and Magnific — official API
**Finding:** Freepik rebranded its platform to Magnific; the former Freepik API is now the Magnific API. One API key
serves stock content and AI services. Base URL `https://api.magnific.com` (`api.freepik.com` remains an alias). The key
is sent in the `x-magnific-api-key` header (`x-freepik-api-key` for keys issued before the rename — selectable per
connection as "legacy header").

The hub exposes the platform as two providers because access is granted separately: **Freepik** (stock) and
**Magnific AI** (generation). Each needs its own connection; the same key may be used for both.

### Endpoints used
| Operation | Method and path | Adapter | Retry |
| --- | --- | --- | --- |
| Verify key (stock) | `GET /v1/resources?limit=1` | Freepik | once |
| Search | `GET /v1/resources`, `/v1/icons`, `/v1/videos` | Freepik | once |
| Detail | `GET /v1/{resources\|icons\|videos}/{id}` | Freepik | once |
| Download | `GET /v1/resources/{id}/download[/{format}]`, `/v1/icons/{id}/download`, `/v1/videos/{id}/download` | Freepik | **never** |
| Verify key (AI) | `GET /v1/ai/mystic` (lists own tasks); on 404 (no tasks yet) `GET /v1/resources?limit=1` | Magnific | once |
| Text-to-image | `POST /v1/ai/mystic` → `GET /v1/ai/mystic/{task-id}` | Magnific | POST **never**, status once |
| Upscale (creative) | `POST /v1/ai/image-upscaler` → `GET …/{task-id}` | Magnific | POST **never** |
| Upscale (precision v2) | `POST /v1/ai/image-upscaler-precision-v2` → `GET …/{task-id}` | Magnific | POST **never** |

### Model catalogue
| Model key | Operation | Default internal credits | Status |
| --- | --- | --- | --- |
| `mystic` | Text to image | 50 | **verified** — enabled by default |
| `upscaler-creative` | Upscale | 80 | **verified** — enabled by default |
| `upscaler-precision-v2` | Upscale | 60 | **verified** — enabled by default |
| `mystic-structure` | Image to image | 60 | unverified — disabled |
| `flux-dev` | Text to image | 15 | unverified — disabled |
| `remove-background` | Remove background | 5 | unverified — disabled |
| `image-expand-flux-pro` | Expand | 30 | unverified — disabled |
| `kling-v2-1-std` | Image to video | 400 | unverified — disabled |
| `improve-prompt` | Prompt enhance | 1 | unverified — disabled |

An unverified model becomes usable only when an administrator lists it in the connection's *Entitlements → enabled
models* (wizard step 6) after checking the current documentation. "Default internal credits" are **the hub's own
planning numbers, not provider prices** — set real values in wizard step 7 from your contract.

### Cost: website plan versus API
- The provider's support material states that **API generations deduct credits** and that Premium stock downloads through
  the API are limited (100 per day at the time of research). API consumption is billed under the API terms and is
  **separate from the benefits of a website subscription** — a Premium+ seat does not make API calls free.
- No endpoint returning the remaining balance or the cost of a call was found. The hub therefore:
  - charges its **own internal credits** using the per-connection credit rules,
  - flags every settlement as an **estimate** (`isEstimate` / `costIsEstimate`),
  - offers **manual reconciliation**: Finance records the balance shown in the provider dashboard
    (*Integrations → connection → Reconcile*), which is displayed with its date and never presented as live data.

- Searches and item details are free (provider documentation, December 2026). Stock downloads: Premium, Premium+ and Pro plans
  use no credits but are capped at 100 a day; Business and Enterprise have no cap and each download spends credits.

### Safety rules built into the client
- Keys are attached server-side only, stored encrypted, never logged, never returned by the API (only `••••1234`).
- `POST` is never retried; the download `GET` is never retried; other `GET`s are retried once.
- Only `https://` URLs returned by the provider are accepted for previews, downloads and outputs.
- `401 → INVALID_CREDENTIALS`, `402/403 → INSUFFICIENT_PERMISSIONS`, `429 → RATE_LIMITED` (with `Retry-After`),
  network failure → `DISCONNECTED`. Connection-level failures update the connection status shown to administrators.
- Reference images are read from the hub's own storage and sent as base64; third-party source assets cannot be used as
  references.
- Downloads are never served from a cache: each employee download is a provider call, recorded and charged.

### Disclosure to the provider
The API terms (`www.magnific.com/legal/api-services`) must be reviewed by Legal before go-live — in particular whether an
internal multi-user application must be disclosed or needs a specific plan. A **live connection cannot be enabled until
an administrator ticks "disclosed to the provider / permitted by our agreement"** (wizard step 9); the confirmation is
audited with the administrator's name and time.

## 4. Mock adapters
`MockStockAdapter` and `MockAiAdapter` let the product be demonstrated and tested without credentials.
- Only available when `ALLOW_MOCK_PROVIDERS=true` (refused in production unless `ALLOW_MOCK_IN_PRODUCTION=true`).
- Every result carries `isMock: true`; titles start with `[MOCK]`; previews and outputs are generated SVG placeholders.
- Jobs and usage rows are stored with `isMock = true`; reports and dashboards add a **demonstration-data notice** and
  accept `dataMode=real` to exclude them. No licence record is created for a mock download.
- Test markers in the prompt: `[fail]` (provider reports failure), `[reject]` (validation error at submission),
  `[ratelimit]` (429).

## 5. Connection wizard (Administration → Integrations)
| Step | What happens | API |
| --- | --- | --- |
| 1 | Choose provider | `GET /providers/connections/options` |
| 2 | Choose mode (live API / manual workflow / mock), scope (organisation or one company), name | `POST /providers/connections` |
| 3 | Enter credentials (write-only) | `PUT /providers/connections/{id}/credentials` |
| 4 | Verify the connection | `POST /providers/connections/{id}/verify` |
| 5 | Review detected capabilities | response of step 4 |
| 6 | Entitlements: enabled models, account type | `PATCH /providers/connections/{id}` |
| 7 | Credit rules: internal credits per download type and per model | `PATCH …` |
| 8 | Limits: daily caps, whether source files may be stored (`sourceAssetStorage`) | `PATCH …` |
| 9 | Disclosure / licence confirmation | `PATCH …` (`disclosedToProvider`) |
| 10 | Enable | `POST /providers/connections/{id}/enable` |

Statuses: `CONNECTED`, `DISCONNECTED`, `EXPIRED`, `INVALID_CREDENTIALS`, `INSUFFICIENT_PERMISSIONS`, `RATE_LIMITED`,
`MANUAL_WORKFLOW`, `CONFIGURATION_REQUIRED`. A scheduled health check re-verifies enabled live connections every
30 minutes and notifies administrators when a status changes.

## 6. Adding a provider
1. Implement `ProviderAdapter` in `apps/api/src/providers/adapters/` — declare capabilities honestly; omit methods the
   provider's official API does not offer.
2. Register it in `ProvidersService.adapterFor()` and add a catalogue entry with a usage policy in `cli/bootstrap-data.ts`.
3. Add `providers.<key>.access` to `common/permissions.ts`.
4. Write adapter tests with a scripted `fetch` (see `adapters.spec.ts`) — tests must never call the real provider.
5. Document it here, including the date and source of every verified endpoint.

## 7. Go-live checklist for live connections
- [ ] Legal has reviewed the API terms and the stock licence for multi-entity internal use.
- [ ] `docs.magnific.com` checked for the current path, parameters and response shape of every enabled model.
- [ ] Connection verified with the production key (status `CONNECTED`).
- [ ] One real search, one real download of a **free** resource and one low-cost generation executed by an
      administrator; file opens, licence record correct, ledger entry correct.
- [ ] Credit rules set from the contract; provider dashboard balance recorded under Reconcile.
- [ ] `ALLOW_MOCK_PROVIDERS=false`; mock connections removed.
- [ ] Usage policies reviewed by Compliance (new version → everyone must acknowledge again).
