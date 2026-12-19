# API documentation

- Base URL: `https://<host>/api/v1`
- Machine-readable contract: [`openapi.json`](openapi.json) (OpenAPI 3, 99 paths / 129 operations, generated from the
  code with `pnpm --filter @ich/api build && pnpm --filter @ich/api openapi`).
- Interactive Swagger UI: `/api/docs` when `SWAGGER_ENABLED=true` (keep it behind Zero Trust; off by default in production).

## Conventions
| Topic | Rule |
| --- | --- |
| Authentication | `Authorization: Bearer <access token>` on everything except sign-in, refresh, OIDC and health probes |
| Refresh | `POST /auth/refresh` with the `ich_rt` cookie **and** header `X-Requested-With: ich-web` |
| Content type | JSON; uploads are `multipart/form-data` |
| Lists | `?page=1&pageSize=25` → `{ "data": [...], "meta": { "page", "pageSize", "total", "totalPages" } }` |
| Errors | `{ "error": { "code", "message", "details", "requestId" } }` |
| Idempotency | `POST /downloads` and `POST /generations` **require** an `Idempotency-Key` header (8–100 characters, letters, digits, `-`, `_`). Repeating a key returns the original record with `"replayed": true` and charges nothing |
| Request id | Send `X-Request-Id` or one is generated; it is echoed in the response and written to logs and audit entries |
| Rate limit | `429` with `Retry-After`; code `TOO_MANY_REQUESTS` |
| Dates | ISO 8601 UTC |

### Error codes you should handle
| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Body or query failed validation (`details` lists the fields) |
| 401 | `UNAUTHORIZED` | Missing, expired or wrong credentials |
| 402 | `INSUFFICIENT_CREDITS` | An account in the allocation chain is short (`details.level`) |
| 402 | `NO_CREDIT_ALLOCATION` | No credit account exists in the caller's chain |
| 403 | `FORBIDDEN`, `PROVIDER_ACCESS_NOT_GRANTED`, `NO_LICENSED_SEAT`, `MODEL_NOT_ALLOWED`, `ROLE_ESCALATION`, `CSRF_CHECK_FAILED` | Not permitted |
| 404 | `NOT_FOUND` | Does not exist **or is outside your company/department** |
| 409 | `DUPLICATE_REQUEST` | Same resource requested recently — resend with `"confirmDuplicate": true` to proceed |
| 409 | `INVALID_STATE`, `ALREADY_DECIDED`, `NO_SEATS_AVAILABLE`, `DISCLOSURE_REQUIRED`, `CANCEL_UNSUPPORTED`, … | State conflict (message explains) |
| 413 / 415 / 422 | `FILE_TOO_LARGE`, `UNSUPPORTED_FILE_TYPE`, `MALWARE_DETECTED` | Upload refused |
| 423 | `ACCOUNT_LOCKED` | Too many failed sign-ins |
| 428 | `POLICY_ACK_REQUIRED` | The provider's usage policy must be acknowledged first |
| 429 | `DAILY_LIMIT_REACHED`, `MONTHLY_LIMIT_REACHED`, `DOWNLOAD_LIMIT_REACHED`, `PROVIDER_CREDIT_LIMIT_REACHED`, `TOO_MANY_REQUESTS` | A limit applies |
| 502 / 503 | `DOWNLOAD_FAILED`, provider error codes, `SCANNER_UNAVAILABLE` | An upstream dependency failed; reservations are released |

## Examples
Captured from a local development instance running the **mock** providers (hence `isMock: true` and `[MOCK]`
titles). Long values are shortened with `…`.

### Sign in
The refresh token is set as an `HttpOnly` cookie; only the access token is in the body.
```http
POST /api/v1/auth/login

{"email": "admin@demo.ist.local", "password": "<password>"}
```
`200`
```json
{
  "accessToken": "eyJ…",
  "expiresIn": 900
}
```

### Who am I

