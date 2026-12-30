import { Injectable } from '@nestjs/common';
import { PrismaService } from '@supportos/database';
import { hasPermission } from '@supportos/shared-types';
import { z } from 'zod';
import { AccessTokenService, type SocketClaims } from '../auth/access-token.service.js';
import { SessionService } from '../auth/session.service.js';
import { CustomerSessionsService } from '../chat/customer-sessions.service.js';
import { findMembership } from '../organizations/access.guard.js';
import type { Person } from './presence.service.js';

/** The person behind a socket, taken from their token and never from what they send. */
export interface SocketUser extends Person {
  name: string;
  /** False for viewers, who may watch a conversation but not take part. */
  canWrite: boolean;
  /** Checks again that access is still allowed. A socket can outlive the session it began with. */
  recheck: () => Promise<SocketUser | null>;
}

const handshakeSchema = z.union([
  z.object({ agentToken: z.string().max(2_000) }),
  z.object({ customerToken: z.string().max(200) }),
]);

@Injectable()
export class SocketUsers {
  constructor(
    private readonly db: PrismaService,
    private readonly tokens: AccessTokenService,
    private readonly sessions: SessionService,
    private readonly customers: CustomerSessionsService,
  ) {}

  /** Null if the token is missing, wrong or no longer valid. */
  async authenticate(handshake: unknown): Promise<SocketUser | null> {
    const auth = handshakeSchema.safeParse(handshake);
    if (!auth.success) return null;
    if ('customerToken' in auth.data) return this.customer(auth.data.customerToken);
    const claims = await this.tokens.verifyForSocket(auth.data.agentToken);
    return claims && this.agent(claims);
  }

  private async agent(claims: SocketClaims): Promise<SocketUser | null> {
    const { organizationId, userId } = claims;
    const session = await this.sessions.find(claims);
    const membership = session && (await findMembership(this.db, organizationId, userId));
    if (!membership || !hasPermission(membership.role, 'conversation:read')) return null;
    return {
      kind: 'agent',
      organizationId,
      id: userId,
      name: session.name,
      canWrite: hasPermission(membership.role, 'conversation:write'),
      recheck: () => this.agent(claims),
    };
  }

  private async customer(token: string): Promise<SocketUser | null> {
    const customer = await this.customers.find(token);
    if (!customer) return null;
    return {
      kind: 'customer',
      organizationId: customer.organizationId,
      id: customer.customerId,
      name: customer.name,
      canWrite: true,
      recheck: () => this.customer(token),
    };
  }
}
