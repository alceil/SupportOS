# Tickets, conversations and reliable messaging

The API code is in `apps/api/src/support`; the worker's is in `apps/background-worker/src`.

## The model

A **conversation** is what was said between a customer and the team. A **ticket** is a piece of work with an owner and a status. They are separate because one conversation can raise two problems, and a problem reported by phone has no conversation at all.

Three things that look similar are stored apart on purpose:

| Record        | Who may see it    | Why it is separate                                                        |
| ------------- | ----------------- | ------------------------------------------------------------------------- |
| Message       | Customer and team | The transcript. Cannot be edited                                          |
| Internal note | Team only         | A different table, so no forgotten filter can show one to a customer      |
| Ticket event  | Team only         | The history. The application's database role cannot change or delete rows |

## Ticket lifecycle

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> IN_PROGRESS
  OPEN --> WAITING_FOR_CUSTOMER
  OPEN --> WAITING_FOR_INTERNAL_TEAM
  OPEN --> RESOLVED
  IN_PROGRESS --> WAITING_FOR_CUSTOMER
  IN_PROGRESS --> WAITING_FOR_INTERNAL_TEAM
  IN_PROGRESS --> RESOLVED
  WAITING_FOR_CUSTOMER --> IN_PROGRESS : also when the customer writes
  WAITING_FOR_CUSTOMER --> WAITING_FOR_INTERNAL_TEAM
  WAITING_FOR_CUSTOMER --> RESOLVED
  WAITING_FOR_INTERNAL_TEAM --> IN_PROGRESS
  WAITING_FOR_INTERNAL_TEAM --> WAITING_FOR_CUSTOMER
  WAITING_FOR_INTERNAL_TEAM --> RESOLVED
  RESOLVED --> OPEN : reopened, also when the customer writes
  RESOLVED --> CLOSED
  CLOSED --> [*]
```

**What it is.** A finite state machine: a fixed set of statuses and a table of allowed moves (`TICKET_TRANSITIONS` in `packages/shared-types/src/tickets.ts`). Anything not in the table is refused with `409`.

**Why.** Later phases build on these statuses. An SLA clock pauses while waiting for the customer, and an AI agent must not close a ticket nobody resolved. If any status could follow any other, each of those features would need its own defences.

**Alternatives.** A workflow engine or per-organization statuses, as in Jira, are more flexible, but every rule then has to cope with statuses it has never heard of. A library such as XState helps with nested or parallel states; a table is enough here.

**Closing.** `RESOLVED` means the team thinks it is done and can be undone. `CLOSED` is final. Merging a duplicate is the one exception: it closes a ticket from any status and links it to the one that continues.

## Concepts

### Row locks

Two agents can act on one ticket in the same instant. `lockTicket` uses `SELECT … FOR UPDATE`, so the second waits, then sees the first one's result and is checked against it. Without the lock, both could read `RESOLVED` and then close _and_ reopen the ticket.

Locks bring the risk of deadlock: two transactions each waiting for the other. The cure is one fixed order, which is why merging locks the two tickets in ID order and assignment locks the team, then the person, then the ticket.

**Alternative.** Optimistic locking stores a version number and rejects a write based on an old one. It suits long edits in a form and may join in Phase 5. For changes that take milliseconds, waiting is simpler than asking the client to retry.

### Idempotent messages

A phone loses signal after sending a message. Did it arrive? The only safe answer is to send it again, so the client attaches a `clientMessageId` and the server saves each ID once. Repeating the request returns the original message.

### Message sequence numbers

Messages in a conversation are numbered 1, 2, 3 under a lock on the conversation. Timestamps cannot do this: two messages can share one, and a transaction that started earlier can commit later. With gapless numbers, a client that has message 7 asks for `?after=7` and knows it missed nothing. Phase 4's reconnection depends on it. The cost is that messages in _one_ conversation are saved one at a time.

### Keyset pagination

`OFFSET 10000` makes the database read and discard 10,000 rows, and a new ticket shifts every page. We ask for "the 25 tickets before number 412" instead, which an index answers directly. The cost is that you cannot jump to page 40.

## Reliable messaging

```mermaid
sequenceDiagram
  participant A as API
  participant D as PostgreSQL
  participant R as Relay (worker)
  participant Q as RabbitMQ
  participant C as Consumer (worker)
  A->>D: one transaction: change the ticket + insert the event
  loop every 500 ms
    R->>D: take unpublished events (SKIP LOCKED)
    R->>Q: publish
    Q-->>R: confirmed
    R->>D: mark as published
  end
  Q->>C: deliver
  C->>D: one transaction: claim the event ID + do the work
  C->>Q: acknowledge
```

### What happens when something fails

| Failure                                        | Result                                                      |
| ---------------------------------------------- | ----------------------------------------------------------- |
| The API stops before committing                | No change and no event                                      |
| RabbitMQ is down                               | Requests still work. Events wait in the table               |
| The relay stops after publishing               | Published again; the consumer has already claimed it        |
| The consumer stops halfway                     | Its transaction rolls back, claim included. Delivered again |
| The mail server is down                        | Retried after 1, 2, 4, 8 and 16 seconds, then dead-lettered |
| The worker stops between sending and recording | The email is sent twice. See `EventHandler.sendEmail`       |

### Exactly once

No system can _deliver_ exactly once: after a lost acknowledgement, the sender cannot know whether to repeat. What we can have is delivery at least once, plus consumers for which the second copy changes nothing. This works perfectly when the work is a database change, because the claim and the work commit together. It cannot work perfectly for an outside effect such as an email. There you choose between possibly twice and possibly never; we chose twice.

The assignment notice shows how to shrink that gap. Its consumer does not send an email. It claims the event and queues an email in one transaction, so only the last, smallest step is exposed.

The decision and its alternatives are in [ADR 0006](../decisions/0006-transactional-outbox.md).

### Adding a consumer

1. Bind the event type to a queue in `packages/platform/src/rabbitmq/topology.ts`.
2. Handle it in the worker. Call `claimEvent` first, in the same transaction as the work.
3. Read current data instead of trusting that the event is recent.
