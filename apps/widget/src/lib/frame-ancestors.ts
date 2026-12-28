// Deliberately stricter than the URL parser, which accepts ';' inside a hostname and
// would let a value such as "https://a.example;script-src" add a CSP directive.
const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i;

/**
 * Builds the CSP directive naming the sites that may embed the widget. Anything that
 * is not a plain http(s) origin is dropped; with nothing left, embedding is refused.
 */
export function frameAncestors(configured: string | undefined): string {
  const origins = (configured ?? '').split(/\s+/).filter((value) => ORIGIN.test(value));
  return `frame-ancestors ${origins.length > 0 ? origins.join(' ') : "'none'"}`;
}
