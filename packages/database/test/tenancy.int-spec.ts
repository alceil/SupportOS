import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { claimEvent, enqueue } from '../src/outbox.js';
import { PrismaService } from '../src/prisma.module.js';

describe('Tenant isolation in the database', () => {
  const db = new PrismaService(process.env.DATABASE_URL ?? '');
  const orgA = randomUUID();
  const orgB = randomUUID();
  let alice: string;

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `${randomUUID()}@test.example`, name: 'Alice', passwordHash: 'x' },
    });
    alice = user.id;
    for (const id of [orgA, orgB]) {
      await db.asTenant(id, async (tx) => {
        await tx.organization.create({ data: { id, name: id } });
        await tx.auditLog.create({ data: { organizationId: id, action: 'test' } });
      });
    }
    await db.asTenant(orgA, (tx) =>
      tx.organizationMember.create({
        data: { organizationId: orgA, userId: alice, role: 'OWNER' },
      }),
    );
  });
  afterAll(() => db.$disconnect());

  it('returns only the current tenant even when a query has no filter', async () => {
    const seen = await db.asTenant(orgA, (tx) => tx.organization.findMany());
    expect(seen.map((o) => o.id)).toEqual([orgA]);
  });

  it('returns nothing outside a tenant context, including after one was used', async () => {
    expect(await db.organization.findMany()).toEqual([]);
    expect(await db.organizationMember.findMany()).toEqual([]);
    expect(await db.auditLog.findMany()).toEqual([]);
  });

  it('cannot write into another tenant', async () => {
    await expect(
      db.asTenant(orgA, (tx) =>
        tx.organizationMember.create({
          data: { organizationId: orgB, userId: alice, role: 'OWNER' },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
    const changed = await db.asTenant(orgA, (tx) =>
      tx.organization.updateMany({ where: { id: orgB }, data: { name: 'stolen' } }),
    );
    expect(changed.count).toBe(0);
  });

  it('lets a person see their own organizations but not modify them', async () => {
    const seen = await db.asUser(alice, (tx) => tx.organization.findMany());
    expect(seen.map((o) => o.id)).toEqual([orgA]);
    const changed = await db.asUser(alice, (tx) =>
      tx.organization.updateMany({ data: { name: 'renamed' } }),
    );
    expect(changed.count).toBe(0);
  });

  it('keeps the audit log append-only', async () => {
    await expect(db.asTenant(orgA, (tx) => tx.auditLog.deleteMany())).rejects.toThrow(
      /permission denied/,
    );
  });

  it('rejects a reference to another tenant’s row, which row-level security would not', async () => {
    const customer = await db.asTenant(orgB, (tx) =>
      tx.customer.create({ data: { organizationId: orgB, name: 'B’s customer' } }),
    );
    const attempt = db.asTenant(orgA, (tx) =>
      tx.conversation.create({ data: { organizationId: orgA, customerId: customer.id } }),
    );
    await expect(attempt).rejects.toThrow(/foreign key/i);
  });

  describe('outbox', () => {
    const event = (organizationId: string | null) => ({
      type: 'ticket.created' as const,
      organizationId,
      payload: { ticketId: randomUUID() },
    });
    const count = (ticketId: string) =>
      db.asOutboxRelay((tx) =>
        tx.outboxEvent.count({ where: { payload: { path: ['ticketId'], equals: ticketId } } }),
      );

    it('keeps an event only if the change it announces was committed', async () => {
      const [kept, lost] = [event(orgA), event(orgA)];
      await db.asTenant(orgA, (tx) => enqueue(tx, kept));
      const failing = db.asTenant(orgA, async (tx) => {
        await enqueue(tx, lost);
        throw new Error('change failed');
      });
      await expect(failing).rejects.toThrow('change failed');
      expect(await count(kept.payload.ticketId)).toBe(1);
      expect(await count(lost.payload.ticketId)).toBe(0);
    });

    it('lets a tenant add its own events, but not read any or forge another’s', async () => {
      await db.asTenant(orgA, (tx) => enqueue(tx, event(orgA)));
      expect(await db.asTenant(orgA, (tx) => tx.outboxEvent.findMany())).toEqual([]);
      const forged = db.asTenant(orgA, (tx) => enqueue(tx, event(orgB)));
      await expect(forged).rejects.toThrow(/row-level security/);
    });

    it('lets one of two simultaneous deliveries claim an event', async () => {
      const id = randomUUID();
      const claim = () => db.$transaction((tx) => claimEvent(tx, 'test', id));
      expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true]);
      // A failed attempt releases its claim, so the retry can do the work.
      const retried = randomUUID();
      const failing = db.$transaction(async (tx) => {
        await claimEvent(tx, 'test', retried);
        throw new Error('work failed');
      });
      await expect(failing).rejects.toThrow('work failed');
      expect(await claimEvent(db, 'test', retried)).toBe(true);
    });
  });

  it('cannot change, move or delete a file once its message is sent', async () => {
    const file = await db.asTenant(orgA, async (tx) => {
      const customer = await tx.customer.create({ data: { organizationId: orgA, name: 'Fay' } });
      const conversation = await tx.conversation.create({
        data: { organizationId: orgA, customerId: customer.id },
      });
      const base = { organizationId: orgA, conversationId: conversation.id };
      const { id: messageId } = await tx.message.create({
        data: { ...base, sequence: 1, author: 'CUSTOMER', body: '', clientMessageId: randomUUID() },
      });
      return tx.messageAttachment.create({
        data: { ...base, messageId, fileName: 'a.txt', contentType: 'text/plain', size: 1 },
      });
    });
    const where = { id: file.id };
    const changed = await db.asTenant(orgA, (tx) =>
      tx.messageAttachment.updateMany({ where, data: { messageId: null } }),
    );
    expect(changed.count).toBe(0);
    const renamed = db.asTenant(orgA, (tx) =>
      tx.messageAttachment.updateMany({ where, data: { fileName: 'b.txt' } }),
    );
    await expect(renamed).rejects.toThrow(/permission denied/);
    for (const deletion of [
      db.asTenant(orgA, (tx) => tx.messageAttachment.deleteMany({ where })),
      db.asAttachmentCleanup((tx) => tx.messageAttachment.deleteMany({ where })),
    ]) {
      expect((await deletion).count).toBe(0);
    }
    // And another tenant cannot see it at all.
    expect(await db.asTenant(orgB, (tx) => tx.messageAttachment.findMany({ where }))).toEqual([]);
  });

  it('has row-level security on every table with an organization_id', async () => {
    const unprotected = await db.$queryRaw<{ relname: string }[]>`
      SELECT c.relname FROM pg_class c
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id'
      WHERE c.relkind = 'r' AND NOT c.relrowsecurity`;
    expect(unprotected).toEqual([]);
  });
});
