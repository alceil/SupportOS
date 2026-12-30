import { type DynamicModule, Module } from '@nestjs/common';
import { DatabaseModule, PrismaService } from '@supportos/database';
import {
  HealthModule,
  LoggingModule,
  RabbitMqModule,
  RabbitMqService,
  RedisModule,
  RedisService,
  StorageModule,
} from '@supportos/platform';
import { CleanupService } from './cleanup.service.js';
import { BACKGROUND_WORKER_ENV, type BackgroundWorkerEnv } from './env.js';
import { EventHandler } from './event-handler.js';
import { MailerService } from './mailer.service.js';
import { OutboxRelay } from './outbox-relay.js';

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
        StorageModule.forRoot(env),
        HealthModule.forRoot('background-worker', [PrismaService, RedisService, RabbitMqService]),
      ],
      providers: [
        { provide: BACKGROUND_WORKER_ENV, useValue: env },
        OutboxRelay,
        EventHandler,
        MailerService,
        CleanupService,
      ],
    };
  }
}
