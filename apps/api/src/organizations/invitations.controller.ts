import { Body, Controller, HttpCode, Inject, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '@supportos/platform';
import {
  invitationTokenSchema,
  type RegisterInvitedInput,
  registerInvitedSchema,
} from '@supportos/shared-types';
import type { Response } from 'express';
import { Client, CurrentPrincipal, type Principal } from '../auth/auth.guard.js';
import { setSessionCookies } from '../auth/cookies.js';
import type { ClientInfo } from '../auth/session.service.js';
import { LimitByIp } from '../common/rate-limit.guard.js';
import { ApiZodBody, ZodPipe } from '../common/zod.js';
import { API_ENV, type ApiEnv } from '../env.js';
import { InvitationsService } from './invitations.service.js';

const QUARTER_HOUR = 15 * 60;

/** For the invited person. Tokens travel in the body so they stay out of access logs. */
@ApiTags('invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Public()
  @LimitByIp(60, QUARTER_HOUR)
  @Post('preview')
  @HttpCode(200)
  @ApiZodBody(invitationTokenSchema)
  preview(@Body(new ZodPipe(invitationTokenSchema)) body: { token: string }) {
    return this.invitations.preview(body.token);
  }

  @LimitByIp(30, QUARTER_HOUR)
  @Post('accept')
  @HttpCode(204)
  @ApiZodBody(invitationTokenSchema)
  accept(
    @CurrentPrincipal() principal: Principal,
    @Body(new ZodPipe(invitationTokenSchema)) body: { token: string },
  ) {
    return this.invitations.accept(principal, body.token);
  }

  @Public()
  @LimitByIp(20, QUARTER_HOUR)
  @Post('register')
  @HttpCode(204)
  @ApiZodBody(registerInvitedSchema)
  async register(
    @Body(new ZodPipe(registerInvitedSchema)) body: RegisterInvitedInput,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const tokens = await this.invitations.registerAndAccept(body, client);
    setSessionCookies(res, tokens, this.env.DASHBOARD_URL.startsWith('https:'));
  }
}
