import { Injectable } from '@nestjs/common';
import { enqueue, type Prisma, PrismaService, type Transaction } from '@supportos/database';
import {
  type ConversationQuery,
  type ConversationStatus,
  type MessageInput,
  type MessageQuery,
  type StartConversationInput,
  statusAfterCustomerMessage,
} from '@supportos/shared-types';
import { isUniqueViolation } from '../common/database-errors.js';
import { page } from '../common/page.js';
import type { OrganizationContext } from '../organizations/access.guard.js';
import { conflict, notFound } from './errors.js';
import { changeStatus, lockTicket } from './ticket-changes.js';

const DETAILS = {
  customer: { select: { id: true, name: true } },
  tickets: { select: { id: true, number: true, status: true }, orderBy: { number: 'desc' } },
} satisfies Prisma.ConversationInclude;

const MESSAGE = {
  id: true,
  conversationId: true,
  sequence: true,
  author: true,
  body: true,
  clientMessageId: true,
  createdAt: true,
  recordedBy: { select: { id: true, name: true } },
} satisfies Prisma.MessageSelect;

@Injectable()
export class ConversationsService {
  constructor(private readonly db: PrismaService) {}

  /** Repeating the request with the same clientMessageId returns the same conversation. */
  async start(ctx: OrganizationContext, input: StartConversationInput) {
    const { organizationId } = ctx;
    const earlier = await this.findStarted(ctx, input);
    if (earlier) return earlier;
    try {
      return await this.db.asTenant(organizationId, async (tx) => {
        const customer = await tx.customer.findFirst({
          where: { id: input.customerId, organizationId },
        });
        if (!customer) throw notFound('Customer');
        const { id } = await tx.conversation.create({
          data: { organizationId, customerId: customer.id },
        });
        await this.append(tx, ctx, id, input.message);
        return this.load(tx, ctx, id);
      });
    } catch (error) {
      // The same request arrived twice at once, and the other one won.
      const winner = isUniqueViolation(error) ? await this.findStarted(ctx, input) : null;
      if (winner) return winner;
      throw error;
    }
  }

  /** Most recently active first. */
  async list(ctx: OrganizationContext, query: ConversationQuery) {
    const { organizationId } = ctx;
    const [lastMessageAt, id] = query.cursor ?? [];
    const rows = await this.db.asTenant(organizationId, (tx) =>
      tx.conversation.findMany({
        where: {
          organizationId,
          status: query.status,
          customerId: query.customerId,
          ...(lastMessageAt && {
            OR: [{ lastMessageAt: { lt: lastMessageAt } }, { lastMessageAt, id: { lt: id } }],
          }),
        },
        include: DETAILS,
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      }),
    );
    const { items, nextCursor } = page(
      rows,
      query.limit,
      (c) => `${c.lastMessageAt.toISOString()}_${c.id}`,
    );
    return { items: items.map(present), nextCursor };
  }

  async get(ctx: OrganizationContext, id: string) {
    return this.db.asTenant(ctx.organizationId, (tx) => this.load(tx, ctx, id));
  }

