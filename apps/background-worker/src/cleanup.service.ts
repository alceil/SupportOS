import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '@supportos/database';
import { describeError } from '@supportos/platform';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Kept for a while to answer "was this event ever sent?". */
const KEEP_PUBLISHED_MS = 7 * DAY_MS;
/** Must outlast any redelivery, including one replayed by hand from a dead-letter queue. */
const KEEP_PROCESSED_MS = 30 * DAY_MS;

/** Keeps the messaging tables small. Safe to run in several workers at once. */
@Injectable()
export class CleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CleanupService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: PrismaService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.run(), HOUR_MS);
    void this.run();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async run(now = Date.now()): Promise<void> {
    try {
      await this.db.asOutboxRelay((tx) =>
        tx.outboxEvent.deleteMany({
          where: { publishedAt: { lt: new Date(now - KEEP_PUBLISHED_MS) } },
        }),
      );
      await this.db.processedEvent.deleteMany({
        where: { processedAt: { lt: new Date(now - KEEP_PROCESSED_MS) } },
      });
    } catch (error) {
      this.logger.warn(`Cleanup failed, will retry in an hour: ${describeError(error)}`);
    }
  }
}
