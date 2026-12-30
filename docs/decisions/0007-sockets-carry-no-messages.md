# 0007: Sockets announce changes and carry no messages

**Status:** accepted (December 2026)

## Context

The brief asks for real-time chat in which messages are saved before they are confirmed, and nothing is lost or duplicated across a reconnection. It warns against treating WebSocket delivery as guaranteed.

## Decision

- Messages are sent and read over HTTP only. The `201` response, given after the commit, is the acknowledgement.
- Sockets carry `conversation:changed` with an ID, plus typing and presence.
- Clients read what comes after their last sequence number, on every event, on reconnecting, and on a timer.
- Events are sent after the commit and never retried.

## Alternatives

| Option                                   | Why not                                                                                                                                                     |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Send and receive messages on the socket  | Needs its own acknowledgements, validation, rate limits and authorization, and still needs the HTTP read for history and gaps: two paths that must agree    |
| Socket.IO connection state recovery      | Replays events missed in a short disconnection. It does not work with the Redis pub/sub adapter, and does not cover a server restart or a long absence      |
| Announce through the outbox and RabbitMQ | Survives a crash between commit and event, but adds up to half a second to each message. The client's timer already covers that rare case within 30 seconds |
| Server-Sent Events                       | Enough for the events, but typing would need requests in the other direction, and the brief asks for Socket.IO                                              |

## Consequences

- One extra HTTP read per message per viewer.
- Losing Redis or every socket makes chat slower, not wrong.
- Authorization of message content exists once, in the HTTP routes.