```http
GET /api/v1/auth/me
```
`200`
```json
{
  "id": "cmxtfetoo002v7dkoh2gtybsh",
  "employeeId": "DEMO-007",
  "fullName": "Demo Designer",
  "email": "designer@demo.ist.local",
  "jobTitle": "Senior Graphic Designer",
  "locale": "en",
  "theme": "system",
  "twoFactorEnabled": false,
  "mustChangePassword": false,
  "lastLoginAt": "2026-12-18T20:43:23.397Z",
  "company": {
    "id": "cmxtfetk0001f7dkozymkd4ml",
    "name": "IST Markets",
    "slug": "ist-markets",
    "brandColor": "#12394A",
    "logoUrl": null,
    "defaultCurrency": "AED"
  },
  "department": {
    "id": "cmxtfetnj002d7dkobllox6w1",
    "name": "Creative Studio"
  },
  "roles": [
    "graphic_designer"
  ],
  "scope": "SELF",
  "permissions": [
    "ai.generate_image",
    "ai.upscale",
    "…"
  ],
  "companyIds": [
    "cmxtfetk0001f7dkozymkd4ml"
  ]
}
```

### Acknowledge a provider usage policy
`GET /providers` lists `pendingPolicies` per provider. Until the current version is acknowledged, that provider answers `428 POLICY_ACK_REQUIRED`.
```http
POST /api/v1/providers/policies/cmxtfetjk00177dkox38m1g7x/acknowledge

{}
```
`204` (no body)

### Search authorised resources
Results from mock connections are flagged `isMock`; providers that cannot search are listed with the reason.
```http
GET /api/v1/resources/search?term=skyline
```
`200`
```json
{
  "term": "skyline",
  "page": 1,
  "results": [
    {
      "providerKey": "envato_elements",
      "providerName": "Envato Elements",
      "items": [],
      "total": null,
      "totalPages": null,
      "status": "unsupported",
      "message": "Envato Elements does not offer search through an API. Search on the of…",
      "externalSearchUrl": "https://elements.envato.com/all-items/skyline"
    },
    {
      "providerKey": "freepik",
      "providerName": "Freepik",
      "items": [
        {
          "providerKey": "freepik",
          "id": "mock-photo-1476865710-0",
          "title": "[MOCK] skyline photo #1",
          "type": "photo",
          "previewUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAw…",
          "sourceUrl": "http://localhost:4000/api/v1/providers/mock/file/mock-photo-1476865710-0",
          "premium": false,
          "orientation": "landscape",
          "author": "Mock Author",
          "formats": [
            "jpg"
          ],
          "isMock": true
        },
        {
          "providerKey": "freepik",
          "id": "mock-photo-1476865710-1",
          "title": "[MOCK] skyline photo #2",
          "type": "photo",
          "previewUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAw…",
          "sourceUrl": "http://localhost:4000/api/v1/providers/mock/file/mock-photo-1476865710-1",
          "premium": true,
          "orientation": "landscape",
          "author": "Mock Author",
          "formats": [
            "jpg"
          ],
          "isMock": true
        },
        "…"
      ],
      "total": 48,
      "totalPages": 2,
      "status": "ok",
      "isMock": true
    },
    "…"
  ]
}
```

### Download through an API provider
`Idempotency-Key` is mandatory. `ticket.url` is a one-time provider URL — the file is not cached by the hub.
```http
POST /api/v1/downloads
Idempotency-Key: da7cf8e2-1a83-4f46-82cf-e3c990016a75

{"providerKey": "freepik", "resourceId": "mock-photo-1476865710-0", "projectId": "cmxtfetqh003s7dkoerlq3ugg", "justification": "Campaign landing page"}
```
`201`
```json
{
  "request": {
    "id": "cmxtggsg200137d6ayqpo4i8v",
    "userId": "cmxtfetoo002v7dkoh2gtybsh",
    "companyId": "cmxtfetk0001f7dkozymkd4ml",
    "departmentId": "cmxtfetnj002d7dkobllox6w1",
    "projectId": "cmxtfetqh003s7dkoerlq3ugg",
    "providerKey": "freepik",
    "connectionId": "cmxtfetps003b7dkowf4tbrag",
    "subscriptionId": null,
    "resourceId": "mock-photo-1476865710-0",
    "resourceTitle": "[MOCK] Sample photo #1",
    "resourceUrl": "http://localhost:4000/api/v1/providers/mock/file/mock-photo-91750545-0",
    "resourceType": "photo",
    "fileFormat": "svg",
    "fileSizeBytes": "1024",
    "estimatedCredits": 1,
    "actualCredits": 1,
    "workflow": "API",
    "status": "COMPLETED",
    "approvalStatus": "NOT_REQUIRED",
    "approvalRequestId": null,
    "idempotencyKey": "da7cf8e2-1a83-4f46-82cf-e3c990016a75",
    "reservationGroupId": "55ad3d69-5f37-4ecf-aedb-923366737d95",
    "licenseId": null,
    "justification": "Campaign landing page",
    "failureReason": null,
    "reportedAt": null,
    "completedAt": "2026-12-18T20:43:23.570Z",
    "createdAt": "2026-12-18T20:43:23.522Z",
    "updatedAt": "2026-12-18T20:43:23.571Z"
  },
  "ticket": {
    "url": "http://localhost:4000/api/v1/providers/mock/file/mock-photo-1476865710-0",
    "fileName": "mock-photo-1476865710-0.svg",
    "format": "svg",
    "sizeBytes": 1024,
    "providerReference": "mockref-mock-photo-1476865710-0"
  },
  "instructions": null,
  "replayed": false
}
```

