# Database design

> Since 1.2.0 access and credits live on `users` (`isAdmin`, `permissions`) and on the USER credit account. `companies`, `departments`,
> `projects`, `project_members`, `roles`, `role_permissions`, `user_roles`, provider access grants and `budget_allocations` are legacy
> tables: their rows stay for history and are not used by the application.

PostgreSQL 16, managed with Prisma Migrate. Schema: `apps/api/prisma/schema.prisma`. Diagram: [`ERD.md`](ERD.md).

## Conventions
- `cuid` text primary keys; table names `snake_case` (mapped), column names as in the Prisma model.
- `createdAt` / `updatedAt` on mutable rows; soft deletion (`deletedAt`) on master data (companies, departments, users,
  projects, subscriptions, assets) so history and audit references stay resolvable.
- Money is `DECIMAL(14,2)` with an explicit currency column; credits are integers.
- Enumerations are PostgreSQL enums (status values cannot drift).
- 79 indexes and unique constraints cover every list filter and foreign key used in queries.

## Tables
| Model | Table | Columns |
| --- | --- | --- |
| `Organization` | `organizations` | 11 |
| `Company` | `companies` | 18 |
| `Department` | `departments` | 12 |
| `User` | `users` | 41 |
| `RefreshToken` | `refresh_tokens` | 11 |
| `Role` | `roles` | 12 |
| `Permission` | `permissions` | 6 |
| `RolePermission` | `role_permissions` | 4 |
| `UserRole` | `user_roles` | 6 |
| `Provider` | `providers` | 15 |
| `ProviderConnection` | `provider_connections` | 26 |
| `ProviderAccess` | `provider_access` | 10 |
| `ProviderPolicy` | `provider_policies` | 10 |
| `PolicyAcknowledgement` | `policy_acknowledgements` | 6 |
| `Subscription` | `subscriptions` | 30 |
| `SubscriptionSeat` | `subscription_seats` | 8 |
| `Project` | `projects` | 17 |
| `ProjectMember` | `project_members` | 6 |
| `Asset` | `assets` | 21 |
| `AssetLicense` | `asset_licenses` | 18 |
| `Favorite` | `favorites` | 11 |
| `DownloadRequest` | `download_requests` | 30 |
| `DownloadTransaction` | `download_transactions` | 14 |
| `GenerationJob` | `generation_jobs` | 31 |
| `GenerationOutput` | `generation_outputs` | 10 |
| `CreditAccount` | `credit_accounts` | 13 |
| `CreditTransaction` | `credit_transactions` | 18 |
| `BudgetAllocation` | `budget_allocations` | 14 |
| `UsageRecord` | `usage_records` | 18 |
| `ApprovalRule` | `approval_rules` | 21 |
| `ApprovalRequest` | `approval_requests` | 21 |
| `ApprovalDecision` | `approval_decisions` | 8 |
| `Notification` | `notifications` | 13 |
| `AuditLog` | `audit_logs` | 14 |
| `SystemSetting` | `system_settings` | 9 |
| `ScheduledReport` | `scheduled_reports` | 14 |
### By domain
| Domain | Tables | Notes |
| --- | --- | --- |
| Organisation | `organizations`, `companies`, `departments` | A company belongs to one organisation; `departments (companyId, name)` is unique |
| Identity | `users`, `refresh_tokens`, `roles`, `permissions`, `role_permissions`, `user_roles` | `users.tokenVersion` invalidates all access tokens at once; refresh tokens are stored hashed with a rotation `familyId` |
| Providers | `providers`, `provider_connections`, `provider_access`, `provider_policies`, `policy_acknowledgements` | Credentials only as `credentialsEnc` (AES-256-GCM envelope) plus a 4-character hint |
| Subscriptions | `subscriptions`, `subscription_seats` | A seat is released by setting `releasedAt` (history kept) |
| Work | `projects`, `project_members`, `favorites` | `projects (companyId, code)` unique |
| Downloads | `download_requests`, `download_transactions` | `download_requests (userId, idempotencyKey)` unique |
| AI | `generation_jobs`, `generation_outputs` | `generation_jobs (userId, idempotencyKey)` unique; `isMock` flag |
| Credits | `credit_accounts`, `credit_transactions`, `budget_allocations`, `usage_records` | See `CREDIT-ACCOUNTING.md`; `usage_records.isMock` separates simulated usage |
| Approvals | `approval_rules`, `approval_requests`, `approval_decisions` | A decision row per step, including the submission |
| Assets | `assets`, `asset_licenses` | Files live in object storage; the row holds the storage key, checksum and scan status |
| Platform | `notifications`, `audit_logs`, `system_settings`, `scheduled_reports` | `notifications.dedupeKey` unique → reminders are sent once |

