import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '@supportos/database';
import { attachmentKey, describeError, StorageService } from '@supportos/platform';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Kept for a while to answer "was this event ever sent?". */
const KEEP_PUBLISHED_MS = 7 * DAY_MS;
/** Must outlast any redelivery, including one replayed by hand from a dead-letter queue. */
const KEEP_PROCESSED_MS = 30 * DAY_MS;
/** Longer than anyone leaves a chosen file waiting before they send the message. */
const KEEP_UNSENT_FILES_MS = DAY_MS;
const FILE_BATCH = 100;

/** Removes what is no longer needed: old events, and files uploaded but never sent. Safe to run in several workers at once. */
@Injectable()
export class CleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CleanupService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.run(), HOUR_MS);
    void this.run();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async run(now = Date.now()): Promise<void> {
    await this.attempt('events', async () => {
      await this.db.asOutboxRelay((tx) =>
        tx.outboxEvent.deleteMany({
          where: { publishedAt: { lt: new Date(now - KEEP_PUBLISHED_MS) } },
        }),
      );
      await this.db.processedEvent.deleteMany({
        where: { processedAt: { lt: new Date(now - KEEP_PROCESSED_MS) } },
      });
    });
    await this.attempt('files', async () => {
      while ((await this.deleteUnsentFiles(new Date(now - KEEP_UNSENT_FILES_MS))) === FILE_BATCH);
    });
  }

  /**
   * Deletes from storage first. If that fails, the rows remain and the next run repeats it;
   * the other order could forget a file that still exists. The row locks stop a message
   * from claiming a file that is being deleted.
   */
  private async deleteUnsentFiles(before: Date): Promise<number> {
    return this.db.asAttachmentCleanup(async (tx) => {
      const files = await tx.$queryRaw<{ id: string; organizationId: string }[]>`
        SELECT id, organization_id AS "organizationId" FROM message_attachments
        WHERE message_id IS NULL AND created_at < ${before}
        ORDER BY created_at LIMIT ${FILE_BATCH} FOR UPDATE SKIP LOCKED`;
      if (files.length === 0) return 0;
      await this.storage.delete(files.map((f) => attachmentKey(f)));
      await tx.messageAttachment.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
      return files.length;
    });
  }

  private async attempt(what: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.warn(`Could not clean up ${what}, will retry: ${describeError(error)}`);
    }
  }
}
