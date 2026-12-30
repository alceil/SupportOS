import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { afterEach, beforeAll, afterAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { enqueue, PrismaService } from '@supportos/database';
import {
  attachmentKey,
  loadEnv,
  RabbitMqService,
  SealedBox,
  StorageService,
} from '@supportos/platform';
import type { EventEnvelope } from '@supportos/shared-types';
import { AppModule } from '../src/app.module.js';
import { CleanupService } from '../src/cleanup.service.js';
import { type BackgroundWorkerEnv, backgroundWorkerEnvSchema } from '../src/env.js';

const MAILPIT = `http://localhost:${process.env.MAILPIT_UI_PORT ?? 8035}`;
const env = loadEnv(backgroundWorkerEnvSchema);

/** Subjects of the emails really delivered to this address. */
async function inbox(address: string): Promise<string[]> {
  const query = encodeURIComponent(`to:${address}`);
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${query}`);
  return ((await response.json()) as { messages: { Subject: string }[] }).messages.map(
    (m) => m.Subject,
  );
}

async function until(condition: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return;
    await sleep(100);
  }
  throw new Error('Timed out');
}

describe('Background worker', () => {
  const db = new PrismaService(env.DATABASE_URL);
  const box = new SealedBox(env.MAIL_ENCRYPTION_KEY);
  const apps: INestApplication[] = [];
  const organizationId = randomUUID();
  let ticketId: string;
  let assignee: { id: string; email: string };

  async function start(overrides: Partial<BackgroundWorkerEnv> = {}) {
    const imports = [AppModule.forRoot({ ...env, LOG_LEVEL: 'silent', ...overrides })];
    const app = (await Test.createTestingModule({ imports }).compile()).createNestApplication();
    app.useLogger(false);
    await app.init();
    apps.push(app);
    return app;
  }

  beforeAll(async () => {
    assignee = await db.user.create({
      data: { email: `${randomUUID()}@test.example`, name: 'Ann', passwordHash: 'x' },
    });
    ticketId = await db.asTenant(organizationId, async (tx) => {
      await tx.organization.create({ data: { id: organizationId, name: 'Acme' } });
      const customer = await tx.customer.create({ data: { organizationId, name: 'Cleo' } });
      const ticket = await tx.ticket.create({
        data: {
          organizationId,
          number: 7,
          customerId: customer.id,
          subject: 'Printer on fire',
          description: 'Flames',
          assigneeId: assignee.id,
        },
      });
      return ticket.id;
    });
  });
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });
  afterAll(() => db.$disconnect());

  const email = async (to: string, subject: string) =>
    enqueue(db, {
      type: 'background.email',
      organizationId: null,
      payload: { sealed: box.seal({ to, subject, text: 'Hello' }) },
    });
  const assigned = (actorUserId: string | null) => ({
    type: 'ticket.assigned' as const,
    organizationId,
    payload: { ticketId, teamId: null, assigneeId: assignee.id, actorUserId },
  });

  it('emails an assignee once, however often the event is delivered', async () => {
    const app = await start();
    await app.get(RabbitMqService).channel.waitForConnect();
    const event: EventEnvelope = { id: randomUUID(), ...assigned(null) };
    for (let i = 0; i < 3; i++) await app.get(RabbitMqService).publish(event);
    await until(async () => (await inbox(assignee.email)).length > 0);
    await sleep(1_500); // Longer than a second email would need.
    expect(await inbox(assignee.email)).toEqual(['Ticket #7 is now yours']);

    // Nobody needs to be told about their own click.
    await db.asTenant(organizationId, (tx) => enqueue(tx, assigned(assignee.id)));
    await sleep(1_500);
    expect(await inbox(assignee.email)).toHaveLength(1);
  });

  it('keeps events while the broker is unreachable and delivers them afterwards', async () => {
    const to = `${randomUUID()}@test.example`;
    const offline = await start({ RABBITMQ_URL: 'amqp://localhost:1' });
    await email(to, 'Survived');
    await sleep(1_200);
    expect(await inbox(to)).toEqual([]);
    await offline.close();
    apps.length = 0;

    await start();
    await until(async () => (await inbox(to)).length > 0);
    expect(await inbox(to)).toEqual(['Survived']);
  });

  it('delivers everything once when two workers share the outbox', async () => {
    const to = `${randomUUID()}@test.example`;
    const subjects = Array.from({ length: 30 }, (_, i) => `Mail ${i}`);
    for (const subject of subjects) await email(to, subject);
    await Promise.all([start(), start()]);
    await until(async () => (await inbox(to)).length >= subjects.length);
    await sleep(1_000);
    expect((await inbox(to)).sort()).toEqual(subjects.sort());
  });

  it('cleans up old published events and keeps those still waiting', async () => {
    const app = await start({ RABBITMQ_URL: 'amqp://localhost:1' });
    const ids = { published: randomUUID(), waiting: randomUUID() };
    await db.asOutboxRelay(async (tx) => {
      const row = { type: 'ticket.created', payload: { ticketId }, organizationId: null };
      await tx.outboxEvent.create({
        data: { ...row, id: ids.published, publishedAt: new Date('2020-01-01') },
      });
      await tx.outboxEvent.create({
        data: { ...row, id: ids.waiting, createdAt: new Date('2020-01-01') },
      });
    });
    await app.get(CleanupService).run();
    const left = await db.asOutboxRelay((tx) =>
      tx.outboxEvent.findMany({ where: { id: { in: Object.values(ids) } } }),
    );
    expect(left.map((e) => e.id)).toEqual([ids.waiting]);
  });

  it('deletes files that were uploaded but never sent, and no others', async () => {
    const app = await start();
    const storage = app.get(StorageService);
    // Ahead of the real clock, so the cleanup the worker runs when it starts cannot interfere.
    const later = Date.now() + 2 * 24 * 60 * 60 * 1000;
    const files = await db.asTenant(organizationId, async (tx) => {
      const customer = await tx.customer.create({ data: { organizationId, name: 'Finn' } });
      const conversation = await tx.conversation.create({
        data: { organizationId, customerId: customer.id },
      });
      const inConversation = { organizationId, conversationId: conversation.id };
      const message = await tx.message.create({
        data: {
          ...inConversation,
          sequence: 1,
          author: 'CUSTOMER',
          body: '',
          clientMessageId: randomUUID(),
        },
      });
      const file = (createdAt: Date, messageId: string | null) =>
        tx.messageAttachment.create({
          data: {
            ...inConversation,
            messageId,
            createdAt,
            fileName: 'a.txt',
            contentType: 'text/plain',
            size: 1,
          },
        });
      return {
        abandoned: await file(new Date(), null),
        sent: await file(new Date(), message.id),
        recent: await file(new Date(later), null),
      };
    });
    for (const file of Object.values(files)) {
      await storage.put(attachmentKey(file), Buffer.from('x'), 'text/plain');
    }
    // A failure must leave the row, or the file would be forgotten.
    const remove = storage.delete.bind(storage);
    storage.delete = () => Promise.reject(new Error('Storage is down'));
    await app.get(CleanupService).run(later);
    const left = () =>
      db.asTenant(organizationId, (tx) =>
        tx.messageAttachment.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
      );
    expect(await left()).toHaveLength(3);

    storage.delete = remove;
    await app.get(CleanupService).run(later);
    expect((await left()).map((f) => f.id).sort()).toEqual([files.sent.id, files.recent.id].sort());
    await expect(storage.get(attachmentKey(files.abandoned))).rejects.toThrow();
    (await storage.get(attachmentKey(files.sent))).destroy();
  });
});
