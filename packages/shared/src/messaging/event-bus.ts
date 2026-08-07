import { randomUUID } from 'crypto';
import { RabbitMqClient } from './rabbitmq-client';

export type DomainEvent<TPayload = Record<string, unknown>> = {
  eventId: string;
  occurredAt: string;
  type: string;
  payload: TPayload;
};

export class EventBus {
  constructor(
    private readonly rabbit: RabbitMqClient,
    private readonly exchange = 'incident.events',
  ) {}

  async init(): Promise<void> {
    await this.rabbit.connect();
    await this.rabbit.assertExchange(this.exchange, 'topic');
  }

  async publish<T>(type: string, payload: T): Promise<void> {
    const event: DomainEvent<T> = {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      type,
      payload,
    };
    await this.rabbit.publish(this.exchange, type, event);
  }

  async subscribe(
    queue: string,
    patterns: string[],
    onEvent: (event: DomainEvent, ack: () => void, nack: (requeue?: boolean) => void) => Promise<void>,
  ): Promise<void> {
    await this.rabbit.assertQueue(queue, { durable: true });
    for (const pattern of patterns) {
      await this.rabbit.bindQueue(queue, this.exchange, pattern);
    }

    await this.rabbit.consume(queue, async (msg, ack, nack) => {
      if (!msg) return;
      try {
        const parsed = JSON.parse(msg.content.toString()) as DomainEvent;
        await onEvent(parsed, ack, nack);
      } catch {
        nack(false);
      }
    });
  }
}