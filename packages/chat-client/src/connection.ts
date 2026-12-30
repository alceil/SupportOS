import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SocketAuth,
} from '@supportos/shared-types';
import { io, type Socket } from 'socket.io-client';

export type ChatSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** A refused connection is retried by us; Socket.IO only retries lost ones. */
const REFUSED_RETRY_MS = 10_000;
/** Reads this often even when all seems well, which bounds how late a missed event can be. */
export const SAFETY_SYNC_MS = 30_000;
/** How often to read while there is no socket, for example behind a strict proxy. */
export const OFFLINE_SYNC_MS = 5_000;

/**
 * Opens a socket that keeps trying until closed. `authenticate` runs for every attempt, so a
 * short-lived token is always fresh.
 */
export function connectChat(url: string, authenticate: () => Promise<SocketAuth>): ChatSocket {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const socket: ChatSocket = io(url, {
    // The same choice as on the server: no long-polling, so no sticky sessions.
    transports: ['websocket'],
    forceNew: true,
    reconnectionDelayMax: 10_000,
    // An empty handshake is refused, and that is retried below.
    auth: (send) => void authenticate().then(send, () => send({})),
  });
  const reconnect = () => {
    clearTimeout(timer);
    timer = setTimeout(() => socket.connect(), REFUSED_RETRY_MS * (0.5 + Math.random()));
  };
  socket.on('connect_error', () => {
    if (!socket.active) reconnect();
  });
  socket.on('disconnect', (reason) => {
    // "io client disconnect" is our own `close`. After any other reason, come back.
    if (reason === 'io server disconnect') reconnect();
    if (reason === 'io client disconnect') clearTimeout(timer);
  });
  return socket;
}
