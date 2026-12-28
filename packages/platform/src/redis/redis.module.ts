import {
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import type { HealthIndicator } from '../health/health.service.js';
import { describeError } from '../logging/describe-error.js';

const REDIS_URL = Symbol('REDIS_URL');

@Injectable()
export class RedisService implements HealthIndicator, OnApplicationShutdown {
  readonly name = 'redis';
  readonly client: Redis;
  private readonly logger = new Logger(RedisService.name);

  constructor(@Inject(REDIS_URL) url: string) {
    this.client = new Redis(url, {
      // Fail commands quickly during an outage instead of queueing them without
      // limit. Redis is never the source of truth, so callers can degrade.
      maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
    });
    // Without a listener, an 'error' event would crash the process.
    this.client.on('error', (error: Error) => {
      this.logger.warn(`Redis connection error: ${describeError(error)}`);
    });
  }

  async check(): Promise<void> {
    await this.client.ping();
  }

  onApplicationShutdown(): void {
    this.client.disconnect();
  }
}

@Global()
@Module({})
export class RedisModule {
  static forRoot(url: string): DynamicModule {
    return {
      module: RedisModule,
      providers: [{ provide: REDIS_URL, useValue: url }, RedisService],
      exports: [RedisService],
    };
  }
}
