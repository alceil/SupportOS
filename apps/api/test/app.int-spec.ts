import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { loadEnv, RabbitMqService } from '@supportos/platform';
import { readinessReportSchema } from '@supportos/shared-types';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { type ApiEnv, apiEnvSchema } from '../src/env.js';

const env: ApiEnv = {
  ...loadEnv(apiEnvSchema),
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: ['http://localhost:3000'],
};

describe('API', () => {
  let app: INestApplication<Server>;

  async function start(overrides: Partial<ApiEnv> = {}) {
    const merged = { ...env, ...overrides };
    const module = await Test.createTestingModule({
      imports: [AppModule.forRoot(merged)],
    }).compile();
    app = module.createNestApplication();
    configureApp(app, merged);
    await app.init();
    await app.get(RabbitMqService).channel.waitForConnect();
    return request(app.getHttpServer());
  }

  afterEach(() => app.close());

  it('is ready when PostgreSQL, Redis and RabbitMQ are reachable', async () => {
    const response = await (await start()).get('/health/ready').expect(200);
    const report = readinessReportSchema.parse(response.body);
    expect(report.dependencies.map((d) => [d.name, d.status])).toEqual([
      ['postgres', 'up'],
      ['redis', 'up'],
      ['rabbitmq', 'up'],
    ]);
  });

  it('returns 503 but stays alive when Redis is unreachable', async () => {
    const client = await start({ REDIS_URL: 'redis://localhost:1' });
    const response = await client.get('/health/ready').expect(503);
    const report = readinessReportSchema.parse(response.body);
    expect(report.dependencies.find((d) => d.name === 'redis')?.status).toBe('down');
    await client.get('/health/live').expect(200, { status: 'ok' });
  });

  it('echoes a correlation id and sets security headers', async () => {
    const client = await start();
    const response = await client.get('/health/live').set('x-request-id', 'trace-1').expect(200);
    expect(response.headers['x-request-id']).toBe('trace-1');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('allows only configured CORS origins', async () => {
    const client = await start();
    const allowed = await client.get('/health/live').set('Origin', 'http://localhost:3000');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    const denied = await client.get('/health/live').set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves the OpenAPI document outside production only', async () => {
    await (await start()).get('/docs-json').expect(200);
    await app.close();
    await (await start({ NODE_ENV: 'production' })).get('/docs-json').expect(404);
  });
});
