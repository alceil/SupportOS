# Real-time chat

Server code: `apps/api/src/realtime` (sockets), `apps/api/src/chat` (the customer's side) and `apps/api/src/support` (messages and attachments). Browser code shared by the dashboard and the widget: `packages/chat-client`.

## The central idea: a doorbell, not a letterbox

A WebSocket can lose a message without either side noticing: the phone enters a tunnel, the server restarts, Redis blinks. So sockets never carry messages here. They only say "conversation X changed". The browser then asks over HTTP for everything after the last message it has.

```mermaid
sequenceDiagram
  participant C as Customer's browser
  participant A as API process 1
  participant D as PostgreSQL
  participant R as Redis
  participant B as API process 2
  participant G as Agent's browser
  C->>A: POST message (clientMessageId)
  A->>D: save as number 8, commit
  A-->>C: 201, which is the acknowledgement
  A->>R: "conversation X changed"
  R->>B: copy
  B->>G: "conversation X changed"
  G->>B: GET messages after 7
  B->>D: read
  B-->>G: message 8
```

**Why it is reliable.** Messages in a conversation are numbered 1, 2, 3 without gaps ([how](tickets.md#message-sequence-numbers)). "Give me what comes after 7" is therefore always the right question. A lost event is repaired by the next read; a repeated one reads nothing new; events in the wrong order do not matter. One code path serves new messages, reconnection and first load.

**What triggers a read.** An event, a new connection, returning to the tab, the browser coming back online, and a timer: every 30 seconds when connected, every 5 when not. The timer is the real guarantee. Chat still works, more slowly, where WebSockets are blocked entirely.

**The cost.** One extra request per message per viewer. In exchange, authorization is checked in one place at the moment of reading, and customer text never passes through Redis. If load ever demands it, the event could carry the message as a shortcut, with the read as the fallback.

The decision and its alternatives are in [ADR 0007](../decisions/0007-sockets-carry-no-messages.md).

## Sending

`ChatThread` in `packages/chat-client` mirrors the same idea. A message gets its ID when it is written and shows as "Sending…" until the server confirms it. If the answer is lost, the same message is sent again with the same ID, and the server saves each ID once. Messages leave one at a time, so they are saved in the order they were written.

| What goes wrong                           | What happens                                                      |
| ----------------------------------------- | ----------------------------------------------------------------- |
| The request never arrives                 | Sent again after 1, 2, 5, then every 10 seconds                   |
| It is saved, but the answer is lost       | Sent again; the server returns the saved one                      |
| The server refuses it                     | Marked "Not sent", with the reason. The next one continues        |
| The page is closed while it says Sending… | It may be lost. The person was told it had not been sent          |
| Two tabs, two devices                     | Each reads the same numbered list                                 |
| Redis is down                             | People on the same API process get events; others wait for a read |

`thread.spec.ts` sends 40 messages while 40 arrive, over a connection where 40% of requests and answers are lost, and checks that every one appears exactly once and in order.

## Who is a customer?

A visitor has no account. Starting a chat creates a customer and a random 256-bit token, of which only a hash is stored. Holding the token is what identifies them, so another browser is another customer.

A visitor is **never** matched to an existing customer by what they type. If typing `anna@example.com` showed Anna's conversations, anyone could read them. Phase 14 adds the safe version: the organization's own server signs who the visitor is.

Two things follow from the widget running inside other websites:

- **No cookies.** Browsers block them in frames from another site. The token travels in a header, so there is nothing for a hostile site to abuse and the CSRF check can be skipped (`@IgnoresCookies()`).
- **The organization ID in its address is public.** It chooses whose chat to open and proves nothing. Chat must be switched on by an admin first.

## Socket security

| Rule                                   | Where                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| No connection without a valid token    | A check in the handshake, before the socket opens                                                                  |
| Agents use a separate one-minute token | `POST …/socket-token`. Page scripts can see it, unlike the cookie, so it opens a socket and nothing else           |
| Other websites are refused             | `allowRequest` checks the origin. Browsers do not apply CORS to WebSockets, so forgetting this is a classic hole   |
| Tenants are separated                  | Room names start with the organization ID, which comes from the token                                              |
| Typing needs access to that thread     | Checked when joining; events for a conversation not joined are ignored                                             |
| Access can end while a socket is open  | Every socket is checked again every 30 seconds. Until then it could see only IDs and typing, never message content |
| Floods                                 | More than 300 events in 30 seconds closes the socket. A customer may send 30 messages a minute                     |

## Several API processes

The agent and the customer are usually connected to different processes. The Socket.IO **Redis adapter** publishes each event to Redis, and every process passes it to its own sockets.

Long-polling, Socket.IO's fallback, is switched off. It spreads one connection over many requests that must all reach the same process, which needs "sticky" load balancing. A WebSocket is a single request, so any process will do.

## Presence, availability and typing

**Online** means at least one socket is open. Redis holds a sorted set per person with one entry per socket, scored by when it expires. Two tabs are two entries, so closing one changes nothing. If a process crashes, its entries are not refreshed and vanish within 90 seconds. This is kept in Redis and not PostgreSQL because it changes constantly and is worthless after a restart.

**Available** is a person's own switch, stored in PostgreSQL. Customers see "Someone is here to help" when an agent is both online and available.

**Typing** is sent at most every 2 seconds and disappears after 4 without news. There is deliberately no "stopped typing" event, because it could get lost and leave someone typing forever.

**Read receipts** are one number per side: "the customer has seen everything up to 12". That replaces one row per message per reader.

## Assignment

The first agent to answer takes the conversation, and anyone who may reply can reassign it or hand it back. When a member leaves, their conversations become unassigned, just like their tickets. New chats are not handed out automatically yet, by workload or skill.

## Attachments

1. The browser uploads the file to the API, which checks access, reads at most 5 MB and stores it in S3-compatible storage.
2. The message lists the file IDs. Only the person who uploaded a file can send it, once, and in the conversation it was uploaded to.
3. Downloads go through the API as well, so each one is authorized. The bucket is never public.

The type is decided by the file's **content**, because its name and the browser's claim are chosen by the sender. HTML and SVG are served as plain text. Downloads also carry a policy that forbids them to run anything.

**Alternative: presigned URLs.** The browser uploads straight to storage with a signed address. That saves API bandwidth and suits large files. But the content can then only be checked afterwards, storage must be reachable from browsers, and a link works for whoever holds it. For small chat files, going through the API is simpler and stricter.

**Files never sent** are deleted by the background worker after a day. The database row is written before the file, so storage never holds a file nobody knows about. A PostgreSQL policy lets that job see unsent files only, across all organizations.

**Not done:** files are not scanned for viruses. Agents should treat them like any email attachment.

Local storage is SeaweedFS. MinIO, planned earlier, no longer publishes community images. The code uses only the S3 API, so Amazon S3, Cloudflare R2 and others work by changing the settings.
