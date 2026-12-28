import { baseEnvSchema, portSchema, postgresUrlSchema } from '@supportos/platform';
import type { z } from 'zod';

export const backgroundWorkerEnvSchema = baseEnvSchema.extend({
  BACKGROUND_WORKER_PORT: portSchema.default(4420),
  DATABASE_URL: postgresUrlSchema,
});

export type BackgroundWorkerEnv = z.infer<typeof backgroundWorkerEnvSchema>;
