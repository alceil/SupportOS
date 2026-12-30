# Architecture

SupportOS is a modular monolith with two workers. One deployable API owns every business rule; workers exist because their workloads differ (slow, retryable, bursty), not to split the domain.

```mermaid
flowchart LR
  Agent[Support agent] --> Dash[Dashboard<br/>Next.js :3400]
  Customer --> Site[Customer's website] --> Widget[Widget iframe<br/>Next.js :3401]
  Dash -->|HTTP + Socket.IO| API[NestJS API :4400<br/>rules, authorization, state]
  Widget -->|HTTP + Socket.IO| API
  API --> PG[(PostgreSQL + pgvector)]
  API --> Redis[(Redis)]
  API --> Files[(S3-compatible storage)]
  API -->|outbox| MQ{{RabbitMQ}}
  MQ --> AI[AI worker :4410<br/>LangGraph]
  MQ --> BG[Background worker :4420<br/>outbox relay, email; later SLA, ingestion]
  AI -->|validated tool calls| API
  AI --> LLM[LLM providers]
  BG --> PG
  BG --> Files
```

The outbox and the background worker's email delivery work as of Phase 3 ([how](tickets.md#reliable-messaging)). Chat over HTTP and Socket.IO works as of Phase 4 ([how](chat.md)). Tool calls and LLM providers arrive in later phases.

## Rules the structure enforces

- **Only application services change business data.** The AI worker has no `DATABASE_URL`, so it cannot bypass the API ([ADR 0003](../decisions/0003-ai-worker-has-no-database-access.md)).
- **PostgreSQL is the source of truth.** Losing Redis may cost performance or presence, never messages or tickets.
- **A socket event is a hint, not a record.** Messages are saved before they are acknowledged, and sockets only say that something changed ([ADR 0007](../decisions/0007-sockets-carry-no-messages.md)).
- **Tenant identity comes from the verified token**, never from a request parameter (Phase 2).

## Packages

| Package                  | Purpose                                                          |
| ------------------------ | ---------------------------------------------------------------- |
| `packages/shared-types`  | Zod schemas for data that crosses the network                    |
| `packages/platform`      | Env validation, logging, Redis, RabbitMQ, storage, health checks |
| `packages/chat-client`   | Keeps a conversation in step with the server, in browsers        |
| `packages/database`      | Prisma schema, migrations and client                             |
| `packages/eslint-config` | Lint rules for Node and Next.js                                  |
| `packages/tsconfig`      | Compiler settings for Node and Next.js                           |

`platform` and `database` are additions to the suggested layout: three processes need the same infrastructure code. `ai-core` (Phase 8) and `ui` (when the widget and dashboard first share a component) will be created when they have real content.

## Concepts in the Phase 1 code

**Modular monolith.** Modules have explicit boundaries but share one process and database, so a ticket and its audit event can commit in one transaction. Microservices would replace that with sagas and network failures, in exchange for independent scaling we do not need. The cost is discipline: nothing physically stops one module from reaching into another.

**Dependency injection and dynamic modules.** Nest builds the object graph from constructor types. `RedisModule.forRoot(url)` returns a module configured at runtime, so no module reads `process.env` itself and tests can start the real app with a deliberately broken dependency. See `apps/api/test/app.int-spec.ts`.

**Liveness and readiness.** `/health/live` asks whether to restart the process; `/health/ready` asks whether to send it traffic. If liveness checked the database, a database outage would restart every healthy instance and slow recovery.

**Topics, queues and dead letters.** Publishers send to an exchange with a routing key such as `ai.classify`, and bindings decide which queue receives it. Quorum queues replicate messages across broker nodes when clustered. A message that keeps failing moves to a dead-letter queue, where it can be inspected and replayed ([ADR 0004](../decisions/0004-rabbitmq-topology.md)).

**Server Components and streaming.** The dashboard home page runs on the server, so the API address never reaches the browser. The page shell is sent immediately and the status section streams in through `<Suspense>`.

**Contracts as runtime schemas.** TypeScript types disappear at runtime. The dashboard parses the API response with the same Zod schema the API's type comes from, so a mismatch fails at the boundary.
