import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '@supportos/database';
import type { ChatSession, StartChatInput } from '@supportos/shared-types';
import { z } from 'zod';
import { createToken, hashToken } from '../common/tokens.js';

const SESSION_MS = 180 * 24 * 60 * 60 * 1000;

export interface CustomerContext {
  organizationId: string;
  customerId: string;
  sessionId: string;
  name: string;
}

export const chatUnavailable = () =>
  new ForbiddenException({ code: 'CHAT_UNAVAILABLE', message: 'Chat is not available here.' });

/** Lets a visitor chat without an account. Holding the token is what identifies them. */
@Injectable()
export class CustomerSessionsService {
  constructor(private readonly db: PrismaService) {}

  /**
   * Always creates a new customer. A visitor is never matched to an existing one by what
   * they type, or anybody could read a customer's conversations by knowing their email.
   */
  async start({ organizationId, name }: StartChatInput): Promise<ChatSession> {
    // The organization in front only says where to look. The secret part is what proves it.
    const token = `${organizationId}.${createToken()}`;
    await this.db.asTenant(organizationId, async (tx) => {
      const enabled = await tx.organization.count({
        where: { id: organizationId, chatEnabled: true },
      });
      // The same answer for an unknown organization, so this reveals nothing about others.
      if (enabled === 0) throw chatUnavailable();
      const { id: customerId } = await tx.customer.create({
        data: { organizationId, name, profile: { create: {} } },
      });
      await tx.customerSession.create({
        data: {
          organizationId,
          customerId,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + SESSION_MS),
        },
      });
    });
    return { token, name };
  }

  /** Null if the token is wrong or has ended, or the organization switched chat off. */
  async find(token: string): Promise<CustomerContext | null> {
    const organizationId = z.uuid().safeParse(token.split('.', 1)[0]);
    if (!organizationId.success) return null;
    return this.db.asTenant(organizationId.data, async (tx) => {
      const session = await tx.customerSession.findFirst({
        where: {
          tokenHash: hashToken(token),
          organizationId: organizationId.data,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          customer: { organization: { chatEnabled: true } },
        },
        include: { customer: { select: { name: true } } },
      });
      return (
        session && {
          organizationId: session.organizationId,
          customerId: session.customerId,
          sessionId: session.id,
          name: session.customer.name,
        }
      );
    });
  }

  async end({ organizationId, sessionId }: CustomerContext): Promise<void> {
    await this.db.asTenant(organizationId, (tx) =>
      tx.customerSession.updateMany({
        where: { id: sessionId, organizationId },
        data: { revokedAt: new Date() },
      }),
    );
  }
}
