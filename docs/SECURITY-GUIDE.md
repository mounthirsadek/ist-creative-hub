# Security guide

Design references: OWASP ASVS 4 (level 2 targets) and the OWASP API Security Top 10. This guide states what is
implemented, how to operate it, and what remains the operator's responsibility.

## 1. Authentication
| Control | Implementation |
| --- | --- |
| Password storage | argon2id (19 MiB, t=2, p=1) |
| Password policy | Minimum 12 characters with upper case, lower case, digit and symbol; enforced by the API and the admin CLI |
| First sign-in | Administrator-created accounts get a temporary password and must change it |
| Brute force | Per-account lockout (`MAX_FAILED_LOGINS`, `LOCKOUT_MINUTES`) → `423`; per-IP rate limit on `/auth/*` |
| User enumeration | Identical response and comparable timing for unknown e-mail and wrong password |
| Two-factor | TOTP (RFC 6238) with single-use, hashed recovery codes; the TOTP secret is encrypted at rest; administrators can reset a user's 2FA (audited) |
| SSO | OpenID Connect authorisation-code flow with PKCE, `state` and `nonce`; ID token signature, issuer and audience verified against the provider's JWKS; verified e-mail required; domain allow-list; **no automatic account creation** |
| Sessions | 15-minute access token held in memory by the browser; refresh token in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie scoped to `/api/v1/auth`, stored hashed, rotated on every use; reuse of a rotated token revokes the whole family |
| Revocation | Suspension, deactivation, password change/reset, role change and "sign out everywhere" bump `tokenVersion` and revoke refresh tokens — outstanding access tokens stop working on the next request because the principal is reloaded from the database every time |

Microsoft Entra ID and Google Workspace are used through the generic OIDC client (`OIDC_ISSUER`); one identity provider
per deployment. SAML is not implemented.

## 2. Authorisation
- Deny by default: a global guard requires a valid token on every route unless it is explicitly public
  (`/auth/login`, `/auth/refresh`, OIDC endpoints, health probes).
- 38 permissions; every protected handler declares the permissions it needs and the guard checks them **on the server**.
  The web app hides what a user cannot do, but that is presentation only.
- **Tenant isolation**: each role has a scope (organisation, company, department, self). Services build their queries
  from the caller's scope; a record outside it is answered with `404`, never `403`, so identifiers cannot be probed.
- Provider use needs four things: role permission, an access grant for the user/department/company, an enabled
  connection reachable from the user's company, and acknowledgement of the current usage policy.
- Sensitive subscription fields are stripped for callers without `subscriptions.view_costs`.
- Privilege escalation guards: an administrator can only grant roles no broader than their own scope and permissions,
  and cannot modify employees who hold wider access (`ROLE_ESCALATION`); nobody can change their own roles or their own
  account status. Keep at least two Super Administrators — the application does not stop the only one from being
  deactivated by another Super Administrator; recovery is the `create-admin` CLI.

## 3. Secrets
| Secret | Where it lives |
| --- | --- |
| Provider API keys | Database, AES-256-GCM with versioned keys (`ENCRYPTION_KEYS`), bound to the connection id as additional authenticated data. Write-only through the API; only a masked hint is ever returned |
| TOTP secrets | Same envelope encryption |
| Refresh tokens, recovery codes | SHA-256 / argon2 hashes only |
| Slack / Teams webhook URLs | Stored as a secret setting, masked on read |
| JWT, storage signing, encryption keys, database and Redis passwords | Environment / Coolify secrets — never in the repository |

- The API refuses to start in production with placeholder or short secrets, with `COOKIE_SECURE=false`, or with mock
  providers enabled (unless explicitly overridden for a demo environment).
- **Key rotation**: append a new version to `ENCRYPTION_KEYS` (`1:old,2:new`), redeploy, re-save or re-encrypt the
  credentials, then remove the old version. Rotate `JWT_ACCESS_SECRET` by redeploying (users sign in again).
- Logs and audit entries pass through a redactor (password, token, secret, apiKey, authorization, cookie…).
- Provider keys never reach the browser: the browser talks only to the hub API.

## 4. Input, output and transport
- DTO validation with unknown-property rejection on every endpoint; Prisma parameterised queries; the few raw SQL
  statements are static or use bound parameters.
- Browser protections: strict Content-Security-Policy (scripts by nonce; images from any https host, for stock previews), HSTS, `X-Content-Type-Options`, frame denial, referrer policy.
- CSRF: the only cookie is the refresh cookie (`SameSite=Strict`); cookie-authenticated endpoints additionally require
  the `X-Requested-With: ich-web` header and an allowed `Origin`. All other endpoints use the bearer token.
