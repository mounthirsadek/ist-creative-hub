import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { bootstrapOrganization } from '../src/cli/bootstrap-data';
import { QueueService } from '../src/queue/queue.service';

export const PASSWORD = 'Test-Passw0rd!-fixture';
export const prisma = new PrismaClient();

export async function resetDb() {
  const tables = (await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`).map((t) => `"${t.tablename}"`);
  // The append-only triggers are part of what we test; only the fixture reset is allowed to bypass them.
  await prisma.$executeRawUnsafe('ALTER TABLE "audit_logs" DISABLE TRIGGER USER');
  await prisma.$executeRawUnsafe('ALTER TABLE "credit_transactions" DISABLE TRIGGER USER');
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
  await prisma.$executeRawUnsafe('ALTER TABLE "audit_logs" ENABLE TRIGGER USER');
  await prisma.$executeRawUnsafe('ALTER TABLE "credit_transactions" ENABLE TRIGGER USER');
}

export type Fixture = Awaited<ReturnType<typeof seedFixture>>;

const CREATIVE = ['subscriptions.view', 'resources.search', 'downloads.request', 'downloads.execute', 'assets.view', 'licenses.view', 'providers.envato_elements.access', 'providers.freepik.access', 'providers.magnific.access'];
export const ACCESS = {
  finance: ['subscriptions.view', 'subscriptions.view_costs', 'credits.manage', 'credits.view', 'approvals.decide', 'reports.view', 'reports.export', 'reports.financial', 'employees.view', 'licenses.view', 'dashboard.admin', 'downloads.view_all', 'ai.view_all'],
  auditor: ['subscriptions.view', 'subscriptions.view_costs', 'credits.view', 'reports.view', 'reports.export', 'reports.financial', 'licenses.view', 'assets.view', 'employees.view', 'audit.view', 'downloads.view_all', 'ai.view_all', 'dashboard.admin'],
  /** Manages ordinary accounts, but not credits, settings or administrators. */
  hr: [...CREATIVE, 'employees.view', 'employees.manage'],
  manager: [...CREATIVE, 'approvals.decide', 'downloads.view_all', 'ai.view_all', 'ai.generate_image', 'ai.upscale', 'credits.view', 'reports.view', 'reports.export', 'employees.view', 'assets.manage', 'licenses.manage'],
  designer: [...CREATIVE, 'ai.generate_image', 'ai.upscale', 'assets.manage'],
  /** May search and ask for downloads; every download needs a decision. */
  requester: ['subscriptions.view', 'resources.search', 'downloads.request', 'assets.view', 'providers.envato_elements.access', 'providers.freepik.access'],
};

/** One administrator, staff with different access, mock API connections, a manual Envato connection and credits per person. */
export async function seedFixture() {
  await resetDb();
  const { organization, company } = await bootstrapOrganization(prisma, { name: 'Test Org' });
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id, memoryCost: 8192, timeCost: 1, parallelism: 1 });
  let n = 0;
  const mk = (email: string, permissions: string[] | 'admin') =>
    prisma.user.create({ data: { organizationId: organization.id, companyId: company.id, employeeId: `T-${++n}`, fullName: email.split('@')[0], email, passwordHash, isAdmin: permissions === 'admin', permissions: permissions === 'admin' ? [] : permissions } });
  const users = {
    admin: await mk('admin@test.local', 'admin'),
    finance: await mk('finance@test.local', ACCESS.finance),
    auditor: await mk('auditor@test.local', ACCESS.auditor),
    hr: await mk('hr@test.local', ACCESS.hr),
    manager: await mk('manager@test.local', ACCESS.manager),
    designer: await mk('designer@test.local', ACCESS.designer),
    designer2: await mk('designer2@test.local', ACCESS.designer),
    seller: await mk('seller@test.local', ACCESS.requester),
  };
  const providers = new Map((await prisma.provider.findMany()).map((p) => [p.key, p]));
  const conn = (key: string, mode: 'MOCK' | 'MANUAL') =>
    prisma.providerConnection.create({ data: { organizationId: organization.id, providerId: providers.get(key)!.id, name: `${key} ${mode}`, mode, status: mode === 'MANUAL' ? 'MANUAL_WORKFLOW' : 'CONNECTED', enabled: true, wizardStep: 10, creditRules: key === 'freepik' ? { download: { default: 5 } } : {} } });
  const connections = { envato: await conn('envato_elements', 'MANUAL'), freepik: await conn('freepik', 'MOCK'), magnific: await conn('magnific', 'MOCK') };
  // Policies are acknowledged up-front for most users; the policy test removes one acknowledgement explicitly.
  const policies = await prisma.providerPolicy.findMany();
  await prisma.policyAcknowledgement.createMany({ data: Object.values(users).flatMap((u) => policies.map((p) => ({ userId: u.id, policyId: p.id }))) });
  const account = (ownerId: string, balance: number) => prisma.creditAccount.create({ data: { organizationId: organization.id, ownerType: 'USER', ownerId, balance } });
  const accounts = { designer: await account(users.designer.id, 1_000), designer2: await account(users.designer2.id, 1_000), manager: await account(users.manager.id, 500), seller: await account(users.seller.id, 100) };
  return { organization, company, users, providers, connections, accounts };
}

export async function createApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ bodyParser: false });
  configureApp(app);
  await app.init();
  return app;
}

export async function closeApp(app: INestApplication) {
  await app.get(QueueService).drain().catch(() => undefined);
  await app.close();
  await prisma.$disconnect();
}

const WEB = { 'X-Requested-With': 'ich-web', Origin: 'http://localhost:3000' };

export class Client {
  token = '';
  cookie: string[] = [];
  constructor(private readonly app: INestApplication) {}

  static async login(app: INestApplication, email: string, password = PASSWORD) {
    const c = new Client(app);
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').set(WEB).send({ email, password });
    if (res.status !== 200 || !res.body.accessToken) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    c.token = res.body.accessToken;
    c.cookie = res.get('Set-Cookie') ?? [];
    return c;
  }

  private req(method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, headers: Record<string, string> = {}) {
    const r = request(this.app.getHttpServer())[method](`/api/v1${url}`).set(WEB).set(headers);
    return this.token ? r.set('Authorization', `Bearer ${this.token}`) : r;
  }
  get(url: string) { return this.req('get', url); }
  post(url: string, body?: object, headers?: Record<string, string>) { return this.req('post', url, headers).send(body ?? {}); }
  put(url: string, body?: object) { return this.req('put', url).send(body ?? {}); }
  patch(url: string, body?: object) { return this.req('patch', url).send(body ?? {}); }
  delete(url: string) { return this.req('delete', url); }
}

export const raw = (app: INestApplication) => request(app.getHttpServer());
export const webHeaders = WEB;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 15_000, stepMs = 200): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('waitFor timed out');
    await sleep(stepMs);
  }
}
