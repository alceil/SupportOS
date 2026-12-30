import { setTimeout } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { type EventEnvelope, eventEnvelopeSchema } from '@supportos/shared-types';
import type { AmqpConnectionManager } from 'amqp-connection-manager';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { describeError } from '../logging/describe-error.js';
import { assertTopology } from './topology.js';

export interface Consumer {
  isActive(): boolean;
  /** Takes no new work and waits for events already being handled. */
  stop(): Promise<void>;
}

const STOP_TIMEOUT_MS = 10_000;

/**
 * Uses the raw channel that delivered each message. Delivery tags are numbered per
 * channel, so after a reconnect the wrapper's `ack` could acknowledge a different message
 * that happens to have the same number, and lose it.
 */
export function startConsumer(
  connection: AmqpConnectionManager,
  queue: string,
  prefetch: number,
  handle: (event: EventEnvelope) => Promise<void>,
): Consumer {
  const logger = new Logger(`Consumer(${queue})`);
  const inFlight = new Set<Promise<void>>();
  const stopping = new AbortController();
  let active: { channel: ConfirmChannel; tag: string } | undefined;

  async function process(channel: ConfirmChannel, message: ConsumeMessage): Promise<void> {
    const event = parse(message);
    if (!event) {
      // Retrying cannot fix it. Without requeue the broker dead-letters it at once.
      logger.error(`Dead-lettered an unreadable message ${message.properties.messageId}`);
      return settle(() => channel.reject(message, false));
    }
    try {
      await handle(event);
      settle(() => channel.ack(message));
    } catch (error) {
      const failures = Number(message.properties.headers?.['x-delivery-count'] ?? 0);
      logger.warn(
        `${event.type} ${event.id} failed, attempt ${failures + 1}: ${describeError(error)}`,
      );
      // Redelivery is immediate, so wait first: 1, 2, 4, 8, 16 seconds. A short outage then
      // does not use up every attempt. Phase 13 moves the waiting into the broker.
      await sleep(1_000 * 2 ** failures, stopping.signal);
      settle(() => channel.reject(message, true));
    }
  }

  /** If the channel closed meanwhile, the broker has already requeued the message. */
  function settle(action: () => void): void {
    try {
      action();
    } catch (error) {
      logger.warn(`Could not settle a message; it will be redelivered: ${describeError(error)}`);
    }
  }

  const wrapper = connection.createChannel({
    name: queue,
    // Runs again on every new connection.
    setup: async (channel: ConfirmChannel) => {
      await assertTopology(channel);
      await channel.prefetch(prefetch);
      channel.on('close', () => {
        if (active?.channel === channel) active = undefined;
      });
      const { consumerTag } = await channel.consume(queue, (message) => {
        if (!message) {
          // The broker cancelled us, for example because the queue was deleted.
          logger.error('The broker cancelled this consumer');
          active = undefined;
          return;
        }
        if (stopping.signal.aborted) return; // Unacknowledged, so it is requeued on close.
        const work = process(channel, message).finally(() => inFlight.delete(work));
        inFlight.add(work);
      });
      active = { channel, tag: consumerTag };
    },
  });
  wrapper.on('error', (error) => logger.error(`Channel error: ${describeError(error)}`));

  return {
    isActive: () => active !== undefined,
    async stop() {
      stopping.abort();
      if (active) await active.channel.cancel(active.tag).catch(() => undefined);
      const deadline = new AbortController();
      await Promise.race([
        Promise.all(inFlight),
        sleep(STOP_TIMEOUT_MS, deadline.signal), // Whatever is left is redelivered.
      ]);
      deadline.abort();
      await wrapper.close();
    },
  };
}

function parse(message: ConsumeMessage): EventEnvelope | null {
  try {
    return eventEnvelopeSchema.parse(JSON.parse(message.content.toString('utf8')));
  } catch {
    return null;
  }
}

/** Resolves early, without an error, when the signal aborts. */
const sleep = (ms: number, signal: AbortSignal) =>
  setTimeout(ms, undefined, { signal }).catch(() => undefined);