  async setStatus(ctx: OrganizationContext, id: string, status: ConversationStatus) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      await tx.conversation.updateMany({
        where: { id, organizationId: ctx.organizationId },
        data: { status },
      });
      return this.load(tx, ctx, id);
    });
  }

  async send(ctx: OrganizationContext, id: string, input: MessageInput) {
    return this.db.asTenant(ctx.organizationId, (tx) => this.append(tx, ctx, id, input));
  }

  /** Oldest first, starting after a sequence number the caller already has. */
  async messages(ctx: OrganizationContext, id: string, { after, limit }: MessageQuery) {
    const rows = await this.db.asTenant(ctx.organizationId, async (tx) => {
      await this.load(tx, ctx, id);
      return tx.message.findMany({
        where: {
          organizationId: ctx.organizationId,
          conversationId: id,
          sequence: { gt: after },
        },
        select: MESSAGE,
        orderBy: { sequence: 'asc' },
        take: limit + 1,
      });
    });
    return page(rows, limit, (message) => message.sequence);
  }

  /**
   * Saves a message. The conversation row is locked first, so messages are numbered in
   * the order they commit: whoever sees number 5 can already read 1 to 4.
   */
  private async append(
    tx: Transaction,
    ctx: OrganizationContext,
    conversationId: string,
    input: MessageInput,
  ) {
    const { organizationId } = ctx;
    // Not plain FOR UPDATE, which would also block creating a ticket for the conversation.
    const locked = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM conversations
      WHERE id = ${conversationId}::uuid AND organization_id = ${organizationId}::uuid
      FOR NO KEY UPDATE`;
    if (locked.length === 0) throw notFound('Conversation');

    const { clientMessageId, author, body } = input;
    const earlier = await tx.message.findFirst({
      where: { organizationId, clientMessageId },
      select: MESSAGE,
    });
    if (earlier) {
      const isRetry =
        earlier.conversationId === conversationId &&
        earlier.author === author &&
        earlier.body === body;
      if (isRetry) return earlier;
      throw conflict('MESSAGE_ID_REUSED', 'This message ID was used for a different message.');
    }

    const createdAt = new Date();
    const { lastMessageSequence: sequence } = await tx.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageSequence: { increment: 1 },
        lastMessageAt: createdAt,
        status: 'OPEN',
      },
    });
    const message = await tx.message.create({
      data: {
        organizationId,
        conversationId,
        sequence,
        author,
        body,
        clientMessageId,
        createdAt,
        recordedByUserId: ctx.userId,
      },
      select: MESSAGE,
    });
    await enqueue(tx, {
      type: 'message.created',
      organizationId,
      payload: { conversationId, messageId: message.id, sequence },
    });
    if (author === 'CUSTOMER') await this.wakeTickets(tx, organizationId, conversationId);
    return message;
  }

  /** A customer's reply ends the wait for it, or reopens what was thought to be solved. */
  private async wakeTickets(tx: Transaction, organizationId: string, conversationId: string) {
    const actor = { organizationId, userId: null };
    const tickets = await tx.ticket.findMany({
      where: {
        organizationId,
        status: { not: 'CLOSED' },
        OR: [{ conversationId }, { mergedFrom: { some: { conversationId } } }],
      },
      select: { id: true },
      orderBy: { id: 'asc' }, // The lock order used everywhere.
    });
    for (const { id } of tickets) {
      const ticket = await lockTicket(tx, actor, id);
      const status = statusAfterCustomerMessage(ticket.status);
      if (status) await changeStatus(tx, actor, ticket, status);
    }
  }

  private async findStarted(ctx: OrganizationContext, input: StartConversationInput) {
    const { clientMessageId } = input.message;
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      const message = await tx.message.findFirst({
        where: { organizationId: ctx.organizationId, clientMessageId },
        include: { conversation: true },
      });
      if (!message) return null;
      const isRetry =
        message.sequence === 1 &&
        message.conversation.customerId === input.customerId &&
        message.body === input.message.body;
      if (isRetry) return this.load(tx, ctx, message.conversationId);
      throw conflict('MESSAGE_ID_REUSED', 'This message ID was used for a different message.');
    });
  }

  private async load(tx: Transaction, ctx: OrganizationContext, id: string) {
    const conversation = await tx.conversation.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: DETAILS,
    });
    if (!conversation) throw notFound('Conversation');
    return present(conversation);
  }
}

const present = (c: Prisma.ConversationGetPayload<{ include: typeof DETAILS }>) => ({
  id: c.id,
  status: c.status,
  customer: c.customer,
  tickets: c.tickets,
  lastMessageSequence: c.lastMessageSequence,
  lastMessageAt: c.lastMessageAt,
  createdAt: c.createdAt,
});
