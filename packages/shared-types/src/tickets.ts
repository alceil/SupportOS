import { z } from 'zod';
import { textSchema } from './text.js';

export const ticketStatusSchema = z.enum([
  'OPEN',
  'IN_PROGRESS',
  'WAITING_FOR_CUSTOMER',
  'WAITING_FOR_INTERNAL_TEAM',
  'RESOLVED',
  'CLOSED',
]);
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

export const ticketPrioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
export type TicketPriority = z.infer<typeof ticketPrioritySchema>;

/**
 * The ticket state machine: every status, and where it may go next. Anything not listed is
 * refused. RESOLVED means the team believes it is done and can still be reopened. CLOSED is
 * final, so reports and SLAs can rely on it; a returning problem gets a new ticket.
 */
export const TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  OPEN: ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'WAITING_FOR_INTERNAL_TEAM', 'RESOLVED'],
  IN_PROGRESS: ['WAITING_FOR_CUSTOMER', 'WAITING_FOR_INTERNAL_TEAM', 'RESOLVED'],
  WAITING_FOR_CUSTOMER: ['IN_PROGRESS', 'WAITING_FOR_INTERNAL_TEAM', 'RESOLVED'],
  WAITING_FOR_INTERNAL_TEAM: ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED'],
  RESOLVED: ['OPEN', 'CLOSED'],
  CLOSED: [],
};

export const canTransition = (from: TicketStatus, to: TicketStatus) =>
  TICKET_TRANSITIONS[from].includes(to);

/** What a customer's message does to a ticket. Null means nothing. */
export function statusAfterCustomerMessage(status: TicketStatus): TicketStatus | null {
  if (status === 'WAITING_FOR_CUSTOMER') return 'IN_PROGRESS';
  if (status === 'RESOLVED') return 'OPEN';
  return null;
}

const subject = textSchema(200, 'Enter a subject');
const description = textSchema(10_000, 'Describe the problem');
const category = textSchema(50).toLowerCase();
export const tagInputSchema = z.object({ name: textSchema(40).toLowerCase() });

/** Null means nobody. Both are required, so neither can be cleared by accident. */
export const assignmentSchema = z.object({
  teamId: z.uuid().nullable(),
  assigneeId: z.uuid().nullable(),
});
export type AssignmentInput = z.infer<typeof assignmentSchema>;

export const createTicketSchema = z.object({
  customerId: z.uuid(),
  conversationId: z.uuid().nullable().default(null),
  subject,
  description,
  category: category.nullable().default(null),
  priority: ticketPrioritySchema.default('MEDIUM'),
  teamId: z.uuid().nullable().default(null),
  assigneeId: z.uuid().nullable().default(null),
});
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const updateTicketSchema = z
  .object({
    subject,
    description,
    category: category.nullable(),
    priority: ticketPrioritySchema,
  })
  .partial();
export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

export const changeStatusSchema = z.object({ status: ticketStatusSchema });
export const mergeTicketSchema = z.object({ intoTicketId: z.uuid() });
export const noteInputSchema = z.object({ body: textSchema(10_000, 'Write a note') });

export const ticketQuerySchema = z.object({
  status: ticketStatusSchema.optional(),
  priority: ticketPrioritySchema.optional(),
  /** A user ID, "me" or "none". */
  assignee: z.union([z.uuid(), z.enum(['me', 'none'])]).optional(),
  /** A team ID or "none". */
  team: z.union([z.uuid(), z.literal('none')]).optional(),
  customerId: z.uuid().optional(),
  conversationId: z.uuid().optional(),
  tag: textSchema(40).toLowerCase().optional(),
  /** Part of the subject, or a ticket number. */
  search: textSchema(100).optional(),
  /** The last ticket number of the previous page. */
  cursor: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type TicketQuery = z.infer<typeof ticketQuerySchema>;
