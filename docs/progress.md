# Progress

## Phase 1: Architecture, monorepo and infrastructure (complete, 28 December 2026)

Built:

- pnpm workspace with five apps and five shared packages.
- Dashboard with a live system status page; widget shell that only configured sites may embed.
- NestJS API with validated configuration, structured logs, correlation IDs, security headers, CORS, OpenAPI and health checks.
- AI and background workers that connect to their infrastructure and report health. They do not consume messages yet.
- Docker Compose with PostgreSQL and pgvector, Redis, and RabbitMQ.
- RabbitMQ exchanges, queues and dead-letter queues.
- Prisma with a first migration that enables pgvector.

Problems found while testing:

- RabbitMQ 4 does not count a requeueing `nack` toward the delivery limit, so failing messages would loop forever. Consumers must use `reject` (ADR 0004).
- The widget's list of allowed sites accepted a `;`, which could add a rule to its security policy. Fixed with a strict origin pattern.
- Refused connections were logged with an empty reason. Fixed in `describeError`.

Deliberately not included:

- Database models. Each arrives with the phase that uses it.
- `packages/ai-core` and `packages/ui`, until they have content.
- MinIO (Phase 7), and application Dockerfiles and CI (Phase 16).

## Phase 2: Authentication and multi-tenancy (complete, 28 December 2026)

Built:

- Registration with email confirmation, login, logout, password reset, and a list of active sessions.
- 10-minute access tokens, single-use refresh tokens with replay detection, and Argon2id password hashing.
- Organizations, email invitations, six roles with permissions, and an append-only audit log.
- Tenant isolation in the API guards and, separately, in PostgreSQL row-level security.
- CSRF protection, and rate limits stored in Redis.
- Dashboard pages for all of the above, with an organization switcher.
- Playwright browser tests, and a separate test database.

Known limitations:

- Emails are sent straight from the API. One is lost if the process stops mid-send, and has to be requested again. Phase 3's outbox fixes this.
- If Redis is down, rate limiting stops and requests are allowed, so that people can still sign in.
- Behind a load balancer, it must overwrite `X-Forwarded-For`, or clients could dodge the per-address limits. Login attempts are limited per address and account only, so a large botnet could still guess slowly.
- Used refresh tokens and ended sessions are never deleted yet. A cleanup job belongs with background processing.

Moved to later phases:

- Customer authentication for the widget (Phase 4), because customers do not exist until Phase 3.
- Support teams (Phase 3), where ticket assignment first needs them.

## Phase 3: Tickets and conversations (complete, 29 December 2026)

Built:

- Customers with profiles, support teams, conversations and messages.
- Tickets with an enforced status machine, assignment to people and teams, priority, tags, internal notes, merging, filters and search. Every change is recorded in an append-only history.
- A customer's message moves a waiting ticket back to in progress and reopens a resolved one.
- The transactional outbox, a relay that publishes to RabbitMQ, and consumers that retry with a growing delay and tolerate duplicates.
- All email now goes through the outbox, encrypted while it waits. People are emailed when someone assigns them a ticket.
- Tests use their own RabbitMQ virtual host as well as their own database.

Problems found while building:

- The RabbitMQ client library acknowledges on whichever channel is current. After a reconnect that could have acknowledged, and lost, a different message. Our consumer keeps each message with the channel it came from.
- PostgreSQL checks foreign keys without applying row-level security, so a plain key would accept another tenant's customer. All keys between tenant tables now include the organization.

Known limitations:

- API only. The dashboard pages for tickets are Phase 5.
- Agents can record what customers say elsewhere, such as on the phone. Such messages show who recorded them.
- If the worker dies between sending an email and recording that, the email is sent twice.
- A message that fails six times lands in the dead-letter queue. Nothing raises an alert or replays it until Phase 13.
- While a failed event waits to be retried, it occupies one of the worker's 10 slots. Phase 13 moves the waiting into the broker.
- Ticket search scans subjects. It needs a trigram index before an organization has hundreds of thousands of tickets.
- Used refresh tokens and ended sessions are still never deleted.

Moved: message attachments to Phase 4.

## Phase 4: Real-time chat (complete, 30 December 2026)

Built:

- A customer chat page and an agent inbox that update live: messages, typing, online status and read receipts.
- Customer sessions without accounts, for organizations that switch chat on.
- Socket.IO with tokens checked in the handshake and again every 30 seconds, across several API processes through Redis.
- Catching up after a disconnection, and sending again without duplicates, in a shared `chat-client` package.
- Conversation assignment, and an availability switch for agents.
- Attachments up to 5 MB, checked by content, in private S3-compatible storage. Files never sent are deleted after a day.

Problems found while building:

- Two identical requests to start a conversation, at the same instant, could make one fail with a false conflict. Repeats of one message now wait for each other.
- Refusing a large upload early cut the connection, so the browser could not show why. The rest is now read and thrown away first.
- The Socket.IO Redis adapter ignores failed commands. With Redis down, that would have stopped the API process.
- MinIO no longer publishes community images. Local storage is SeaweedFS instead.

Known limitations:

- A visitor who changes browser or clears its data becomes a new customer. Phase 14 adds identities signed by the organization.
- Each organization has one chat page, opened by its address. The script that embeds it in other websites, with a list of allowed sites, is Phase 14.
- Customers are not emailed when an answer arrives after they leave.
- New chats are not assigned automatically; agents take them.
- Files are not scanned for viruses.
- The inbox lists the 50 most recent conversations and cannot search. Phase 5 extends it.
- When someone is removed, their open socket closes within 30 seconds, not at once. It carries no message content.
- Expired customer sessions are not deleted yet.

## Next: Phase 5, inbox and dashboard

Waiting for approval.
