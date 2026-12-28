import { existsSync } from 'node:fs';
import type { NextConfig } from 'next';

// Next.js only reads .env from its own folder; the monorepo keeps one at the root.
if (existsSync('../../.env')) process.loadEnvFile('../../.env');

const nextConfig: NextConfig = { poweredByHeader: false };

export default nextConfig;
