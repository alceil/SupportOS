import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { API_ENV, type ApiEnv } from '../env.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence. Browsers attach cookies automatically, but they also attach a truthful
 * Origin header to state-changing requests, which page scripts cannot forge. A missing
 * header means the caller is not a browser, so there are no ambient cookies to abuse.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowed: ReadonlySet<string>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.allowed = new Set([
      env.DASHBOARD_URL,
      // Lets the Swagger page call the API during development.
      ...(env.NODE_ENV === 'production' ? [] : [`http://localhost:${env.API_PORT}`]),
    ]);
  }

  canActivate(context: ExecutionContext): boolean {
    const { method, headers } = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(method)) return true;
    if (headers.origin === undefined || this.allowed.has(headers.origin)) return true;
    throw new ForbiddenException({
      code: 'ORIGIN_NOT_ALLOWED',
      message: 'This site may not make changes.',
    });
  }
}
