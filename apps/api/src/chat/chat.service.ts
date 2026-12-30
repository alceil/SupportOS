import { Injectable } from '@nestjs/common';
import { type Conversation, PrismaService, type Transaction } from '@supportos/database';
import { RateLimiter } from '@supportos/platform';
import type {
  ChatInfo,
  CustomerConversation,
  CustomerMessageInput,
  MessageQuery,
} from '@supportos/shared-types';
import type { Request, Response } from 'express';
import { tooManyRequests } from '../common/rate-limit.guard.js';
import { AgentsService } from '../realtime/agents.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { AttachmentsService } from '../support/attachments.service.js';
import { notFound } from '../support/errors.js';
import { type MessageRow, MessagesService, type Participant } from '../support/messages.service.js';
import { chatUnavailable, type CustomerContext } from './customer-sessions.service.js';

const MESSAGE_LIMIT = { limit: 30, windowSeconds: 60 };
const UPLOAD_LIMIT = { limit: 20, windowSeconds: 10 * 60 };
const CONVERSATION_LIMIT = 50;

/**
 * Chat as the customer sees it. Separate from ConversationsService, so a field added for
 * agents, such as a ticket or an assignee, cannot appear in the widget by accident.
 */
@Injectable()
export class ChatService {
  constructor(
    private readonly db: PrismaService,
    private readonly messages: MessagesService,
    private readonly files: AttachmentsService,
    private readonly agents: AgentsService,
    private readonly realtime: RealtimeService,
    private readonly limiter: RateLimiter,
  ) {}

  /** Shown before the chat starts, to anyone. */
  async info(organizationId: string): Promise<ChatInfo> {
    const organization = await this.db.asTenant(organizationId, (tx) =>
      tx.organization.findFirst({ where: { id: organizationId, chatEnabled: true } }),
    );
    if (!organization) throw chatUnavailable();
    return {
      organizationName: organization.name,
      agentsAvailable: await this.agents.anyAvailable(organizationId),
    };
  }

  /** The customer's latest conversations, newest first. */
  async list(customer: CustomerContext): Promise<CustomerConversation[]> {
    const { organizationId, customerId } = customer;
    const conversations = await this.db.asTenant(organizationId, (tx) =>
      tx.conversation.findMany({
        where: { organizationId, customerId },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: CONVERSATION_LIMIT,
      }),
    );
    const available = await this.agents.anyAvailable(organizationId);
    return conversations.map((c) => presentConversation(c, available));
  }

  async start(customer: CustomerContext, message: CustomerMessageInput) {
    await this.limit(`chat-message:${customer.customerId}`, MESSAGE_LIMIT);
    const { organizationId, customerId } = customer;
    const conversation = await this.db.asTenant(organizationId, async (tx) => {
      const id = await this.messages.start(tx, participant(customer), customerId, {
        ...message,
        author: 'CUSTOMER',
      });
      return this.load(tx, customer, id);
    });
    this.realtime.conversationChanged(organizationId, conversation.id, customerId);
    return presentConversation(conversation, await this.agents.anyAvailable(organizationId));
  }

  async send(customer: CustomerContext, id: string, message: CustomerMessageInput) {
    await this.limit(`chat-message:${customer.customerId}`, MESSAGE_LIMIT);
    const saved = await this.db.asTenant(customer.organizationId, (tx) =>
      this.messages.append(tx, participant(customer), id, { ...message, author: 'CUSTOMER' }),
    );
    this.changed(customer, id);
    return presentMessage(saved);
  }

  async thread(customer: CustomerContext, id: string, query: MessageQuery) {
    const { conversation, page } = await this.db.asTenant(customer.organizationId, async (tx) => ({
      conversation: await this.load(tx, customer, id),
      page: await this.messages.list(tx, id, query),
    }));
    return {
      items: page.items.map(presentMessage),
      nextCursor: page.nextCursor,
      conversation: presentConversation(
        conversation,
        await this.agents.anyAvailable(customer.organizationId),
      ),
    };
  }

  async markRead(customer: CustomerContext, id: string, sequence: number): Promise<void> {
    const moved = await this.db.asTenant(customer.organizationId, (tx) =>
      this.messages.markRead(tx, participant(customer), id, sequence),
    );
    if (moved) this.changed(customer, id);
  }

  async upload(customer: CustomerContext, id: string, fileName: string, request: Request) {
    await this.limit(`chat-upload:${customer.customerId}`, UPLOAD_LIMIT);
    return this.files.upload(participant(customer), id, fileName, request);
  }

  download(customer: CustomerContext, id: string, response: Response): Promise<void> {
    return this.files.download(participant(customer), id, response);
  }

  private changed({ organizationId, customerId }: CustomerContext, id: string): void {
    this.realtime.conversationChanged(organizationId, id, customerId);
  }

  private async limit(key: string, limit: { limit: number; windowSeconds: number }) {
    if (!(await this.limiter.allow(key, limit))) throw tooManyRequests();
  }

  private async load(tx: Transaction, customer: CustomerContext, id: string) {
    const { organizationId, customerId } = customer;
    const conversation = await tx.conversation.findFirst({
      where: { id, organizationId, customerId },
    });
    if (!conversation) throw notFound('Conversation');
    return conversation;
  }
}

const participant = ({ organizationId, customerId }: CustomerContext): Participant => ({
  organizationId,
  customerId,
  userId: null,
});

const presentConversation = (c: Conversation, agentsAvailable: boolean): CustomerConversation => ({
  id: c.id,
  status: c.status,
  lastMessageSequence: c.lastMessageSequence,
  customerReadSequence: c.customerReadSequence,
  agentReadSequence: c.agentReadSequence,
  agentsAvailable,
});

const presentMessage = (m: MessageRow) => ({
  id: m.id,
  sequence: m.sequence,
  author: m.author,
  body: m.body,
  clientMessageId: m.clientMessageId,
  createdAt: m.createdAt.toISOString(),
  // Only a name, and not who noted down something the customer said by phone.
  recordedBy: m.author === 'AGENT' && m.recordedBy ? { name: m.recordedBy.name } : null,
  attachments: m.attachments,
});
