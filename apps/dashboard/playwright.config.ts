import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

if (existsSync('../../.env')) process.loadEnvFile('../../.env');

// Own ports and database, so tests can run beside `pnpm dev` without touching its data.
const DASHBOARD = 'http://localhost:3490';
const API = 'http://localhost:4490';
const WIDGET = 'http://localhost:3491';
const databaseUrl = new URL(process.env.DATABASE_URL ?? '');
databaseUrl.pathname += '_test';
const brokerUrl = new URL(process.env.RABBITMQ_URL ?? '');
brokerUrl.pathname = '/supportos_test';

const env = {
  ...(process.env as Record<string, string>),
  DATABASE_URL: databaseUrl.href,
  RABBITMQ_URL: brokerUrl.href,
  API_PORT: '4490',
  BACKGROUND_WORKER_PORT: '4491',
  API_INTERNAL_URL: API,
  API_PUBLIC_URL: API,
  DASHBOARD_URL: DASHBOARD,
  WIDGET_URL: WIDGET,
  CORS_ORIGINS: WIDGET,
  S3_BUCKET: `${process.env.S3_BUCKET}-test`,
  LOG_LEVEL: 'warn',
};

export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: DASHBOARD,
    // Use an installed browser with PLAYWRIGHT_CHANNEL=msedge (or chrome).
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: 'retain-on-failure',
    // A new address each run, so rate limits from earlier runs do not apply.
    extraHTTPHeaders: {
      'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`,
    },
  },
  // Needs `pnpm build` and the containers. These start the production builds.
  webServer: [
    { command: 'node dist/main.js', cwd: '../api', url: `${API}/health/ready`, env },
    // Delivers the emails the tests wait for.
    {
      command: 'node dist/main.js',
      cwd: '../background-worker',
      url: 'http://localhost:4491/health/ready',
      env,
    },
    {
      command: 'pnpm exec next start -p 3490',
      url: `${DASHBOARD}/login`,
      env: { ...env, NODE_ENV: 'production' },
    },
    {
      command: 'pnpm exec next start -p 3491',
      cwd: '../widget',
      url: WIDGET,
      env: { ...env, NODE_ENV: 'production' },
    },
  ],
});
