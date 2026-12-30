import { Injectable } from '@nestjs/common';
import { PrismaService, type Transaction } from '@supportos/database';
import { type AuditAction, AuditService } from '../audit/audit.service.js';
import { isUniqueViolation } from '../common/database-errors.js';
import type { OrganizationContext } from '../organizations/access.guard.js';
import { conflict, notFound } from './errors.js';
import { releaseTickets } from './ticket-changes.js';

@Injectable()
export class TeamsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: OrganizationContext) {
    const teams = await this.db.asTenant(ctx.organizationId, (tx) =>
      tx.supportTeam.findMany({
        where: { organizationId: ctx.organizationId, archivedAt: null },
        include: {
          members: {
            include: { member: { select: { user: { select: { id: true, name: true } } } } },
          },
        },
        orderBy: { name: 'asc' },
      }),
    );
    return teams.map((team) => ({
      id: team.id,
      name: team.name,
      members: team.members.map((m) => m.member.user),
    }));
  }

  async create(ctx: OrganizationContext, name: string) {
    return this.refusingDuplicates(() =>
      this.db.asTenant(ctx.organizationId, async (tx) => {
        const team = await tx.supportTeam.create({
          data: { organizationId: ctx.organizationId, name },
        });
        await this.record(tx, ctx, 'team.created', team.id, { name });
        return { id: team.id, name: team.name, members: [] };
      }),
    );
  }

  async rename(ctx: OrganizationContext, id: string, name: string): Promise<void> {
    await this.refusingDuplicates(() =>
      this.db.asTenant(ctx.organizationId, async (tx) => {
        await this.lock(tx, ctx, id);
        await tx.supportTeam.update({ where: { id }, data: { name } });
        await this.record(tx, ctx, 'team.renamed', id, { name });
      }),
    );
  }

  async archive(ctx: OrganizationContext, id: string): Promise<void> {
    await this.db.asTenant(ctx.organizationId, async (tx) => {
      await this.lock(tx, ctx, id);
      await releaseTickets(tx, ctx, { teamId: id });
      await tx.teamMember.deleteMany({ where: { teamId: id } });
      await tx.supportTeam.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.record(tx, ctx, 'team.archived', id);
    });
  }

  async addMember(ctx: OrganizationContext, teamId: string, userId: string): Promise<void> {
    const { organizationId } = ctx;
    await this.db.asTenant(organizationId, async (tx) => {
      const members = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM organization_members
        WHERE user_id = ${userId}::uuid AND organization_id = ${organizationId}::uuid FOR SHARE`;
      if (members.length === 0) throw notFound('Member');
      await this.lock(tx, ctx, teamId);
      const { count } = await tx.teamMember.createMany({
        data: [{ organizationId, teamId, userId }],
        skipDuplicates: true,
      });
      if (count > 0) await this.record(tx, ctx, 'team.member_added', teamId, { userId });
    });
  }

  async removeMember(ctx: OrganizationContext, teamId: string, userId: string): Promise<void> {
    await this.db.asTenant(ctx.organizationId, async (tx) => {
      const { count } = await tx.teamMember.deleteMany({
        where: { organizationId: ctx.organizationId, teamId, userId },
      });
      if (count === 0) throw notFound('Member');
      await this.record(tx, ctx, 'team.member_removed', teamId, { userId });
    });
  }

  private async lock(tx: Transaction, ctx: OrganizationContext, id: string): Promise<void> {
    const teams = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM support_teams
      WHERE id = ${id}::uuid AND organization_id = ${ctx.organizationId}::uuid
        AND archived_at IS NULL FOR UPDATE`;
    if (teams.length === 0) throw notFound('Team');
  }

  private record(
    tx: Transaction,
    ctx: OrganizationContext,
    action: AuditAction,
    targetId: string,
    metadata: Record<string, string> = {},
  ) {
    const { organizationId, userId: actorUserId } = ctx;
    return this.audit.record(tx, { action, organizationId, actorUserId, targetId, metadata });
  }

  private async refusingDuplicates<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw conflict('TEAM_EXISTS', 'A team with this name already exists.');
    }
  }
}
