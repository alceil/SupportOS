import {
  type DynamicModule,
  Global,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnApplicationShutdown {
  readonly name = 'postgres';

  constructor(url: string) {
    super({ adapter: new PrismaPg({ connectionString: url, connectionTimeoutMillis: 5_000 }) });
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
