// Names are set by the API (apps/api/src/auth/cookies.ts).
export const ACCESS_COOKIE = 'supportos_access';
export const REFRESH_COOKIE = 'supportos_refresh';
/** Which organization is on screen. A preference only: the API checks membership. */
export const ORGANIZATION_COOKIE = 'supportos_organization';

export const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4400';
