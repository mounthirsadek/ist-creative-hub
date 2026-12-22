import { INestApplication } from '@nestjs/common';
import { authenticator } from 'otplib';
import { Client, closeApp, createApp, Fixture, PASSWORD, prisma, raw, seedFixture, webHeaders } from './helpers';

describe('Authentication & sessions', () => {
  let app: INestApplication;
  let fx: Fixture;
  beforeAll(async () => {
    fx = await seedFixture();
    app = await createApp();
  });
  afterAll(() => closeApp(app));

  const login = (email: string, password: string) => raw(app).post('/api/v1/auth/login').set(webHeaders).send({ email, password });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const res = await raw(app).get('/api/v1/users');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body.error.requestId).toBeTruthy();
  });

  it('signs in, sets an httpOnly SameSite=Strict refresh cookie and never returns the refresh token in the body', async () => {
    const res = await login('designer@test.local', PASSWORD);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['accessToken', 'expiresIn']);
    const cookie = (res.get('Set-Cookie') ?? []).find((c) => c.startsWith('ich_rt='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('returns the same generic error for a wrong password and an unknown account', async () => {
    const a = await login('designer@test.local', 'wrong-password');
    const b = await login('nobody@test.local', 'wrong-password');
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
    expect(a.body.error.code).toBe(b.body.error.code);
  });

  it('exposes profile, roles and effective permissions on /auth/me without secrets', async () => {
    const c = await Client.login(app, 'designer@test.local');
    const me = await c.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.roles).toEqual(['graphic_designer']);
    expect(me.body.permissions).toContain('ai.generate_image');
    expect(me.body.permissions).not.toContain('employees.manage');
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|twoFactorSecret|recoveryCode/);
  });

  it('rotates refresh tokens and revokes the whole family when a used token is replayed', async () => {
    const c = await Client.login(app, 'designer2@test.local');
    const first = c.cookie;
    const r1 = await raw(app).post('/api/v1/auth/refresh').set(webHeaders).set('Cookie', first);
    expect(r1.status).toBe(200);
    const second = r1.get('Set-Cookie')!;
    expect(second[0]).not.toBe(first[0]);
    // Replay of the already-rotated token = theft signal.
    const replay = await raw(app).post('/api/v1/auth/refresh').set(webHeaders).set('Cookie', first);
    expect(replay.status).toBe(401);
    // The legitimate successor is revoked as well.
    const after = await raw(app).post('/api/v1/auth/refresh').set(webHeaders).set('Cookie', second);
    expect(after.status).toBe(401);
  });

  it('refuses cookie-authenticated calls without the CSRF header or from a foreign origin', async () => {
    const c = await Client.login(app, 'seller@test.local');
    const noHeader = await raw(app).post('/api/v1/auth/refresh').set('Cookie', c.cookie);
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('CSRF_CHECK_FAILED');
    const foreign = await raw(app).post('/api/v1/auth/refresh').set({ 'X-Requested-With': 'ich-web', Origin: 'https://evil.example' }).set('Cookie', c.cookie);
    expect(foreign.status).toBe(403);
  });

  it('logs out by revoking the refresh token', async () => {
    const c = await Client.login(app, 'seller@test.local');
    expect((await raw(app).post('/api/v1/auth/logout').set(webHeaders).set('Cookie', c.cookie)).status).toBe(204);
    expect((await raw(app).post('/api/v1/auth/refresh').set(webHeaders).set('Cookie', c.cookie)).status).toBe(401);
  });

  it('locks the account after repeated failures, even for the correct password', async () => {
    for (let i = 0; i < 5; i++) await login('auditor@test.local', 'bad');
    const res = await login('auditor@test.local', PASSWORD);
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
    await prisma.user.update({ where: { email: 'auditor@test.local' }, data: { lockedUntil: null, failedLoginCount: 0 } });
    expect((await login('auditor@test.local', PASSWORD)).status).toBe(200);
  });

  it('enforces the password policy and invalidates older access tokens on password change', async () => {
    const c = await Client.login(app, 'finance@test.local');
    const weak = await c.post('/auth/password/change', { currentPassword: PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);
    const wrong = await c.post('/auth/password/change', { currentPassword: 'nope', newPassword: 'Another-Passw0rd!x' });
    expect(wrong.status).toBe(400);
    const ok = await c.post('/auth/password/change', { currentPassword: PASSWORD, newPassword: 'Another-Passw0rd!x' });
    expect(ok.status).toBe(200);
    expect((await c.get('/auth/me')).status).toBe(401); // old token dead
    c.token = ok.body.accessToken;
    expect((await c.get('/auth/me')).status).toBe(200);
    expect((await login('finance@test.local', PASSWORD)).status).toBe(401);
  });

  it('supports TOTP two-factor authentication with single-use recovery codes', async () => {
    const c = await Client.login(app, 'manager@test.local');
    const setup = await c.post('/auth/2fa/setup');
    expect(setup.status).toBe(200);
    expect(setup.body.secret).toBeTruthy();
    expect((await c.post('/auth/2fa/enable', { code: '000000' })).status).toBe(400);
    const enabled = await c.post('/auth/2fa/enable', { code: authenticator.generate(setup.body.secret) });
    expect(enabled.status).toBe(200);
    const recovery: string[] = enabled.body.recoveryCodes;
    expect(recovery.length).toBeGreaterThanOrEqual(8);
    // Secret is encrypted at rest, recovery codes are stored hashed.
    const row = await prisma.user.findUniqueOrThrow({ where: { id: fx.users.manager.id } });
    expect(row.twoFactorSecretEnc).not.toContain(setup.body.secret);
    expect(row.recoveryCodeHashes.join()).not.toContain(recovery[0]);

    const step1 = await login('manager@test.local', PASSWORD);
    expect(step1.status).toBe(200);
    expect(step1.body.twoFactorRequired).toBe(true);
    expect(step1.body.accessToken).toBeUndefined();
    expect(step1.get('Set-Cookie') ?? []).toHaveLength(0);
    const bad = await raw(app).post('/api/v1/auth/2fa/verify').set(webHeaders).send({ challengeToken: step1.body.challengeToken, code: '123456' });
    expect(bad.status).toBe(401);
    const good = await raw(app).post('/api/v1/auth/2fa/verify').set(webHeaders).send({ challengeToken: step1.body.challengeToken, code: authenticator.generate(setup.body.secret) });
    expect(good.status).toBe(200);
    expect(good.body.accessToken).toBeTruthy();

    const step2 = await login('manager@test.local', PASSWORD);
    const viaRecovery = await raw(app).post('/api/v1/auth/2fa/verify').set(webHeaders).send({ challengeToken: step2.body.challengeToken, code: recovery[0] });
    expect(viaRecovery.status).toBe(200);
    const step3 = await login('manager@test.local', PASSWORD);
    const reuse = await raw(app).post('/api/v1/auth/2fa/verify').set(webHeaders).send({ challengeToken: step3.body.challengeToken, code: recovery[0] });
    expect(reuse.status).toBe(401);
    // A challenge token is not an access token.
    expect((await raw(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${step3.body.challengeToken}`)).status).toBe(401);
  });

  it('revokes access immediately when an employee is suspended, and restores it on reactivation', async () => {
    const admin = await Client.login(app, 'admin@test.local');
    const victim = await Client.login(app, 'beta.designer@test.local');
    expect((await victim.get('/auth/me')).status).toBe(200);
    const suspend = await admin.post(`/users/${fx.users.betaDesigner.id}/status`, { status: 'SUSPENDED', reason: 'Security review' });
    expect(suspend.status).toBeLessThan(300);
    expect((await victim.get('/auth/me')).status).toBe(401); // existing access token is dead at once
    expect((await raw(app).post('/api/v1/auth/refresh').set(webHeaders).set('Cookie', victim.cookie)).status).toBe(401);
    expect((await login('beta.designer@test.local', PASSWORD)).status).toBe(403);
    await admin.post(`/users/${fx.users.betaDesigner.id}/status`, { status: 'ACTIVE', reason: 'Review complete' });
    expect((await login('beta.designer@test.local', PASSWORD)).status).toBe(200);
  });

  it('rejects forged and tampered tokens', async () => {
    const c = await Client.login(app, 'seller@test.local');
    const [h, p] = c.token.split('.');
    expect((await raw(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${h}.${p}.AAAA`)).status).toBe(401);
    const none = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url');
    expect((await raw(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${none}.${p}.`)).status).toBe(401);
  });

  it('writes sign-in events to the audit log without recording passwords', async () => {
    const rows = await prisma.auditLog.findMany({ where: { action: { startsWith: 'auth.' } } });
    expect(rows.some((r) => r.action === 'auth.login' && r.result === 'SUCCESS')).toBe(true);
    expect(rows.some((r) => r.result === 'FAILURE')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
  });

  describe('browser extension sessions', () => {
    const post = (path: string, body: object) => raw(app).post(`/api/v1/auth/extension/${path}`).send(body);
    const get = (path: string, token: string) => raw(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);

    it('reach only the routes a download needs, even for an administrator', async () => {
      const res = await post('login', { email: 'admin@test.local', password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.headers['set-cookie']).toBeUndefined();
      const token = res.body.accessToken;
      expect((await get('/auth/me', token)).status).toBe(200);
      expect((await get('/providers', token)).status).toBe(200);
      expect((await get('/downloads', token)).status).toBe(200);
      for (const path of ['/users', '/audit-logs', '/companies', '/roles', '/credits/accounts', '/assets', '/resources/search?term=a'])
        expect([path, (await get(path, token)).status]).toEqual([path, 403]);
      expect((await raw(app).post('/api/v1/auth/password/change').set('Authorization', `Bearer ${token}`).send({ currentPassword: PASSWORD, newPassword: 'Another-Passw0rd!' })).status).toBe(403);
    });

    it('rotate, detect reuse, sign out, and cannot be exchanged for a web session', async () => {
      const first = (await post('login', { email: 'designer2@test.local', password: PASSWORD })).body;
      const asWeb = await raw(app).post('/api/v1/auth/refresh').set(webHeaders).set('Cookie', `ich_rt=${first.refreshToken}`);
      expect(asWeb.status).toBe(401);
      const second = await post('refresh', { refreshToken: first.refreshToken });
      expect(second.status).toBe(200);
      expect((await get('/users', second.body.accessToken)).status).toBe(403); // the limit survives rotation
      expect((await post('refresh', { refreshToken: first.refreshToken })).status).toBe(401);
      expect((await post('refresh', { refreshToken: second.body.refreshToken })).status).toBe(401); // whole family revoked
      const again = (await post('login', { email: 'designer2@test.local', password: PASSWORD })).body;
      expect((await post('logout', { refreshToken: again.refreshToken })).status).toBe(204);
      expect((await post('refresh', { refreshToken: again.refreshToken })).status).toBe(401);
    });

    it('do not accept a web refresh token', async () => {
      const web = await login('designer2@test.local', PASSWORD);
      const cookie = String(web.headers['set-cookie']).match(/ich_rt=([^;]+)/)![1];
      expect((await post('refresh', { refreshToken: decodeURIComponent(cookie) })).status).toBe(401);
    });
  });
});
