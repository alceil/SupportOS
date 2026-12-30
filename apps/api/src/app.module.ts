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
import type { ApiEnv } from './env.js';
import { IdentityModule } from './identity.module.js';
import { SupportModule } from './support/support.module.js';

@Module({})
export class AppModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggingModule.forRoot('api', env),
        DatabaseModule.forRoot(env.DATABASE_URL),
        RedisModule.forRoot(env.REDIS_URL),
        RabbitMqModule.forRoot(env.RABBITMQ_URL),
        StorageModule.forRoot(env),
        IdentityModule.forRoot(env),
        SupportModule,
        HealthModule.forRoot('api', [PrismaService, RedisService, RabbitMqService]),
      ],
    };
  }
}
