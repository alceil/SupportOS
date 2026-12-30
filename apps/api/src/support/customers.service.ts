import { Injectable } from '@nestjs/common';
import { type Prisma, PrismaService } from '@supportos/database';
import type {
  CreateCustomerInput,
  CustomerQuery,
  UpdateCustomerInput,
} from '@supportos/shared-types';
import { isUniqueViolation } from '../common/database-errors.js';
import { page } from '../common/page.js';
import type { OrganizationContext } from '../organizations/access.guard.js';
import { conflict, notFound } from './errors.js';

const WITH_PROFILE = { profile: true } satisfies Prisma.CustomerInclude;

@Injectable()
export class CustomersService {
  constructor(private readonly db: PrismaService) {}

  async create(ctx: OrganizationContext, input: CreateCustomerInput) {
    const { company, plan, phone, ...identity } = input;
    return this.refusingDuplicates(() =>
      this.db.asTenant(ctx.organizationId, async (tx) =>
        present(
          await tx.customer.create({
            data: {
              ...identity,
              organizationId: ctx.organizationId,
              profile: { create: { company, plan, phone } },
            },
            include: WITH_PROFILE,
          }),
        ),
      ),
    );
  }

  async update(ctx: OrganizationContext, id: string, input: UpdateCustomerInput) {
    const { company, plan, phone, ...identity } = input;
    return this.refusingDuplicates(() =>
      this.db.asTenant(ctx.organizationId, async (tx) => {
        const where = { id, organizationId: ctx.organizationId };
        if (!(await tx.customer.findFirst({ where }))) throw notFound('Customer');
        const customer = await tx.customer.update({
          where: { id },
          data: { ...identity, profile: { update: { company, plan, phone } } },
          include: WITH_PROFILE,
        });
        return present(customer);
      }),
    );
  }

  async get(ctx: OrganizationContext, id: string) {
    const customer = await this.db.asTenant(ctx.organizationId, (tx) =>
      tx.customer.findFirst({
        where: { id, organizationId: ctx.organizationId },
        include: WITH_PROFILE,
      }),
    );
    if (!customer) throw notFound('Customer');
    return present(customer);
  }

  async list(ctx: OrganizationContext, { search, cursor, limit }: CustomerQuery) {
    const contains = { contains: search, mode: 'insensitive' as const };
    const rows = await this.db.asTenant(ctx.organizationId, (tx) =>
      tx.customer.findMany({
        where: {
          organizationId: ctx.organizationId,
          ...(cursor && { id: { lt: cursor } }),
          ...(search && { OR: [{ name: contains }, { email: contains }] }),
        },
        include: WITH_PROFILE,
        orderBy: { id: 'desc' },
        take: limit + 1,
      }),
    );
    const { items, nextCursor } = page(rows, limit, (customer) => customer.id);
    return { items: items.map(present), nextCursor };
  }

  private async refusingDuplicates<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw conflict('CUSTOMER_EXISTS', 'Another customer already has this email or external ID.');
    }
  }
}

const present = (c: Prisma.CustomerGetPayload<{ include: typeof WITH_PROFILE }>) => ({
  id: c.id,
  name: c.name,
  email: c.email,
  externalId: c.externalId,
  company: c.profile?.company ?? null,
  plan: c.profile?.plan ?? null,
  phone: c.profile?.phone ?? null,
  createdAt: c.createdAt,
});
