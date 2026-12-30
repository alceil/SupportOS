# 0006: Transactional outbox

**Status:** accepted

**Context.** Changing a ticket and telling other processes about it involves two systems, PostgreSQL and RabbitMQ, that cannot commit together. Publishing after the commit loses the event if the process stops in between. Publishing before it announces changes that may be rolled back.

**Decision.**

- A change and its event are written in one database transaction. A relay in the background worker polls the `outbox_events` table every 500 ms, publishes with broker confirmation, and marks the row.
- Delivery is therefore at least once. Consumers record each event ID in `processed_events`, in the same transaction as their own work.
- Events carry IDs, not content.
- Emails are the exception: the whole email is queued, encrypted with `MAIL_ENCRYPTION_KEY`, because it contains sign-in tokens that are stored everywhere else only as hashes.

**Alternatives.**

- _Change data capture_ (Debezium reading the write-ahead log) avoids polling and scales further, but adds Kafka Connect or similar to operate.
- _`LISTEN`/`NOTIFY`_ would cut the delay below 500 ms. Notifications are lost when nobody is listening, so polling would still be needed. It can be added if the delay matters; Phase 4's chat does not go through the outbox to reach browsers.
- _Creating email tokens in the worker_ would avoid encryption, but move an authentication rule out of the API.

**Consequences.** Events arrive up to half a second late and may arrive out of order, so a consumer must read the current state instead of assuming its event is the latest. An event that no queue is bound to is dropped by the broker. A phase that adds a consumer sees events from then on, not earlier ones.
