import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '@supportos/platform';
import {
  emailOnlySchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput,
  type VerifyEmailInput,
} from '@supportos/shared-types';
import type { Request, Response } from 'express';
import { LimitByIp } from '../common/rate-limit.guard.js';
import { ApiZodBody, ZodPipe } from '../common/zod.js';
import { API_ENV, type ApiEnv } from '../env.js';
import { Client, CurrentPrincipal, type Principal } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { clearSessionCookies, readCookie, REFRESH_COOKIE, setSessionCookies } from './cookies.js';
import { type ClientInfo, SessionService } from './session.service.js';

const QUARTER_HOUR = 15 * 60;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly secure: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    @Inject(API_ENV) env: ApiEnv,
  ) {
    this.secure = env.DASHBOARD_URL.startsWith('https:');
  }

  @Public()
  @LimitByIp(20, QUARTER_HOUR)
  @Post('register')
  @HttpCode(202)
  @ApiZodBody(registerSchema)
  async register(@Body(new ZodPipe(registerSchema)) body: RegisterInput): Promise<void> {
    await this.auth.register(body);
  }

  @Public()
  @LimitByIp(10, QUARTER_HOUR)
  @Post('resend-verification')
  @HttpCode(202)
  @ApiZodBody(emailOnlySchema)
  async resend(@Body(new ZodPipe(emailOnlySchema)) body: { email: string }): Promise<void> {
    await this.auth.resendVerification(body.email);
  }

  @Public()
  @LimitByIp(20, QUARTER_HOUR)
  @Post('verify-email')
  @HttpCode(204)
  @ApiZodBody(verifyEmailSchema)
  async verifyEmail(
    @Body(new ZodPipe(verifyEmailSchema)) body: VerifyEmailInput,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    setSessionCookies(res, await this.auth.verifyEmail(body, client), this.secure);
  }

  @Public()
  @LimitByIp(50, QUARTER_HOUR)
  @Post('login')
  @HttpCode(204)
  @ApiZodBody(loginSchema)
  async login(
    @Body(new ZodPipe(loginSchema)) body: LoginInput,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    setSessionCookies(res, await this.auth.login(body, client), this.secure);
  }

  @Public()
  @Post('refresh')
  @HttpCode(204)
  async refresh(
    @Req() req: Request,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const token = readCookie(req, REFRESH_COOKIE);
    if (!token) throw new UnauthorizedException({ code: 'SESSION_ENDED', message: 'Sign in.' });
    try {
      setSessionCookies(res, await this.sessions.refresh(token, client), this.secure);
    } catch (error) {
      if (error instanceof UnauthorizedException) clearSessionCookies(res, this.secure);
      throw error;
    }
  }

  /** Public, so that signing out still works after the access token has expired. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = readCookie(req, REFRESH_COOKIE);
    if (token) await this.sessions.endByRefreshToken(token);
    clearSessionCookies(res, this.secure);
  }

  @Public()
  @LimitByIp(10, QUARTER_HOUR)
  @Post('forgot-password')
  @HttpCode(202)
  @ApiZodBody(emailOnlySchema)
  async forgot(@Body(new ZodPipe(emailOnlySchema)) body: { email: string }): Promise<void> {
    await this.auth.forgotPassword(body.email);
  }

  @Public()
  @LimitByIp(20, QUARTER_HOUR)
  @Post('reset-password')
  @HttpCode(204)
  @ApiZodBody(resetPasswordSchema)
  async reset(
    @Body(new ZodPipe(resetPasswordSchema)) body: ResetPasswordInput,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.resetPassword(body, client);
  }

  @Get('me')
  me(@CurrentPrincipal() principal: Principal) {
    return this.auth.currentUser(principal);
  }

  @Get('sessions')
  listSessions(@CurrentPrincipal() principal: Principal) {
    return this.sessions.list(principal.id, principal.sessionId);
  }

  @Delete('sessions/:sessionId')
  @HttpCode(204)
  async endSession(
    @CurrentPrincipal() principal: Principal,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ): Promise<void> {
    if ((await this.sessions.end(principal.id, [sessionId])) === 0) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'That session has ended.' });
    }
  }
}
