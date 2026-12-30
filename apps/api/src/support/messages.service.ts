import { BadRequestException, Injectable } from '@nestjs/common';
import { enqueue, type MessageAuthor, type Prisma, type Transaction } from '@supportos/database';
import { type MessageQuery, type Role, statusAfterCustomerMessage } from '@supportos/shared-types';
import { page } from '../common/page.js';
import { conflict, notFound } from './errors.js';
import { changeStatus, lockTicket } from './ticket-changes.js';

export const MESSAGE = {
  id: true,
  conversationId: true,
  sequence: true,
  author: true,
  body: true,
  clientMessageId: true,
  createdAt: true,
  recordedBy: { select: { id: true, name: true } },
  attachments: {
    select: { id: true, fileName: true, contentType: true, size: true },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.MessageSelect;
export type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE }>;

/**
 * Who is taking part, already authenticated. A team member may reach every conversation of
 * the organization; a customer only their own.
 */
export type Participant =
  | { organizationId: string; userId: string; customerId?: undefined }
  | { organizationId: string; userId: null; customerId: string };

export interface NewMessage {
  author: MessageAuthor;
  body: string;
  clientMessageId: string;
  attachmentIds: string[];
}

/** Limits any conversation query to what this participant may reach. */
export const reachable = (who: Participant) => ({
  organizationId: who.organizationId,
  ...(who.customerId && { customerId: who.customerId }),
});

/** The one place messages are written and read, whoever sends them. */
@Injectable()
export class MessagesService {
  /** Starts a conversation, or finds the one this same first message already started. */
  async start(
    tx: Transaction,
    who: Participant,
    customerId: string,
    message: NewMessage,
  ): Promise<string> {
    const { organizationId } = who;
    await lockMessageId(tx, message.clientMessageId);
    const earlier = await tx.message.findFirst({
      where: { organizationId, clientMessageId: message.clientMessageId },
      include: { conversation: true },
    });
    if (earlier) {
      const isRetry =
        earlier.sequence === 1 &&
        earlier.conversation.customerId === customerId &&
        earlier.body === message.body;
      if (isRetry) return earlier.conversationId;
      throw messageIdReused();
    }
    const customer = await tx.customer.count({ where: { id: customerId, organizationId } });
    if (customer === 0) throw notFound('Customer');
    const { id } = await tx.conversation.create({ data: { organizationId, customerId } });
    await this.append(tx, who, id, message);
    return id;
  }

  /**
   * Saves a message. The conversation row is locked first, so messages are numbered in
   * the order they commit: whoever sees number 5 can already read 1 to 4.
   */
  async append(
    tx: Transaction,
    who: Participant,
    conversationId: string,
    input: NewMessage,
  ): Promise<MessageRow> {
    const { organizationId, userId } = who;
    const { clientMessageId, author, body, attachmentIds } = input;
    await lockMessageId(tx, clientMessageId);
    // Before the conversation, as in assignment and in removing a member.
    if (userId) await lockMember(tx, organizationId, userId);
    const conversation = await this.lockConversation(tx, who, conversationId);

    const earlier = await tx.message.findFirst({
      where: { organizationId, clientMessageId },
      select: MESSAGE,
    });
    if (earlier) {
      const isRetry =
        earlier.conversationId === conversationId &&
        earlier.author === author &&
        earlier.body === body &&
        sameIds(
          earlier.attachments.map((a) => a.id),
          attachmentIds,
        );
      if (isRetry) return earlier;
      throw messageIdReused();
    }

    const createdAt = new Date();
    const { lastMessageSequence: sequence } = await tx.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageSequence: { increment: 1 },
        lastMessageAt: createdAt,
        status: 'OPEN',
        // Whoever answers first takes the conversation.
        ...(author === 'AGENT' && !conversation.assigneeId && { assigneeId: userId }),
      },
    });
    const { id } = await tx.message.create({
      data: {
        organizationId,
        conversationId,
        sequence,
        author,
        body,
        clientMessageId,
        createdAt,
        recordedByUserId: userId,
      },
    });
    await this.attach(tx, who, conversationId, id, attachmentIds);
    await enqueue(tx, {
      type: 'message.created',
      organizationId,
      payload: { conversationId, messageId: id, sequence },
    });
    if (author === 'CUSTOMER') await this.wakeTickets(tx, organizationId, conversationId);
    return tx.message.findUniqueOrThrow({ where: { id }, select: MESSAGE });
  }

  /** Oldest first, starting after a sequence number the caller already has. */
  async list(tx: Transaction, conversationId: string, { after, limit }: MessageQuery) {
    const rows = await tx.message.findMany({
      where: { conversationId, sequence: { gt: after } },
      select: MESSAGE,
      orderBy: { sequence: 'asc' },
      take: limit + 1,
    });
    return page(rows, limit, (message) => message.sequence);
  }

  /** Records that this side has seen everything up to `sequence`. Never moves backwards. */
  async markRead(tx: Transaction, who: Participant, conversationId: string, sequence: number) {
    const conversation = await this.lockConversation(tx, who, conversationId);
    const field = who.customerId ? 'customerReadSequence' : 'agentReadSequence';
    const read = Math.min(sequence, conversation.lastMessageSequence);
    if (read <= conversation[field]) return false;
    await tx.conversation.update({ where: { id: conversationId }, data: { [field]: read } });
    return true;
  }

  private async lockConversation(tx: Transaction, who: Participant, id: string) {
    // Not plain FOR UPDATE, which would also block creating a ticket for the conversation.
    await tx.$queryRaw`
      SELECT 1 FROM conversations
      WHERE id = ${id}::uuid AND organization_id = ${who.organizationId}::uuid
      FOR NO KEY UPDATE`;
    const conversation = await tx.conversation.findFirst({ where: { id, ...reachable(who) } });
    if (!conversation) throw notFound('Conversation');
    return conversation;
  }

  /** Accepts only unsent files that the sender uploaded to this same conversation. */
  private async attach(
    tx: Transaction,
    who: Participant,
    conversationId: string,
    messageId: string,
    ids: string[],
  ) {
    if (ids.length === 0) return;
    const { count } = await tx.messageAttachment.updateMany({
      where: {
        id: { in: ids },
        organizationId: who.organizationId,
        conversationId,
        messageId: null,
        uploadedByUserId: who.userId,
      },
      data: { messageId },
    });
    if (count === ids.length) return;
    throw new BadRequestException({
      code: 'ATTACHMENT_NOT_FOUND',
      message: 'A file is no longer available. Attach it again.',
    });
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
}

/** Keeps someone from being removed while they are given work. Returns their role. */
export async function lockMember(
  tx: Transaction,
  organizationId: string,
  userId: string,
): Promise<Role> {
  await tx.$queryRaw`
    SELECT 1 FROM organization_members
    WHERE user_id = ${userId}::uuid AND organization_id = ${organizationId}::uuid
    FOR SHARE`;
  const member = await tx.organizationMember.findFirst({ where: { organizationId, userId } });
  if (!member) throw notFound('Member');
  return member.role;
}

/**
 * Makes repeats of one send wait for each other, so the second finds what the first saved.
 * An advisory lock, because when starting a conversation there is no row to lock yet.
 */
const lockMessageId = (tx: Transaction, clientMessageId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clientMessageId}, 0))`;

const messageIdReused = () =>
  conflict('MESSAGE_ID_REUSED', 'This message ID was used for a different message.');

const sameIds = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
