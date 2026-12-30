import { z } from 'zod';
import { ticketPrioritySchema, ticketStatusSchema } from './tickets.js';

const ticketId = z.uuid();

export const mailSchema = z.object({ to: z.string(), subject: z.string(), text: z.string() });
export type Mail = z.infer<typeof mailSchema>;

/**
 * Everything that travels through the outbox and RabbitMQ. `type` is the routing key.
 *
 * Events carry IDs, not content: consumers read the current data themselves, inside the
 * right tenant, and customer text does not pile up in queues and logs. An event that no
 * queue is bound to is dropped by the broker; later phases add consumers by binding.
 */
export const supportEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ticket.created'), payload: z.object({ ticketId }) }),
  z.object({
    type: z.literal('ticket.status_changed'),
    payload: z.object({ ticketId, from: ticketStatusSchema, to: ticketStatusSchema }),
  }),
  z.object({
    type: z.literal('ticket.priority_changed'),
    payload: z.object({ ticketId, from: ticketPrioritySchema, to: ticketPrioritySchema }),
  }),
  z.object({
    type: z.literal('ticket.assigned'),
    payload: z.object({
      ticketId,
      teamId: z.uuid().nullable(),
      assigneeId: z.uuid().nullable(),
      /** Null when no person made the change. */
      actorUserId: z.uuid().nullable(),
    }),
  }),
  z.object({
    type: z.literal('message.created'),
    payload: z.object({ conversationId: z.uuid(), messageId: z.uuid(), sequence: z.int() }),
  }),
  z.object({
    type: z.literal('background.email'),
    /** A Mail, encrypted because emails contain sign-in links. See SealedBox. */
    payload: z.object({ sealed: z.string() }),
  }),
]);
export type SupportEvent = z.infer<typeof supportEventSchema>;

/** What a consumer receives. `id` is the same on every redelivery. */
export const eventEnvelopeSchema = z.intersection(
  z.object({ id: z.uuid(), organizationId: z.uuid().nullable() }),
  supportEventSchema,
);
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
