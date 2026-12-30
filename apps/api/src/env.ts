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

const DEVELOPMENT_SECRET = 'development-only-secret-change-me-in-production';

export const apiEnvSchema = baseEnvSchema
  .extend({
    API_PORT: portSchema.default(4400),
    DATABASE_URL: postgresUrlSchema,
    JWT_SECRET: z.string().min(32),
    DASHBOARD_URL: z.url().transform((value) => new URL(value).origin),
    CORS_ORIGINS: z
      .string()
      .transform((value) => value.split(',').map((origin) => origin.trim()))
      .pipe(z.array(z.url()).min(1)),
    TRUST_PROXY: z.string().default('loopback'),
    MAIL_ENCRYPTION_KEY: mailKeySchema,
    ...storageEnv,
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.JWT_SECRET !== DEVELOPMENT_SECRET, {
    path: ['JWT_SECRET'],
    message: 'the development secret must not be used in production',
  })
  .refine(hasSafeMailKey, UNSAFE_MAIL_KEY);

export type ApiEnv = z.infer<typeof apiEnvSchema>;
export const API_ENV = Symbol('API_ENV');
