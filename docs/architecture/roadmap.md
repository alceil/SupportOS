# Roadmap and risks

Phases follow the brief. "Exit check" is what must be demonstrated before moving on.

| Phase | Scope                       | Exit check                                                   |
| ----- | --------------------------- | ------------------------------------------------------------ |
| 1     | Monorepo and infrastructure | All processes report ready                                   |
| 2     | Auth and multi-tenancy      | Cross-tenant requests fail in tests                          |
| 3     | Tickets and conversations   | Invalid transitions rejected; each change audited            |
| 4     | Real-time chat              | No loss or duplicates across a reconnect                     |
| 5     | Inbox and dashboard         | An agent can work a ticket end to end                        |
| 6     | SLA management              | A breach is detected with no browser open                    |
| 7     | Knowledge base and RAG      | Answers cite real chunks; weak evidence gives "I don't know" |
| 8     | Classification and drafts   | Output is schema-valid; corrections are stored               |
| 9     | LangGraph agents            | A killed run resumes from its checkpoint                     |
| 10    | Tools and handoff           | Unauthorized tools blocked; AI silent after takeover         |
| 11    | Memory and context          | Context stays within its token budget                        |
| 12    | Evaluation and guardrails   | A worse prompt fails the regression run                      |
| 13    | Background processing       | A killed consumer loses nothing                              |
| 14    | Embeddable widget           | Works on a third-party page with a strict CSP                |
| 15    | Testing, security, tracing  | The full E2E scenario passes                                 |
| 16    | Docker, CI/CD, deployment   | The whole stack starts from Compose                          |

## Ordering change

Phases 6 to 9 need queues and the transactional outbox, which the brief puts in Phase 13. Agreed on 28 December 2026: the outbox and an idempotent consumer are built in Phase 3, and Phase 13 covers hardening (retry tiers, dead-letter replay, load tests). Adding an outbox later would mean rewriting every write path.

Message attachments move to Phase 4, where the chat that uploads them is built.

## Risks

| Risk                                      | Mitigation                                                                                            |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Tenant data leak                          | Phase 2: tenant-scoped data access, with PostgreSQL row-level security as a second layer              |
| Prompt injection through messages or docs | Permissions checked in application code, not prompts; tool allowlists; approval for sensitive actions |
| AI replies after a human takes over       | Phase 10: control state checked in the same transaction that saves the AI's message                   |
| Duplicate messages and jobs               | Client message IDs with unique constraints; idempotent consumers                                      |
| Poison messages looping                   | Consumers use `reject`, not `nack`, to requeue (ADR 0004)                                             |
| Vector search returns too few results     | Phase 7: tenant filters are applied after an approximate index scan, so measure recall                |
| LLM cost overrun                          | Token budgets and usage records from Phase 8                                                          |
| Toolchain drift                           | Exact pins (ADR 0002)                                                                                 |

## Main dependencies

NestJS 12, Next.js 16, React 19, Prisma 7, PostgreSQL 17 with pgvector, Redis 7.4, RabbitMQ 4, and Node 24. LangGraph, LangChain and provider SDKs are added in Phases 8 and 9. Phase 4 added S3-compatible storage. Phase 7 needs an embedding provider key.
