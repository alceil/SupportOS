import { existsSync } from 'node:fs';
import type { NextConfig } from 'next';

// Next.js only reads .env from its own folder; the monorepo keeps one at the root.
if (existsSync('../../.env')) process.loadEnvFile('../../.env');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // The dashboard must never be framed (clickjacking); the widget must be.
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
    ]),
};

export default nextConfig;
