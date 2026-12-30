import { type BeforeApplicationShutdown, Logger } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import { PrismaService } from '@supportos/database';
import { describeError } from '@supportos/platform';
import { z } from 'zod';
import { PresenceService } from './presence.service.js';
import { type ChatServer, type ChatSocket, RealtimeService, rooms } from './realtime.service.js';
import { type SocketUser, SocketUsers } from './socket-user.js';

/** Shorter than the presence expiry, so one missed round does not make people blink. */
const CHECK_INTERVAL_MS = 30_000;
/** Far more than typing needs. A client above this is broken or hostile. */
const MAX_EVENTS_PER_CHECK = 300;

/**
 * The socket side of chat: who is connected, and who is typing. Messages are not handled
 * here; they are sent and read over HTTP.
 *
 * Handlers are registered on the socket, not with @SubscribeMessage, because Nest would run
 * the global HTTP guards for those. Access is decided once in the handshake instead.
 */
@WebSocketGateway()
export class RealtimeGateway
  implements
    OnGatewayInit<ChatServer>,
    OnGatewayConnection<ChatSocket>,
    OnGatewayDisconnect<ChatSocket>,
    BeforeApplicationShutdown
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private server?: ChatServer;
  private timer?: NodeJS.Timeout;
  private readonly eventCounts = new WeakMap<ChatSocket, number>();

  constructor(
    private readonly db: PrismaService,
    private readonly users: SocketUsers,
    private readonly realtime: RealtimeService,
    private readonly presence: PresenceService,
  ) {}

  afterInit(server: ChatServer): void {
    this.server = server;
    this.realtime.attach(server);
    // Runs before the connection is accepted, so a stranger never has an open socket.
    server.use((socket, next) => {
      this.users.authenticate(socket.handshake.auth).then(
        (user) => {
          if (!user) return next(new Error('NOT_AUTHENTICATED'));
          socket.data.user = user;
          next();
        },
        (error: unknown) => {
          this.logger.error(`Could not authenticate a socket: ${describeError(error)}`);
          next(new Error('UNAVAILABLE'));
        },
      );
    });
    this.timer = setInterval(() => void this.checkSockets(), CHECK_INTERVAL_MS);
  }

  beforeApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async handleConnection(socket: ChatSocket): Promise<void> {
    const { user } = socket.data;
    const { organizationId, kind, id } = user;
    // Before the first await: the client may read right after connecting, and must already
    // be told about anything that changes from then on.
    void socket.join(
      kind === 'agent' ? rooms.agents(organizationId) : rooms.customer(organizationId, id),
    );
    socket.use((_, next) => {
      const count = (this.eventCounts.get(socket) ?? 0) + 1;
      this.eventCounts.set(socket, count);
      if (count > MAX_EVENTS_PER_CHECK) socket.disconnect(true);
      else next();
    });
    socket.on('join', (conversationId, acknowledge) => {
      if (typeof acknowledge !== 'function') return;
      this.join(socket, conversationId).then(acknowledge, (error: unknown) => {
        this.logger.error(`Could not join a conversation: ${describeError(error)}`);
        acknowledge(false);
      });
    });
    socket.on('leave', (conversationId) => {
      void socket.leave(rooms.conversation(organizationId, String(conversationId)));
    });
    socket.on('typing', (conversationId) => this.typing(socket, conversationId));

    await this.presence.record([{ person: user, socketId: socket.id }]);
    if (socket.connected) this.realtime.presenceChanged(organizationId, { kind, id, online: true });
    else await this.handleDisconnect(socket); // Left while being recorded.
  }

  async handleDisconnect(socket: ChatSocket): Promise<void> {
    const { user } = socket.data;
    const { organizationId, kind, id } = user;
    await this.presence.remove(user, socket.id);
    const online = await this.presence.online(organizationId, kind, [id]);
    // Another tab may still be open.
    if (!online.has(id)) this.realtime.presenceChanged(organizationId, { kind, id, online: false });
  }

  /** Closes sockets whose session has ended, and keeps the rest marked as online. */
  async checkSockets(): Promise<void> {
    const alive: { person: SocketUser; socketId: string }[] = [];
    for (const socket of this.server?.sockets.sockets.values() ?? []) {
      this.eventCounts.delete(socket);
      try {
        const user = await socket.data.user.recheck();
        if (!user) {
          socket.disconnect(true);
          continue;
        }
        socket.data.user = user;
      } catch (error) {
        // The database is unreachable. Dropping everyone would only add load to it.
        this.logger.warn(`Could not check a socket: ${describeError(error)}`);
      }
      if (socket.connected) alive.push({ person: socket.data.user, socketId: socket.id });
    }
    await this.presence.record(alive);
  }

  private async join(socket: ChatSocket, conversationId: unknown): Promise<boolean> {
    const id = z.uuid().safeParse(conversationId);
    if (!id.success) return false;
    const { organizationId, kind, id: userId } = socket.data.user;
    const allowed = await this.db.asTenant(organizationId, (tx) =>
      tx.conversation.count({
        where: { id: id.data, organizationId, ...(kind === 'customer' && { customerId: userId }) },
      }),
    );
    if (allowed === 0) return false;
    await socket.join(rooms.conversation(organizationId, id.data));
    return true;
  }

  /** Only for conversations joined before, which is where access was checked. */
  private typing(socket: ChatSocket, conversationId: string): void {
    const { organizationId, kind, name, canWrite } = socket.data.user;
    const room = rooms.conversation(organizationId, String(conversationId));
    if (!canWrite || !socket.rooms.has(room)) return;
    // Volatile: dropped if a client is not ready. A late "is typing" would be wrong anyway.
    socket.to(room).volatile.emit('typing', {
      conversationId,
      author: kind === 'agent' ? 'AGENT' : 'CUSTOMER',
      name,
    });
  }
}
