import { afterAll, describe, expect, it } from '@jest/globals';
import { PrismaService } from '../src/prisma.module.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required for integration tests');

describe('PostgreSQL', () => {
  const prisma = new PrismaService(url);
  afterAll(() => prisma.$disconnect());

  it('is reachable and has pgvector installed', async () => {
    await expect(prisma.check()).resolves.toBeUndefined();
  });

  it('ranks vectors by cosine distance', async () => {
    const rows = await prisma.$queryRaw<{ label: string }[]>`
      SELECT label FROM (VALUES
        ('opposite', '[-1,0]'::vector),
        ('same', '[2,0]'::vector),
        ('orthogonal', '[0,1]'::vector)
      ) AS t(label, embedding)
      ORDER BY embedding <=> '[1,0]'::vector`;
    expect(rows.map((r) => r.label)).toEqual(['same', 'orthogonal', 'opposite']);
  });
});
