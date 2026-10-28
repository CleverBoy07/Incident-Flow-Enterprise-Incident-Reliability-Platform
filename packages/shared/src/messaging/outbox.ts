import { randomUUID } from 'crypto';
import { hostname } from 'os';
import { createLogger } from '../logging/logger';
import { metrics } from '../observability/metrics';
import { DomainEvent, EVENT_SCHEMA_VERSION } from './event-bus';

/** Minimal raw-SQL surface shared by every service's generated Prisma client. */
export type OutboxSql = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

export type OutboxPublisher = {
  publishEvent(event: DomainEvent): Promise<void>;
};

export type OutboxRow = {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
  attempts: number;
};

/**
 * Builds the row a service inserts into its own `OutboxEvent` table inside the
 * same database transaction as the business change. The row id is the
 * event id consumers deduplicate on.
 */
export function outboxRecord<T extends Record<string, unknown>>(input: {
  type: string;
  aggregateType: string;
  aggregateId: string;
  organizationId: string;
  payload: T;
}) {
  return {
    id: randomUUID(),
    type: input.type,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    organizationId: input.organizationId,
    payload: input.payload,
    occurredAt: new Date(),
  };
}

export type OutboxRelayOptions = {
  service: string;
  /** Quoted table name, e.g. `"OutboxEvent"` (search_path selects the schema). */
  table?: string;
  batchSize?: number;
  pollIntervalMs?: number;
  /** How long a claimed row is invisible to other relays. */
  leaseMs?: number;
  maxAttempts?: number;
  /** Published rows older than this are deleted. */
  retentionMs?: number;
};

/**
 * Polling relay for the transactional outbox.
 *
 * Claiming uses `FOR UPDATE SKIP LOCKED` plus a time-bounded lease, so any
 * number of replicas can run concurrently without double-claiming, and rows
 * held by a crashed relay become claimable again once the lease expires.
 *
 * A row is marked published only after the broker confirms. A crash between
 * confirm and that update republishes the same event id later, which is why
 * delivery is at-least-once and consumers dedupe on eventId.
 */
export class OutboxRelay {
  private readonly logger = createLogger('outbox-relay');
  private readonly owner = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  private readonly table: string;
  private readonly batchSize: number;
  private readonly pollIntervalMs: number;
  private readonly leaseMs: number;
  private readonly maxAttempts: number;
  private readonly retentionMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private rerun = false;
  private stopped = true;
  private lastCleanup = 0;

  constructor(
    private readonly db: OutboxSql,
    private readonly publisher: OutboxPublisher,
    private readonly options: OutboxRelayOptions,
  ) {
    this.table = options.table ?? '"OutboxEvent"';
    this.batchSize = options.batchSize ?? 50;
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.leaseMs = options.leaseMs ?? 30_000;
    this.maxAttempts = options.maxAttempts ?? 10;
    this.retentionMs = options.retentionMs ?? 7 * 24 * 3600 * 1000;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
  }

