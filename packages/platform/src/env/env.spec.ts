import { describe, expect, it } from '@jest/globals';
import { baseEnvSchema, loadEnv } from './env.js';

const valid = {
  REDIS_URL: 'redis://:pw@localhost:6380',
  RABBITMQ_URL: 'amqp://u:pw@localhost:5673',
};

describe('loadEnv', () => {
  it('applies defaults to a minimal valid environment', () => {
    expect(loadEnv(baseEnvSchema, valid)).toEqual({
      ...valid,
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
    });
  });

  it('reports every invalid variable at once', () => {
    expect(() => loadEnv(baseEnvSchema, { LOG_LEVEL: 'loud' })).toThrow(
      /LOG_LEVEL[\s\S]*REDIS_URL[\s\S]*RABBITMQ_URL/,
    );
  });

  it('rejects a URL with the wrong protocol without printing its credentials', () => {
    const load = () =>
      loadEnv(baseEnvSchema, { ...valid, REDIS_URL: 'http://user:s3cret@localhost' });
    expect(load).toThrow(/REDIS_URL: must use one of: redis:/);
    expect(load).not.toThrow(/s3cret/);
  });
});
