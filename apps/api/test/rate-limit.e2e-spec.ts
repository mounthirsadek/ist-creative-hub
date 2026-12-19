// A dedicated file so the low limit does not affect other suites (the environment is read when the app boots).
process.env.AUTH_RATE_LIMIT_PER_MINUTE = '5';
import { INestApplication } from '@nestjs/common';
import { resetEnvCache } from '../src/config/env';
import { closeApp, createApp, raw, seedFixture, webHeaders } from './helpers';

describe('Rate limiting', () => {
  let app: INestApplication;
  beforeAll(async () => {
    process.env.AUTH_RATE_LIMIT_PER_MINUTE = '5';
    resetEnvCache();
    await seedFixture();
    app = await createApp();
  });
  afterAll(async () => {
    await closeApp(app);
    process.env.AUTH_RATE_LIMIT_PER_MINUTE = '100000';
    resetEnvCache();
  });

  it('throttles repeated sign-in attempts with 429 and a Retry-After header', async () => {
    const statuses: number[] = [];
    let last: any;
    for (let i = 0; i < 8; i++) {
      last = await raw(app).post('/api/v1/auth/login').set(webHeaders).send({ email: `nobody${i}@test.local`, password: 'x' });
      statuses.push(last.status);
    }
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(5).every((s) => s === 429)).toBe(true);
    expect(last.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('does not throttle health checks', async () => {
    for (let i = 0; i < 20; i++) expect((await raw(app).get('/health/live')).status).toBe(200);
  });
});
