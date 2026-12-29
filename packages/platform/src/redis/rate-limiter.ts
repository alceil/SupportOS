import { Injectable, Logger } from '@nestjs/common';
import { describeError } from '../logging/describe-error.js';
import { RedisService } from './redis.module.js';

export interface RateLimit {
  limit: number;
  windowSeconds: number;
}

// INCR and EXPIRE must be one step: a crash between them would leave a counter that
// never expires, locking the caller out for good.
const HIT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count`;

/** Fixed-window counter, shared by every API instance. */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(private readonly redis: RedisService) {}

  /** Counts one attempt and returns whether it is within the limit. */
  async allow(key: string, { limit, windowSeconds }: RateLimit): Promise<boolean> {
    try {
      const count = await this.redis.client.eval(HIT, 1, `ratelimit:${key}`, windowSeconds);
      return Number(count) <= limit;
    } catch (error) {
      // Fails open: losing Redis should not lock everyone out of their account.
      this.logger.error(`Rate limiting unavailable: ${describeError(error)}`);
      return true;
    }
  }
}
