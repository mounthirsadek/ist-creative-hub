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
  const { organization, companies, roles } = await bootstrapOrganization(prisma, { name: 'IST Group', companies: ['IST Group', 'IST Markets', 'IST Real Estate', 'IST Securities'] });
  if (await prisma.systemSetting.findUnique({ where: { organizationId_key: { organizationId: organization.id, key: 'demo.seeded' } } })) {
    console.info('Demonstration data already present — nothing changed.');
    return;
  }
  const password = process.env.SEED_PASSWORD ?? `Demo-${randomBytes(9).toString('base64url')}-9a!`;
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const [group, markets, realEstate, securities] = companies;

  const dept = async (companyId: string, name: string, code: string) => prisma.department.upsert({ where: { companyId_name: { companyId, name } }, update: {}, create: { companyId, name, code } });
  const d = {
    groupIt: await dept(group.id, 'Information Technology', 'IT'), groupFin: await dept(group.id, 'Finance', 'FIN'),
    mktMarketing: await dept(markets.id, 'Marketing', 'MKT'), mktDesign: await dept(markets.id, 'Creative Studio', 'CRS'),
    reMarketing: await dept(realEstate.id, 'Marketing', 'MKT'), secMarketing: await dept(securities.id, 'Marketing', 'MKT'),
  };

  let n = 0;
  const user = async (email: string, fullName: string, jobTitle: string, companyId: string, departmentId: string | null, role: string, managerId?: string) => {
    const u = await prisma.user.upsert({
      where: { email }, update: {},
      create: { organizationId: organization.id, companyId, departmentId, employeeId: `DEMO-${String(++n).padStart(3, '0')}`, fullName, email, jobTitle, passwordHash, managerId, roles: { create: { roleId: roles.get(role)! } } },
    });
    return u;
  };
  const admin = await user('admin@demo.ist.local', 'Demo Super Admin', 'Super Administrator', group.id, d.groupIt.id, 'super_admin');
  await user('finance@demo.ist.local', 'Demo Finance Manager', 'Finance Manager', group.id, d.groupFin.id, 'finance_manager');
  await user('it@demo.ist.local', 'Demo IT Admin', 'IT Administrator', group.id, d.groupIt.id, 'it_admin');
  await user('auditor@demo.ist.local', 'Demo Auditor', 'Internal Auditor', group.id, d.groupFin.id, 'auditor');
  await user('markets.admin@demo.ist.local', 'Demo Markets Admin', 'Company Administrator', markets.id, d.mktMarketing.id, 'company_admin');
  const manager = await user('manager@demo.ist.local', 'Demo Studio Manager', 'Creative Studio Manager', markets.id, d.mktDesign.id, 'department_manager');
  const designer = await user('designer@demo.ist.local', 'Demo Designer', 'Senior Graphic Designer', markets.id, d.mktDesign.id, 'graphic_designer', manager.id);
  const editor = await user('video@demo.ist.local', 'Demo Video Editor', 'Video Editor', markets.id, d.mktDesign.id, 'video_editor', manager.id);
  await user('marketer@demo.ist.local', 'Demo Marketer', 'Marketing Specialist', markets.id, d.mktMarketing.id, 'marketing_specialist');
  await user('employee@demo.ist.local', 'Demo Employee', 'Coordinator', markets.id, d.mktMarketing.id, 'employee');
  await user('re.admin@demo.ist.local', 'Demo Real Estate Admin', 'Company Administrator', realEstate.id, d.reMarketing.id, 'company_admin');
  const reDesigner = await user('re.designer@demo.ist.local', 'Demo RE Designer', 'Graphic Designer', realEstate.id, d.reMarketing.id, 'graphic_designer');
  await user('sec.designer@demo.ist.local', 'Demo Securities Designer', 'Graphic Designer', securities.id, d.secMarketing.id, 'graphic_designer');
  await prisma.department.update({ where: { id: d.mktDesign.id }, data: { managerId: manager.id } });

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

  // Access grants: providers are opt-in per company / department / employee. Securities gets none, to demonstrate the gate.
  await prisma.providerAccess.createMany({ data: [...providers.values()].flatMap((p) => [group, markets, realEstate].map((c) => ({ providerId: p.id, companyId: c.id }))) });

  // Subscriptions (demonstration figures).
  const sub = async (key: string, companyId: string, name: string, type: string, billingPeriod: 'MONTHLY' | 'ANNUAL', price: number, expires: number, seats: number, extra: object = {}) =>
    prisma.subscription.create({
      data: { providerId: providers.get(key)!.id, companyId, name: `[DEMO] ${name}`, type, accountOwner: 'creative-licences@demo.ist.local', billingPeriod, purchasePrice: price, renewalPrice: price, currency: 'USD', startDate: days(expires - (billingPeriod === 'ANNUAL' ? 365 : 30)), expirationDate: days(expires), renewalDate: days(expires), seatsTotal: seats, notes: 'Demonstration record created by the seed script.', ...extra },
    });
  const envatoSub = await sub('envato_elements', markets.id, 'Envato Elements Teams', 'Teams', 'ANNUAL', 1908, 21, 5, { licensingRestrictions: 'Each seat is personal to one named employee. Licence each end use per project.', usageLimits: 'Fair use; one licence per end use.' });
  const freepikSub = await sub('freepik', markets.id, 'Freepik Premium+ & API', 'Premium+ / API pay-as-you-go', 'ANNUAL', 2940, 160, 10, { apiAvailable: true, creditsAvailable: 5000, usageLimits: 'Premium stock downloads through the API are capped per day by the provider.' });
  await sub('magnific', markets.id, 'Magnific API credits', 'API prepaid', 'MONTHLY', 500, 6, 1, { apiAvailable: true, creditsAvailable: 20000 });
  await sub('envato_elements', realEstate.id, 'Envato Elements Individual', 'Individual', 'MONTHLY', 39, 12, 1);
  await prisma.subscriptionSeat.createMany({ data: [{ subscriptionId: envatoSub.id, userId: designer.id, assignedById: admin.id }, { subscriptionId: envatoSub.id, userId: editor.id, assignedById: admin.id }, { subscriptionId: freepikSub.id, userId: designer.id, assignedById: admin.id }] });

  // Projects.
  const project = async (companyId: string, departmentId: string, code: string, name: string, members: string[]) =>
    prisma.project.create({ data: { companyId, departmentId, code, name: `[DEMO] ${name}`, status: 'ACTIVE', startDate: days(-30), endDate: days(60), createdById: admin.id, members: { create: members.map((userId) => ({ userId })) } } });
  await project(markets.id, d.mktDesign.id, 'MKT-2026-001', 'Q1 Brand Campaign', [designer.id, editor.id, manager.id]);
  await project(markets.id, d.mktMarketing.id, 'MKT-2026-002', 'Trading App Launch', [designer.id]);
  await project(realEstate.id, d.reMarketing.id, 'RE-2026-001', 'Marina Residences Brochure', [reDesigner.id]);

  // Credit hierarchy: organization → company → department → employee. Opening allocations are ledger entries, not bare balances.
  const account = async (ownerType: 'ORGANIZATION' | 'COMPANY' | 'DEPARTMENT' | 'USER', ownerId: string, credits: number, extra: object = {}) => {
    const a = await prisma.creditAccount.create({ data: { organizationId: organization.id, ownerType, ownerId, balance: credits, monthlyAllocation: ownerType === 'USER' ? credits : 0, ...extra } });
    await prisma.creditTransaction.create({ data: { accountId: a.id, type: 'ALLOCATION', amount: credits, balanceAfter: credits, reservedAfter: 0, description: '[DEMO] Opening allocation', actorId: admin.id } });
  };
  await account('ORGANIZATION', organization.id, 20000);
  await account('COMPANY', markets.id, 10000, { lowBalanceThreshold: 1000 });
  await account('COMPANY', realEstate.id, 3000);
  await account('DEPARTMENT', d.mktDesign.id, 5000, { lowBalanceThreshold: 500 });
  await account('USER', designer.id, 800, { dailyLimit: 200, lowBalanceThreshold: 100 });
  await account('USER', editor.id, 1200, { dailyLimit: 400 });
  await account('USER', reDesigner.id, 500);

  // Approval rules: expensive generations (which includes AI video) and every manual Envato request need a manager decision.
  await prisma.approvalRule.createMany({
    data: [
      { organizationId: organization.id, name: 'High-cost AI generations', type: 'GENERATION', priority: 10, minCreditCost: 100, approverRoleKey: 'department_manager' },
      { organizationId: organization.id, name: 'Envato Elements download requests', type: 'DOWNLOAD', priority: 10, providerKey: 'envato_elements', approverRoleKey: 'department_manager' },
      { organizationId: organization.id, name: 'Credit requests', type: 'CREDIT_ALLOCATION', priority: 10, approverRoleKey: 'finance_manager' },
      { organizationId: organization.id, name: 'Subscription purchases', type: 'SUBSCRIPTION_PURCHASE', priority: 10, approverRoleKey: 'finance_manager' },
    ],
  });

  await prisma.systemSetting.create({ data: { organizationId: organization.id, key: 'demo.seeded', value: { at: new Date().toISOString(), note: 'This environment contains demonstration data.' } } });
  await prisma.auditLog.create({ data: { organizationId: organization.id, actorEmail: 'seed', action: 'demo.seeded', targetType: 'Organization', targetId: organization.id } });

  console.info('Demonstration data created. Accounts (all share one password):');
  console.info('  admin@demo.ist.local, finance@demo.ist.local, it@demo.ist.local, auditor@demo.ist.local, markets.admin@demo.ist.local,');
  console.info('  manager@demo.ist.local, designer@demo.ist.local, video@demo.ist.local, marketer@demo.ist.local, employee@demo.ist.local,');
  console.info('  re.admin@demo.ist.local, re.designer@demo.ist.local, sec.designer@demo.ist.local');
  console.info(process.env.SEED_PASSWORD ? '  Password: (value of SEED_PASSWORD)' : `  Generated password (shown once): ${password}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
