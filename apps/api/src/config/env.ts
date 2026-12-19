import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(14),
  /** Comma separated `version:base64(32 bytes)` list. The highest version encrypts; all versions decrypt. */
  ENCRYPTION_KEYS: z.string().min(1),
  COOKIE_SECURE: bool(false),
  COOKIE_DOMAIN: z.string().optional(),
  TRUST_PROXY: z.coerce.number().default(1),

  RATE_LIMIT_PER_MINUTE: z.coerce.number().default(300),
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().default(10),
  MAX_FAILED_LOGINS: z.coerce.number().default(5),
  LOCKOUT_MINUTES: z.coerce.number().default(15),

  OIDC_ENABLED: bool(false),
  OIDC_PROVIDER_NAME: z.string().default('Corporate SSO'),
  OIDC_ISSUER: z.string().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_SCOPES: z.string().default('openid profile email'),
  OIDC_ALLOWED_EMAIL_DOMAINS: z.string().default(''),

  STORAGE_DRIVER: z.enum(['s3', 'local']).default('s3'),
  STORAGE_LOCAL_DIR: z.string().default('./storage-data'),
  STORAGE_SIGNING_SECRET: z.string().min(32).optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_PUBLIC_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('creative-hub'),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool(true),
  SIGNED_URL_TTL_SECONDS: z.coerce.number().default(300),
  MAX_UPLOAD_MB: z.coerce.number().default(50),

  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().default(3310),
  REQUIRE_MALWARE_SCAN: bool(true),

  QUEUE_DRIVER: z.enum(['bullmq', 'inline']).default('bullmq'),
  RUN_WORKER_IN_API: bool(false),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().default('IST Creative Hub <creative-hub@localhost>'),

  ALLOW_MOCK_PROVIDERS: bool(false),
  MAGNIFIC_API_BASE_URL: z.string().url().default('https://api.magnific.com'),
  PROVIDER_HTTP_TIMEOUT_MS: z.coerce.number().default(30000),
  WEBHOOK_SECRET: z.string().optional(),

  SWAGGER_ENABLED: bool(true),
  METRICS_TOKEN: z.string().optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function loadEnv(): Env {
  if (cached) return cached;
  // Empty values (e.g. `FOO=` in an env file, or unset variables passed through docker compose) mean "not set".
  const source = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    const problems: string[] = [];
    if (!env.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true in production');
    if (env.STORAGE_DRIVER === 'local') problems.push('STORAGE_DRIVER=local is not allowed in production');
    if (/dev-only|change-me|replace-with/i.test(env.JWT_ACCESS_SECRET)) problems.push('JWT_ACCESS_SECRET looks like a placeholder');
    if (/replace-with/i.test(env.ENCRYPTION_KEYS)) problems.push('ENCRYPTION_KEYS looks like a placeholder');
    if (env.ALLOW_MOCK_PROVIDERS && process.env.ALLOW_MOCK_IN_PRODUCTION !== 'true') problems.push('ALLOW_MOCK_PROVIDERS must be false in production (set ALLOW_MOCK_IN_PRODUCTION=true only for a clearly labelled demo/staging system)');
    if (problems.length) throw new Error(`Unsafe production configuration:\n  - ${problems.join('\n  - ')}`);
  }
  cached = env;
  return env;
}

export function resetEnvCache() {
  cached = undefined;
}
