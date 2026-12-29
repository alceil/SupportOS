// Integration tests run in "<database>_test", so they never touch development data.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import pg from 'pg';

const envFile = new URL('../../../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const admin = new URL(process.env.DATABASE_ADMIN_URL);
const app = new URL(process.env.DATABASE_URL);
const name = `${admin.pathname.slice(1)}_test`;

const client = new pg.Client(admin.href);
await client.connect();
const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
if (!rowCount) await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
await client.end();

admin.pathname = app.pathname = `/${name}`;
execSync('pnpm run migrate:deploy', {
  cwd: new URL('..', import.meta.url),
  stdio: 'inherit',
  env: { ...process.env, DATABASE_ADMIN_URL: admin.href, DATABASE_URL: app.href },
});
