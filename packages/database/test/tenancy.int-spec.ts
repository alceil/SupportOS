import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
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

  it('has row-level security on every table with an organization_id', async () => {
    const unprotected = await db.$queryRaw<{ relname: string }[]>`
      SELECT c.relname FROM pg_class c
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id'
      WHERE c.relkind = 'r' AND NOT c.relrowsecurity`;
    expect(unprotected).toEqual([]);
  });
});
