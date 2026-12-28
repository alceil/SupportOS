import { baseEnvSchema, portSchema } from '@supportos/platform';

// No DATABASE_URL by design: this process runs LLM-driven code and may change
// business data only through the API. See docs/decisions/0003.
export const aiWorkerEnvSchema = baseEnvSchema.extend({
  AI_WORKER_PORT: portSchema.default(4410),
});
