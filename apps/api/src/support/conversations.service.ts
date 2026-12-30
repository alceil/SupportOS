import { Injectable } from '@nestjs/common';
import {
  type MessageAuthor,
  type Prisma,
  PrismaService,
  type Transaction,
} from '@supportos/database';
import {
  type ConversationQuery,
  type ConversationStatus,
  hasPermission,
  type MessageInput,
  type MessageQuery,
  type StartConversationInput,
} from '@supportos/shared-types';
import { page } from '../common/page.js';
import type { OrganizationContext } from '../organizations/access.guard.js';
import { PresenceService } from '../realtime/presence.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { conflict, notFound } from './errors.js';
import { lockMember, MessagesService, type Participant } from './messages.service.js';

const DETAILS = {
  customer: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  tickets: { select: { id: true, number: true, status: true }, orderBy: { number: 'desc' } },
} satisfies Prisma.ConversationInclude;

const participant = ({ organizationId, userId }: OrganizationContext): Participant => ({
  organizationId,
  userId,
});

@Injectable()
export class ConversationsService {
  constructor(
    private readonly db: PrismaService,
    private readonly messages: MessagesService,
    private readonly realtime: RealtimeService,
    private readonly presence: PresenceService,
  ) {}

  /** Repeating the request with the same clientMessageId returns the same conversation. */
  async start(ctx: OrganizationContext, input: StartConversationInput) {
    const started = await this.db.asTenant(ctx.organizationId, async (tx) => {
      const who = participant(ctx);
      const id = await this.messages.start(tx, who, input.customerId, input.message);
      return this.load(tx, ctx, id);
    });
    return this.announce(ctx, started);
  }

  /** Most recently active first. */
  async list(ctx: OrganizationContext, query: ConversationQuery) {
    const { organizationId } = ctx;
    const [lastMessageAt, id] = query.cursor ?? [];
    const { rows, last } = await this.db.asTenant(organizationId, async (tx) => {
      const rows = await tx.conversation.findMany({
        where: {
          organizationId,
          status: query.status,
          customerId: query.customerId,
          assigneeId: query.assigneeId === 'none' ? null : query.assigneeId,
          ...(lastMessageAt && {
            OR: [{ lastMessageAt: { lt: lastMessageAt } }, { lastMessageAt, id: { lt: id } }],
          }),
        },
        include: DETAILS,
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      });
      return { rows, last: await this.lastMessages(tx, rows) };
    });
    const { items, nextCursor } = page(
      rows,
      query.limit,
      (c) => `${c.lastMessageAt.toISOString()}_${c.id}`,
    );
    return {
      items: await this.withPresence(
        ctx,
        items.map((c) => present(c, last)),
      ),
      nextCursor,
    };
  }

  async get(ctx: OrganizationContext, id: string) {
    const found = await this.db.asTenant(ctx.organizationId, (tx) => this.load(tx, ctx, id));
    return (await this.withPresence(ctx, [found]))[0];
  }

  async setStatus(ctx: OrganizationContext, id: string, status: ConversationStatus) {
    const changed = await this.db.asTenant(ctx.organizationId, async (tx) => {
      await tx.conversation.updateMany({
        where: { id, organizationId: ctx.organizationId },
        data: { status },
      });
      return this.load(tx, ctx, id);
    });
    return this.announce(ctx, changed);
  }

  async send(ctx: OrganizationContext, id: string, input: MessageInput) {
    const { message, conversation } = await this.db.asTenant(ctx.organizationId, async (tx) => ({
      message: await this.messages.append(tx, participant(ctx), id, input),
      conversation: await this.load(tx, ctx, id),
    }));
    this.realtime.conversationChanged(ctx.organizationId, id, conversation.customer.id);
    return message;
  }

