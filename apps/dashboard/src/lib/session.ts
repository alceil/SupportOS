// Names are set by the API (apps/api/src/auth/cookies.ts).
export const ACCESS_COOKIE = 'supportos_access';
export const REFRESH_COOKIE = 'supportos_refresh';
/** Which organization is on screen. A preference only: the API checks membership. */
export const ORGANIZATION_COOKIE = 'supportos_organization';

export const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4400';
/** The API as the browser reaches it. Only sockets need it; requests go through /api. */
export const API_PUBLIC_URL = process.env.API_PUBLIC_URL ?? 'http://localhost:4400';
export const WIDGET_URL = process.env.WIDGET_URL ?? 'http://localhost:3401';
