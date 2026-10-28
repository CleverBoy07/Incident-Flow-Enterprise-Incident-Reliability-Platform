import { randomUUID } from 'crypto';
import type { ConsumeMessage } from 'amqplib';
import { RabbitMqClient } from './rabbitmq-client';
import { createLogger } from '../logging/logger';
import { metrics } from '../observability/metrics';

export const EVENT_SCHEMA_VERSION = 1;

export type DomainEvent<TPayload = Record<string, unknown>> = {
  eventId: string;
  occurredAt: string;
  type: string;
  schemaVersion?: number;
  payload: TPayload;
};

/** Throw from a handler to skip retries and dead-letter the message at once. */
export class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

export type EventValidator = (event: DomainEvent) => string | null;

export type SubscribeOptions = {
  /** Total delivery attempts including the first. Default 5. */
  maxAttempts?: number;
  /** Delay before each retry; the last value repeats. */
  retryDelaysMs?: number[];
  /** Dead-letter queue name. Default `<queue>.dlq`. */
  deadLetterQueue?: string;
  /** Returns an error description when the event is structurally invalid. */
  validate?: EventValidator;
};

const ATTEMPT_HEADER = 'x-incidentflow-attempt';
const DEFAULT_DELAYS = [1_000, 5_000, 30_000, 120_000];

/**
 * Topic-exchange event bus.
 *
 * Delivery is at-least-once: producers publish with a stable eventId (the
 * transactional outbox row id) and consumers must be idempotent on eventId.
 *
 * Failed handlers are retried through per-delay TTL queues that dead-letter
 * back to the main queue (no head-of-line blocking, no busy requeue loop).
 * Malformed/invalid events and events that exhaust their attempts go to a
 * durable DLQ. The retry/DLQ copy is confirmed by the broker before the
 * original is acked, so a crash between the two can duplicate but never lose.
 */
export class EventBus {
  private readonly logger = createLogger('event-bus');

  constructor(
    private readonly rabbit: RabbitMqClient,
    private readonly exchange = 'incident.events',
  ) {}

  private initialized = false;

  /**
   * Registers the exchange and connects. Rejects if the broker is unreachable,
   * but the client keeps reconnecting in the background either way.
   */
  async init(): Promise<void> {
    if (!this.initialized) {
      this.initialized = true;
      await this.rabbit.onConnected(() => this.rabbit.assertExchange(this.exchange, 'topic'));
    }
    await this.rabbit.connect();
  }

  /** Publishes a new event with a freshly generated id. */
  async publish<T>(type: string, payload: T): Promise<void> {
    await this.publishEvent({
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      type,
      schemaVersion: EVENT_SCHEMA_VERSION,
      payload,
    });
  }

  /** Publishes an already-identified event (used by the outbox relay). */
  async publishEvent<T>(event: DomainEvent<T>): Promise<void> {
    await this.rabbit.connect();
    await this.rabbit.publish(this.exchange, event.type, event, {
      messageId: event.eventId,
      headers: { 'x-event-type': event.type },
    });
    metrics.eventsPublished.inc({ type: event.type });
  }

  async subscribe(
    queue: string,
    patterns: string[],
    handler: (event: DomainEvent) => Promise<void>,
    options: SubscribeOptions = {},
  ): Promise<void> {
    const delays = options.retryDelaysMs?.length ? options.retryDelaysMs : DEFAULT_DELAYS;
    const maxAttempts = Math.max(1, options.maxAttempts ?? 5);
    const dlq = options.deadLetterQueue ?? `${queue}.dlq`;
    const retryQueue = (ms: number) => `${queue}.retry.${ms}ms`;

    await this.rabbit.onConnected(async () => {
      await this.rabbit.assertQueue(queue, { durable: true });
      for (const pattern of patterns) {
        await this.rabbit.bindQueue(queue, this.exchange, pattern);
      }
      await this.rabbit.assertQueue(dlq, { durable: true });
      for (const ms of new Set(delays)) {
        await this.rabbit.assertQueue(retryQueue(ms), {
          durable: true,
          arguments: {
            'x-message-ttl': ms,
            'x-dead-letter-exchange': '',
            'x-dead-letter-routing-key': queue,
          },
        });
      }
      await this.rabbit.consume(queue, (msg, ack, nack) =>
        this.handleDelivery(msg, ack, nack, { queue, dlq, delays, maxAttempts, retryQueue, handler, validate: options.validate }),
      );
    });
    // The setup hook above re-runs on every reconnect, so a broker that is
    // down at startup only delays consumption instead of crashing the service.
    await this.rabbit.connect().catch((error: unknown) => {
      this.logger.warn({ queue, error: error instanceof Error ? error.message : String(error) }, 'RabbitMQ unavailable; consumer will attach after reconnect');
    });
  }

