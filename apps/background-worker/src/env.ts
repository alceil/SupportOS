import {
  baseEnvSchema,
  hasSafeMailKey,
  mailKeySchema,
  portSchema,
  postgresUrlSchema,
  storageEnv,
  UNSAFE_MAIL_KEY,
} from '@supportos/platform';
import { z } from 'zod';

export const backgroundWorkerEnvSchema = baseEnvSchema
  .extend({
    BACKGROUND_WORKER_PORT: portSchema.default(4420),
    DATABASE_URL: postgresUrlSchema,
    MAIL_ENCRYPTION_KEY: mailKeySchema,
    ...storageEnv,
    SMTP_URL: z.url(),
    MAIL_FROM: z.string().min(3),
  })
  .refine(hasSafeMailKey, UNSAFE_MAIL_KEY);

export type BackgroundWorkerEnv = z.infer<typeof backgroundWorkerEnvSchema>;
export const BACKGROUND_WORKER_ENV = Symbol('BACKGROUND_WORKER_ENV');
