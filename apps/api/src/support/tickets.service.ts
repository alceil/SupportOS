import { Injectable } from '@nestjs/common';
import {
  enqueue,
  type Prisma,
  PrismaService,
  type Ticket,
  type Transaction,
} from '@supportos/database';
import {
  type AssignmentInput,
  type CreateTicketInput,
  hasPermission,
  type PageQuery,
  type Role,
  type TicketQuery,
  type TicketStatus,
  type UpdateTicketInput,
} from '@supportos/shared-types';
import { page } from '../common/page.js';
import type { OrganizationContext } from '../organizations/access.guard.js';
import { conflict, notFound } from './errors.js';
import {
  assertNotClosed,
  assignTickets,
  changeStatus,
  endAssignments,
  lockTicket,
  recordEvent,
} from './ticket-changes.js';

const TICKET_DETAILS = {
  customer: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  mergedInto: { select: { id: true, number: true } },
  tags: { select: { name: true }, orderBy: { name: 'asc' } },
} satisfies Prisma.TicketInclude;
type TicketWithDetails = Prisma.TicketGetPayload<{ include: typeof TICKET_DETAILS }>;

const AUTHOR = { select: { id: true, name: true } } as const;

@Injectable()
export class TicketsService {
  constructor(private readonly db: PrismaService) {}

  async create(ctx: OrganizationContext, input: CreateTicketInput) {
    const { organizationId } = ctx;
    const { teamId, assigneeId, ...fields } = input;
    return this.db.asTenant(organizationId, async (tx) => {
      // Increments under a row lock, so numbers are unique and have no gaps.
      const { lastTicketNumber: number } = await tx.organization.update({
        where: { id: organizationId },
        data: { lastTicketNumber: { increment: 1 } },
      });
      const customer = await tx.customer.findFirst({
        where: { id: input.customerId, organizationId },
      });
      if (!customer) throw notFound('Customer');
      if (input.conversationId) {
        const conversation = await tx.conversation.findFirst({
          where: { id: input.conversationId, organizationId, customerId: customer.id },
        });
        if (!conversation) throw notFound('Conversation');
      }
      await this.assertAssignable(tx, ctx, { teamId, assigneeId });

      const ticket = await tx.ticket.create({ data: { ...fields, organizationId, number } });
      await recordEvent(tx, ctx, ticket.id, 'created', {
        priority: ticket.priority,
        category: ticket.category,
      });
      await enqueue(tx, {
        type: 'ticket.created',
        organizationId,
        payload: { ticketId: ticket.id },
      });
      await assignTickets(tx, ctx, [ticket], { teamId, assigneeId });
      return this.load(tx, ctx, ticket.id);
    });
  }

