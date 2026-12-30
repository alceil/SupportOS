import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RateLimiter } from '@supportos/platform';
import { AuditService } from './audit/audit.service.js';
import { AccessTokenService } from './auth/access-token.service.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { PasswordService } from './auth/password.service.js';
import { SessionService } from './auth/session.service.js';
import { OriginGuard } from './common/origin.guard.js';
import { RateLimitGuard } from './common/rate-limit.guard.js';
import { API_ENV, type ApiEnv } from './env.js';
import { MailService } from './mail/mail.service.js';
import { OrganizationAccessGuard } from './organizations/access.guard.js';
import { InvitationsController } from './organizations/invitations.controller.js';
import { InvitationsService } from './organizations/invitations.service.js';
import {
  OrganizationController,
  OrganizationsController,
} from './organizations/organizations.controller.js';
import { OrganizationsService } from './organizations/organizations.service.js';

/** Who someone is, which organizations they belong to, and what they may do there. */
@Module({})
export class IdentityModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: IdentityModule,
      global: true,
      controllers: [
        AuthController,
        OrganizationsController,
        OrganizationController,
        InvitationsController,
      ],
      providers: [
        { provide: API_ENV, useValue: env },
        RateLimiter,
        AuditService,
        MailService,
        PasswordService,
        AccessTokenService,
        SessionService,
        AuthService,
        OrganizationsService,
        InvitationsService,
        // Global guards run in this order, cheapest first.
        { provide: APP_GUARD, useClass: OriginGuard },
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: OrganizationAccessGuard },
      ],
      exports: [API_ENV, RateLimiter, AuditService, AccessTokenService, SessionService],
    };
  }
}
