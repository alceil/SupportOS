import { type DynamicModule, Module } from '@nestjs/common';
import {
  type BaseEnv,
  HealthModule,
  LoggingModule,
  RabbitMqModule,
  RabbitMqService,
  RedisModule,
  RedisService,
} from '@supportos/platform';

@Module({})
export class AppModule {
  static forRoot(env: BaseEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggingModule.forRoot('ai-worker', env),
        RedisModule.forRoot(env.REDIS_URL),
        RabbitMqModule.forRoot(env.RABBITMQ_URL),
        HealthModule.forRoot('ai-worker', [RedisService, RabbitMqService]),
      ],
    };
  }
}
