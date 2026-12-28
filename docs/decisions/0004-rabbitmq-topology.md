# 0004: RabbitMQ topology and redelivery

**Status:** accepted

**Decision.**

- One durable topic exchange, `supportos.events`, and one quorum queue per worker: `supportos.ai` and `supportos.background`.
- Each queue has a delivery limit of 5 and dead-letters to its own `.dlq` queue.
- Every process declares the whole topology at startup, so a message published before a worker first runs is still queued.
- **Consumers return failed messages with `reject(message, true)`, not `nack(message, false, true)`.**

**Why `reject`.** Measured on RabbitMQ 4.4.2 with a delivery limit of 3:

| How the consumer fails | Deliveries          | Dead-lettered |
| ---------------------- | ------------------- | ------------- |
| `nack` with requeue    | 12, then we stopped | No            |
| `reject` with requeue  | 4                   | Yes           |
| Channel closes         | 4                   | Yes           |

A requeueing `nack` does not count as a failure, so a poison message would loop forever. `packages/platform/test/rabbitmq.int-spec.ts` guards the behaviour we rely on.

**Consequences.** Redelivery is immediate, with no backoff; Phase 13 adds delayed retries. Changing a queue's arguments requires deleting or renaming it, because RabbitMQ rejects a mismatched declaration.