### Replaying the same key
Returns the original request; nothing is charged again.
```http
POST /api/v1/downloads
Idempotency-Key: da7cf8e2-1a83-4f46-82cf-e3c990016a75

{"providerKey": "freepik", "resourceId": "mock-photo-1476865710-0", "projectId": "cmxtfetqh003s7dkoerlq3ugg", "justification": "Campaign landing page"}
```
`201`
```json
{
  "request": {
    "id": "cmxtggsg200137d6ayqpo4i8v",
    "userId": "cmxtfetoo002v7dkoh2gtybsh",
    "companyId": "cmxtfetk0001f7dkozymkd4ml",
    "departmentId": "cmxtfetnj002d7dkobllox6w1",
    "projectId": "cmxtfetqh003s7dkoerlq3ugg",
    "providerKey": "freepik",
    "connectionId": "cmxtfetps003b7dkowf4tbrag",
    "subscriptionId": null,
    "resourceId": "mock-photo-1476865710-0",
    "resourceTitle": "[MOCK] Sample photo #1",
    "resourceUrl": "http://localhost:4000/api/v1/providers/mock/file/mock-photo-91750545-0",
    "resourceType": "photo",
    "fileFormat": "svg",
    "fileSizeBytes": "1024",
    "estimatedCredits": 1,
    "actualCredits": 1,
    "workflow": "API",
    "status": "COMPLETED",
    "approvalStatus": "NOT_REQUIRED",
    "approvalRequestId": null,
    "idempotencyKey": "da7cf8e2-1a83-4f46-82cf-e3c990016a75",
    "reservationGroupId": "55ad3d69-5f37-4ecf-aedb-923366737d95",
    "licenseId": null,
    "justification": "Campaign landing page",
    "failureReason": null,
    "reportedAt": null,
    "completedAt": "2026-12-18T20:43:23.570Z",
    "createdAt": "2026-12-18T20:43:23.522Z",
    "updatedAt": "2026-12-18T20:43:23.571Z"
  },
  "replayed": true,
  "ticket": null,
  "instructions": null
}
```

### Envato Elements request (manual workflow)
The hub never contacts Envato. The employee downloads on the official site with their own seat, then confirms with `POST /downloads/{id}/report`.
```http
POST /api/v1/downloads
Idempotency-Key: 43716e62-1005-4ed3-a4f9-12cd4b8a7acf

{"providerKey": "envato_elements", "resourceUrl": "https://elements.envato.com/corporate-intro-ABC123XYZ", "projectId": "cmxtfetqh003s7dkoerlq3ugg", "justification": "Investor video"}
```
`201`
```json
{
  "request": {
    "id": "cmxtggsjn001p7d6ah50k1zko",
    "userId": "cmxtfetoo002v7dkoh2gtybsh",
    "companyId": "cmxtfetk0001f7dkozymkd4ml",
    "departmentId": "cmxtfetnj002d7dkobllox6w1",
    "projectId": "cmxtfetqh003s7dkoerlq3ugg",
    "providerKey": "envato_elements",
    "connectionId": "cmxtfetpp00397dkol3j6owpi",
    "subscriptionId": "cmxtfetpw003f7dko31xospy0",
    "resourceId": "ABC123XYZ",
    "resourceTitle": "Corporate Intro",
    "resourceUrl": "https://elements.envato.com/corporate-intro-ABC123XYZ",
    "resourceType": null,
    "fileFormat": null,
    "fileSizeBytes": null,
    "estimatedCredits": 0,
    "actualCredits": null,
    "workflow": "MANUAL",
    "status": "PENDING_APPROVAL",
    "approvalStatus": "PENDING",
    "approvalRequestId": "cmxtggsju001r7d6aqn7iukkm",
    "idempotencyKey": "43716e62-1005-4ed3-a4f9-12cd4b8a7acf",
    "reservationGroupId": null,
    "licenseId": null,
    "justification": "Investor video",
    "failureReason": null,
    "reportedAt": null,
    "completedAt": null,
    "createdAt": "2026-12-18T20:43:23.651Z",
    "updatedAt": "2026-12-18T20:43:23.674Z"
  },
  "replayed": false,
  "ticket": null,
  "instructions": {
    "officialUrl": "https://elements.envato.com/corporate-intro-ABC123XYZ",
    "steps": [
      "Open the official item page and sign in with your own assigned seat.",
      "Download the item and, when prompted, register the licence for the pro…",
      "…"
    ],
    "canProceed": false
  }
}
```

