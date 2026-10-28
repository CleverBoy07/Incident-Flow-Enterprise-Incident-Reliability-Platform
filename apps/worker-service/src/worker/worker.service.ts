import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import {
  randomUUID
} from 'crypto';
import {
  CircuitBreaker,
  EventBus,
  RabbitMqClient,
  RedisCache,
  withRetry,
  createLogger
} from '@incident/shared';
import { IncidentEvents } from '@incident/contracts';

type ActiveIncident = {
  id: string;
  organizationId: string;
  severity: 'SEV1' | 'SEV2' | 'SEV3' | 'SEV4';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING';
  startedAt: string;
};

type RetryableNotification = {
  id: string;
  organizationId: string;
  recipientUserId: string;
  channel: 'EMAIL' | 'WEBHOOK' | 'IN_APP' | 'SMS' | 'SLACK';
  subject: string;
  retryCount: number;
};

@Injectable()
export class WorkerService implements OnApplicationShutdown {
  private readonly logger = createLogger('worker-service');
  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);
  private readonly redis = new RedisCache();
  private readonly breaker = new CircuitBreaker({
    failureThreshold: 5,
    resetTimeoutMs: 10000,
    halfOpenSuccessThreshold: 2
  });

  private initialized = false;

  async initIfNeeded() {
    if (this.initialized) return;
    await this.redis.connect();
    await this.bus.init();
    await this.rabbit.assertQueue('notification.jobs', { durable: true });
    await this.rabbit.assertQueue('notification.dlq', { durable: true });
    await this.rabbit.assertQueue('notification.poison', { durable: true });
    await this.rabbit.assertQueue('worker.jobs', { durable: true });
    this.initialized = true;
  }

  async runEscalationScan() {
    await this.initIfNeeded();

    await withRetry(
      () =>
        this.breaker.execute(async () => {
          const lockValue = randomUUID();
          const lock = await this.redis.setNx('worker:lock:escalation', lockValue, 45);
          if (!lock) return;

          try {
            const candidates = await this.activeIncidents();
            const escalationSeverities = this.escalationSeverities();
            const eligible = candidates.filter((candidate) => escalationSeverities.has(candidate.severity));

            for (const c of eligible) {
              await this.bus.publish(IncidentEvents.INCIDENT_ESCALATED, {
                incidentId: c.id,
                organizationId: c.organizationId,
                severity: c.severity,
                checkedAt: new Date().toISOString()
              });
            }

            this.logger.info({ count: eligible.length }, 'Escalation scan complete');
          } finally {
            await this.redis.releaseLock('worker:lock:escalation', lockValue);
          }
        }),
      { retries: 2, initialDelayMs: 200 }
    );
  }

  async runSlaBreachScan() {
    await this.initIfNeeded();

    await withRetry(
      () =>
        this.breaker.execute(async () => {
          const lockValue = randomUUID();
          const lock = await this.redis.setNx('worker:lock:sla', lockValue, 60);
          if (!lock) return;

          try {
            const candidates = await this.activeIncidents();
            let breached = 0;

            for (const candidate of candidates) {
              const row = {
                incidentId: candidate.id,
                organizationId: candidate.organizationId,
                policyId: `default-${candidate.severity.toLowerCase()}`,
                thresholdMinutes: this.slaTargetMinutes(candidate.severity),
                actualMinutes: this.elapsedMinutes(candidate.startedAt),
              };
              if (row.actualMinutes > row.thresholdMinutes) {
                const firstDetection = await this.redis.setNx(
                  `worker:sla-breach:${row.incidentId}`,
                  '1',
                  Number(process.env.WORKER_SLA_BREACH_DEDUP_SECONDS ?? 86_400),
                );
                if (!firstDetection) continue;
                await this.bus.publish('analytics.sla.breach_detected', row);
                breached += 1;
              }
            }

            this.logger.info({ count: breached }, 'SLA breach scan complete');
          } finally {
            await this.redis.releaseLock('worker:lock:sla', lockValue);
          }
        }),
      { retries: 2, initialDelayMs: 200 }
    );
  }

  async runNotificationRetrySweep() {
    await this.initIfNeeded();

    await withRetry(
      () =>
        this.breaker.execute(async () => {
          const lockValue = randomUUID();
          const lock = await this.redis.setNx('worker:lock:retry-sweep', lockValue, 60);
          if (!lock) return;

          try {
            const retryCandidates = await this.retryableNotifications();

            for (const item of retryCandidates) {
              await this.bus.publish('notification.queued', {
                notificationId: item.id,
                organizationId: item.organizationId,
                recipientUserId: item.recipientUserId,
                channel: item.channel,
                subject: item.subject,
              });
            }

            this.logger.info({ count: retryCandidates.length }, 'Notification retry sweep complete');
          } finally {
            await this.redis.releaseLock('worker:lock:retry-sweep', lockValue);
          }
        }),
      { retries: 2, initialDelayMs: 200 }
    );
  }

  async reprocessDlqBatch(batchSize = 10) {
    await this.initIfNeeded();
    return this.consumeDlq(batchSize);
  }

  private async activeIncidents(): Promise<ActiveIncident[]> {
    return this.getJson<ActiveIncident[]>(`${this.requiredEnv('INCIDENT_SERVICE_BASE_URL')}/incidents/internal/worker/active-candidates`);
  }

  private async retryableNotifications(): Promise<RetryableNotification[]> {
    const maxRetries = Number(process.env.NOTIFICATION_RETRY_MAX_ATTEMPTS ?? 3);
    const baseDelaySeconds = Number(process.env.NOTIFICATION_RETRY_BASE_DELAY_SECONDS ?? 60);
    const limit = Number(process.env.WORKER_RETRY_SWEEP_BATCH_SIZE ?? 100);
    const query = new URLSearchParams({
      maxRetries: String(maxRetries),
      baseDelaySeconds: String(baseDelaySeconds),
      limit: String(limit),
    });
    return this.getJson<RetryableNotification[]>(`${this.requiredEnv('NOTIFICATION_SERVICE_BASE_URL')}/notifications/internal/worker/retryable?${query}`);
  }

  private async getJson<T>(url: string): Promise<T> {
    const response = await fetch(url, {
      headers: { 'x-worker-service-token': this.requiredEnv('WORKER_SERVICE_TOKEN') },
      signal: AbortSignal.timeout(Number(process.env.WORKER_SERVICE_TIMEOUT_MS ?? 5_000)),
    });
    if (!response.ok) throw new Error(`worker source request failed (${response.status}) for ${url}`);
    return response.json() as Promise<T>;
  }

  private requiredEnv(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`${name} must be configured`);
    return value;
  }

  private escalationSeverities(): Set<ActiveIncident['severity']> {
    const allowed = new Set<ActiveIncident['severity']>(['SEV1', 'SEV2', 'SEV3', 'SEV4']);
    const configured = (process.env.WORKER_ESCALATION_SEVERITIES ?? 'SEV1,SEV2')
      .split(',')
      .map((severity) => severity.trim())
      .filter((severity): severity is ActiveIncident['severity'] => allowed.has(severity as ActiveIncident['severity']));
    return new Set(configured);
  }

  private slaTargetMinutes(severity: ActiveIncident['severity']): number {
    if (severity === 'SEV1') return 60;
    if (severity === 'SEV2') return 120;
    if (severity === 'SEV3') return 240;
    return 480;
  }

  private elapsedMinutes(startedAt: string): number {
    return Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 60_000));
  }

    private async consumeDlq(batchSize: number) {
    const processed: Array<{ eventId?: string; type?: string }> = [];
      let quarantinedCount = 0;

    for (let i = 0; i < batchSize; i++) {
      const msg = await this.rabbit.getOne('notification.dlq');
      if (!msg) break;

      const raw = msg.content.toString();
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        try {
          await this.rabbit.sendToQueue('notification.poison', {
            quarantinedAt: new Date().toISOString(),
            reason: 'invalid-json',
            raw: raw.slice(0, 64_000),
          });
          this.rabbit.ack(msg);
          quarantinedCount += 1;
        } catch {
          this.rabbit.nack(msg, true);
        }
        continue;
      }

      try {
        await this.rabbit.sendToQueue('notification.jobs', payload);
        this.rabbit.ack(msg);

        processed.push({
          eventId: typeof payload.eventId === 'string' ? payload.eventId : undefined,
          type: typeof payload.type === 'string' ? payload.type : undefined
        });
      } catch {
        this.rabbit.nack(msg, true);
      }
    }

    await this.bus.publish('worker.dlq.reprocess.executed', {
      at: new Date().toISOString(),
      batchSize,
      processedCount: processed.length,
      quarantinedCount,
    });

    return { batchSize, processedCount: processed.length, quarantinedCount };
  }

  async onApplicationShutdown() {
    await Promise.allSettled([
      this.redis.disconnect(),
      this.rabbit.close(),
    ]);
  }
}
