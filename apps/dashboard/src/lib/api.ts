import 'server-only';
import { type ReadinessReport, readinessReportSchema } from '@supportos/shared-types';

const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4400';

/** Returns null when the API cannot be reached or answers with something unexpected. */
export async function getReadiness(): Promise<ReadinessReport | null> {
  try {
    const response = await fetch(`${API_URL}/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
    // A 503 still carries a report, so the body is parsed whatever the status.
    return readinessReportSchema.parse(await response.json());
  } catch (error) {
    console.error('Readiness request failed:', error);
    return null;
  }
}