- CORS: exact origins from `WEB_ORIGIN` only.
- SSRF: the server only calls the configured provider base URL and `https` URLs returned by that provider; user-supplied
  URLs are stored and displayed, never fetched (Envato URLs are validated against the exact official host).
- Rate limiting: global and stricter auth limits, backed by Redis so they hold across replicas.
- Errors: a uniform envelope with a request id; stack traces and SQL never leave the server.

## 5. File handling
- Uploads: size limit (`MAX_UPLOAD_MB`), type detected from file content (magic bytes) and checked against an
  allow-list (PNG, JPEG, GIF, WebP, PDF, MP4/MOV, ZIP-based formats, PSD, EPS/AI) — the client's MIME type is not
  trusted; SVG is accepted only when it contains no scripts, event handlers or `foreignObject`; HTML and executables are
  refused; file names are sanitised; objects are stored under random keys in a **private** bucket.
- Malware scanning with ClamAV. With `REQUIRE_MALWARE_SCAN=true` (production default) uploads are refused while the
  scanner is unavailable.
- Downloads use signed URLs valid for `SIGNED_URL_TTL_SECONDS` (default 5 minutes) with a forced
  `Content-Disposition`.
- Third-party **source files are not stored** unless the connection's licence setting allows it; by default only
  metadata, licence records and previews supplied by the provider are kept.

## 6. Audit
Every state-changing action, every sign-in outcome and every denied access writes an audit row: actor, company, action,
target, before/after values (redacted), result, IP address, user agent, request id. The table is append-only at
database level. Read access needs `audit.view`; there is no API to change or delete entries.

## 7. Infrastructure
- Containers run as a non-root user with a read-only root file system, `no-new-privileges` and dropped capabilities.
- Only the reverse proxy is published; PostgreSQL and Redis stay on the internal network. Storage, ClamAV and the worker also join `edge` for outbound access or signed downloads, but publish no ports.
- `/metrics` requires `METRICS_TOKEN`; Swagger is off unless `SWAGGER_ENABLED=true`.
- Put the application behind **Cloudflare Zero Trust** (Access policy on the hostname, see `DEPLOYMENT-GUIDE.md` §7) so
  that it is not reachable from the open internet even before the application login.
- Back up daily, copy off-host, and rehearse a restore.

## 8. Operator checklist
- [ ] All secrets generated with `scripts/generate-secrets.sh` and stored in a secret manager
- [ ] `COOKIE_SECURE=true`, `ALLOW_MOCK_PROVIDERS=false`, `SWAGGER_ENABLED=false`
- [ ] `TRUST_PROXY` equals the real number of proxy hops (otherwise rate limiting and audit IPs are wrong)
- [ ] Cloudflare Access policy active; origin reachable only through the tunnel
- [ ] SSO enabled and password sign-in limited to break-glass administrators, 2FA enforced for them
- [ ] Database role is not a superuser; backups encrypted (`BACKUP_PASSPHRASE`) and stored off-host
- [ ] Alerts from `infra/prometheus/alerts.yml` routed to an on-call channel
- [ ] Dependency audit (`pnpm audit`) and image scan in CI; patch monthly

## 9. Known gaps (see also the final report)
- No independent penetration test has been performed. Commission one before exposing the system beyond Zero Trust.
- SAML, SCIM provisioning and WebAuthn are not implemented.
- `pnpm audit` reports 3 moderate advisories in transitive dependencies of `exceljs` and `bullmq` with no patched
  release at build time; none is reachable with untrusted input in this application's usage, but track them.
- Audit-log immutability depends on the database role not being a superuser.

## Browser extension

- Employees sign in with their own hub account (password and, if enabled, the 2FA code). It never asks for, reads or stores Magnific, Freepik
  or Envato credentials or cookies; files come from the official API through the hub.
- It gets its own session. The refresh token rotates, reuse revokes the session, and it is kept in the extension's private storage, which web
  pages cannot read. Suspending an employee or changing their password ends it like any other session.
- The API refuses extension sessions on every route not marked `@AllowExtension()`, whatever the employee's role: profile, provider list, policy
  acknowledgement, project list, link and item lookup, and their downloads.
- Permissions requested: the hub's address, `activeTab` (address of the page, only when the icon is clicked), `downloads`, `storage`,
  `contextMenus`. It has no content scripts.
- Accounts that sign in only through corporate SSO have no password, so they cannot use the extension yet.
