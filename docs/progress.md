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

## Next: Phase 3, tickets and conversations

Waiting for approval. Includes the transactional outbox, as agreed in the [roadmap](architecture/roadmap.md).
