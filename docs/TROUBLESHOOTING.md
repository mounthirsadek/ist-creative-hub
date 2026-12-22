# Troubleshooting

Start with **Administration → System health**, then `docker compose ps` and `docker compose logs <service>`. Every API
error carries a `requestId`; search the API logs for it.

## Start-up
| Symptom | Cause / fix |
| --- | --- |
| API exits with "Invalid environment" | A required variable is missing, too short or still a placeholder — the message lists each one. In production the API also refuses `COOKIE_SECURE=false` and mock providers |
| `migrate` fails | Database not reachable or credentials wrong (`DATABASE_URL`). Check `docker compose logs migrate postgres`. Never "fix" this by resetting the database |
| API unhealthy, `/health/ready` shows `redis: false` | `REDIS_PASSWORD` mismatch or Redis not healthy |
| `storage-init` fails | `S3_ACCESS_KEY` / `S3_SECRET_KEY` missing, or the volume's filesystem lacks extended attributes (use ext4 or xfs) |
| ClamAV unhealthy for several minutes after first start | It is downloading signatures (needs outbound access to the ClamAV mirrors and ~1.5 GB RAM) |
| Web container cannot reach the API | `API_INTERNAL_URL` is a **build argument** of the web image (default `http://api:4000`); rebuild the image if your API service has another name |

## Sign-in
| Symptom | Cause / fix |
| --- | --- |
| Signed out on every page reload | The refresh cookie is not being stored: `COOKIE_SECURE=true` on plain HTTP, web and API on different sites, or a proxy stripping `Set-Cookie`. Serve both from one HTTPS origin |
| `403 CSRF_CHECK_FAILED` on refresh | `WEB_ORIGIN` does not exactly match the browser's origin (scheme, host, port) |
| `423 ACCOUNT_LOCKED` | Too many failed attempts; wait `LOCKOUT_MINUTES` or reset the password as an administrator |
| SSO: "no account" | The employee record does not exist or has a different e-mail. Create it first |
| SSO: "domain not allowed" | Add the domain to `OIDC_ALLOWED_EMAIL_DOMAINS` |
| SSO: redirect URI mismatch at the identity provider | Register exactly `${API_PUBLIC_URL}/api/v1/auth/oidc/callback` |
| Lost authenticator | Use a recovery code, or an administrator resets 2FA |
| Everyone gets 429 at once | `TRUST_PROXY` is wrong, so all users share the proxy's IP for rate limiting |

## Providers
| Status / error | Meaning / fix |
| --- | --- |
| `CONFIGURATION_REQUIRED` | No credentials stored or wizard not finished |
| `INVALID_CREDENTIALS` | Key rejected (401). Re-enter; for keys issued before the Magnific rename try the "legacy header" option |
| `INSUFFICIENT_PERMISSIONS` | Key valid but the plan does not include this API (402/403). Check the plan with the provider |
| `RATE_LIMITED` | Provider returned 429. The hub does not hammer retries; wait for the indicated time |
| `DISCONNECTED` | Network failure or timeout to the provider. Check egress/firewall for `api.magnific.com` |
| `409 DISCLOSURE_REQUIRED` when enabling | Tick the disclosure/licence confirmation (wizard step 9) after Legal has confirmed |
| `409 MOCK_DISABLED` | Mock connections need `ALLOW_MOCK_PROVIDERS=true` (not for production) |
| `403 MODEL_NOT_ALLOWED` | The model is not enabled on the connection or not allowed by the access grant |
| A live model fails with a 4xx from the provider | Endpoint mappings for unverified models must be checked against the current provider documentation before enabling them |

## Downloads and jobs
| Symptom | Cause / fix |
| --- | --- |
| `428 POLICY_ACK_REQUIRED` | The employee has not accepted the current policy |
| `403 NO_LICENSED_SEAT` | Assign an Envato seat |
| `402 INSUFFICIENT_CREDITS` | The message names the level that is short; allocate or transfer credits |
| `402 NO_CREDIT_ALLOCATION` | Nobody in the employee's chain has a credit account; create one |
| `400 PROJECT_REQUIRED` | A project is mandatory (Settings) |
| `400 IDEMPOTENCY_KEY_REQUIRED` | API clients must send an `Idempotency-Key` header |
| Job stays `QUEUED` | Worker not running or Redis unreachable: `docker compose logs worker`; queue depth is on System health |
| Job stays `PROCESSING` | The provider is slow or the webhook cannot reach the hub; polling continues. Jobs without progress are failed by the recovery task and their credits released |
| Job `FAILED` | Reason is on the job. Credits were released. Retry manually if appropriate |
| Download link expired | Provider links are short-lived: request again through **Execute** on an approved request |

## Files
| Symptom | Cause / fix |
| --- | --- |
| `415 UNSUPPORTED_FILE_TYPE` | Content does not match an allowed type (the extension alone is not trusted) |
| `503 SCANNER_UNAVAILABLE` | ClamAV down and `REQUIRE_MALWARE_SCAN=true` |
| Signed links open with "access denied" | `S3_PUBLIC_ENDPOINT` not reachable from the browser, clock skew on the host, or link older than `SIGNED_URL_TTL_SECONDS` |
| `413` from the proxy | Raise `client_max_body_size` (Nginx) together with `MAX_UPLOAD_MB` |

## Notifications and reports
| Symptom | Cause / fix |
| --- | --- |
| No e-mail | `SMTP_*` not set (in-app notifications still work); check System health → mail |
| No Slack/Teams message | Webhook URL missing in Settings or the event is not selected |
| A reminder was not repeated | By design: each reminder is sent once per threshold |
| Scheduled report not received | Needs SMTP and a running API scheduler; check the schedule's last run and the API log |
| Report shows a demonstration-data notice | Usage from mock connections is included; choose "real data only" |

## Data and recovery
| Symptom | Cause / fix |
| --- | --- |
| After restore, providers show `CONFIGURATION_REQUIRED` / decrypt errors | `ENCRYPTION_KEYS` differ from the ones used when the backup was taken |
| Balance looks wrong | Open the account's transactions — the ledger is append-only and every row shows the balance after it |
| Need to undo a charge | Finance: refund or adjust with a reason (never edit the database) |
| "permission denied … audit_logs" style errors in custom SQL | Intended: audit and ledger tables reject updates and deletes |

## Collecting information for support
`docker compose ps`, `docker compose logs --since 1h api worker`, the `requestId`, the time (UTC) and the affected
employee. Never include `.env` or API keys.
