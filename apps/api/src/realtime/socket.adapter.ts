import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { describeError, RedisService } from '@supportos/platform';
import type { Server, ServerOptions } from 'socket.io';
import type { ApiEnv } from '../env.js';

type Redis = RedisService['client'];

/**
 * Configures the Socket.IO server. The Redis adapter copies each broadcast to every API
 * instance, because the agent and the customer are often connected to different ones.
 */
export class SocketAdapter extends IoAdapter {
  private readonly log = new Logger(SocketAdapter.name);
  private readonly origins: ReadonlySet<string>;
  private readonly redis: Redis;
  private connections: Redis[] = [];

  constructor(app: INestApplication, env: ApiEnv) {
    super(app);
    this.redis = app.get(RedisService).client;
    this.origins = new Set([env.DASHBOARD_URL, ...env.CORS_ORIGINS]);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    // Events published during an outage are dropped: stored up, they would only arrive stale.
    const publisher = this.connect(this.redis.duplicate(), ['publish']);
    // Subscriptions wait for the connection instead, so they are in place once it returns.
    const subscriber = this.connect(this.redis.duplicate({ maxRetriesPerRequest: null }), [
      'subscribe',
      'psubscribe',
      'unsubscribe',
      'punsubscribe',
    ]);
    return super.createIOServer(port, {
      ...options,
      // Without the long-polling fallback, a connection is one request to one instance, so
      // load balancers need no sticky sessions. Clients poll over HTTP if this is blocked.
      transports: ['websocket'],
      serveClient: false,
      // Clients only send IDs. Anything larger is a mistake or an attack.
      maxHttpBufferSize: 10_000,
      // Browsers do not apply CORS to WebSockets, so the origin is checked here.
      allowRequest: (request, decide) => {
        const { origin } = request.headers;
        decide(null, origin === undefined || this.origins.has(origin));
      },
      adapter: createAdapter(publisher, subscriber),
    } as ServerOptions);
  }

  override async dispose(): Promise<void> {
    for (const connection of this.connections) connection.disconnect();
    this.connections = [];
    await super.dispose();
  }

  /**
   * The adapter ignores the promises of the commands it sends. If Redis is down, each would
   * become an unhandled rejection and stop the process, so failures are caught here.
   * Meanwhile events still reach clients of this instance, and the others catch up.
   */
  private connect(
    connection: Redis,
    commands: ('publish' | 'subscribe' | 'psubscribe' | 'unsubscribe' | 'punsubscribe')[],
  ): Redis {
    connection.on('error', (error: Error) => {
      this.log.warn(`Redis connection error: ${describeError(error)}`);
    });
    for (const command of commands) {
      const send = (connection[command] as (...args: unknown[]) => Promise<unknown>).bind(
        connection,
      );
      Object.assign(connection, {
        [command]: (...args: unknown[]) =>
          send(...args).catch((error: unknown) => {
            this.log.warn(`Redis ${command} failed: ${describeError(error)}`);
          }),
      });
    }
    this.connections.push(connection);
    return connection;
  }
}
