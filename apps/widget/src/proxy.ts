import { NextResponse } from 'next/server';
import { frameAncestors } from '@/lib/frame-ancestors';

/**
 * Set per request rather than in next.config, whose headers are fixed at build time.
 * Phase 14 will look up the allowed origins of the organization being embedded.
 */
export function proxy() {
  const response = NextResponse.next();
  response.headers.set(
    'Content-Security-Policy',
    frameAncestors(process.env.WIDGET_FRAME_ANCESTORS),
  );
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
