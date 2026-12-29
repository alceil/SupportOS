import { type NextRequest, NextResponse } from 'next/server';
import { ACCESS_COOKIE, API_URL, REFRESH_COOKIE } from '@/lib/session';

const PUBLIC_PAGES = new Set([
  '/login',
  '/register',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
  '/invite',
]);
// These replace or end the session themselves, so refreshing first would be wasted.
const NO_REFRESH = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/refresh']);

/**
 * Runs before every page and API call, and does three things:
 * 1. Replaces an expired access token. Server Components cannot set cookies, so this is
 *    the one place that covers page loads and browser requests alike.
 * 2. Forwards /api to the NestJS API, which keeps the session cookies first-party.
 * 3. Sends signed-out visitors to the sign-in page. That is convenience, not security:
 *    the API checks every request itself.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  let signedIn = request.cookies.has(ACCESS_COOKIE);
  let setCookies: string[] = [];

  if (!signedIn && request.cookies.has(REFRESH_COOKIE) && !NO_REFRESH.has(pathname)) {
    const refreshed = await refresh(request);
    if (refreshed) {
      signedIn = refreshed.ok;
      setCookies = refreshed.setCookies;
      headers.set('cookie', mergeCookies(request, setCookies));
    }
  }

  let response: NextResponse;
  if (pathname.startsWith('/api/')) {
    response = NextResponse.rewrite(new URL(pathname + search, API_URL), { request: { headers } });
  } else if (!signedIn && !PUBLIC_PAGES.has(pathname)) {
    response = NextResponse.redirect(new URL('/login', request.url));
  } else {
    response = NextResponse.next({ request: { headers } });
  }
  for (const cookie of setCookies) response.headers.append('set-cookie', cookie);
  return response;
}

async function refresh(request: NextRequest) {
  try {
    const response = await fetch(`${API_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        cookie: `${REFRESH_COOKIE}=${request.cookies.get(REFRESH_COOKIE)?.value}`,
        'user-agent': request.headers.get('user-agent') ?? '',
        'x-forwarded-for': request.headers.get('x-forwarded-for') ?? '',
      },
      signal: AbortSignal.timeout(5_000),
    });
    return { ok: response.ok, setCookies: response.headers.getSetCookie() };
  } catch {
    return null; // The API is down. Keep the cookies, so the session survives the outage.
  }
}

/** Applies Set-Cookie values to this request, so what runs next sees the new tokens. */
function mergeCookies(request: NextRequest, setCookies: string[]): string {
  const cookies = new Map(request.cookies.getAll().map((c) => [c.name, c.value]));
  for (const cookie of setCookies) {
    const [name = '', value = ''] = (cookie.split(';')[0] ?? '').split('=', 2);
    if (value) cookies.set(name, value);
    else cookies.delete(name);
  }
  return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
}

export const config = { matcher: ['/((?!_next/|favicon.ico).*)'] };