### AI generation (asynchronous)
Returns immediately. Poll the job; nothing is retried automatically.
```http
POST /api/v1/generations
Idempotency-Key: e00eacc9-7a13-425c-a8f4-d87298123cb3

{"providerKey": "magnific", "type": "TEXT_TO_IMAGE", "model": "mock-image", "prompt": "Minimal isometric city, teal accents", "aspectRatio": "16:9", "numOutputs": 1, "projectId": "cmxtfetqh003s7dkoerlq3ugg"}
```
`201`
```json
{
  "job": {
    "id": "cmxtggsky001v7d6a8cnu9en0",
    "userId": "cmxtfetoo002v7dkoh2gtybsh",
    "companyId": "cmxtfetk0001f7dkozymkd4ml",
    "departmentId": "cmxtfetnj002d7dkobllox6w1",
    "projectId": "cmxtfetqh003s7dkoerlq3ugg",
    "providerKey": "magnific",
    "connectionId": "cmxtfetpv003d7dkobt40gde4",
    "type": "TEXT_TO_IMAGE",
    "model": "mock-image",
    "prompt": "Minimal isometric city, teal accents",
    "params": {},
    "referenceAssetIds": [],
    "aspectRatio": "16:9",
    "resolution": null,
    "numOutputs": 1,
    "estimatedCredits": 10,
    "actualCredits": null,
    "status": "QUEUED",
    "progress": 0,
    "providerTaskId": null,
    "isMock": true,
    "idempotencyKey": "e00eacc9-7a13-425c-a8f4-d87298123cb3",
    "reservationGroupId": "9b847aab-5b0a-4dcd-80f9-e7369de200b6",
    "approvalRequestId": null,
    "error": null,
    "pollCount": 0,
    "submittedAt": null,
    "completedAt": null,
    "createdAt": "2026-12-18T20:43:23.698Z",
    "updatedAt": "2026-12-18T20:43:23.718Z"
  },
  "replayed": false
}
```

### Poll the job

