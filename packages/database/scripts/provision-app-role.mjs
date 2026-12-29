// Migrations create the restricted role without a password, because migrations are
// committed. This gives it the login from DATABASE_URL. Safe to run repeatedly.
import { existsSync } from 'node:fs';
import pg from 'pg';

const envFile = new URL('../../../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { DATABASE_URL, DATABASE_ADMIN_URL } = process.env;
if (!DATABASE_URL || !DATABASE_ADMIN_URL) {
  throw new Error('DATABASE_URL and DATABASE_ADMIN_URL are required');
}
const { username, password } = new URL(DATABASE_URL);
if (username !== 'supportos_app') throw new Error('DATABASE_URL must use the supportos_app role');

const client = new pg.Client(DATABASE_ADMIN_URL);
await client.connect();
try {
  const literal = client.escapeLiteral(decodeURIComponent(password));
  await client.query(`ALTER ROLE supportos_app LOGIN PASSWORD ${literal}`);
  console.log('Application role ready.');
} finally {
  await client.end();
}
