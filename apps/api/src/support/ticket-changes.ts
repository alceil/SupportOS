import { enqueue, type Prisma, type Ticket, type Transaction } from '@supportos/database';
import {
  type AssignmentInput,
  canTransition,
  TICKET_TRANSITIONS,
  type TicketStatus,
} from '@supportos/shared-types';
import { conflict, notFound } from './errors.js';

/** Who caused a change. `userId` is null when a customer's message did. */
export interface Actor {
  organizationId: string;
  userId: string | null;
}

export type TicketEventType =
  | 'created'
  | 'updated'
  | 'status_changed'
  | 'priority_changed'
  | 'assigned'
  | 'tag_added'
  | 'tag_removed'
  | 'note_added'
  | 'merged'
  | 'duplicate_merged';

/**
 * Locks the ticket until the transaction ends, so changes to one ticket happen one after
 * another and each sees the result of the last. Without it, two requests could both read
 * RESOLVED and then close and reopen the same ticket.
 */
export async function lockTicket(tx: Transaction, actor: Actor, id: string): Promise<Ticket> {
  await tx.$queryRaw`
    SELECT 1 FROM tickets
    WHERE id = ${id}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
  const ticket = await tx.ticket.findFirst({
    where: { id, organizationId: actor.organizationId },
  });
  if (!ticket) throw notFound('Ticket');
  return ticket;
}

export function assertNotClosed(ticket: Ticket): void {
  if (ticket.status !== 'CLOSED') return;
  throw conflict('TICKET_CLOSED', 'This ticket is closed. Create a new one instead.');
}

export async function recordEvent(
  tx: Transaction,
  actor: Actor,
  ticketId: string,
  type: TicketEventType,
  data: Prisma.InputJsonObject = {},
): Promise<void> {
  await tx.ticketEvent.create({
    data: { organizationId: actor.organizationId, ticketId, type, actorUserId: actor.userId, data },
  });
}

/** The only place a status changes, apart from merging. Expects a locked ticket. */
export async function changeStatus(
  tx: Transaction,
  actor: Actor,
  ticket: Ticket,
  to: TicketStatus,
): Promise<void> {
  const from = ticket.status;
  if (from === to) return; // A repeated request, not a mistake.
  if (!canTransition(from, to)) {
    const allowed = TICKET_TRANSITIONS[from].join(', ') || 'nothing: it is final';
    throw conflict('INVALID_TRANSITION', `A ticket that is ${from} can become ${allowed}.`);
  }
  const now = new Date();
  await tx.ticket.update({
    where: { id: ticket.id },
    data: {
      status: to,
      ...(to === 'RESOLVED' && { resolvedAt: now }),
      ...(from === 'RESOLVED' && to === 'OPEN' && { resolvedAt: null }),
      ...(to === 'CLOSED' && { closedAt: now }),
    },
  });
  if (to === 'CLOSED') await endAssignments(tx, [ticket.id]);
  await recordEvent(tx, actor, ticket.id, 'status_changed', { from, to });
  await enqueue(tx, {
    type: 'ticket.status_changed',
    organizationId: actor.organizationId,
    payload: { ticketId: ticket.id, from, to },
  });
}

/** Expects locked tickets that are not closed. */
export async function assignTickets(
  tx: Transaction,
  actor: Actor,
  tickets: Pick<Ticket, 'id' | 'teamId' | 'assigneeId'>[],
  to: AssignmentInput,
): Promise<void> {
  const changed = tickets.filter((t) => t.teamId !== to.teamId || t.assigneeId !== to.assigneeId);
  if (changed.length === 0) return;
  const { organizationId, userId } = actor;
  const ids = changed.map((t) => t.id);

  await tx.ticket.updateMany({ where: { id: { in: ids } }, data: to });
  await endAssignments(tx, ids);
  if (to.teamId || to.assigneeId) {
    await tx.ticketAssignment.createMany({
      data: ids.map((ticketId) => ({ organizationId, ticketId, ...to, assignedById: userId })),
    });
  }
  await tx.ticketEvent.createMany({
    data: changed.map((t) => ({
      organizationId,
      ticketId: t.id,
      type: 'assigned' satisfies TicketEventType,
      actorUserId: userId,
      data: { from: { teamId: t.teamId, assigneeId: t.assigneeId }, to },
    })),
  });
  await enqueue(
    tx,
    ...ids.map((ticketId) => ({
      type: 'ticket.assigned' as const,
      organizationId,
      payload: { ticketId, ...to, actorUserId: userId },
    })),
  );
}

export async function endAssignments(tx: Transaction, ticketIds: string[]): Promise<void> {
  await tx.ticketAssignment.updateMany({
    where: { ticketId: { in: ticketIds }, endedAt: null },
    data: { endedAt: new Date() },
  });
}

/**
 * Takes unfinished tickets away from a person or team that can no longer handle them, so
 * they show up as unassigned instead of waiting for someone who has left. Closed tickets
 * keep their last owner.
 */
export async function releaseTickets(
  tx: Transaction,
  actor: Actor,
  from: { assigneeId: string } | { teamId: string },
): Promise<void> {
  const { organizationId } = actor;
  const rows =
    'assigneeId' in from
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM tickets
          WHERE organization_id = ${organizationId}::uuid AND status <> 'CLOSED'
            AND assignee_id = ${from.assigneeId}::uuid
          ORDER BY id FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM tickets
          WHERE organization_id = ${organizationId}::uuid AND status <> 'CLOSED'
            AND team_id = ${from.teamId}::uuid
          ORDER BY id FOR UPDATE`;
  if (rows.length === 0) return;
  const tickets = await tx.ticket.findMany({ where: { id: { in: rows.map((r) => r.id) } } });

  // The half that stays differs per ticket, so group by it: one set of statements each.
  const groups = Map.groupBy(tickets, (t) => ('assigneeId' in from ? t.teamId : t.assigneeId));
  for (const [kept, group] of groups) {
    await assignTickets(
      tx,
      actor,
      group,
      'assigneeId' in from
        ? { teamId: kept, assigneeId: null }
        : { teamId: null, assigneeId: kept },
    );
  }
}