```http
GET /api/v1/generations/cmxtggsky001v7d6a8cnu9en0
```
`200`
```json
{
  "id": "cmxtggsky001v7d6a8cnu9en0",
  "userId": "cmxtfetoo002v7dkoh2gtybsh",
  "companyId": "cmxtfetk0001f7dkozymkd4ml",
  "departmentId": "cmxtfetnj002d7dkobllox6w1",
  "projectId": "cmxtfetqh003s7dkoerlq3ugg",
  "providerKey": "magnific",
  "connectionId": "cmxtfetpv003d7dkobt40gde4",
  "type": "TEXT_TO_IMAGE",
  "model": "mock-image",
  "prompt": "Minimal isometric city, teal accents",
  "params": {},
  "referenceAssetIds": [],
  "aspectRatio": "16:9",
  "resolution": null,
  "numOutputs": 1,
  "estimatedCredits": 10,
  "actualCredits": 10,
  "status": "COMPLETED",
  "progress": 100,
  "providerTaskId": "mock_1797626603760_j9tbui",
  "isMock": true,
  "idempotencyKey": "e00eacc9-7a13-425c-a8f4-d87298123cb3",
  "reservationGroupId": "9b847aab-5b0a-4dcd-80f9-e7369de200b6",
  "approvalRequestId": null,
  "error": null,
  "pollCount": 0,
  "submittedAt": "2026-12-18T20:43:23.733Z",
  "completedAt": "2026-12-18T20:43:25.304Z",
  "createdAt": "2026-12-18T20:43:23.698Z",
  "updatedAt": "2026-12-18T20:43:25.318Z",
  "outputs": [
    {
      "id": "cmxtggttq000y7dnxd8bmo5f8",
      "jobId": "cmxtggsky001v7d6a8cnu9en0",
      "index": 0,
      "assetId": "cmxtggttn000w7dnxudqtpt24",
      "storageKey": "companies/cmxtfetk0001f7dkozymkd4ml/ai/cmxtggsky001v7d6a8cnu9en0/0.svg",
      "mimeType": "image/svg+xml",
      "sizeBytes": 605,
      "text": null,
      "createdAt": "2026-12-18T20:43:25.310Z",
      "previewUrl": "http://localhost:4000/api/v1/files/local?key=companies%2Fcmxtfetk0001f…"
    }
  ]
}
```

### My credit allocation
Internal allocations — not provider balances.
```http
GET /api/v1/credits/me
```
`200`
```json
{
  "levels": [
    {
      "accountId": "cmxtfetqp003v7dkolzva34io",
      "level": "ORGANIZATION",
      "balance": 19968,
      "reserved": 0,
      "available": 19968,
      "dailyLimit": null,
      "monthlyLimit": null,
      "monthlyAllocation": 0,
      "usedToday": 32,
      "usedThisMonth": 32
    },
    {
      "accountId": "cmxtfetqu003y7dkojgoy2p9q",
      "level": "COMPANY",
      "balance": 9968,
      "reserved": 0,
      "available": 9968,
      "dailyLimit": null,
      "monthlyLimit": null,
      "monthlyAllocation": 0,
      "usedToday": 32,
      "usedThisMonth": 32
    },
    "…"
  ],
  "effectiveAvailable": 189,
  "hasAllocation": true
}
```

### Pending approvals
Decide with `POST /approvals/{id}/decision` and body `{ "decision": "APPROVED" | "REJECTED", "comment": "…" }` (a comment is required to reject).
```http
GET /api/v1/approvals?status=PENDING&pageSize=1
```
`200`
```json
{
  "data": [
    {
      "id": "cmxtggsju001r7d6aqn7iukkm",
      "organizationId": "cmxtfetjs001b7dko3tv6lg1j",
      "companyId": "cmxtfetk0001f7dkozymkd4ml",
      "departmentId": "cmxtfetnj002d7dkobllox6w1",
      "requesterId": "cmxtfetoo002v7dkoh2gtybsh",
      "type": "DOWNLOAD",
      "status": "PENDING",
      "ruleId": "cmxtfetrd004i7dko6u13tmz9",
      "approverRoleKey": "department_manager",
      "approverUserId": null,
      "subjectType": "DownloadRequest",
      "subjectId": "cmxtggsjn001p7d6ah50k1zko",
      "title": "Demo Designer requests \"Corporate Intro\" from Envato Elements",
      "summary": "Investor video",
      "creditCost": 0,
      "payload": {
        "projectId": "cmxtfetqh003s7dkoerlq3ugg",
        "resourceUrl": "https://elements.envato.com/corporate-intro-ABC123XYZ",
        "estimatedCredits": 0
      },
      "expiresAt": "2026-12-21T20:43:23.658Z",
      "decidedAt": null,
      "createdAt": "2026-12-18T20:43:23.659Z",
      "updatedAt": "2026-12-18T20:43:23.659Z",
      "decisions": [
        {
          "id": "cmxtggsju001s7d6amf8euxie",
          "approvalRequestId": "cmxtggsju001r7d6aqn7iukkm",
          "actorId": "cmxtfetoo002v7dkoh2gtybsh",
          "fromStatus": "NOT_REQUIRED",
          "toStatus": "PENDING",
          "comment": "Request submitted",
          "createdAt": "2026-12-18T20:43:23.659Z",
          "actorName": "Demo Designer"
        }
      ],
      "requesterName": "Demo Designer",
      "canDecide": true
    }
  ],
  "meta": {
    "page": 1,
    "pageSize": 1,
    "total": 1,
    "totalPages": 1
  }
}
```

