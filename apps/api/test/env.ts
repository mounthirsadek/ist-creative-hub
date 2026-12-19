// Test environment: isolated database, in-process queue, local storage, mock providers only. No external calls.
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://ich:ich_dev@localhost:5432/ich_test?schema=public';
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379/9';
process.env.JWT_ACCESS_SECRET = 'test-only-secret-test-only-secret-test-only-secret';
process.env.ENCRYPTION_KEYS = '1:' + Buffer.alloc(32, 7).toString('base64');
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR = mkdtempSync(join(tmpdir(), 'ich-test-'));
process.env.STORAGE_SIGNING_SECRET = 'test-only-signing-secret-test-only-signing';
process.env.QUEUE_DRIVER = 'inline';
process.env.ALLOW_MOCK_PROVIDERS = 'true';
process.env.REQUIRE_MALWARE_SCAN = 'false';
process.env.WEB_ORIGIN = 'http://localhost:3000';
process.env.API_PUBLIC_URL = 'http://localhost:4000';
process.env.RATE_LIMIT_PER_MINUTE = '100000';
process.env.AUTH_RATE_LIMIT_PER_MINUTE = process.env.AUTH_RATE_LIMIT_PER_MINUTE ?? '100000';
process.env.MAX_FAILED_LOGINS = '5';
process.env.LOG_LEVEL = 'fatal';
process.env.SWAGGER_ENABLED = 'false';
process.env.OIDC_ENABLED = 'false';
delete process.env.CLAMAV_HOST;
delete process.env.SMTP_HOST;
