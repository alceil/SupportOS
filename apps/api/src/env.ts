import { baseEnvSchema, portSchema, postgresUrlSchema } from '@supportos/platform';
import { z } from 'zod';

export const apiEnvSchema = baseEnvSchema.extend({
  API_PORT: portSchema.default(4400),
  DATABASE_URL: postgresUrlSchema,
  CORS_ORIGINS: z
    .string()
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.url()).min(1)),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
