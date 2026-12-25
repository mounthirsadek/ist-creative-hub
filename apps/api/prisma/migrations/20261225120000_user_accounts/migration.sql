-- Access and credits move onto the user account. Companies, departments, projects and roles are no longer used by the
-- application. Their tables stay, so existing download, licence and ledger records keep the values they were written with.

ALTER TABLE "users" ADD COLUMN "isAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- 1. Administrators: everyone who held the Super Administrator role.
UPDATE "users" u SET "isAdmin" = true
WHERE EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId" WHERE ur."userId" = u."id" AND r."key" = 'super_admin');

-- 2. Everyone else keeps exactly what their roles allowed, minus permissions that no longer exist and minus providers
--    that had not been granted to them (employee grant > department grant > company grant).
WITH held AS (
  SELECT DISTINCT ur."userId", p."key"
  FROM "user_roles" ur
  JOIN "role_permissions" rp ON rp."roleId" = ur."roleId"
  JOIN "permissions" p ON p."id" = rp."permissionId"
  WHERE p."key" NOT IN ('companies.manage', 'departments.manage', 'projects.view', 'projects.manage', 'roles.manage', 'budgets.manage')
), allowed AS (
  SELECT h."userId", h."key"
  FROM held h
  JOIN "users" u ON u."id" = h."userId"
  WHERE h."key" NOT LIKE 'providers.%.access'
    OR COALESCE((
      SELECT a."allowed"
      FROM "provider_access" a
      JOIN "providers" pr ON pr."id" = a."providerId"
      WHERE h."key" = 'providers.' || pr."key" || '.access'
        AND (a."userId" = u."id"
          OR (a."userId" IS NULL AND a."departmentId" = u."departmentId")
          OR (a."userId" IS NULL AND a."departmentId" IS NULL AND a."companyId" = u."companyId"))
      ORDER BY (a."userId" IS NOT NULL) DESC, (a."departmentId" IS NOT NULL) DESC
      LIMIT 1), false)
)
UPDATE "users" u SET "permissions" = x."keys"
FROM (SELECT "userId", array_agg("key" ORDER BY "key") AS "keys" FROM allowed GROUP BY "userId") x
WHERE x."userId" = u."id" AND NOT u."isAdmin";

-- 3. Credits: people without an account of their own get an equal share of what their company (or, failing that, the
--    organization) still had available. Shares are rounded down and never add up to more than was available.
WITH pools AS (
  SELECT u."id" AS "userId", u."organizationId",
    COALESCE(ca."id", oa."id") AS "poolId",
    COALESCE(ca."balance" - ca."reserved", oa."balance" - oa."reserved") AS "poolAvailable"
  FROM "users" u
  LEFT JOIN "credit_accounts" ca ON ca."ownerType" = 'COMPANY' AND ca."ownerId" = u."companyId"
  LEFT JOIN "credit_accounts" oa ON oa."ownerType" = 'ORGANIZATION' AND oa."ownerId" = u."organizationId"
  WHERE u."deletedAt" IS NULL AND u."status" = 'ACTIVE'
), own AS (
  SELECT p.*, ua."id" AS "accountId", COALESCE(ua."balance" - ua."reserved", 0) AS "ownAvailable"
  FROM pools p
  LEFT JOIN "credit_accounts" ua ON ua."ownerType" = 'USER' AND ua."ownerId" = p."userId"
  WHERE p."poolId" IS NOT NULL
), shares AS (
  SELECT "poolId", GREATEST(0, MAX("poolAvailable") - SUM("ownAvailable")) / COUNT(*) FILTER (WHERE "accountId" IS NULL) AS "share"
  FROM own GROUP BY "poolId" HAVING COUNT(*) FILTER (WHERE "accountId" IS NULL) > 0
), created AS (
  INSERT INTO "credit_accounts" ("id", "organizationId", "ownerType", "ownerId", "balance", "lowBalanceThreshold", "updatedAt")
  SELECT gen_random_uuid()::text, o."organizationId", 'USER', o."userId", s."share"::int, (s."share" / 10)::int, now()
  FROM own o JOIN shares s ON s."poolId" = o."poolId"
  WHERE o."accountId" IS NULL
  RETURNING "id", "balance"
)
INSERT INTO "credit_transactions" ("id", "accountId", "type", "amount", "balanceAfter", "reservedAfter", "description")
SELECT gen_random_uuid()::text, "id", 'ALLOCATION', "balance", "balance", 0, 'Share of the former company balance' FROM created WHERE "balance" > 0;

