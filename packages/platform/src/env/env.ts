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
