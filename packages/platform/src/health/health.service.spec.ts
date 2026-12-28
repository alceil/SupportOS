import { beforeAll, describe, expect, it } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { type HealthIndicator, HealthService } from './health.service.js';

const indicator = (name: string, check: () => Promise<void>): HealthIndicator => ({ name, check });
const up = indicator('up', () => Promise.resolve());

describe('HealthService', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  it('is ready when every dependency is up', async () => {
    const report = await new HealthService('api', [up]).readiness();
    expect(report).toMatchObject({
      service: 'api',
      status: 'ready',
      dependencies: [{ name: 'up', status: 'up' }],
    });
  });

  it('is not ready when one dependency fails, and does not leak the reason', async () => {
    const broken = indicator('db', () => Promise.reject(new Error('password=hunter2')));
    const report = await new HealthService('api', [up, broken]).readiness();
    expect(report.status).toBe('not_ready');
    expect(report.dependencies.map((d) => d.status)).toEqual(['up', 'down']);
    expect(JSON.stringify(report)).not.toContain('hunter2');
  });

  it('treats a hanging dependency as down', async () => {
    const hanging = indicator('slow', () => new Promise(() => {}));
    const report = await new HealthService('api', [hanging], 20).readiness();
    expect(report.dependencies[0]?.status).toBe('down');
  });
});
