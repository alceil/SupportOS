import {
  type DynamicModule,
  Global,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { type Prisma, PrismaClient } from './generated/client.js';

export type Transaction = Prisma.TransactionClient;

@Injectable()
export class PrismaService extends PrismaClient implements OnApplicationShutdown {
  readonly name = 'postgres';

  constructor(url: string) {
    super({ adapter: new PrismaPg({ connectionString: url, connectionTimeoutMillis: 5_000 }) });
  }

  /**
   * Runs `work` with access to one organization's rows. Row-level security hides every
   * other tenant, so a query missing its `where` clause returns too little, never too
   * much. Outside asTenant and asUser, tenant tables appear empty.
   *
   * This scopes data; it does not authorize. Check membership before calling it.
   */
  asTenant<T>(organizationId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.withContext({ organizationId }, work);
  }

  /** Runs `work` with access to one person's memberships and account events. */
  asUser<T>(userId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.withContext({ userId }, work);
  }

  /** Runs `work` with access to every tenant's outbox, and to no other tenant data. */
  asOutboxRelay<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    // Long enough to wait for the broker to confirm a batch.
    return this.withContext({ outboxRelay: true }, work, { timeout: 30_000 });
  }

  /** Runs `work` with access to every tenant's uploaded but never sent files, and no more. */
  asAttachmentCleanup<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    // Long enough to delete a batch from storage.
    return this.withContext({ attachmentCleanup: true }, work, { timeout: 30_000 });
  }

  private withContext<T>(
    context: {
      organizationId?: string;
      userId?: string;
      outboxRelay?: boolean;
      attachmentCleanup?: boolean;
    },
    work: (tx: Transaction) => Promise<T>,
    options?: { timeout: number },
  ): Promise<T> {
    return this.$transaction(async (tx) => {
      // `true` limits the setting to this transaction, so it cannot leak to the next
      // request that borrows the same pooled connection.
      await tx.$executeRaw`
        SELECT set_config('app.organization_id', ${context.organizationId ?? ''}, true),
               set_config('app.user_id', ${context.userId ?? ''}, true),
               set_config('app.outbox_relay', ${context.outboxRelay ? 'on' : ''}, true),
               set_config('app.attachment_cleanup', ${context.attachmentCleanup ? 'on' : ''}, true)`;
      return work(tx);
    }, options);
  }

  /** Readiness includes pgvector: without it the schema is unusable. */
  async check(): Promise<void> {
    const rows = await this.$queryRaw<{ extversion: string }[]>`
      SELECT extversion FROM pg_extension WHERE extname = 'vector'`;
    if (rows.length === 0) throw new Error('pgvector is not installed; run pnpm db:migrate');
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}

@Global()
@Module({})
export class DatabaseModule {
  static forRoot(url: string): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [{ provide: PrismaService, useFactory: () => new PrismaService(url) }],
      exports: [PrismaService],
    };
  }
}