  /** Messages after the last one the caller has, with the conversation as it is now. */
  async thread(ctx: OrganizationContext, id: string, query: MessageQuery) {
    const { conversation, page } = await this.db.asTenant(ctx.organizationId, async (tx) => ({
      conversation: await this.load(tx, ctx, id),
      page: await this.messages.list(tx, id, query),
    }));
    return { ...page, conversation: (await this.withPresence(ctx, [conversation]))[0] };
  }

  /** `assigneeId` null hands the conversation back to everyone. */
  async assign(ctx: OrganizationContext, id: string, assigneeId: string | null) {
    const changed = await this.db.asTenant(ctx.organizationId, async (tx) => {
      if (assigneeId) {
        const role = await lockMember(tx, ctx.organizationId, assigneeId);
        if (!hasPermission(role, 'conversation:write')) {
          throw conflict('CANNOT_BE_ASSIGNED', 'This person’s role does not allow replying.');
        }
      }
      await tx.conversation.updateMany({
        where: { id, organizationId: ctx.organizationId },
        data: { assigneeId },
      });
      return this.load(tx, ctx, id);
    });
    return this.announce(ctx, changed);
  }

  async markRead(ctx: OrganizationContext, id: string, sequence: number): Promise<void> {
    const customerId = await this.db.asTenant(ctx.organizationId, async (tx) => {
      if (!(await this.messages.markRead(tx, participant(ctx), id, sequence))) return null;
      return (await this.load(tx, ctx, id)).customer.id;
    });
    if (customerId) this.realtime.conversationChanged(ctx.organizationId, id, customerId);
  }

  /** After the commit, never before: whoever is told will read the database at once. */
  private async announce(ctx: OrganizationContext, conversation: Loaded) {
    const { id, customer } = conversation;
    this.realtime.conversationChanged(ctx.organizationId, id, customer.id);
    return (await this.withPresence(ctx, [conversation]))[0];
  }

  private async withPresence(ctx: OrganizationContext, conversations: Loaded[]) {
    const ids = conversations.map((c) => c.customer.id);
    const online = await this.presence.online(ctx.organizationId, 'customer', ids);
    return conversations.map((c) => ({
      ...c,
      customer: { ...c.customer, online: online.has(c.customer.id) },
    }));
  }

  private async load(tx: Transaction, ctx: OrganizationContext, id: string) {
    const conversation = await tx.conversation.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: DETAILS,
    });
    if (!conversation) throw notFound('Conversation');
    return present(conversation, await this.lastMessages(tx, [conversation]));
  }

  /** The newest message of each, found through the unique (conversation, sequence) index. */
  private async lastMessages(tx: Transaction, conversations: Row[]) {
    const messages = await tx.message.findMany({
      where: {
        OR: conversations.map((c) => ({
          conversationId: c.id,
          sequence: c.lastMessageSequence,
        })),
      },
      select: { conversationId: true, author: true, body: true },
    });
    return new Map(messages.map((m) => [m.conversationId, m]));
  }
}

/**
 * Takes conversations away from someone who can no longer answer them, so they show up as
 * unassigned. Expects the member to be locked, and runs before `releaseTickets`.
 */
export async function releaseConversations(tx: Transaction, organizationId: string, from: string) {
  await tx.conversation.updateMany({
    where: { organizationId, assigneeId: from },
    data: { assigneeId: null },
  });
}

const PREVIEW_LENGTH = 200;

type Row = Prisma.ConversationGetPayload<{ include: typeof DETAILS }>;
type Loaded = ReturnType<typeof present>;

const present = (c: Row, last: Map<string, { author: MessageAuthor; body: string }>) => {
  const message = last.get(c.id);
  return {
    id: c.id,
    status: c.status,
    customer: c.customer,
    assignee: c.assignee,
    tickets: c.tickets,
    lastMessage: message
      ? { author: message.author, body: message.body.slice(0, PREVIEW_LENGTH) }
      : null,
    lastMessageSequence: c.lastMessageSequence,
    customerReadSequence: c.customerReadSequence,
    agentReadSequence: c.agentReadSequence,
    lastMessageAt: c.lastMessageAt,
    createdAt: c.createdAt,
  };
};
