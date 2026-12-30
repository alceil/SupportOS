import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService, type Transaction } from '@supportos/database';
import type {
  InvitationPreview,
  InviteInput,
  PendingInvitation,
  RegisterInvitedInput,
} from '@supportos/shared-types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { PasswordService } from '../auth/password.service.js';
import { type ClientInfo, type IssuedTokens, SessionService } from '../auth/session.service.js';
import { createToken, hashToken } from '../common/tokens.js';
import { MailService } from '../mail/mail.service.js';
import type { OrganizationContext } from './access.guard.js';
import { assertCanManage } from './organizations.service.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING = { acceptedAt: null, revokedAt: null };

const invalidInvitation = () =>
  new BadRequestException({
    code: 'INVITATION_INVALID',
    message: 'This invitation has expired or was withdrawn. Ask for a new one.',
  });

@Injectable()
export class InvitationsService {
  constructor(
    private readonly db: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  /** Inviting the same address again replaces the earlier invitation. */
  async create(ctx: OrganizationContext, { email, role }: InviteInput): Promise<PendingInvitation> {
    assertCanManage(ctx.role, role);
    // Carries the organization ID so it can be looked up inside that tenant's scope. The
    // ID proves nothing on its own; the secret half does.
    const token = `${ctx.organizationId}.${createToken()}`;

    const invitation = await this.db.asTenant(ctx.organizationId, async (tx) => {
      // Taken first, so simultaneous invitations for one address queue up.
      await tx.$queryRaw`SELECT 1 FROM organizations WHERE id = ${ctx.organizationId}::uuid FOR UPDATE`;
      const member = await tx.organizationMember.findFirst({
        where: { organizationId: ctx.organizationId, user: { email } },
      });
      if (member) {
        throw new ConflictException({
          code: 'ALREADY_MEMBER',
          message: 'That person is already in this organization.',
        });
      }
      await tx.invitation.updateMany({
        where: { organizationId: ctx.organizationId, email, ...PENDING },
        data: { revokedAt: new Date() },
      });
      const invitation = await tx.invitation.create({
        data: {
          organizationId: ctx.organizationId,
          email,
          role,
          tokenHash: hashToken(token),
          invitedById: ctx.userId,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
        include: { organization: true },
      });
      await this.audit.record(tx, {
        action: 'invitation.created',
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        targetId: invitation.id,
        metadata: { email, role },
      });
      const { name } = invitation.organization;
      await this.mail.send(
        tx,
        {
          to: email,
          subject: `Join ${name} on SupportOS`,
          text: `You have been invited to join ${name}:\n\n${this.mail.link('/invite', token)}\n\nThe invitation expires in 7 days.`,
        },
        ctx.organizationId,
      );
      return invitation;
    });
    return this.present(invitation);
  }

  async list(ctx: OrganizationContext): Promise<PendingInvitation[]> {
    const invitations = await this.db.asTenant(ctx.organizationId, (tx) =>
      tx.invitation.findMany({
        where: {
          organizationId: ctx.organizationId,
          ...PENDING,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
    return invitations.map((i) => this.present(i));
  }

  async revoke(ctx: OrganizationContext, invitationId: string): Promise<void> {
    await this.db.asTenant(ctx.organizationId, async (tx) => {
      const { count } = await tx.invitation.updateMany({
        where: { id: invitationId, organizationId: ctx.organizationId, ...PENDING },
        data: { revokedAt: new Date() },
      });
      if (count === 0) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Invitation not found.' });
      }
      await this.audit.record(tx, {
        action: 'invitation.revoked',
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        targetId: invitationId,
      });
    });
  }

  async preview(token: string): Promise<InvitationPreview> {
    return this.withInvitation(token, async (tx, invitation) => {
      const user = await tx.user.findUnique({ where: { email: invitation.email } });
      return {
        organizationName: invitation.organization.name,
        email: invitation.email,
        role: invitation.role,
        hasAccount: Boolean(user?.emailVerifiedAt),
      };
    });
  }

  async accept(user: { id: string; email: string }, token: string): Promise<void> {
    await this.withInvitation(token, async (tx, invitation) => {
      // A forwarded link must not let a different person in.
      if (invitation.email !== user.email) {
        throw new ForbiddenException({
          code: 'INVITATION_FOR_OTHER_EMAIL',
          message: `This invitation is for ${invitation.email}. Sign in with that address.`,
        });
      }
      await this.join(tx, invitation, user.id);
    });
  }

  /** Opening the emailed link proves ownership of the address, so no second email is sent. */
  async registerAndAccept(input: RegisterInvitedInput, client: ClientInfo): Promise<IssuedTokens> {
    const passwordHash = await this.passwords.hash(input.password);
    const userId = await this.withInvitation(input.token, async (tx, invitation) => {
      const existing = await tx.user.findUnique({ where: { email: invitation.email } });
      if (existing?.emailVerifiedAt) {
        throw new ConflictException({
          code: 'ACCOUNT_EXISTS',
          message: 'You already have an account. Sign in to accept.',
        });
      }
      const data = { name: input.name, passwordHash, emailVerifiedAt: new Date() };
      const user = existing
        ? await tx.user.update({ where: { id: existing.id }, data })
        : await tx.user.create({ data: { ...data, email: invitation.email } });
      // Links issued for an earlier, unverified registration stop working.
      await tx.emailToken.deleteMany({ where: { userId: user.id } });
      await this.join(tx, invitation, user.id);
      return user.id;
    });
    return this.sessions.create(userId, client);
  }

  private async join(
    tx: Transaction,
    invitation: { id: string; organizationId: string; role: PendingInvitation['role'] },
    userId: string,
  ): Promise<void> {
    const { organizationId, role } = invitation;
    const claimed = await tx.invitation.updateMany({
      where: { id: invitation.id, ...PENDING },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count === 0) throw invalidInvitation();
    await tx.organizationMember.create({ data: { organizationId, userId, role } });
    await this.audit.record(tx, {
      action: 'invitation.accepted',
      organizationId,
      actorUserId: userId,
      targetId: invitation.id,
      metadata: { role },
    });
  }

  private async withInvitation<T>(
    token: string,
    work: (tx: Transaction, invitation: LoadedInvitation) => Promise<T>,
  ): Promise<T> {
    const organizationId = z.uuid().safeParse(token.split('.')[0]);
    if (!organizationId.success) throw invalidInvitation();
    return this.db.asTenant(organizationId.data, async (tx) => {
      const invitation = await findPending(tx, token);
      if (!invitation) throw invalidInvitation();
      return work(tx, invitation);
    });
  }

  private present(i: {
    id: string;
    email: string;
    role: PendingInvitation['role'];
    expiresAt: Date;
  }): PendingInvitation {
    return { id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt.toISOString() };
  }
}

const findPending = (tx: Transaction, token: string) =>
  tx.invitation.findFirst({
    where: { tokenHash: hashToken(token), ...PENDING, expiresAt: { gt: new Date() } },
    include: { organization: true },
  });
type LoadedInvitation = NonNullable<Awaited<ReturnType<typeof findPending>>>;
