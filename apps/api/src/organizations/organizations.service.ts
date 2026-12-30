import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService, type Transaction } from '@supportos/database';
import {
  type AssignableRole,
  canManageRole,
  hasPermission,
  type Member,
  type PageQuery,
  type Role,
} from '@supportos/shared-types';
import { AuditService } from '../audit/audit.service.js';
import { page } from '../common/page.js';
import { releaseConversations } from '../support/conversations.service.js';
import { releaseTickets } from '../support/ticket-changes.js';
import type { OrganizationContext } from './access.guard.js';

export function assertCanManage(actor: Role, ...targets: Role[]): void {
  if (targets.every((target) => canManageRole(actor, target))) return;
  throw new ForbiddenException({
    code: 'ROLE_TOO_HIGH',
    message: 'You can only manage roles below your own.',
  });
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: string, name: string) {
    const id = randomUUID();
    return this.db.asTenant(id, async (tx) => {
      const organization = await tx.organization.create({ data: { id, name } });
      await tx.organizationMember.create({
        data: { organizationId: id, userId, role: 'OWNER' },
      });
      await this.audit.record(tx, {
        action: 'organization.created',
        organizationId: id,
        actorUserId: userId,
      });
      return this.present(organization);
    });
  }

  async get(ctx: OrganizationContext) {
    const organization = await this.db.asTenant(ctx.organizationId, (tx) =>
      tx.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } }),
    );
    return this.present(organization);
  }

  async rename(ctx: OrganizationContext, name: string) {
    return this.db.asTenant(ctx.organizationId, async (tx) => {
      const organization = await tx.organization.update({
        where: { id: ctx.organizationId },
        data: { name },
      });
      await this.audit.record(tx, {
        action: 'organization.updated',
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        metadata: { name },
      });
      return this.present(organization);
    });
  }

  async listMembers(ctx: OrganizationContext): Promise<Member[]> {
    const members = await this.db.asTenant(ctx.organizationId, (tx) =>
      tx.organizationMember.findMany({
        where: { organizationId: ctx.organizationId },
        include: { user: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    );
    return members.map((m) => ({
      id: m.id,
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
      createdAt: m.createdAt.toISOString(),
    }));
  }

  async changeRole(ctx: OrganizationContext, memberId: string, role: AssignableRole) {
    await this.db.asTenant(ctx.organizationId, async (tx) => {
      const member = await this.lockMember(tx, ctx, memberId);
      assertCanManage(ctx.role, member.role, role);
      if (member.role === role) return;
      if (member.role === 'OWNER') await this.assertAnotherOwner(tx, ctx);
      await tx.organizationMember.update({ where: { id: member.id }, data: { role } });
      if (!hasPermission(role, 'conversation:write')) {
        await releaseConversations(tx, ctx.organizationId, member.userId);
      }
      if (!hasPermission(role, 'ticket:write')) {
        await releaseTickets(tx, ctx, { assigneeId: member.userId });
      }
      await this.audit.record(tx, {
        action: 'member.role_changed',
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        targetId: member.userId,
        metadata: { from: member.role, to: role },
      });
    });
  }

  async removeMember(ctx: OrganizationContext, memberId: string) {
    await this.db.asTenant(ctx.organizationId, async (tx) => {
      const member = await this.lockMember(tx, ctx, memberId);
      assertCanManage(ctx.role, member.role);
      if (member.role === 'OWNER') await this.assertAnotherOwner(tx, ctx);
      await releaseConversations(tx, ctx.organizationId, member.userId);
      await releaseTickets(tx, ctx, { assigneeId: member.userId });
      await tx.organizationMember.delete({ where: { id: member.id } });
      await this.audit.record(tx, {
        action: 'member.removed',
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        targetId: member.userId,
        metadata: { role: member.role },
      });
    });
  }

  /** Newest first. Pages by ID (UUIDv7 sorts by time), so new entries cannot shift pages. */
  async auditLog(ctx: OrganizationContext, { cursor, limit }: PageQuery) {
    const rows = await this.db.asTenant(ctx.organizationId, (tx) =>
      tx.auditLog.findMany({
        where: { organizationId: ctx.organizationId, ...(cursor && { id: { lt: cursor } }) },
        orderBy: { id: 'desc' },
        take: limit + 1,
      }),
    );
    return page(rows, limit, (row) => row.id);
  }

  /**
   * Locks the organization first, so membership changes happen one at a time. Otherwise
   * two owners could demote each other at the same moment and leave nobody in charge.
   */
  private async lockMember(tx: Transaction, ctx: OrganizationContext, memberId: string) {
    await tx.$queryRaw`SELECT 1 FROM organizations WHERE id = ${ctx.organizationId}::uuid FOR UPDATE`;
    // Waits for anyone assigning this member a ticket right now, and stops new attempts.
    await tx.$queryRaw`SELECT 1 FROM organization_members WHERE id = ${memberId}::uuid FOR UPDATE`;
    const member = await tx.organizationMember.findFirst({
      where: { id: memberId, organizationId: ctx.organizationId },
    });
    if (!member) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Member not found.' });
    return member;
  }

  private async assertAnotherOwner(tx: Transaction, ctx: OrganizationContext) {
    const owners = await tx.organizationMember.count({
      where: { organizationId: ctx.organizationId, role: 'OWNER' },
    });
    if (owners > 1) return;
    throw new ConflictException({
      code: 'LAST_OWNER',
      message: 'An organization needs at least one owner. Make someone else an owner first.',
    });
  }

  private present(organization: { id: string; name: string; createdAt: Date }) {
    return {
      id: organization.id,
      name: organization.name,
      createdAt: organization.createdAt.toISOString(),
    };
  }
}
