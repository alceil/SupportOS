import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import type { EventEnvelope } from '@supportos/shared-types';
import { type Channel, type ChannelModel, connect, type GetMessage } from 'amqplib';
import { baseEnvSchema, loadEnv } from '../src/env/env.js';
import { RabbitMqService } from '../src/rabbitmq/rabbitmq.module.js';
import {
  assertTopology,
  DEAD_LETTER_EXCHANGE,
  deadLetterQueueName,
  DELIVERY_LIMIT,
} from '../src/rabbitmq/topology.js';

const { RABBITMQ_URL } = loadEnv(baseEnvSchema);

async function waitForMessage(channel: Channel, queue: string): Promise<GetMessage> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const message = await channel.get(queue);
    if (message) return message;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No message arrived in ${queue}`);
}

describe('RabbitMQ topology', () => {
  let connection: ChannelModel;
  let channel: Channel;
  // A throwaway queue with production arguments: running workers cannot steal its
  // messages, and the test never touches real queues.
  const queue = `test.${randomUUID()}`;
  const dlq = deadLetterQueueName(queue);

  beforeAll(async () => {
    connection = await connect(RABBITMQ_URL);
    channel = await connection.createChannel();
    await assertTopology(channel);
    await channel.assertQueue(dlq, { arguments: { 'x-queue-type': 'quorum' } });
    await channel.bindQueue(dlq, DEAD_LETTER_EXCHANGE, queue);
    await channel.assertQueue(queue, {
      arguments: {
        'x-queue-type': 'quorum',
        'x-delivery-limit': DELIVERY_LIMIT,
        'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE,
        'x-dead-letter-routing-key': queue,
      },
    });
  });

  afterAll(async () => {
    await channel.deleteQueue(queue);
    await channel.deleteQueue(dlq);
    await connection.close();
  });

  it('can be declared repeatedly', async () => {
    await expect(assertTopology(channel)).resolves.toBeUndefined();
  });

  it('dead-letters a message that keeps failing instead of losing it', async () => {
    channel.sendToQueue(queue, Buffer.from('poison'), { persistent: true });

    // The first delivery plus DELIVERY_LIMIT redeliveries, all rejected.
    for (let i = 0; i <= DELIVERY_LIMIT; i++) {
      channel.reject(await waitForMessage(channel, queue), true);
    }

    const dead = await waitForMessage(channel, dlq);
    channel.ack(dead);
    expect(dead.content.toString()).toBe('poison');
    expect(dead.properties.headers?.['x-death']?.[0]?.reason).toBe('delivery_limit');
  });

  it('passes the health check once connected', async () => {
    const service = new RabbitMqService(RABBITMQ_URL);
    try {
      await service.channel.waitForConnect();
      await expect(service.check()).resolves.toBeUndefined();
    } finally {
      await service.onApplicationShutdown();
    }
  });

  describe('consumer', () => {
    const services: RabbitMqService[] = [];
    const service = () => {
      const created = new RabbitMqService(RABBITMQ_URL);
      services.push(created);
      return created;
    };
    const stop = async (s: RabbitMqService) => {
      await s.beforeApplicationShutdown();
      await s.onApplicationShutdown();
    };
    afterEach(async () => {
      await Promise.all(services.splice(0).map(stop));
    });
    const send = (): EventEnvelope => {
      const event: EventEnvelope = {
        id: randomUUID(),
        organizationId: null,
        type: 'ticket.created',
        payload: { ticketId: randomUUID() },
      };
      channel.sendToQueue(queue, Buffer.from(JSON.stringify(event)));
      return event;
    };
    const until = async (condition: () => boolean) => {
      for (let i = 0; i < 100 && !condition(); i++) await sleep(100);
      expect(condition()).toBe(true);
    };

    it('retries a failed event with a growing delay until it succeeds', async () => {
      const attempts: number[] = [];
      service().consume(queue, 1, () => {
        attempts.push(Date.now());
        return attempts.length < 3 ? Promise.reject(new Error('not yet')) : Promise.resolve();
      });
      send();
      await until(() => attempts.length === 3);
      const [a = 0, b = 0, c = 0] = attempts;
      expect(b - a).toBeGreaterThanOrEqual(950);
      expect(c - b).toBeGreaterThanOrEqual(1_950);
      await sleep(300);
      expect((await channel.checkQueue(queue)).messageCount).toBe(0);
    });

    it('delivers again when a consumer’s connection dies while handling an event', async () => {
      const crashed: string[] = [];
      const handled: string[] = [];
      const first = service();
      first.consume(queue, 1, (event) => {
        crashed.push(event.id);
        return new Promise(() => {}); // Never finishes.
      });
      const event = send();
      await until(() => crashed.length === 1);
      service().consume(queue, 1, (e) => Promise.resolve(void handled.push(e.id)));
      await first['connection'].close();
      services.shift();
      await until(() => handled.length === 1);
      expect(handled).toEqual([event.id]);
    });

    it('dead-letters an unreadable message at once', async () => {
      const handled: unknown[] = [];
      service().consume(queue, 1, (event) => Promise.resolve(void handled.push(event)));
      channel.sendToQueue(queue, Buffer.from('{"type":"made.up"}'));
      const dead = await waitForMessage(channel, dlq);
      channel.ack(dead);
      expect(dead.properties.headers?.['x-death']?.[0]?.reason).toBe('rejected');
      expect(handled).toEqual([]);
    });

    it('finishes the event in progress before stopping', async () => {
      let finished = false;
      let started = false;
      const consumer = service().consume(queue, 1, async () => {
        started = true;
        await sleep(500);
        finished = true;
      });
      send();
      await until(() => started);
      await consumer.stop();
      expect(finished).toBe(true);
      expect((await channel.checkQueue(queue)).messageCount).toBe(0);
    });
  });
});