## Integrity enforced by the database (not only by the application)
| Rule | Mechanism | Migration |
| --- | --- | --- |
| `audit_logs` is append-only | `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers raise an exception | `immutable_ledgers` |
| `credit_transactions` is append-only; only `reservationStatus` may change, and only from `OPEN` | Trigger `ich_credit_tx_guard` | `immutable_ledgers` |
| Balances never negative; reserved never above balance | `CHECK` constraints on `credit_accounts` | `immutable_ledgers` |
| One credit account per owner | `UNIQUE (ownerType, ownerId)` | `init` |
| One budget per scope / provider / period | `UNIQUE (scopeType, scopeId, providerKey, period)` | `init` |
| No duplicate submission of the same intent | `UNIQUE (userId, idempotencyKey)` on downloads and jobs | `init` |
| A role key is unique per organisation; e-mail is globally unique | Unique constraints | `init` |

A database superuser can disable triggers. Run the application with a non-superuser role (the compose stack does), keep
superuser access with the DBA only, and ship the audit log off-box if your policy demands independent retention.

## Polymorphic references
`credit_accounts.ownerId`, `budget_allocations.scopeId`, `approval_requests.subjectId` and `audit_logs.targetId` point at
different tables depending on a type column. They are deliberately not foreign keys; the services validate them, and
audit rows must survive deletion of their target.

## Migrations
| Migration | Purpose |
| --- | --- |
| `*_init` | Full schema |
| `*_immutable_ledgers` | Append-only triggers and balance constraints |
| `*_usage_is_mock` | `usage_records.isMock` |

Commands (from the repository root):
```bash
pnpm db:migrate                  # development: create/apply a migration from schema changes
pnpm db:deploy                   # production: apply pending migrations (the compose "migrate" service does this)
pnpm --filter @ich/api exec prisma migrate status
```
Rules: never edit an applied migration; destructive changes go through expand → migrate data → contract in separate
releases; take a backup (`scripts/backup.sh`) before every production migration. CI runs
`prisma migrate diff --exit-code` so a schema change without a migration fails the build.

## Data retention
| Data | Behaviour in this release |
| --- | --- |
| Audit log | Never deleted by the application (database rejects deletes) |
| Credit ledger, downloads, licences, approvals | Never deleted by the application (financial / licence evidence) |
| Notifications | Deleted after `retention.notificationDays` (default 180) by the nightly retention task |
| Search and resource-view usage rows | Deleted after 90 days |
| Expired / revoked refresh tokens | Deleted 7 days after expiry / 30 days after revocation |

The `retention` setting also carries `auditLogDays`, `usageRecordDays` and `generationOutputDays`; these record the
organisation's policy but are **not enforced automatically** in this release — purging billing-relevant usage, AI outputs
or audit history should be a deliberate, reviewed operation.

## Backup and recovery
`scripts/backup.sh` writes a `pg_dump` custom-format archive plus a mirror of the bucket and a `SHA256SUMS` file;
`scripts/restore.sh` verifies and restores. See `DEPLOYMENT-GUIDE.md` §9. The backup does not contain `ENCRYPTION_KEYS`:
store them in your secret manager, or encrypted credentials and 2FA secrets cannot be decrypted after a restore.
