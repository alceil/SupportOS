import {
  Injectable,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { PrismaService } from '@supportos/database';
import { attachmentKey, StorageService } from '@supportos/platform';
import { type Attachment, MAX_ATTACHMENT_BYTES } from '@supportos/shared-types';
import type { Request, Response } from 'express';
import { notFound } from './errors.js';
import { detectType } from './file-type.js';
import { type Participant, reachable } from './messages.service.js';

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Stores a file that a later message may attach. The row is saved first, so there is
   * never a file in storage that the database, and so the cleanup job, does not know.
   */
  async upload(
    who: Participant,
    conversationId: string,
    fileName: string,
    request: Request,
  ): Promise<Attachment> {
    const { organizationId, userId } = who;
    await this.db.asTenant(organizationId, async (tx) => {
      const found = await tx.conversation.count({
        where: { id: conversationId, ...reachable(who) },
      });
      if (found === 0) throw notFound('Conversation');
    });
    // Read only now, so nobody without access can make the server hold a large body.
    const content = await readBody(request, MAX_ATTACHMENT_BYTES);
    const contentType = detectType(content);
    if (!contentType) {
      throw new UnsupportedMediaTypeException({
        code: 'FILE_TYPE_NOT_ALLOWED',
        message: 'Attach a PNG, JPEG, GIF, WebP, PDF or plain text file.',
      });
    }
    const file = await this.db.asTenant(organizationId, (tx) =>
      tx.messageAttachment.create({
        data: {
          organizationId,
          conversationId,
          uploadedByUserId: userId,
          fileName,
          contentType,
          size: content.length,
        },
      }),
    );
    await this.storage.put(attachmentKey(file), content, contentType);
    return { id: file.id, fileName, contentType, size: file.size };
  }

  async download(who: Participant, id: string, response: Response): Promise<void> {
    const file = await this.db.asTenant(who.organizationId, (tx) =>
      tx.messageAttachment.findFirst({
        where: {
          id,
          organizationId: who.organizationId,
          conversation: reachable(who),
          // A customer must not see a file an agent has chosen but not sent.
          OR: [{ messageId: { not: null } }, { uploadedByUserId: who.userId }],
        },
      }),
    );
    if (!file) throw notFound('File');
    const content = await this.storage.get(attachmentKey(file));
    const disposition = file.contentType.startsWith('image/') ? 'inline' : 'attachment';
    response.set({
      'content-type':
        file.contentType === 'text/plain' ? 'text/plain; charset=utf-8' : file.contentType,
      'content-length': String(file.size),
      'content-disposition': `${disposition}; filename*=UTF-8''${encodeFileName(file.fileName)}`,
      // Someone else's file on our origin: it may not run anything, whatever it contains.
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, max-age=3600, immutable',
    });
    content.on('error', () => response.destroy()).pipe(response);
    response.on('close', () => content.destroy());
  }
}

/** Percent-encodes the characters encodeURIComponent leaves but RFC 5987 does not allow. */
const encodeFileName = (name: string) =>
  encodeURIComponent(name.toWellFormed()).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * Reads a too-large file to its end without keeping it. Answering earlier would cut the
 * connection while the browser is still sending, and it would never show the reason.
 */
async function readBody(request: Request, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
    if (size > limit * 10) break; // Not an honest mistake. This closes the connection.
  }
  if (size > limit) {
    throw new PayloadTooLargeException({
      code: 'FILE_TOO_LARGE',
      message: `Files can be up to ${limit / 1024 / 1024} MB.`,
    });
  }
  return Buffer.concat(chunks);
}
