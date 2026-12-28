import { z } from 'zod';

/**
 * Wire contract for GET /health/ready. It is a runtime schema, not only a type,
 * so consumers can verify what the network actually returned.
 */
export const readinessReportSchema = z.object({
  service: z.string(),
  status: z.enum(['ready', 'not_ready']),
  dependencies: z.array(
    z.object({
      name: z.string(),
      status: z.enum(['up', 'down']),
      latencyMs: z.number().nonnegative(),
    }),
  ),
});

export type ReadinessReport = z.infer<typeof readinessReportSchema>;
export type DependencyHealth = ReadinessReport['dependencies'][number];
