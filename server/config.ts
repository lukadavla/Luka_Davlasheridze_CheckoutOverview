import { existsSync } from 'node:fs';
import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65535);
const flag = z.enum(['true', 'false']).transform(value => value === 'true');

const schema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: port.default(3000),
  APP_DB_PORT: port.default(55432),
  DATABASE_URL: z.string().optional(),
  STAFF_TOKEN: z.string().regex(/^[A-Za-z0-9_-]{24,128}$/, 'Use 24–128 letters, numbers, underscores or hyphens.').optional(),
  SECURE_COOKIES: flag.default(false),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT: flag.default(true),
});

export type Config = z.infer<typeof schema>;

export function parseConfig(env: Record<string, string | undefined>): Config {
  // A blank line in .env means "use the default", not an empty value.
  const present = Object.entries(env).filter(([, value]) => value?.trim());
  const result = schema.safeParse(Object.fromEntries(present.map(([key, value]) => [key, value?.trim()])));
  if (result.success) return result.data;
  const problems = result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error('Invalid configuration. ' + problems.join(' '));
}

export function loadConfig() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  return parseConfig(process.env);
}
