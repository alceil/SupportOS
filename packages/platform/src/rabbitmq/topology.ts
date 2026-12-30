/** The part of an amqplib channel needed to declare the topology. */
export interface TopologyChannel {
  assertExchange(name: string, type: string, options: { durable: boolean }): Promise<unknown>;
  assertQueue(
    name: string,
    options: { durable: boolean; arguments?: Record<string, unknown> },
  ): Promise<unknown>;
  bindQueue(queue: string, exchange: string, pattern: string): Promise<unknown>;
}

export const EVENTS_EXCHANGE = 'supportos.events';
export const DEAD_LETTER_EXCHANGE = 'supportos.dlx';

/**
 * After this many failed redeliveries the broker dead-letters a message.
 *
 * Consumers must return a failed message with `reject(message, true)`, never
 * `nack(message, false, true)`: RabbitMQ 4 quorum queues do not count a requeueing
 * nack as a failure, so a poison message would be redelivered forever. A consumer
 * that crashes does count.
 */
export const DELIVERY_LIMIT = 5;

/**
 * One queue per worker process, so slow LLM calls can never delay SLA timers or
 * notifications. Phase 13 may split these further by job type.
 */
export const QUEUES = {
  ai: { name: 'supportos.ai', bindings: ['ai.#'] },
  background: { name: 'supportos.background', bindings: ['background.#', 'ticket.assigned'] },
} as const;

export const deadLetterQueueName = (queue: string) => `${queue}.dlq`;

/**
 * Declares exchanges and queues. Declarations are idempotent, and every process
 * runs them all, so a message published before a worker has ever started still has
 * a queue to land in.
 */
export async function assertTopology(channel: TopologyChannel): Promise<void> {
  await channel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });

  for (const { name, bindings } of Object.values(QUEUES)) {
    const dlq = deadLetterQueueName(name);
    await channel.assertQueue(dlq, {
      durable: true,
      arguments: { 'x-queue-type': 'quorum' },
    });
    await channel.bindQueue(dlq, DEAD_LETTER_EXCHANGE, name);

    await channel.assertQueue(name, {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-delivery-limit': DELIVERY_LIMIT,
        'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE,
        'x-dead-letter-routing-key': name,
      },
    });
    for (const pattern of bindings) {
      await channel.bindQueue(name, EVENTS_EXCHANGE, pattern);
    }
  }
}
