import { Injectable, Logger } from '@nestjs/common';
import { describeError, RedisService } from '@supportos/platform';

export interface Person {
  organizationId: string;
  kind: 'customer' | 'agent';
  id: string;
}

/** An entry that is not refreshed for this long belongs to an instance that died. */
const EXPIRY_MS = 90_000;

const keyOf = ({ organizationId, kind, id }: Person) => `presence:${organizationId}:${kind}:${id}`;

/**
 * Who has a socket open, across all API instances. Each person has a sorted set of their
 * sockets, scored by when the entry expires: two tabs are two entries, so closing one does
 * not make them look offline.
 *
 * Kept in Redis because it changes constantly and is worthless after a restart. If Redis is
 * down, everyone simply appears offline.
 */
@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);

  constructor(private readonly redis: RedisService) {}

  /** Also call this regularly while the sockets stay open. */
  async record(sockets: { person: Person; socketId: string }[]): Promise<void> {
    if (sockets.length === 0) return;
    const commands = this.redis.client.multi();
    const now = Date.now();
    for (const { person, socketId } of sockets) {
      const key = keyOf(person);
      commands.zadd(key, now + EXPIRY_MS, socketId);
      commands.zremrangebyscore(key, '-inf', now);
      commands.pexpire(key, EXPIRY_MS);
    }
    await this.tolerate(commands.exec());
  }

  async remove(person: Person, socketId: string): Promise<void> {
    await this.tolerate(this.redis.client.zrem(keyOf(person), socketId));
  }

  /** Which of these people are online. */
  async online(
    organizationId: string,
    kind: Person['kind'],
    ids: string[],
  ): Promise<ReadonlySet<string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Set();
    const commands = this.redis.client.pipeline();
    for (const id of unique) {
      commands.zcount(keyOf({ organizationId, kind, id }), Date.now(), '+inf');
    }
    const counts = await this.tolerate(commands.exec());
    return new Set(unique.filter((_, i) => Number(counts?.[i]?.[1] ?? 0) > 0));
  }

  private async tolerate<T>(command: Promise<T>): Promise<T | null> {
    try {
      return await command;
    } catch (error) {
      this.logger.warn(`Presence is unavailable: ${describeError(error)}`);
      return null;
    }
  }
}
