import { Injectable } from '@nestjs/common';
import { PrismaService } from '@supportos/database';
import { hasPermission, type SupportAgent } from '@supportos/shared-types';
import type { OrganizationContext } from '../organizations/access.guard.js';
import { PresenceService } from './presence.service.js';
import { RealtimeService } from './realtime.service.js';

/** The people who can answer customers, and whether they are there. */
@Injectable()
export class AgentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly presence: PresenceService,
    private readonly realtime: RealtimeService,
  ) {}

  async list(organizationId: string): Promise<SupportAgent[]> {
    const members = await this.db.asTenant(organizationId, (tx) =>
      tx.organizationMember.findMany({
        where: { organizationId },
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    );
    const agents = members.filter((m) => hasPermission(m.role, 'conversation:write'));
    const online = await this.presence.online(
      organizationId,
      'agent',
      agents.map((m) => m.userId),
    );
    return agents.map((m) => ({
      id: m.userId,
      name: m.user.name,
      online: online.has(m.userId),
      acceptsChats: m.acceptsChats,
    }));
  }

  /** What customers are told: somebody is there and ready to answer. */
  async anyAvailable(organizationId: string): Promise<boolean> {
    return (await this.list(organizationId)).some((a) => a.online && a.acceptsChats);
  }

  async setAvailability(ctx: OrganizationContext, acceptsChats: boolean): Promise<void> {
    const { organizationId, userId } = ctx;
    await this.db.asTenant(organizationId, (tx) =>
      tx.organizationMember.updateMany({
        where: { organizationId, userId },
        data: { acceptsChats },
      }),
    );
    const online = await this.presence.online(organizationId, 'agent', [userId]);
    // Colleagues' lists reload on this event, whatever part of it changed.
    this.realtime.presenceChanged(organizationId, {
      kind: 'agent',
      id: userId,
      online: online.has(userId),
    });
  }
}