### Run a report
Add `&format=csv|xlsx|pdf` to the same URL to download the export (requires `reports.export`).
```http
GET /api/v1/reports/credit-consumption?dataMode=all
```
`200`
```json
{
  "key": "credit-consumption",
  "title": "Credit consumption",
  "generatedAt": "2026-12-18T20:43:29.787Z",
  "period": {
    "from": "2026-11-18",
    "to": "2026-12-18"
  },
  "columns": [
    {
      "key": "date",
      "label": "Date",
      "type": "date"
    },
    {
      "key": "Freepik",
      "label": "Freepik",
      "type": "number"
    },
    "…"
  ],
  "rows": [
    {
      "date": "2026-12-18",
      "Freepik": 2,
      "Magnific AI": 30,
      "total": 32
    }
  ],
  "summary": {
    "credits": 32,
    "days": 1,
    "averagePerDay": 32,
    "estimatedCost": 0.32
  },
  "chart": {
    "type": "line",
    "x": "date",
    "series": [
      "Freepik",
      "Magnific AI"
    ]
  },
  "notes": [
    "DEMONSTRATION DATA: this report includes 1 simulated usage record(s) p…",
    "Costs are internal estimates (credits × configured unit cost), not provider invoices."
  ]
}
```

### Error example — validation

```http
POST /api/v1/downloads
Idempotency-Key: f5d0eab3-9949-4660-9084-93273b8f34bd

{"providerKey": "freepik"}
```
`400`
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "resourceId is required",
    "requestId": "279711dc-642c-4aaa-8ab5-18d661256f3a"
  }
}
```

### Error example — outside your scope

```http
GET /api/v1/users/does-not-exist
```
`404`
```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Employee not found",
    "requestId": "85ebd70b-912f-44f5-921a-f45c3469aadf"
  }
}
```

### Connect a provider (administrator)
```http
POST  /api/v1/providers/connections                     create (provider, mode LIVE | MANUAL | MOCK, scope, name)
PUT   /api/v1/providers/connections/{id}/credentials    { "apiKey": "…", "legacyHeader": false }   — write-only
POST  /api/v1/providers/connections/{id}/verify         → { connection, message, models, isMock }
PATCH /api/v1/providers/connections/{id}                entitlements, creditRules, limits, disclosedToProvider
POST  /api/v1/providers/connections/{id}/enable
```
The key is never returned by any endpoint; only a masked hint is shown.

## Endpoint reference
Generated from `openapi.json`. Request and response schemas are in that file.

### AI generation jobs
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/generations` |  |
| `POST` | `/api/v1/generations` | Create an asynchronous AI job. Returns immediately; poll GET /generations/{id} for progress. |
| `GET` | `/api/v1/generations/{id}` |  |
| `POST` | `/api/v1/generations/{id}/cancel` |  |
| `POST` | `/api/v1/generations/{id}/retry` | Explicitly retry a failed job as a new job (failed jobs are never retried automatically) |

### Approvals
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/approvals` |  |
| `GET` | `/api/v1/approvals/rules` |  |
| `POST` | `/api/v1/approvals/rules` |  |
| `DELETE` | `/api/v1/approvals/rules/{id}` |  |
| `PATCH` | `/api/v1/approvals/rules/{id}` |  |
| `GET` | `/api/v1/approvals/{id}` |  |
| `POST` | `/api/v1/approvals/{id}/cancel` |  |
| `POST` | `/api/v1/approvals/{id}/decision` |  |

### Assets
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/assets` |  |
| `POST` | `/api/v1/assets` | Upload an asset. The file type is verified by content, scanned for malware and stored privately. |
| `DELETE` | `/api/v1/assets/{id}` |  |
| `PATCH` | `/api/v1/assets/{id}` |  |
| `GET` | `/api/v1/assets/{id}/download` | Short-lived signed URL for an asset |