  private async handleDelivery(
    msg: ConsumeMessage | null,
    ack: () => void,
    nack: (requeue?: boolean) => void,
    ctx: {
      queue: string;
      dlq: string;
      delays: number[];
      maxAttempts: number;
      retryQueue: (ms: number) => string;
      handler: (event: DomainEvent) => Promise<void>;
      validate?: EventValidator;
    },
  ): Promise<void> {
    if (!msg) return;
    const attempt = Number(msg.properties.headers?.[ATTEMPT_HEADER] ?? 1) || 1;
    const started = process.hrtime.bigint();

    let event: DomainEvent;
    try {
      event = JSON.parse(msg.content.toString()) as DomainEvent;
    } catch {
      return this.deadLetter(msg, ctx.dlq, 'malformed JSON', attempt, ack, nack, ctx.queue);
    }
    const invalid = validateEnvelope(event) ?? ctx.validate?.(event) ?? null;
    if (invalid) return this.deadLetter(msg, ctx.dlq, `invalid event: ${invalid}`, attempt, ack, nack, ctx.queue);

    try {
      await ctx.handler(event);
      ack();
      metrics.eventsConsumed.inc({ queue: ctx.queue, type: event.type, outcome: 'success' });
      metrics.eventHandlerSeconds.observe({ queue: ctx.queue }, Number(process.hrtime.bigint() - started) / 1e9);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (error instanceof NonRetryableError || attempt >= ctx.maxAttempts) {
        return this.deadLetter(msg, ctx.dlq, reason, attempt, ack, nack, ctx.queue, event.type);
      }
      const delay = ctx.delays[Math.min(attempt - 1, ctx.delays.length - 1)];
      try {
        await this.rabbit.sendToQueue(ctx.retryQueue(delay), event, {
          messageId: event.eventId,
          headers: { ...(msg.properties.headers ?? {}), [ATTEMPT_HEADER]: attempt + 1, 'x-last-error': reason.slice(0, 500) },
        });
        ack();
        metrics.eventsConsumed.inc({ queue: ctx.queue, type: event.type, outcome: 'retry' });
        this.logger.warn({ queue: ctx.queue, eventId: event.eventId, type: event.type, attempt, delayMs: delay, error: reason }, 'Event handler failed; scheduled retry');
      } catch {
        // Could not hand off to the retry queue: keep the original.
        nack(true);
      }
    }
  }

  private async deadLetter(
    msg: ConsumeMessage,
    dlq: string,
    reason: string,
    attempt: number,
    ack: () => void,
    nack: (requeue?: boolean) => void,
    queue: string,
    type = 'unknown',
  ): Promise<void> {
    try {
      await this.rabbit.sendToQueue(dlq, safeBody(msg.content), {
        messageId: msg.properties.messageId,
        headers: { ...(msg.properties.headers ?? {}), 'x-dead-letter-reason': reason.slice(0, 500), 'x-source-queue': queue, [ATTEMPT_HEADER]: attempt },
      });
      ack();
      metrics.eventsConsumed.inc({ queue, type, outcome: 'dead_lettered' });
      this.logger.error({ queue, dlq, messageId: msg.properties.messageId, attempt, reason }, 'Event dead-lettered');
    } catch {
      nack(true);
    }
  }
}

function validateEnvelope(event: unknown): string | null {
  if (!event || typeof event !== 'object') return 'event must be an object';
  const e = event as Partial<DomainEvent>;
  if (typeof e.eventId !== 'string' || !e.eventId) return 'eventId is required';
  if (typeof e.type !== 'string' || !e.type) return 'type is required';
  if (typeof e.occurredAt !== 'string' || Number.isNaN(Date.parse(e.occurredAt))) return 'occurredAt must be an ISO timestamp';
  if (!e.payload || typeof e.payload !== 'object' || Array.isArray(e.payload)) return 'payload must be an object';
  if (e.schemaVersion !== undefined && e.schemaVersion > EVENT_SCHEMA_VERSION) return `unsupported schemaVersion ${e.schemaVersion}`;
  return null;
}

/** Preserve the original bytes when they parse; otherwise wrap them. */
function safeBody(content: Buffer): unknown {
  try {
    return JSON.parse(content.toString());
  } catch {
    return { malformed: content.toString('base64') };
  }
}
