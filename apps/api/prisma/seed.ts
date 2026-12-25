/**
 * Development / demonstration seed. NEVER run against production: it creates demonstration accounts and
 * demonstration records, all of which are flagged (setting `demo.seeded`, names prefixed "[DEMO]", MOCK connections).
 * Production installs use `pnpm --filter @ich/api admin:create` instead.
 *
 * Passwords are never hardcoded: set SEED_PASSWORD, or a random one is generated and printed once.
 */
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { bootstrapOrganization } from '../src/cli/bootstrap-data';

const prisma = new PrismaClient();
const days = (n: number) => new Date(Date.now() + n * 86_400_000);

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') throw new Error('Refusing to seed demonstration data in production.');
  const { organization, company } = await bootstrapOrganization(prisma, { name: 'IST Group' });
  if (await prisma.systemSetting.findUnique({ where: { organizationId_key: { organizationId: organization.id, key: 'demo.seeded' } } })) {
    console.info('Demonstration data already present — nothing changed.');
    return;
  }
  const password = process.env.SEED_PASSWORD ?? `Demo-${randomBytes(9).toString('base64url')}-9a!`;
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });

  const STOCK = ['resources.search', 'downloads.request', 'providers.freepik.access', 'subscriptions.view'];
  const CREATIVE = [...STOCK, 'downloads.execute', 'providers.envato_elements.access', 'assets.view', 'assets.manage', 'licenses.view', 'ai.generate_image', 'providers.magnific.access'];
  let n = 0;
  /** Everything about a person sits on the account: access and credits. Opening balances are ledger entries, not bare numbers. */
  const user = async (email: string, fullName: string, jobTitle: string, permissions: string[] | 'admin', credits = 0, monthly = 0) => {
    const isAdmin = permissions === 'admin';
    const u = await prisma.user.create({ data: { organizationId: organization.id, companyId: company.id, employeeId: `DEMO-${String(++n).padStart(3, '0')}`, fullName, email, jobTitle, passwordHash, isAdmin, permissions: isAdmin ? [] : permissions } });
    if (credits) {
      const a = await prisma.creditAccount.create({ data: { organizationId: organization.id, ownerType: 'USER', ownerId: u.id, balance: credits, monthlyAllocation: monthly, lowBalanceThreshold: Math.floor(credits / 10) } });
      await prisma.creditTransaction.create({ data: { accountId: a.id, type: 'ALLOCATION', amount: credits, balanceAfter: credits, reservedAfter: 0, description: '[DEMO] Opening balance', actorId: u.id, referenceType: 'MonthlyCycle', referenceId: new Date().toISOString().slice(0, 7) } });
    }
    return u;
  };
  const admin = await user('admin@demo.ist.local', 'Demo Administrator', 'Administrator', 'admin', 5000);
  await user('finance@demo.ist.local', 'Demo Finance', 'Finance', ['subscriptions.view', 'subscriptions.view_costs', 'credits.manage', 'credits.view', 'approvals.decide', 'reports.view', 'reports.export', 'reports.financial', 'employees.view', 'licenses.view', 'dashboard.admin', 'downloads.view_all', 'ai.view_all']);
  await user('it@demo.ist.local', 'Demo IT', 'IT', ['integrations.manage', 'employees.view', 'employees.manage', 'audit.view', 'settings.manage', 'system.health', 'subscriptions.view', 'subscriptions.manage', 'dashboard.admin', 'reports.view']);
  await user('auditor@demo.ist.local', 'Demo Auditor', 'Internal Auditor', ['subscriptions.view', 'subscriptions.view_costs', 'credits.view', 'reports.view', 'reports.export', 'reports.financial', 'licenses.view', 'assets.view', 'employees.view', 'audit.view', 'downloads.view_all', 'ai.view_all', 'dashboard.admin']);
  await user('manager@demo.ist.local', 'Demo Studio Manager', 'Creative Studio Manager', [...CREATIVE, 'ai.upscale', 'approvals.decide', 'downloads.view_all', 'ai.view_all', 'credits.view', 'reports.view', 'reports.export', 'employees.view', 'licenses.manage'], 1000);
  const designer = await user('designer@demo.ist.local', 'Demo Designer', 'Senior Graphic Designer', [...CREATIVE, 'ai.upscale'], 800, 800);
  const editor = await user('video@demo.ist.local', 'Demo Video Editor', 'Video Editor', [...CREATIVE, 'ai.upscale', 'ai.generate_video'], 1200, 1200);
  await user('marketer@demo.ist.local', 'Demo Marketer', 'Marketing Specialist', CREATIVE, 300);
  await user('employee@demo.ist.local', 'Demo Employee', 'Coordinator', [...STOCK, 'providers.envato_elements.access', 'assets.view'], 50);

  // Providers: MOCK connections for the API providers (clearly labelled) and the real manual workflow for Envato Elements.
  const providers = new Map((await prisma.provider.findMany()).map((p) => [p.key, p]));
  const allowMock = process.env.ALLOW_MOCK_PROVIDERS !== 'false';
  const conn = async (key: string, mode: 'MOCK' | 'MANUAL', extra: object = {}) =>
    prisma.providerConnection.create({
      data: {
        organizationId: organization.id, providerId: providers.get(key)!.id, name: mode === 'MOCK' ? `[DEMO] ${providers.get(key)!.name} (mock)` : `${providers.get(key)!.name} — manual workflow`, mode,
        status: mode === 'MANUAL' ? 'MANUAL_WORKFLOW' : 'CONNECTED', enabled: true, wizardStep: 10, lastVerifiedAt: new Date(), createdById: admin.id, accountType: mode === 'MOCK' ? 'Demonstration' : 'Teams subscription', ...extra,
      },
    });
  await conn('envato_elements', 'MANUAL');
  if (allowMock) {
    await conn('freepik', 'MOCK', { creditRules: { download: { default: 1 } }, manualBalance: 5000, manualBalanceAt: new Date() });
    await conn('magnific', 'MOCK', { manualBalance: 20000, manualBalanceAt: new Date() });
  }

  // Subscriptions (demonstration figures).
  const sub = async (key: string, name: string, type: string, billingPeriod: 'MONTHLY' | 'ANNUAL', price: number, expires: number, seats: number, extra: object = {}) =>
    prisma.subscription.create({
      data: { providerId: providers.get(key)!.id, companyId: company.id, name: `[DEMO] ${name}`, type, accountOwner: 'creative-licences@demo.ist.local', billingPeriod, purchasePrice: price, renewalPrice: price, currency: 'USD', startDate: days(expires - (billingPeriod === 'ANNUAL' ? 365 : 30)), expirationDate: days(expires), renewalDate: days(expires), seatsTotal: seats, notes: 'Demonstration record created by the seed script.', ...extra },
    });
  const envatoSub = await sub('envato_elements', 'Envato Elements Teams', 'Teams', 'ANNUAL', 1908, 21, 5, { licensingRestrictions: 'Each seat is personal to one named employee. Licence each end use.', usageLimits: 'Fair use; one licence per end use.' });
  const freepikSub = await sub('freepik', 'Freepik Premium+ & API', 'Premium+ / API pay-as-you-go', 'ANNUAL', 2940, 160, 10, { apiAvailable: true, creditsAvailable: 5000, usageLimits: 'Premium stock downloads through the API are capped per day by the provider.' });
  await sub('magnific', 'Magnific API credits', 'API prepaid', 'MONTHLY', 500, 6, 1, { apiAvailable: true, creditsAvailable: 20000 });
  await prisma.subscriptionSeat.createMany({ data: [{ subscriptionId: envatoSub.id, userId: designer.id, assignedById: admin.id }, { subscriptionId: envatoSub.id, userId: editor.id, assignedById: admin.id }, { subscriptionId: freepikSub.id, userId: designer.id, assignedById: admin.id }] });

  // Approval rules: expensive generations (which includes AI video) and every manual Envato request need a manager decision.
  await prisma.approvalRule.createMany({
    data: [
      { organizationId: organization.id, name: 'High-cost AI generations', type: 'GENERATION', priority: 10, minCreditCost: 100 },
      { organizationId: organization.id, name: 'Envato Elements download requests', type: 'DOWNLOAD', priority: 10, providerKey: 'envato_elements' },
      { organizationId: organization.id, name: 'Credit requests', type: 'CREDIT_ALLOCATION', priority: 10 },
      { organizationId: organization.id, name: 'Subscription purchases', type: 'SUBSCRIPTION_PURCHASE', priority: 10 },
    ],
  });

  await prisma.systemSetting.create({ data: { organizationId: organization.id, key: 'demo.seeded', value: { at: new Date().toISOString(), note: 'This environment contains demonstration data.' } } });
  await prisma.auditLog.create({ data: { organizationId: organization.id, actorEmail: 'seed', action: 'demo.seeded', targetType: 'Organization', targetId: organization.id } });

  console.info('Demonstration data created. Accounts (all share one password):');
  console.info('  admin@demo.ist.local, finance@demo.ist.local, it@demo.ist.local, auditor@demo.ist.local, manager@demo.ist.local,');
  console.info('  designer@demo.ist.local, video@demo.ist.local, marketer@demo.ist.local, employee@demo.ist.local');
  console.info(process.env.SEED_PASSWORD ? '  Password: (value of SEED_PASSWORD)' : `  Generated password (shown once): ${password}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
