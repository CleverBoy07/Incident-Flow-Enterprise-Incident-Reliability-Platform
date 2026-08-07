import { Injectable } from '@nestjs/common';
import {
  CircuitBreaker,
  EventBus,
  RabbitMqClient,
  RedisCache,
  withRetry,
  createLogger
} from '@incident/shared';

@Injectable()
export class WorkerService {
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
    await this.rabbit.assertQueue('worker.jobs', { durable: true });
    this.initialized = true;
  }

  async runEscalationScan() {
    await this.initIfNeeded();

    await withRetry(
      () =>
        this.breaker.execute(async () => {
          const lock = await this.redis.setNx('worker:lock:escalation', '1', 45);
          if (!lock) return;

          try {
            const candidates = [
              { incidentId: 'seed_incident_1', organizationId: 'org_acme', severity: 'SEV2' }
            ];

            for (const c of candidates) {
              await this.bus.publish('incident.escalation.check', {
                incidentId: c.incidentId,
                organizationId: c.organizationId,
                severity: c.severity,
                checkedAt: new Date().toISOString()
              });
            }

            this.logger.info({ count: candidates.length }, 'Escalation scan complete');
          } finally {
            await this.redis.del('worker:lock:escalation');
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
          const lock = await this.redis.setNx('worker:lock:sla', '1', 60);
          if (!lock) return;

          try {
            const slaCandidates = [
              {
                incidentId: 'seed_incident_1',
                organizationId: 'org_acme',
                thresholdMinutes: 120,
                actualMinutes: 130
              }
            ];

            for (const row of slaCandidates) {
              if (row.actualMinutes > row.thresholdMinutes) {
                await this.bus.publish('analytics.sla.breach_detected', row);

                await this.bus.publish('notification.queued', {
                  notificationId: `sla-${row.incidentId}-${Date.now()}`,
                  organizationId: row.organizationId,
                  recipientUserId: 'user_sre_1',
                  channel: 'IN_APP',
                  subject: `SLA breach detected for ${row.incidentId}`
                });
              }
            }

            this.logger.info({ count: slaCandidates.length }, 'SLA breach scan complete');
          } finally {
            await this.redis.del('worker:lock:sla');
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
          const lock = await this.redis.setNx('worker:lock:retry-sweep', '1', 60);
          if (!lock) return;

          try {
            const retryCandidates = [
              { notificationId: `retry-${Date.now()}`, organizationId: 'org_acme' }
            ];

            for (const item of retryCandidates) {
              await this.bus.publish('notification.queued', {
                notificationId: item.notificationId,
                organizationId: item.organizationId,
                recipientUserId: 'user_sre_1',
                channel: 'EMAIL',
                subject: `Retry notification ${item.notificationId}`
              });
            }

            this.logger.info({ count: retryCandidates.length }, 'Notification retry sweep complete');
          } finally {
            await this.redis.del('worker:lock:retry-sweep');
          }
        }),
      { retries: 2, initialDelayMs: 200 }
    );
  }

  async reprocessDlqBatch(batchSize = 10) {
    await this.initIfNeeded();
    return this.consumeDlq(batchSize);
  }

    private async consumeDlq(batchSize: number) {
    const processed: Array<{ eventId?: string; type?: string }> = [];

    for (let i = 0; i < batchSize; i++) {
      const msg = await this.rabbit.getOne('notification.dlq');
      if (!msg) break;

      try {
        const payload = JSON.parse(msg.content.toString()) as Record<string, unknown>;
        await this.rabbit.sendToQueue('notification.jobs', payload);
        this.rabbit.ack(msg);

        processed.push({
          eventId: typeof payload.eventId === 'string' ? payload.eventId : undefined,
          type: typeof payload.type === 'string' ? payload.type : undefined
        });
      } catch {
        this.rabbit.nack(msg, false);
      }
    }

    await this.bus.publish('worker.dlq.reprocess.executed', {
      at: new Date().toISOString(),
      batchSize,
      processedCount: processed.length
    });

    return { batchSize, processedCount: processed.length };
  }
}