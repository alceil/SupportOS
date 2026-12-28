import {
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type AmqpConnectionManager, type ChannelWrapper, connect } from 'amqp-connection-manager';
import type { HealthIndicator } from '../health/health.service.js';
import { describeError } from '../logging/describe-error.js';
import { assertTopology, EVENTS_EXCHANGE } from './topology.js';

const RABBITMQ_URL = Symbol('RABBITMQ_URL');

@Injectable()
export class RabbitMqService implements HealthIndicator, OnApplicationShutdown {
  readonly name = 'rabbitmq';
  private readonly logger = new Logger(RabbitMqService.name);
  private readonly connection: AmqpConnectionManager;
  /** A confirm channel. The manager re-runs `setup` after every reconnect. */
  readonly channel: ChannelWrapper;

  constructor(@Inject(RABBITMQ_URL) url: string) {
    this.connection = connect([url]);
    this.connection.on('connectFailed', ({ err }) => {
      this.logger.warn(`RabbitMQ connection failed: ${describeError(err)}`);
    });
    this.connection.on('disconnect', ({ err }) => {
      this.logger.warn(`RabbitMQ disconnected: ${describeError(err)}`);
    });
    this.channel = this.connection.createChannel({ name: 'supportos', setup: assertTopology });
    this.channel.on('error', (error) => {
      this.logger.error(`RabbitMQ channel error: ${describeError(error)}`);
    });
  }

  async check(): Promise<void> {
    // Checked first: channel calls wait for a connection instead of failing.
    if (!this.connection.isConnected()) throw new Error('not connected');
    await this.channel.checkExchange(EVENTS_EXCHANGE);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.channel.close();
    await this.connection.close();
  }
}

@Global()
@Module({})
export class RabbitMqModule {
  static forRoot(url: string): DynamicModule {
    return {
      module: RabbitMqModule,
      providers: [{ provide: RABBITMQ_URL, useValue: url }, RabbitMqService],
      exports: [RabbitMqService],
    };
  }
}
