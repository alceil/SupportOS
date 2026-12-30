import { setTimeout as sleep } from 'node:timers/promises';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '@supportos/database';
import { describeError, RabbitMqService } from '@supportos/platform';
import type { EventEnvelope } from '@supportos/shared-types';

const BATCH_SIZE = 100;
const POLL_INTERVAL_MS = 500;

/**
 * Moves events from the outbox table to RabbitMQ. A row is marked as published only after
 * the broker confirms it, so a crash at any point means an event is sent twice, never
 * lost. Consumers discard the second copy.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelay.name);
  private readonly stopping = new AbortController();
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly db: PrismaService,
    private readonly rabbit: RabbitMqService,
  ) {}

  onApplicationBootstrap(): void {
    this.running = this.run();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  private async run(): Promise<void> {
    const { signal } = this.stopping;
    while (!signal.aborted) {
      let published = 0;
      try {
        published = await this.publishBatch();
      } catch (error) {
        this.logger.warn(`Could not publish events, will retry: ${describeError(error)}`);
      }
      // A full batch means more are waiting.
      if (published < BATCH_SIZE) {
        await sleep(POLL_INTERVAL_MS, undefined, { signal }).catch(() => undefined);
      }
    }
  }

  private async publishBatch(): Promise<number> {
    if (!this.rabbit.isConnected()) return 0; // Events wait safely in the table.
    return this.db.asOutboxRelay(async (tx) => {
      // SKIP LOCKED lets several workers run a relay: each takes rows the others have not.
      const events = await tx.$queryRaw<EventEnvelope[]>`
        SELECT id, organization_id AS "organizationId", type, payload FROM outbox_events
        WHERE published_at IS NULL ORDER BY id LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED`;
      const results = await Promise.allSettled(events.map((event) => this.rabbit.publish(event)));
      const published = events.filter((_, i) => results[i]?.status === 'fulfilled');
      if (published.length < events.length) {
        const failed = events.length - published.length;
        this.logger.warn(`${failed} events were not confirmed by the broker, will retry`);
      }
      if (published.length > 0) {
        await tx.outboxEvent.updateMany({
          where: { id: { in: published.map((event) => event.id) } },
          data: { publishedAt: new Date() },
        });
      }
      return published.length;
    });
  }
}
