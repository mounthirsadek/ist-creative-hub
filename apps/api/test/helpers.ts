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

/** Two companies with their own staff, mock API connections, a manual Envato connection and a credit hierarchy. */
export async function seedFixture() {
  await resetDb();
  const { organization, companies, roles } = await bootstrapOrganization(prisma, { name: 'Test Org', companies: ['Alpha Co', 'Beta Co'] });
  const [alpha, beta] = companies;
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id, memoryCost: 8192, timeCost: 1, parallelism: 1 });
  const alphaDesign = await prisma.department.create({ data: { companyId: alpha.id, name: 'Design', code: 'DSN' } });
  const alphaSales = await prisma.department.create({ data: { companyId: alpha.id, name: 'Sales', code: 'SLS' } });
  const betaDesign = await prisma.department.create({ data: { companyId: beta.id, name: 'Design', code: 'DSN' } });
  let n = 0;
  const mk = (email: string, role: string, companyId: string, departmentId: string | null) =>
    prisma.user.create({ data: { organizationId: organization.id, companyId, departmentId, employeeId: `T-${++n}`, fullName: email.split('@')[0], email, passwordHash, roles: { create: { roleId: roles.get(role)! } } } });
  const users = {
    admin: await mk('admin@test.local', 'super_admin', alpha.id, null),
    finance: await mk('finance@test.local', 'finance_manager', alpha.id, null),
    auditor: await mk('auditor@test.local', 'auditor', alpha.id, null),
    alphaAdmin: await mk('alpha.admin@test.local', 'company_admin', alpha.id, null),
    manager: await mk('manager@test.local', 'department_manager', alpha.id, alphaDesign.id),
    designer: await mk('designer@test.local', 'graphic_designer', alpha.id, alphaDesign.id),
    designer2: await mk('designer2@test.local', 'graphic_designer', alpha.id, alphaDesign.id),
    seller: await mk('seller@test.local', 'employee', alpha.id, alphaSales.id),
    betaAdmin: await mk('beta.admin@test.local', 'company_admin', beta.id, null),
    betaDesigner: await mk('beta.designer@test.local', 'graphic_designer', beta.id, betaDesign.id),
  };
  const providers = new Map((await prisma.provider.findMany()).map((p) => [p.key, p]));
  const conn = (key: string, mode: 'MOCK' | 'MANUAL') =>
    prisma.providerConnection.create({ data: { organizationId: organization.id, providerId: providers.get(key)!.id, name: `${key} ${mode}`, mode, status: mode === 'MANUAL' ? 'MANUAL_WORKFLOW' : 'CONNECTED', enabled: true, wizardStep: 10, creditRules: key === 'freepik' ? { download: { default: 5 } } : {} } });
  const connections = { envato: await conn('envato_elements', 'MANUAL'), freepik: await conn('freepik', 'MOCK'), magnific: await conn('magnific', 'MOCK') };
  await prisma.providerAccess.createMany({ data: [...providers.values()].flatMap((p) => [alpha, beta].map((c) => ({ providerId: p.id, companyId: c.id }))) });
  // Policies are acknowledged up-front for most users; the policy test removes one acknowledgement explicitly.
  const policies = await prisma.providerPolicy.findMany();
  await prisma.policyAcknowledgement.createMany({ data: Object.values(users).flatMap((u) => policies.map((p) => ({ userId: u.id, policyId: p.id }))) });
  const account = async (ownerType: 'ORGANIZATION' | 'COMPANY' | 'DEPARTMENT' | 'USER', ownerId: string, balance: number) => prisma.creditAccount.create({ data: { organizationId: organization.id, ownerType, ownerId, balance } });
  const accounts = {
    org: await account('ORGANIZATION', organization.id, 100_000), alpha: await account('COMPANY', alpha.id, 50_000), alphaDesign: await account('DEPARTMENT', alphaDesign.id, 10_000),
    designer: await account('USER', users.designer.id, 1_000), beta: await account('COMPANY', beta.id, 5_000),
  };
  const alphaProject = await prisma.project.create({ data: { companyId: alpha.id, departmentId: alphaDesign.id, code: 'A-1', name: 'Alpha Campaign', members: { create: [{ userId: users.designer.id }, { userId: users.designer2.id }] } } });
  const betaProject = await prisma.project.create({ data: { companyId: beta.id, departmentId: betaDesign.id, code: 'B-1', name: 'Beta Campaign', members: { create: [{ userId: users.betaDesigner.id }] } } });
  return { organization, alpha, beta, departments: { alphaDesign, alphaSales, betaDesign }, users, roles, providers, connections, accounts, alphaProject, betaProject };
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
