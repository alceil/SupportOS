import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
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
});
