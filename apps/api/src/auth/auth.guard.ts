import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC } from '@supportos/platform';
import type { Request } from 'express';
import { ACCESS_COOKIE, readCookie } from './cookies.js';
import { type ClientInfo, SessionService } from './session.service.js';

export interface Principal {
  id: string;
  email: string;
  name: string;
  sessionId: string;
}

export type AuthenticatedRequest = Request & { principal?: Principal };

/** Applied to every route. A route is open only if it says so with @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = readCookie(request, ACCESS_COOKIE);
    const principal = token ? await this.sessions.authenticate(token) : null;
    if (!principal) {
      throw new UnauthorizedException({
        code: 'NOT_AUTHENTICATED',
        message: 'Sign in to continue.',
      });
    }
    request.principal = principal;
    return true;
  }
}

export const CurrentPrincipal = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const { principal } = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!principal) throw new Error('CurrentPrincipal was used on a public route');
  return principal;
});

export const Client = createParamDecorator((_: unknown, context: ExecutionContext): ClientInfo => {
  const request = context.switchToHttp().getRequest<Request>();
  return { ipAddress: request.ip, userAgent: request.headers['user-agent'] };
});
