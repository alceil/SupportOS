import { afterEach, describe, expect, it } from '@jest/globals';
import { readinessReportSchema } from '@supportos/shared-types';
import { TestApp } from './support.js';

describe('API', () => {
  let test: TestApp;
  afterEach(() => test.close());

  it('is ready when PostgreSQL, Redis and RabbitMQ are reachable', async () => {
    test = await TestApp.start();
    const response = await test.browser().get('/health/ready').expect(200);
    const report = readinessReportSchema.parse(response.body);
    expect(report.dependencies.map((d) => [d.name, d.status])).toEqual([
      ['postgres', 'up'],
      ['redis', 'up'],
      ['rabbitmq', 'up'],
    ]);
  });

  it('stays alive and lets people sign in when Redis is unreachable', async () => {
    test = await TestApp.start({ REDIS_URL: 'redis://localhost:1' });
    const response = await test.browser().get('/health/ready').expect(503);
    const report = readinessReportSchema.parse(response.body);
    expect(report.dependencies.find((d) => d.name === 'redis')?.status).toBe('down');
    await test.browser().get('/health/live').expect(200, { status: 'ok' });
    await test.signUp();
  });

  it('echoes a correlation id and sets security headers', async () => {
    test = await TestApp.start();
    const response = await test.browser().get('/health/live').set('x-request-id', 'trace-1');
    expect(response.headers['x-request-id']).toBe('trace-1');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('allows only configured CORS origins, and never with cookies', async () => {
    test = await TestApp.start({ CORS_ORIGINS: ['http://localhost:3401'] });
    const allowed = await test.browser().get('/health/live').set('Origin', 'http://localhost:3401');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3401');
    expect(allowed.headers['access-control-allow-credentials']).toBeUndefined();
    const denied = await test.browser().get('/health/live').set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('hides the OpenAPI document in production', async () => {
    test = await TestApp.start({ NODE_ENV: 'production' });
    await test.browser().get('/docs-json').expect(404);
  });
});