  async list(ctx: OrganizationContext, query: TicketQuery) {
    const { organizationId } = ctx;
    const { status, priority, customerId, conversationId, limit, cursor } = query;
    const number = Number(query.search?.replace(/^#/, ''));
    const where: Prisma.TicketWhereInput = {
      organizationId,
      status,
      priority,
      customerId,
      conversationId,
      assigneeId:
        query.assignee === 'me' ? ctx.userId : query.assignee === 'none' ? null : query.assignee,
      teamId: query.team === 'none' ? null : query.team,
      ...(query.tag && { tags: { some: { name: query.tag } } }),
      ...(cursor && { number: { lt: cursor } }),
      ...(query.search && {
        OR: [
          { subject: { contains: query.search, mode: 'insensitive' } },
          ...(Number.isInteger(number) && number > 0 && number < 2 ** 31 ? [{ number }] : []),
        ],
      }),
    };
    const rows = await this.db.asTenant(organizationId, (tx) =>
      tx.ticket.findMany({
        where,
        include: TICKET_DETAILS,
        orderBy: { number: 'desc' },
        take: limit + 1,
      }),
    );
    const { items, nextCursor } = page(rows, limit, (t) => t.number);
    return { items: items.map(present), nextCursor };
  }

  async get(ctx: OrganizationContext, id: string) {
    return this.db.asTenant(ctx.organizationId, (tx) => this.load(tx, ctx, id));
  }

  async update(ctx: OrganizationContext, id: string, input: UpdateTicketInput) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      const ticket = await lockTicket(tx, ctx, id);
      assertNotClosed(ticket);
      await tx.ticket.update({ where: { id }, data: input });

      const { priority } = input;
      if (priority && priority !== ticket.priority) {
        const change = { from: ticket.priority, to: priority };
        await recordEvent(tx, ctx, id, 'priority_changed', change);
        await enqueue(tx, {
          type: 'ticket.priority_changed',
          organizationId: ctx.organizationId,
          payload: { ticketId: id, ...change },
        });
      }
      const fields = (['subject', 'description', 'category'] as const).filter(
        (field) => input[field] !== undefined && input[field] !== ticket[field],
      );
      if (fields.length > 0) {
        const previous = Object.fromEntries(fields.map((field) => [field, ticket[field]]));
        await recordEvent(tx, ctx, id, 'updated', { previous });
      }
      return this.load(tx, ctx, id);
    });
  }

  async changeStatus(ctx: OrganizationContext, id: string, status: TicketStatus) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      await changeStatus(tx, ctx, await lockTicket(tx, ctx, id), status);
      return this.load(tx, ctx, id);
    });
  }

  async assign(ctx: OrganizationContext, id: string, to: AssignmentInput) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      // Locks the team and member before the ticket. releaseTickets uses the same order,
      // so the two can wait for each other but never deadlock.
      await this.assertAssignable(tx, ctx, to);
      const ticket = await lockTicket(tx, ctx, id);
      assertNotClosed(ticket);
      await assignTickets(tx, ctx, [ticket], to);
      return this.load(tx, ctx, id);
    });
  }

  /**
   * Closes a duplicate and points it at the ticket that continues. Its notes and history
   * stay where they were written. Messages in its conversation now affect the target.
   */
  async merge(ctx: OrganizationContext, id: string, intoId: string) {
    const { organizationId } = ctx;
    if (id === intoId) throw conflict('MERGE_INVALID', 'A ticket cannot be merged into itself.');
    return this.db.asTenant(organizationId, async (tx) => {
      // Always in the same order: merging A into B while B merges into A must not deadlock.
      const [first, second] = id < intoId ? [id, intoId] : [intoId, id];
      const locked = [await lockTicket(tx, ctx, first), await lockTicket(tx, ctx, second)];
      const [source, target] = (id === first ? locked : locked.reverse()) as [Ticket, Ticket];
      assertNotClosed(source);
      assertNotClosed(target);
      // Otherwise one customer's messages would end up on another customer's ticket.
      if (source.customerId !== target.customerId) {
        throw conflict('MERGE_INVALID', 'Only tickets of the same customer can be merged.');
      }

      await tx.ticket.update({
        where: { id },
        data: { status: 'CLOSED', closedAt: new Date(), mergedIntoId: intoId },
      });
      // Tickets merged into this one earlier now lead straight to the target.
      await tx.ticket.updateMany({
        where: { organizationId, mergedIntoId: id },
        data: { mergedIntoId: intoId },
      });
      await endAssignments(tx, [id]);
      await recordEvent(tx, ctx, id, 'merged', {
        from: source.status,
        to: 'CLOSED',
        intoTicketId: intoId,
      });
      await recordEvent(tx, ctx, intoId, 'duplicate_merged', { ticketId: id });
      await enqueue(tx, {
        type: 'ticket.status_changed',
        organizationId,
        payload: { ticketId: id, from: source.status, to: 'CLOSED' },
      });
      return this.load(tx, ctx, intoId);
    });
  }

  async addTag(ctx: OrganizationContext, id: string, name: string) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      assertNotClosed(await lockTicket(tx, ctx, id));
      const { count } = await tx.ticketTag.createMany({
        data: [{ organizationId: ctx.organizationId, ticketId: id, name }],
        skipDuplicates: true,
      });
      if (count > 0) await recordEvent(tx, ctx, id, 'tag_added', { name });
      return this.load(tx, ctx, id);
    });
  }

  async removeTag(ctx: OrganizationContext, id: string, name: string) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      assertNotClosed(await lockTicket(tx, ctx, id));
      const { count } = await tx.ticketTag.deleteMany({ where: { ticketId: id, name } });
      if (count === 0) throw notFound('Tag');
      await recordEvent(tx, ctx, id, 'tag_removed', { name });
      return this.load(tx, ctx, id);
    });
  }

  /** Allowed on closed tickets too: that is often when the explanation is written. */
  async addNote(ctx: OrganizationContext, id: string, body: string) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      await lockTicket(tx, ctx, id);
      const note = await tx.internalNote.create({
        data: { organizationId: ctx.organizationId, ticketId: id, authorId: ctx.userId, body },
        include: { author: AUTHOR },
      });
      await recordEvent(tx, ctx, id, 'note_added', { noteId: note.id });
      return presentNote(note);
    });
  }

  async notes(ctx: OrganizationContext, id: string, { cursor, limit }: PageQuery) {
    const rows = await this.db.asTenant(ctx.organizationId, async (tx) => {
      await this.load(tx, ctx, id);
      return tx.internalNote.findMany({
        where: {
          organizationId: ctx.organizationId,
          ticketId: id,
          ...(cursor && { id: { lt: cursor } }),
        },
        include: { author: AUTHOR },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
    });
    const { items, nextCursor } = page(rows, limit, (note) => note.id);
    return { items: items.map(presentNote), nextCursor };
  }

  /** The ticket's history, newest first. */
  async events(ctx: OrganizationContext, id: string, { cursor, limit }: PageQuery) {
    const rows = await this.db.asTenant(ctx.organizationId, async (tx) => {
      await this.load(tx, ctx, id);
      return tx.ticketEvent.findMany({
        where: {
          organizationId: ctx.organizationId,
          ticketId: id,
          ...(cursor && { id: { lt: cursor } }),
        },
        select: { id: true, type: true, data: true, createdAt: true, actor: AUTHOR },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
    });
    return page(rows, limit, (event) => event.id);
  }

  private async load(tx: Transaction, ctx: OrganizationContext, id: string) {
    const ticket = await tx.ticket.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: TICKET_DETAILS,
    });
    if (!ticket) throw notFound('Ticket');
    return present(ticket);
  }

  /** The locks last until commit, so nobody can archive the team or remove the person. */
  private async assertAssignable(
    tx: Transaction,
    { organizationId }: OrganizationContext,
    { teamId, assigneeId }: AssignmentInput,
  ): Promise<void> {
    if (teamId) {
      const teams = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM support_teams
        WHERE id = ${teamId}::uuid AND organization_id = ${organizationId}::uuid
          AND archived_at IS NULL FOR SHARE`;
      if (teams.length === 0) throw notFound('Team');
    }
    if (assigneeId) {
      const [member] = await tx.$queryRaw<{ role: Role }[]>`
        SELECT role::text FROM organization_members
        WHERE user_id = ${assigneeId}::uuid AND organization_id = ${organizationId}::uuid
        FOR SHARE`;
      if (!member) throw notFound('Assignee');
      if (!hasPermission(member.role, 'ticket:write')) {
        throw conflict('ASSIGNEE_CANNOT_WORK', 'That person’s role cannot work on tickets.');
      }
    }
  }
}

const present = (t: TicketWithDetails) => ({
  id: t.id,
  number: t.number,
  subject: t.subject,
  description: t.description,
  category: t.category,
  priority: t.priority,
  status: t.status,
  customer: t.customer,
  conversationId: t.conversationId,
  team: t.team,
  assignee: t.assignee,
  tags: t.tags.map((tag) => tag.name),
  mergedInto: t.mergedInto,
  resolvedAt: t.resolvedAt,
  closedAt: t.closedAt,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

const presentNote = (note: {
  id: string;
  body: string;
  createdAt: Date;
  author: { id: string; name: string };
}) => ({ id: note.id, body: note.body, createdAt: note.createdAt, author: note.author });
