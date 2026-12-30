import {
  type BeforeApplicationShutdown,
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { EventEnvelope } from '@supportos/shared-types';
import { type AmqpConnectionManager, type ChannelWrapper, connect } from 'amqp-connection-manager';
import type { HealthIndicator } from '../health/health.service.js';
import { describeError } from '../logging/describe-error.js';
import { type Consumer, startConsumer } from './consumer.js';
import { assertTopology, EVENTS_EXCHANGE } from './topology.js';

const RABBITMQ_URL = Symbol('RABBITMQ_URL');

@Injectable()
export class RabbitMqService
  implements HealthIndicator, BeforeApplicationShutdown, OnApplicationShutdown
{
  readonly name = 'rabbitmq';
  private readonly logger = new Logger(RabbitMqService.name);
  private readonly connection: AmqpConnectionManager;
  /** A confirm channel. The manager re-runs `setup` after every reconnect. */
  readonly channel: ChannelWrapper;
  private readonly consumers: Consumer[] = [];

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
    if (!this.consumers.every((c) => c.isActive())) throw new Error('a consumer has stopped');
  }

  isConnected(): boolean {
    return this.connection.isConnected();
  }

  /** Resolves once the broker has stored the event, so the caller may forget about it. */
  async publish(event: EventEnvelope): Promise<void> {
    await this.channel.publish(EVENTS_EXCHANGE, event.type, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
      messageId: event.id,
      timeout: 5_000,
    });
  }

  /**
   * Handles every event that arrives in `queue`, up to `prefetch` at a time. The event is
   * acknowledged when `handle` resolves, and delivered again if it throws or the process
   * dies. So `handle` may see an event twice and must tolerate that.
   */
  consume(
    queue: string,
    prefetch: number,
    handle: (event: EventEnvelope) => Promise<void>,
  ): Consumer {
    const consumer = startConsumer(this.connection, queue, prefetch, handle);
    this.consumers.push(consumer);
    return consumer;
  }

  /** Before other connections close, so events being handled can still use them. */
  async beforeApplicationShutdown(): Promise<void> {
    await Promise.all(this.consumers.map((consumer) => consumer.stop()));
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
