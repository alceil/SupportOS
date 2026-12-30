import type { Readable } from 'node:stream';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { z } from 'zod';

/** Merge into an app's environment schema with `...storageEnv`. */
export const storageEnv = {
  /** Leave out for Amazon S3 itself. */
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
};
export type StorageEnv = z.infer<z.ZodObject<typeof storageEnv>>;

/** Where a chat attachment is stored. Files of one organization share a prefix. */
export const attachmentKey = (file: { organizationId: string; id: string }) =>
  `${file.organizationId}/${file.id}`;

const STORAGE_ENV = Symbol('STORAGE_ENV');

/**
 * Private files in any S3-compatible service. The bucket is never exposed to browsers: the
 * API authorizes each request and streams the file itself.
 *
 * Not a readiness check, because chat keeps working without it, only without files.
 */
@Injectable()
export class StorageService implements OnApplicationShutdown {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(@Inject(STORAGE_ENV) env: StorageEnv) {
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      // Local servers have no DNS name per bucket, so the bucket goes in the path.
      forcePathStyle: env.S3_ENDPOINT !== undefined,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
      requestHandler: { connectionTimeout: 3_000, requestTimeout: 15_000 },
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async get(key: string): Promise<Readable> {
    const { Body } = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!Body) throw new Error('Storage returned no content');
    return Body as Readable; // Always a stream in Node; the type also covers browsers.
  }

  /** Deletes up to 1,000 files. A key that does not exist counts as deleted. */
  async delete(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const { Errors } = await this.client.send(
      new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
      }),
    );
    if (Errors?.length) throw new Error(`Could not delete ${Errors.length} files`);
  }

  onApplicationShutdown(): void {
    this.client.destroy();
  }
}

@Global()
@Module({})
export class StorageModule {
  static forRoot(env: StorageEnv): DynamicModule {
    return {
      module: StorageModule,
      providers: [{ provide: STORAGE_ENV, useValue: env }, StorageService],
      exports: [StorageService],
    };
  }
}
