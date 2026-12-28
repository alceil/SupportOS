/**
 * A log-safe reason for any thrown value. Refused connections arrive as an
 * AggregateError with an empty message, so fall back to its code.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown reason';
  if (error.message) return error.message;
  return 'code' in error && typeof error.code === 'string' ? error.code : error.name;
}
