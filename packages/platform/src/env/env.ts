import { z } from 'zod';

const url = (...protocols: string[]) =>
  z.url().refine((value) => protocols.includes(new URL(value).protocol), {
    message: `must use one of: ${protocols.join(', ')}`,
  });

/** Settings every backend process needs. Each app extends this with its own. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: url('redis:', 'rediss:'),
  RABBITMQ_URL: url('amqp:', 'amqps:'),
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;

export const portSchema = z.coerce.number().int().min(1).max(65535);
export const postgresUrlSchema = url('postgres:', 'postgresql:');

const DEVELOPMENT_MAIL_KEY = 'ZGV2ZWxvcG1lbnQtb25seS1tYWlsLWtleS0wMDAwMDA=';

/** Shared by the processes that write emails to the outbox and the one that sends them. */
export const mailKeySchema = z
  .base64()
  .refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32 bytes in base64');

/** For `refine`: a key published in this repository protects nothing. */
export const hasSafeMailKey = (env: { NODE_ENV: string; MAIL_ENCRYPTION_KEY: string }) =>
  env.NODE_ENV !== 'production' || env.MAIL_ENCRYPTION_KEY !== DEVELOPMENT_MAIL_KEY;
export const UNSAFE_MAIL_KEY = {
  path: ['MAIL_ENCRYPTION_KEY'],
  message: 'the development key must not be used in production',
};

/**
 * Validates configuration once, at boot. A bad deploy then fails immediately with
 * a readable message instead of hours later on first use. Values are never printed
 * because they contain credentials.
 */
export function loadEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined> = process.env,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${issues.join('\n')}`);
  }
  return result.data;
}
