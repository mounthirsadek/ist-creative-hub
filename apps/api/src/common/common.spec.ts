import { Prisma } from '@prisma/client';
import { redact } from './audit.service';
import { CryptoService } from './crypto.service';
import { ALL_PERMISSION_KEYS, DEFAULT_ROLES, PERMISSIONS } from './permissions';
import { resetEnvCache } from '../config/env';
import { detectFileType } from '../storage/storage.service';
import { ApprovalsService } from '../approvals/approvals.service';

describe('CryptoService (AES-256-GCM envelope)', () => {
  const k1 = Buffer.alloc(32, 1).toString('base64');
  const k2 = Buffer.alloc(32, 2).toString('base64');
  const withKeys = (keys: string) => { process.env.ENCRYPTION_KEYS = keys; resetEnvCache(); return new CryptoService(); };
  const original = process.env.ENCRYPTION_KEYS;
  afterAll(() => { process.env.ENCRYPTION_KEYS = original; resetEnvCache(); });

  it('round-trips, uses a fresh IV each time and authenticates the ciphertext', () => {
    const c = withKeys(`1:${k1}`);
    const a = c.encrypt('api-key-123');
    const b = c.encrypt('api-key-123');
    expect(a).not.toBe(b);
    expect(a).not.toContain('api-key-123');
    expect(c.decrypt(a)).toBe('api-key-123');
    const parts = a.split('.');
    parts[parts.length - 1] = Buffer.from('tampered-data').toString('base64');
    expect(() => c.decrypt(parts.join('.'))).toThrow();
  });

  it('supports key rotation: new writes use the newest key, old values stay readable', () => {
    const old = withKeys(`1:${k1}`).encrypt('secret');
    const rotated = withKeys(`1:${k1},2:${k2}`);
    expect(rotated.currentKeyVersion).toBe(2);
    expect(rotated.decrypt(old)).toBe('secret');
    const fresh = rotated.encrypt('secret');
    expect(() => withKeys(`1:${k1}`).decrypt(fresh)).toThrow(); // old key alone cannot read new data
  });
});

describe('audit redaction', () => {
  it('removes secrets at any depth and keeps ordinary fields', () => {
    const out = redact({ name: 'Freepik', apiKey: 'k', nested: { password: 'p', token: 't', list: [{ clientSecret: 's', ok: 1 }] }, authorization: 'Bearer x' }) as any;
    expect(out.name).toBe('Freepik');
    expect(out.apiKey).toBe('[REDACTED]');
    expect(out.nested.password).toBe('[REDACTED]');
    expect(out.nested.token).toBe('[REDACTED]');
    expect(out.nested.list[0]).toEqual({ clientSecret: '[REDACTED]', ok: 1 });
    expect(out.authorization).toBe('[REDACTED]');
  });
  it('produces plain JSON for value objects (Decimal, Date, bigint) so audit rows can always be stored', () => {
    const out = redact({ price: new Prisma.Decimal('1200.50'), at: new Date('2026-01-01T00:00:00Z'), size: 10n, fn: () => 1 }) as any;
    expect(out).toEqual({ price: '1200.5', at: '2026-01-01T00:00:00.000Z', size: '10', fn: undefined });
    expect(() => JSON.stringify(out)).not.toThrow();
  });
});

describe('permission catalogue', () => {
  it('has unique keys and every default role only references catalogued permissions', () => {
    expect(new Set(ALL_PERMISSION_KEYS).size).toBe(PERMISSIONS.length);
    for (const r of DEFAULT_ROLES) for (const p of r.permissions) expect(ALL_PERMISSION_KEYS).toContain(p);
  });
  it('ships the eleven predefined roles with least privilege for ordinary employees', () => {
    expect(DEFAULT_ROLES.map((r) => r.key).sort()).toEqual(['auditor', 'company_admin', 'department_manager', 'employee', 'finance_manager', 'graphic_designer', 'it_admin', 'marketing_specialist', 'super_admin', 'video_editor', 'web_developer']);
    const employee = DEFAULT_ROLES.find((r) => r.key === 'employee')!;
    expect(employee.scope).toBe('SELF');
    expect(employee.permissions).not.toContain('downloads.execute');
    expect(employee.permissions.some((p) => p.startsWith('ai.'))).toBe(false);
    const auditor = DEFAULT_ROLES.find((r) => r.key === 'auditor')!;
    expect(auditor.permissions.every((p) => /view|export|financial|dashboard/.test(p))).toBe(true);
    const company = DEFAULT_ROLES.find((r) => r.key === 'company_admin')!;
    expect(company.permissions).not.toContain('roles.manage');
    expect(company.permissions).not.toContain('settings.manage');
  });
});

describe('upload content validation (magic bytes)', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  it('accepts a real PNG and rejects a renamed executable or mismatched extension', () => {
    expect(detectFileType(png, 'logo.png')).toEqual({ mime: 'image/png' });
    expect(detectFileType(Buffer.from('MZ\x90\x00executable'), 'logo.png')).toBeNull();
    expect(detectFileType(png, 'logo.exe')).toBeNull();
    expect(detectFileType(png, 'logo.pdf')).toBeNull();
    expect(detectFileType(Buffer.from('<html><script>alert(1)</script></html>'), 'page.html')).toBeNull();
  });
  it('accepts inert SVG but rejects SVG with active content', () => {
    expect(detectFileType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'), 'a.svg')).toEqual({ mime: 'image/svg+xml' });
    expect(detectFileType(Buffer.from('<svg><script>alert(1)</script></svg>'), 'a.svg')).toBeNull();
    expect(detectFileType(Buffer.from('<svg onload="x()"></svg>'), 'a.svg')).toBeNull();
    expect(detectFileType(Buffer.from('<svg><a href="javascript:x"/></svg>'), 'a.svg')).toBeNull();
  });
});

describe('approval rule matching', () => {
  const rule = (over: object) => ({ companyId: null, departmentId: null, userId: null, providerKey: null, subscriptionId: null, resourceType: null, projectId: null, minCreditCost: null, minMonthlyCredits: null, ...over }) as any;
  const ctx = { organizationId: 'o', companyId: 'c1', departmentId: 'd1', userId: 'u1', providerKey: 'magnific', resourceType: 'TEXT_TO_IMAGE', creditCost: 50, monthlyCredits: 900 };
  it('treats null as a wildcard and requires every specified condition', () => {
    expect(ApprovalsService.matches(rule({}), ctx)).toBe(true);
    expect(ApprovalsService.matches(rule({ companyId: 'c1', providerKey: 'magnific' }), ctx)).toBe(true);
    expect(ApprovalsService.matches(rule({ companyId: 'c2' }), ctx)).toBe(false);
    expect(ApprovalsService.matches(rule({ minCreditCost: 50 }), ctx)).toBe(true);
    expect(ApprovalsService.matches(rule({ minCreditCost: 51 }), ctx)).toBe(false);
    expect(ApprovalsService.matches(rule({ minMonthlyCredits: 1000 }), ctx)).toBe(false);
    expect(ApprovalsService.matches(rule({ projectId: 'p1' }), ctx)).toBe(false);
  });
});