### Audit logs
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/audit-logs` | Read-only. There is intentionally no update or delete endpoint; the database also rejects UPDATE/DELETE on this table. |

### Authentication
| Method | Path | Summary |
| --- | --- | --- |
| `POST` | `/api/v1/auth/2fa/disable` |  |
| `POST` | `/api/v1/auth/2fa/enable` |  |
| `POST` | `/api/v1/auth/2fa/setup` |  |
| `POST` | `/api/v1/auth/2fa/verify` | Complete sign-in with a TOTP or recovery code |
| `POST` | `/api/v1/auth/login` | Sign in with work e-mail and password |
| `POST` | `/api/v1/auth/logout` |  |
| `GET` | `/api/v1/auth/me` | Current employee profile, roles, scope and effective permissions |
| `GET` | `/api/v1/auth/oidc/callback` |  |
| `GET` | `/api/v1/auth/oidc/config` | Whether corporate SSO is available |
| `GET` | `/api/v1/auth/oidc/start` |  |
| `POST` | `/api/v1/auth/password/change` |  |
| `POST` | `/api/v1/auth/refresh` | Rotate the refresh token and obtain a new access token |

### Companies
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/companies` | Companies visible to the caller (their own, or every company for organization-scoped roles). |
| `POST` | `/api/v1/companies` |  |
| `DELETE` | `/api/v1/companies/{id}` |  |
| `PATCH` | `/api/v1/companies/{id}` |  |

### Creative resources
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/resources/favorites` |  |
| `POST` | `/api/v1/resources/favorites` |  |
| `DELETE` | `/api/v1/resources/favorites/{id}` |  |
| `GET` | `/api/v1/resources/recent` |  |
| `GET` | `/api/v1/resources/search` | Global search across every authorised integration that supports search |
| `GET` | `/api/v1/resources/{providerKey}/{id}` | Resource detail with formats, licence, restrictions and estimated credit cost |

### Credits & budgets
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/budgets` |  |
| `PUT` | `/api/v1/budgets` |  |
| `DELETE` | `/api/v1/budgets/{id}` |  |
| `GET` | `/api/v1/credits/accounts` |  |
| `PUT` | `/api/v1/credits/accounts` | Create or configure the credit account of an organization / company / department / employee / project |
| `POST` | `/api/v1/credits/accounts/{id}/adjust` |  |
| `POST` | `/api/v1/credits/accounts/{id}/allocate` |  |
| `GET` | `/api/v1/credits/accounts/{id}/transactions` |  |
| `GET` | `/api/v1/credits/me` | My allocation chain: balances, limits and usage (internal allocations, not provider balances) |
| `POST` | `/api/v1/credits/requests` | Employee request for additional (temporary) credits — routed to Finance for approval |
| `POST` | `/api/v1/credits/transfer` |  |

### Dashboards
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/dashboard/admin` | Administrator dashboard — every figure is computed from database records |
| `GET` | `/api/v1/dashboard/me` | Personal employee dashboard |

### Departments
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/departments` |  |
| `POST` | `/api/v1/departments` |  |
| `DELETE` | `/api/v1/departments/{id}` |  |
| `PATCH` | `/api/v1/departments/{id}` |  |

### Downloads
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/downloads` |  |
| `POST` | `/api/v1/downloads` | Submit a download (API providers) or a download request (manual providers such as Envato Elements) |
| `GET` | `/api/v1/downloads/{id}` |  |
| `POST` | `/api/v1/downloads/{id}/cancel` |  |
| `POST` | `/api/v1/downloads/{id}/execute` | Obtain the one-time provider URL for an approved API download |
| `POST` | `/api/v1/downloads/{id}/report` | Manual workflow: confirm the item was downloaded on the official site and register the licence record |

### Employees
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/users` |  |
| `POST` | `/api/v1/users` |  |
| `GET` | `/api/v1/users/directory` | Lightweight directory for pickers (project members, managers). Never exposes more than name / title. |
| `PATCH` | `/api/v1/users/me/profile` |  |
| `GET` | `/api/v1/users/{id}` |  |
| `PATCH` | `/api/v1/users/{id}` |  |
| `POST` | `/api/v1/users/{id}/reset-2fa` |  |
| `POST` | `/api/v1/users/{id}/reset-password` |  |
| `POST` | `/api/v1/users/{id}/status` | Suspend, deactivate or reactivate an employee. Suspension revokes all sessions immediately. |

