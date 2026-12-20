import { existsSync } from 'node:fs';
import { z } from 'zod';

// Load backend/.env when present. Real deployments set variables in the environment instead.
if (process.env.NODE_ENV !== 'test' && existsSync('.env')) {
  process.loadEnvFile('.env');
}

const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

// An empty value in .env counts as not set.
function optionalText() {
  return z.string().optional().transform((value) => value || undefined);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  // Use TLS to the database in any hosted environment.
  DB_SSL: booleanFlag.default(false),
  // MySQL 8's default password plugin needs either TLS or this flag. Only for a local Docker database.
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: booleanFlag.default(false),

  // Where uploaded photos are saved (back this folder up with the database).
  UPLOADS_DIR: z.string().default('uploads'),

  // Comma-separated list of allowed browser origins, e.g. the owner dashboard URL.
  CORS_ORIGINS: z.string().default('')
    .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean)),
  // Number of reverse proxies in front of the API, so rate limits see the real client IP.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  // Stricter limit for /auth routes (register, verify, login), per IP per window.
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  // Signs access tokens (HS256). Generate with: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

  // 'log' writes emails to the server log instead of sending them. A real provider comes later.
  EMAIL_TRANSPORT: z.enum(['log', 'smtp']).default('log'),
  // Needed when EMAIL_TRANSPORT=smtp. Port 465 uses SMTP_SECURE=true; port 587 uses false (the connection upgrades itself).
  SMTP_HOST: optionalText(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: booleanFlag.default(false),
  SMTP_USER: optionalText(),
  SMTP_PASSWORD: optionalText(),
  EMAIL_FROM: z.string().default('Top G Fog and Brew <no-reply@localhost>'),

  // Xendit. Use the TEST keys while developing. Leave empty to switch online payments off (cash still works).
  XENDIT_SECRET_KEY: optionalText(),
  // The webhook verification token shown in the Xendit dashboard; sent back to us in the x-callback-token header.
  XENDIT_WEBHOOK_TOKEN: optionalText(),
  XENDIT_BASE_URL: z.string().default('https://api.xendit.co'),
  // Where Xendit sends the customer back to after paying. Set by the app (a deep link or web page).
  PAYMENT_SUCCESS_URL: optionalText(),
  PAYMENT_FAILURE_URL: optionalText(),

  // Expo push. No key is needed unless "enhanced push security" is turned on in the Expo dashboard; then put its access token here.
  EXPO_ACCESS_TOKEN: optionalText(),
  EXPO_PUSH_URL: z.string().default('https://exp.host'),
  // Set to false to stop this server from sending pushes (for example on a second copy of the server).
  PUSH_WORKER_ENABLED: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),

  // Daily database backup. On by default in production only. See docs/backup.md.
  BACKUP_ENABLED: z.enum(['true', 'false']).optional().transform((value) => (value === undefined ? undefined : value === 'true')),
  BACKUP_DIR: z.string().default('backups'),
  // Philippine hour (0-23) from which today's backup is made.
  BACKUP_HOUR: z.coerce.number().int().min(0).max(23).default(3),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(14),
  // The newest backups that are never deleted, whatever their age.
  BACKUP_MIN_KEEP: z.coerce.number().int().min(1).max(100).default(3),
  // 64 hex characters (32 bytes). Backups are encrypted when it is set; required in production.
  BACKUP_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'Must be 64 hex characters.').optional().or(z.literal('').transform(() => undefined)),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
  console.error(`Invalid environment configuration:\n${problems.join('\n')}`);
  process.exit(1);
}

parsed.data.BACKUP_ENABLED ??= parsed.data.NODE_ENV === 'production';
if (parsed.data.NODE_ENV === 'production' && parsed.data.BACKUP_ENABLED && !parsed.data.BACKUP_ENCRYPTION_KEY) {
  console.error('BACKUP_ENCRYPTION_KEY is required in production when backups are on. Make one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  process.exit(1);
}

if (parsed.data.NODE_ENV === 'production' && parsed.data.DB_ALLOW_PUBLIC_KEY_RETRIEVAL) {
  console.error('DB_ALLOW_PUBLIC_KEY_RETRIEVAL must not be enabled in production. Use DB_SSL=true.');
  process.exit(1);
}

if (parsed.data.EMAIL_TRANSPORT === 'smtp' && !(parsed.data.SMTP_HOST && parsed.data.SMTP_USER && parsed.data.SMTP_PASSWORD)) {
  console.error('EMAIL_TRANSPORT=smtp needs SMTP_HOST, SMTP_USER and SMTP_PASSWORD.');
  process.exit(1);
}

if (parsed.data.NODE_ENV === 'production' && parsed.data.EMAIL_TRANSPORT === 'log') {
  console.error('EMAIL_TRANSPORT=log only writes emails to the log. Configure a real email provider for production.');
  process.exit(1);
}

export const env = Object.freeze(parsed.data);
