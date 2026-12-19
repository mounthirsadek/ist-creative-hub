import { execSync } from 'child_process';

/**
 * Applies pending migrations to the dedicated test database (non-destructive; fixtures are reset per test file).
 * CI starts from an empty database, so every run there also validates that the migrations apply cleanly from scratch.
 */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://ich:ich_dev@localhost:5432/ich_test?schema=public';
  if (!/test/.test(new URL(url).pathname)) throw new Error('Refusing to run tests against a database whose name does not contain "test"');
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe', cwd: __dirname + '/..' });
}