### Licenses
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/licenses` |  |
| `POST` | `/api/v1/licenses` |  |
| `GET` | `/api/v1/licenses/{id}` |  |
| `PATCH` | `/api/v1/licenses/{id}` |  |

### Notifications
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/notifications` |  |
| `POST` | `/api/v1/notifications/read-all` |  |
| `POST` | `/api/v1/notifications/{id}/read` |  |

### Projects
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/projects` |  |
| `POST` | `/api/v1/projects` |  |
| `DELETE` | `/api/v1/projects/{id}` |  |
| `GET` | `/api/v1/projects/{id}` |  |
| `PATCH` | `/api/v1/projects/{id}` |  |
| `PUT` | `/api/v1/projects/{id}/members` |  |

### Providers & integrations
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/providers` | Provider catalogue with the caller's effective access, capabilities, models and pending policy acknowledgements |
| `GET` | `/api/v1/providers/connections` |  |
| `POST` | `/api/v1/providers/connections` |  |
| `GET` | `/api/v1/providers/connections/options` |  |
| `DELETE` | `/api/v1/providers/connections/{id}` |  |
| `PATCH` | `/api/v1/providers/connections/{id}` |  |
| `PUT` | `/api/v1/providers/connections/{id}/credentials` | Store the provider API key (write-only, encrypted at rest with AES-256-GCM) |
| `POST` | `/api/v1/providers/connections/{id}/disable` |  |
| `POST` | `/api/v1/providers/connections/{id}/enable` |  |
| `POST` | `/api/v1/providers/connections/{id}/reconcile` | Record the provider account balance read manually from the provider dashboard |
| `POST` | `/api/v1/providers/connections/{id}/verify` |  |
| `POST` | `/api/v1/providers/credentials/reencrypt` |  |
| `GET` | `/api/v1/providers/mock/file/{id}` | Placeholder file served for MOCK downloads. Clearly labelled; only reachable when mocks are enabled. |
| `GET` | `/api/v1/providers/policies` |  |
| `POST` | `/api/v1/providers/policies` | Publish a new version of a provider usage policy; employees must re-acknowledge before further use |
| `POST` | `/api/v1/providers/policies/{id}/acknowledge` |  |
| `GET` | `/api/v1/providers/{key}/access` |  |
| `PUT` | `/api/v1/providers/{key}/access` | Grant or deny a provider (and optionally restrict AI models) per company, department or employee |

### Reports
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/reports` |  |
| `GET` | `/api/v1/reports/schedules` |  |
| `POST` | `/api/v1/reports/schedules` | Schedule a report for e-mail delivery (daily / weekly / monthly) |
| `DELETE` | `/api/v1/reports/schedules/{id}` |  |
| `GET` | `/api/v1/reports/{key}` | Run a report (JSON), or export it with ?format=csv|xlsx|pdf |

### Roles & permissions
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/permissions` |  |
| `GET` | `/api/v1/roles` | Roles with their permission keys — together with /permissions this is the permission matrix. |
| `POST` | `/api/v1/roles` |  |
| `DELETE` | `/api/v1/roles/{id}` |  |
| `PUT` | `/api/v1/roles/{id}` |  |

### Subscriptions
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/subscriptions` |  |
| `POST` | `/api/v1/subscriptions` |  |
| `GET` | `/api/v1/subscriptions/insights` | Cost comparison, seat utilisation and unused-seat detection |
| `POST` | `/api/v1/subscriptions/purchase-requests` | Request a new subscription purchase — always requires administrator approval; nothing is bought automatically |
| `DELETE` | `/api/v1/subscriptions/{id}` |  |
| `GET` | `/api/v1/subscriptions/{id}` |  |
| `PATCH` | `/api/v1/subscriptions/{id}` |  |
| `POST` | `/api/v1/subscriptions/{id}/seats` | Assign a licensed seat to an employee (capacity and legal-entity coverage enforced) |
| `DELETE` | `/api/v1/subscriptions/{id}/seats/{seatId}` |  |

### System health
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/system/health` | Detailed system health for administrators |
| `GET` | `/health/live` | Liveness: the process is up. |
| `GET` | `/health/ready` | Readiness: dependencies needed to serve traffic are reachable. Used by Docker / Coolify health checks. |

### System settings
| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/api/v1/settings` |  |
| `GET` | `/api/v1/settings/public` | Non-sensitive settings every signed-in employee needs (currencies, product name). |
| `PUT` | `/api/v1/settings/{key}` |  |
