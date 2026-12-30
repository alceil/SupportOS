import { Injectable } from '@nestjs/common';
import type { ClientToServerEvents, ServerToClientEvents } from '@supportos/shared-types';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import type { SocketUser } from './socket-user.js';

export interface SocketData {
  user: SocketUser;
}
export type ChatServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>;
export type ChatSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>;

/** Names include the organization, so an ID alone never reaches into another tenant. */
export const rooms = {
  agents: (organizationId: string) => `${organizationId}:agents`,
  customer: (organizationId: string, id: string) => `${organizationId}:customer:${id}`,
  conversation: (organizationId: string, id: string) => `${organizationId}:conversation:${id}`,
};

/**
 * Tells connected clients that something changed. Best effort by design: nothing here is
 * retried, because a client that misses an event finds out at its next read.
 */
@Injectable()
export class RealtimeService {
  private server?: ChatServer;

  attach(server: ChatServer): void {
    this.server = server;
  }

  /** Call after the transaction has committed, or clients would read the old state. */
  conversationChanged(organizationId: string, conversationId: string, customerId: string): void {
    this.server
      ?.to([rooms.agents(organizationId), rooms.customer(organizationId, customerId)])
      .emit('conversation:changed', { conversationId });
  }

  presenceChanged(
    organizationId: string,
    event: Parameters<ServerToClientEvents['presence']>[0],
  ): void {
    this.server?.to(rooms.agents(organizationId)).emit('presence', event);
  }
}
