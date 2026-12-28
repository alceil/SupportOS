# 0001: Modular monolith with two workers

**Status:** accepted

**Context.** The domain is tightly related: resolving a ticket touches its conversation, SLA clock and audit log. AI and document jobs take seconds to minutes and must not slow the API.

**Decision.** One NestJS API holds all domain modules. An AI worker and a background worker run as separate processes fed by RabbitMQ.

**Alternatives.** Microservices give independent scaling but need distributed transactions and more operations work. A single process is simplest, but one stuck LLM call would compete with chat traffic.

**Consequences.** Related changes commit in one transaction. Module boundaries rely on code review and lint rules. A module can be extracted later along the queue boundaries that already exist.
