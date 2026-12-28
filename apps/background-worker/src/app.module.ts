import { type DynamicModule, Module } from '@nestjs/common';
import { DatabaseModule, PrismaService } from '@supportos/database';
import {
  HealthModule,
  LoggingModule,
  RabbitMqModule,
  RabbitMqService,
  RedisModule,
  RedisService,
} from '@supportos/platform';
import type { BackgroundWorkerEnv } from './env.js';

@Module({})
export class AppModule {
  static forRoot(env: BackgroundWorkerEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggingModule.forRoot('background-worker', env),
        DatabaseModule.forRoot(env.DATABASE_URL),
        RedisModule.forRoot(env.REDIS_URL),
        RabbitMqModule.forRoot(env.RABBITMQ_URL),
        HealthModule.forRoot('background-worker', [PrismaService, RedisService, RabbitMqService]),
      ],
    };
  }
}
