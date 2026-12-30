import { Injectable } from '@nestjs/common';
import type { Prisma, Transaction } from '@supportos/database';

export type AuditAction =
  | 'user.registered'
  | 'user.email_verified'
  | 'user.password_reset'
  | 'session.created'
  | 'session.revoked'
  | 'session.refresh_token_reused'
  | 'organization.created'
  | 'organization.updated'
  | 'chat.enabled'
  | 'chat.disabled'
  | 'member.role_changed'
  | 'member.removed'
  | 'invitation.created'
  | 'invitation.revoked'
  | 'invitation.accepted'
  | 'team.created'
  | 'team.renamed'
  | 'team.archived'
  | 'team.member_added'
  | 'team.member_removed';

export interface AuditEntry {
  action: AuditAction;
  actorUserId: string;
  organizationId?: string;
  targetId?: string;
  ipAddress?: string;
  metadata?: Prisma.InputJsonObject;
}

@Injectable()
export class AuditService {
  /** Takes the caller's transaction, so a change and its record commit together. */
  async record(tx: Transaction, entry: AuditEntry): Promise<void> {
    await tx.auditLog.create({ data: entry });
  }
}