  /** Low-latency path: call after a commit that wrote outbox rows. */
  kick(): void {
    if (this.stopped) return;
    if (this.running) {
      this.rerun = true;
      return;
    }
    this.schedule(0);
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, delay);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    let published = 0;
    try {
      this.running = this.runOnce();
      published = await this.running;
    } catch (error) {
      this.logger.error({ service: this.options.service, error: describe(error) }, 'Outbox relay iteration failed');
    } finally {
      this.running = null;
    }
    const again = this.rerun || published >= this.batchSize;
    this.rerun = false;
    this.schedule(again ? 0 : this.pollIntervalMs);
  }

  /** Claims and dispatches one batch. Returns the number published. */
  async runOnce(): Promise<number> {
    const rows = await this.claim();
    let published = 0;
    for (const row of rows) {
      try {
        await this.publisher.publishEvent({
          eventId: row.id,
          type: row.type,
          occurredAt: new Date(row.occurredAt).toISOString(),
          schemaVersion: EVENT_SCHEMA_VERSION,
          payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
        });
        await this.db.$executeRawUnsafe(
          `UPDATE ${this.table} SET "publishedAt" = now(), "lockedUntil" = NULL, "lastError" = NULL WHERE id = $1 AND "lockedBy" = $2`,
          row.id,
          this.owner,
        );
        published++;
        metrics.outboxDispatched.inc({ service: this.options.service, outcome: 'published' });
      } catch (error) {
        await this.recordFailure(row, error);
      }
    }
    await this.refreshGauges();
    await this.cleanup();
    return published;
  }

  private async claim(): Promise<OutboxRow[]> {
    return this.db.$queryRawUnsafe<OutboxRow[]>(
      `UPDATE ${this.table} SET "lockedUntil" = now() + ($1::int * interval '1 millisecond'), "lockedBy" = $2, attempts = attempts + 1
       WHERE id IN (
         SELECT id FROM ${this.table}
         WHERE "publishedAt" IS NULL AND "deadAt" IS NULL
           -- availableAt is only a retry-backoff gate (always written with the
           -- DB clock). New rows carry the inserting app's clock, which may be
           -- ahead of the DB's, so never-attempted rows are always eligible.
           AND (attempts = 0 OR "availableAt" <= now())
           AND ("lockedUntil" IS NULL OR "lockedUntil" < now())
         ORDER BY "createdAt"
         LIMIT $3
         FOR UPDATE SKIP LOCKED
       )
       RETURNING id, type, payload, "occurredAt", attempts`,
      this.leaseMs,
      this.owner,
      this.batchSize,
    );
  }

  private async recordFailure(row: OutboxRow, error: unknown): Promise<void> {
    const message = describe(error).slice(0, 1000);
    const dead = row.attempts >= this.maxAttempts;
    const backoffMs = Math.min(5 * 60_000, 1_000 * 2 ** Math.min(row.attempts, 16));
    await this.db
      .$executeRawUnsafe(
        dead
          ? `UPDATE ${this.table} SET "deadAt" = now(), "lockedUntil" = NULL, "lastError" = $3 WHERE id = $1 AND "lockedBy" = $2`
          : `UPDATE ${this.table} SET "availableAt" = now() + ($4::int * interval '1 millisecond'), "lockedUntil" = NULL, "lastError" = $3 WHERE id = $1 AND "lockedBy" = $2`,
        row.id,
        this.owner,
        message,
        ...(dead ? [] : [backoffMs]),
      )
      .catch(() => undefined); // The lease expires on its own if this fails.
    metrics.outboxDispatched.inc({ service: this.options.service, outcome: dead ? 'dead' : 'failed' });
    this.logger[dead ? 'error' : 'warn'](
      { service: this.options.service, eventId: row.id, type: row.type, attempts: row.attempts, error: message },
      dead ? 'Outbox event exhausted retries and was parked' : 'Outbox publish failed; will retry',
    );
  }

  private async refreshGauges(): Promise<void> {
    try {
      const [stats] = await this.db.$queryRawUnsafe<Array<{ pending: number; oldest: number | null }>>(
        `SELECT count(*)::int AS pending, EXTRACT(EPOCH FROM (now() - min("createdAt")))::float AS oldest
         FROM ${this.table} WHERE "publishedAt" IS NULL AND "deadAt" IS NULL`,
      );
      metrics.outboxPending.set({ service: this.options.service }, stats?.pending ?? 0);
      metrics.outboxOldestPendingSeconds.set({ service: this.options.service }, stats?.oldest ?? 0);
    } catch {
      // Gauges are best-effort.
    }
  }

  private async cleanup(): Promise<void> {
    if (Date.now() - this.lastCleanup < 60 * 60_000) return;
    this.lastCleanup = Date.now();
    await this.db
      .$executeRawUnsafe(
        `DELETE FROM ${this.table} WHERE "publishedAt" < now() - ($1::bigint * interval '1 millisecond')`,
        this.retentionMs,
      )
      .catch(() => undefined);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
