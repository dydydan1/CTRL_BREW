import { existsSync } from 'node:fs';
import { z } from 'zod';

// Load backend/.env when present. Real deployments set variables in the environment instead.
if (process.env.NODE_ENV !== 'test' && existsSync('.env')) {
  process.loadEnvFile('.env');
}

const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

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

  // Comma-separated list of allowed browser origins, e.g. the owner dashboard URL.
  CORS_ORIGINS: z.string().default('')
    .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean)),
  // Number of reverse proxies in front of the API, so rate limits see the real client IP.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
  console.error(`Invalid environment configuration:\n${problems.join('\n')}`);
  process.exit(1);
}

if (parsed.data.NODE_ENV === 'production' && parsed.data.DB_ALLOW_PUBLIC_KEY_RETRIEVAL) {
  console.error('DB_ALLOW_PUBLIC_KEY_RETRIEVAL must not be enabled in production. Use DB_SSL=true.');
  process.exit(1);
}

export const env = Object.freeze(parsed.data);
