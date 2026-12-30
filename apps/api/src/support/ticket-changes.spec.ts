import { describe, expect, it } from '@jest/globals';
import {
  canTransition,
  statusAfterCustomerMessage,
  TICKET_TRANSITIONS,
  type TicketStatus,
} from '@supportos/shared-types';

const STATUSES = Object.keys(TICKET_TRANSITIONS) as TicketStatus[];

describe('Ticket state machine', () => {
  it('can close a ticket from any status, but only by resolving it first', () => {
    for (const from of STATUSES) expect(canTransition(from, 'CLOSED')).toBe(from === 'RESOLVED');
    for (const from of STATUSES.filter((s) => s !== 'RESOLVED' && s !== 'CLOSED')) {
      expect(canTransition(from, 'RESOLVED')).toBe(true);
    }
  });

  it('never leaves CLOSED, and returns to OPEN only by reopening', () => {
    for (const to of STATUSES) expect(canTransition('CLOSED', to)).toBe(false);
    for (const from of STATUSES) expect(canTransition(from, 'OPEN')).toBe(from === 'RESOLVED');
  });

  it('reacts to a customer’s message only with allowed transitions', () => {
    const reactions = STATUSES.map((from) => [from, statusAfterCustomerMessage(from)] as const);
    expect(reactions.filter(([, to]) => to)).toEqual([
      ['WAITING_FOR_CUSTOMER', 'IN_PROGRESS'],
      ['RESOLVED', 'OPEN'],
    ]);
    for (const [from, to] of reactions) if (to) expect(canTransition(from, to)).toBe(true);
  });
});