-- Per-account daily / monthly credit caps can no longer be edited, so none may stay behind unseen.
UPDATE "credit_accounts" SET "dailyLimit" = NULL, "monthlyLimit" = NULL WHERE "ownerType" = 'USER';

-- 4. Approval rules. Rules limited to a company, department or project now cover everyone, except automatic approvals,
--    which are switched off rather than widened. Approvers are the people who may approve requests, or a named person.
UPDATE "approval_rules" SET "enabled" = false
WHERE "autoApprove" AND ("companyId" IS NOT NULL OR "departmentId" IS NOT NULL OR "projectId" IS NOT NULL);
UPDATE "approval_rules" SET "companyId" = NULL, "departmentId" = NULL, "projectId" = NULL, "approverRoleKey" = NULL;

-- 5. Scheduled reports that no longer exist, or that were limited to a company, department or project, are stopped so
--    that nobody receives more data than before.
UPDATE "scheduled_reports" SET "enabled" = false
WHERE "reportKey" IN ('department-usage', 'company-usage', 'monthly-budget')
   OR COALESCE("filters"->>'companyId', "filters"->>'departmentId', "filters"->>'projectId') IS NOT NULL;

-- 6. One workspace: all accounts share the first company record; provider connections serve everyone.
INSERT INTO "audit_logs" ("id", "organizationId", "actorEmail", "action", "targetType", "targetId", "changes")
SELECT gen_random_uuid()::text, u."organizationId", 'migration', 'employee.access_moved_to_account', 'User', u."id",
  jsonb_build_object('isAdmin', u."isAdmin", 'permissions', to_jsonb(u."permissions"), 'previousCompany', c."name", 'previousDepartment', d."name")
FROM "users" u
LEFT JOIN "companies" c ON c."id" = u."companyId"
LEFT JOIN "departments" d ON d."id" = u."departmentId";

UPDATE "users" u SET "companyId" = f."id", "departmentId" = NULL, "managerId" = NULL
FROM (SELECT DISTINCT ON ("organizationId") "id", "organizationId" FROM "companies" WHERE "deletedAt" IS NULL ORDER BY "organizationId", "createdAt", "id") f
WHERE f."organizationId" = u."organizationId";
UPDATE "provider_connections" SET "companyId" = NULL;

-- 7. The original usage policies ask for a company and a project. Acknowledged texts must not change, so a new version
--    is published where the original one is still active.
WITH texts("key", "content") AS (VALUES
  ('envato_elements', 'I will only download Envato Elements items using the seat that was personally assigned to me, signed in on the official Envato website. I will not share my Envato login, cookies or session with anyone or with any tool. Every item I download will be confirmed in IST Creative Hub, and I will register a licence on the Envato website for each end use as required by the Envato Elements licence terms. I will not redistribute source files, and I will not use items for work the subscription does not cover.'),
  ('freepik', 'I will access Freepik content only through IST Creative Hub or my own authorised account. Downloads are for legitimate company work and must follow the Freepik licence (including attribution where required for free content). I will not redistribute or resell source files, build a competing library, or use content for work the licence does not cover. I understand that every download is recorded and may consume credits.'),
  ('magnific', 'I will use AI generation only for legitimate company work. I will not submit confidential, personal or third-party material that I do not have the right to process, nor prompts that are unlawful, deceptive or infringe the rights of others. I understand that each generation consumes credits, that outputs are recorded with their prompt and settings, and that I must review outputs for accuracy, brand fit and rights before publishing.')
), replaced AS (
  UPDATE "provider_policies" p SET "isActive" = false
  FROM "providers" pr, texts t
  WHERE pr."id" = p."providerId" AND t."key" = pr."key" AND p."version" = 1 AND p."isActive"
  RETURNING p."providerId", p."title", t."content"
)
INSERT INTO "provider_policies" ("id", "providerId", "version", "title", "content")
SELECT gen_random_uuid()::text, "providerId", 2, "title", "content" FROM replaced;
