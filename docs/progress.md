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

## Next: Phase 2, authentication and multi-tenancy

Waiting for approval. The queue ordering question in the [roadmap](architecture/roadmap.md) should be settled before Phase 3.
