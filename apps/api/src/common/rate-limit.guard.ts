import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type RateLimit, RateLimiter } from '@supportos/platform';
import type { Request } from 'express';

const RATE_LIMIT = 'supportos:rate-limit';

/** Limits requests per client address. */
export const LimitByIp = (limit: number, windowSeconds: number) =>
  SetMetadata(RATE_LIMIT, { limit, windowSeconds } satisfies RateLimit);

export const tooManyRequests = () =>
  new HttpException(
    { code: 'RATE_LIMITED', message: 'Too many attempts. Wait a few minutes, then try again.' },
    HttpStatus.TOO_MANY_REQUESTS,
  );

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.get<RateLimit | undefined>(RATE_LIMIT, context.getHandler());
    if (!rule) return true;
    const route = `${context.getClass().name}.${context.getHandler().name}`;
    const { ip } = context.switchToHttp().getRequest<Request>();
    if (!(await this.limiter.allow(`${route}:${ip}`, rule))) throw tooManyRequests();
    return true;
  }
}
