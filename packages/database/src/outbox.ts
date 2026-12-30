import type { SupportEvent } from '@supportos/shared-types';
import type { Transaction } from './prisma.module.js';

export type NewEvent = SupportEvent & { organizationId: string | null };

/**
 * Saves messages for RabbitMQ in the caller's transaction, so an event exists exactly
 * when the change it announces was committed. Publishing directly would allow two
 * failures: a change nobody hears about, or news of a change that was rolled back.
 */
export async function enqueue(tx: Transaction, ...events: NewEvent[]): Promise<void> {
  // createMany because `create` reads the row back, which only the relay may do.
  await tx.outboxEvent.createMany({ data: events });
}

/**
 * Claims an event for a consumer. Returns false if it was handled before. RabbitMQ
 * delivers at least once, so every consumer needs this. The claim commits together with
 * the caller's work; a simultaneous duplicate waits here for that outcome.
 */
export async function claimEvent(
  tx: Transaction,
  consumer: string,
  eventId: string,
): Promise<boolean> {
  const { count } = await tx.processedEvent.createMany({
    data: [{ consumer, eventId }],
    skipDuplicates: true,
  });
  return count === 1;
}
