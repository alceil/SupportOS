// Integration tests run in "<database>_test" and in their own RabbitMQ vhost, so they never
// touch development data or a running worker's queues.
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

// Events left by earlier runs would only be delivered late. Development keeps its own.
const test = new pg.Client(admin.href);
await test.connect();
await test.query('TRUNCATE outbox_events, processed_events');
await test.end();

// RabbitMQ manages vhosts through its HTTP API. Recreating one empties every queue in it.
const { username, password, hostname } = new URL(process.env.RABBITMQ_URL);
const management = `http://${hostname}:${process.env.RABBITMQ_MANAGEMENT_PORT ?? 15672}/api`;
const VHOST = 'supportos_test';
const authorization = `Basic ${Buffer.from(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`).toString('base64')}`;
for (const [method, path, body] of [
  ['DELETE', `/vhosts/${VHOST}`],
  ['PUT', `/vhosts/${VHOST}`, {}],
  ['PUT', `/permissions/${VHOST}/${username}`, { configure: '.*', write: '.*', read: '.*' }],
]) {
  const response = await fetch(management + path, {
    method,
    headers: { authorization, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!response.ok && !(method === 'DELETE' && response.status === 404)) {
    throw new Error(`RabbitMQ ${method} ${path} failed with status ${response.status}`);
  }
}
console.log('Test database and broker ready.');
