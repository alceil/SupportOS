import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { claimEvent, enqueue, PrismaService } from '@supportos/database';
import { QUEUES, RabbitMqService, SealedBox } from '@supportos/platform';
import { type EventEnvelope, mailSchema } from '@supportos/shared-types';
import { BACKGROUND_WORKER_ENV, type BackgroundWorkerEnv } from './env.js';
import { MailerService } from './mailer.service.js';

type EventOf<T extends EventEnvelope['type']> = Extract<EventEnvelope, { type: T }>;

const PREFETCH = 10;
const EMAIL = 'email';
const ASSIGNMENT_NOTICE = 'assignment-notice';

/** Consumes the background queue. Every handler tolerates seeing an event twice. */
@Injectable()
export class EventHandler implements OnApplicationBootstrap {
  private readonly box: SealedBox;

  constructor(
    private readonly db: PrismaService,
    private readonly rabbit: RabbitMqService,
    private readonly mailer: MailerService,
    @Inject(BACKGROUND_WORKER_ENV) env: BackgroundWorkerEnv,
  ) {
    this.box = new SealedBox(env.MAIL_ENCRYPTION_KEY);
  }

  onApplicationBootstrap(): void {
    this.rabbit.consume(QUEUES.background.name, PREFETCH, (event) => this.handle(event));
  }

  private async handle(event: EventEnvelope): Promise<void> {
    switch (event.type) {
      case 'background.email':
        return this.sendEmail(event);
      case 'ticket.assigned':
        return this.notifyAssignee(event);
      default:
        // Only possible if a binding is added without a handler. Fails until it is
        // dead-lettered, instead of silently discarding the event.
        throw new Error(`No handler for ${event.type}`);
    }
  }

  /**
   * Sending cannot be part of a database transaction, so this is the one step that may
   * happen twice: if the process dies after sending and before recording it. The other
   * order would lose the email instead, and a second copy is the smaller harm.
   */
  private async sendEmail(event: EventOf<'background.email'>): Promise<void> {
    const key = { consumer: EMAIL, eventId: event.id };
    if (await this.db.processedEvent.findUnique({ where: { consumer_eventId: key } })) return;
    await this.mailer.send(event.id, mailSchema.parse(this.box.open(event.payload.sealed)));
    await claimEvent(this.db, EMAIL, event.id);
  }

  /** Exactly one email per assignment: the claim and the queued email commit together. */
  private async notifyAssignee(event: EventOf<'ticket.assigned'>): Promise<void> {
    const { organizationId, payload } = event;
    const { ticketId, assigneeId, actorUserId } = payload;
    if (!organizationId || !assigneeId || assigneeId === actorUserId) return;

    await this.db.asTenant(organizationId, async (tx) => {
      if (!(await claimEvent(tx, ASSIGNMENT_NOTICE, event.id))) return;
      // Read now, not when the event was written: it may have been reassigned since.
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, organizationId, assigneeId, status: { not: 'CLOSED' } },
        include: { assignee: true },
      });
      if (!ticket?.assignee) return;
      const { name } = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
      await enqueue(tx, {
        type: 'background.email',
        organizationId,
        payload: {
          sealed: this.box.seal({
            to: ticket.assignee.email,
            subject: `Ticket #${ticket.number} is now yours`,
            text: `You were assigned ticket #${ticket.number} at ${name}:\n\n${ticket.subject}`,
          }),
        },
      });
    });
  }
}
