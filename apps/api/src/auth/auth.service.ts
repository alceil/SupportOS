import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type EmailTokenPurpose,
  PrismaService,
  type Transaction,
  type User,
} from '@supportos/database';
import { RateLimiter } from '@supportos/platform';
import type {
  CurrentUser,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  VerifyEmailInput,
} from '@supportos/shared-types';
import { AuditService } from '../audit/audit.service.js';
import { isUniqueViolation } from '../common/database-errors.js';
import { tooManyRequests } from '../common/rate-limit.guard.js';
import { createToken, hashToken } from '../common/tokens.js';
import { MailService } from '../mail/mail.service.js';
import { PasswordService } from './password.service.js';
import { type ClientInfo, type IssuedTokens, SessionService } from './session.service.js';

const HOUR_MS = 60 * 60 * 1000;
const VERIFY_TTL_MS = 24 * HOUR_MS;
const RESET_TTL_MS = HOUR_MS;

const invalidLink = () =>
  new BadRequestException({
    code: 'LINK_INVALID',
    message: 'This link has expired or was already used. Request a new one.',
  });

@Injectable()
export class AuthService {
  constructor(
    private readonly db: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Always succeeds from the caller's point of view: the outcome is told only to the
   * mailbox owner, so this cannot be used to find out who has an account.
   */
  async register(input: RegisterInput): Promise<void> {
    const passwordHash = await this.passwords.hash(input.password);
    const existing = await this.db.user.findUnique({ where: { email: input.email } });

    if (existing?.emailVerifiedAt) {
      await this.mail.send(this.db, {
        to: input.email,
        subject: 'You already have a SupportOS account',
        text: 'Someone tried to create an account with this address, but you already have one. If it was you, sign in or reset your password. Otherwise you can ignore this email.',
      });
      return;
    }

    let user: User;
    if (existing) {
      // Nobody has proved they own this address yet, so the newest attempt replaces it.
      user = await this.db.user.update({
        where: { id: existing.id },
        data: { name: input.name, passwordHash },
      });
    } else {
      try {
        user = await this.db.user.create({
          data: { email: input.email, name: input.name, passwordHash },
        });
      } catch (error) {
        // Lost a race with an identical request, which sends the email.
        if (isUniqueViolation(error)) return;
        throw error;
      }
      await this.db.asUser(user.id, (tx) =>
        this.audit.record(tx, { action: 'user.registered', actorUserId: user.id }),
      );
    }
    await this.sendVerification(user);
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt) await this.sendVerification(user);
  }

  /**
   * Requires the password as well as the emailed token. Otherwise someone could register
   * another person's address with a password of their own and wait for the owner to
   * click the link, which would hand them a verified account.
   */
  async verifyEmail(input: VerifyEmailInput, client: ClientInfo): Promise<IssuedTokens> {
    const found = await this.findEmailToken(input.token, 'VERIFY_EMAIL');
    if (!(await this.passwords.verify(found.user.passwordHash, input.password))) {
      throw new BadRequestException({
        code: 'PASSWORD_INCORRECT',
        message: 'That is not the password this account was created with.',
      });
    }
    await this.db.asUser(found.userId, async (tx) => {
      // Deleting is how a token is used up; a second request finds nothing to delete.
      const used = await tx.emailToken.deleteMany({ where: { id: found.id } });
      if (used.count === 0) throw invalidLink();
      await tx.user.update({ where: { id: found.userId }, data: { emailVerifiedAt: new Date() } });
      await this.audit.record(tx, {
        action: 'user.email_verified',
        actorUserId: found.userId,
        ipAddress: client.ipAddress,
      });
    });
    return this.sessions.create(found.userId, client);
  }

  async login(input: LoginInput, client: ClientInfo): Promise<IssuedTokens> {
    // Per address and account, on top of the route's per-address limit. Limiting by
    // account alone would let anyone lock a person out by failing on purpose.
    const key = `login:${hashToken(input.email)}:${client.ipAddress}`;
    if (!(await this.limiter.allow(key, { limit: 10, windowSeconds: 15 * 60 }))) {
      throw tooManyRequests();
    }

    const user = await this.db.user.findUnique({ where: { email: input.email } });
    if (!(await this.passwords.verify(user?.passwordHash, input.password)) || !user) {
      throw new UnauthorizedException({
        code: 'CREDENTIALS_INVALID',
        message: 'The email or password is incorrect.',
      });
    }
    // Only said to someone who knows the password, so it does not reveal the account.
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Confirm your email address before signing in.',
      });
    }
    return this.sessions.create(user.id, client);
  }

  async forgotPassword(email: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user) return;
    await this.db.$transaction(async (tx) => {
      const token = await this.createEmailToken(tx, user.id, 'RESET_PASSWORD', RESET_TTL_MS);
      await this.mail.send(tx, {
        to: email,
        subject: 'Reset your SupportOS password',
        text: `Choose a new password:\n\n${this.mail.link('/reset-password', token)}\n\nThe link works once and expires in 1 hour. If you did not ask for this, you can ignore this email.`,
      });
    });
  }

  /** Signs out every session: the reason for a reset may be that someone else got in. */
  async resetPassword(input: ResetPasswordInput, client: ClientInfo): Promise<void> {
    const found = await this.findEmailToken(input.token, 'RESET_PASSWORD');
    const passwordHash = await this.passwords.hash(input.password);
    await this.db.asUser(found.userId, async (tx) => {
      const used = await tx.emailToken.deleteMany({ where: { id: found.id } });
      if (used.count === 0) throw invalidLink();
      // Older links, for either purpose, must not outlive the old password.
      await tx.emailToken.deleteMany({ where: { userId: found.userId } });
      await tx.user.update({
        where: { id: found.userId },
        // Receiving the link proves ownership of the address.
        data: { passwordHash, emailVerifiedAt: found.user.emailVerifiedAt ?? new Date() },
      });
      await this.sessions.revoke(tx, found.userId);
      await this.audit.record(tx, {
        action: 'user.password_reset',
        actorUserId: found.userId,
        ipAddress: client.ipAddress,
      });
    });
  }

  async currentUser(user: { id: string; email: string; name: string }): Promise<CurrentUser> {
    const memberships = await this.db.asUser(user.id, (tx) =>
      tx.organizationMember.findMany({
        where: { userId: user.id },
        include: { organization: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    );
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      organizations: memberships.map((m) => ({
        id: m.organizationId,
        name: m.organization.name,
        role: m.role,
      })),
    };
  }

  private async sendVerification(user: User): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const token = await this.createEmailToken(tx, user.id, 'VERIFY_EMAIL', VERIFY_TTL_MS);
      await this.mail.send(tx, {
        to: user.email,
        subject: 'Confirm your email for SupportOS',
        // Leaves out the name: whoever registered chose it, perhaps to spam this address.
        text: `Confirm your email address to finish creating your account:\n\n${this.mail.link('/verify-email', token)}\n\nThe link expires in 24 hours. If you did not create an account, ignore this email.`,
      });
    });
  }

  /** Replaces earlier tokens of the same kind: only the newest link works. */
  private async createEmailToken(
    tx: Transaction,
    userId: string,
    purpose: EmailTokenPurpose,
    ttlMs: number,
  ): Promise<string> {
    const token = createToken();
    await tx.emailToken.deleteMany({ where: { userId, purpose } });
    await tx.emailToken.create({
      data: {
        userId,
        purpose,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
    return token;
  }

  private async findEmailToken(token: string, purpose: EmailTokenPurpose) {
    const found = await this.db.emailToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!found || found.purpose !== purpose || found.expiresAt <= new Date()) throw invalidLink();
    return found;
  }
}
