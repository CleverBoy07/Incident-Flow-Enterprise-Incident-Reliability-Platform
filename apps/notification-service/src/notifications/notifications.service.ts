import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { NotificationStatus, Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { SendNotificationDto } from './dto/send-notification.dto';
import { EmailProvider } from './providers/email.provider';
import { WebhookProvider } from './providers/webhook.provider';
import { InAppProvider } from './providers/inapp.provider';
import { Channel } from '../common/enums/channel.enum';
import { CircuitBreaker, EventBus, OutboxRelay, RabbitMqClient, createLogger, outboxRecord } from '@incident/shared';
import { NotificationEvents } from '@incident/contracts';

const DELIVERY_LEASE_MS = 2 * 60_000;
import { NotificationProviderError, ProviderNotification, ProviderResult } from './providers/provider.types';

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger('notification-service');
  private readonly circuit = new CircuitBreaker({
    failureThreshold: 5,
    resetTimeoutMs: 10000,
    halfOpenSuccessThreshold: 2
  });

  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);
  private relay: Pick<OutboxRelay, 'start' | 'stop' | 'kick'>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailProvider,
    private readonly webhook: WebhookProvider,
    private readonly inapp: InAppProvider
  ) {
    this.relay = new OutboxRelay(prisma, this.bus, { service: 'notification-service' });
  }

  async onModuleInit() {
    await this.bus.init().catch(() => undefined); // reconnects in the background
    this.relay.start();
  }

  async onModuleDestroy() {
    await this.relay.stop();
    await this.rabbit.close().catch(() => undefined);
  }

  /** Persists the notification and its `notification.queued` event atomically. */
  async queue(dto: SendNotificationDto, organizationId: string) {
    const record = await this.prisma.$transaction(async (tx) => {
      const created = await tx.notification.create({
        data: {
          organizationId,
          recipientUserId: dto.recipientUserId,
          channel: dto.channel as Prisma.NotificationCreateInput['channel'],
          subject: dto.subject,
          message: dto.message,
          metadata: (dto.metadata ?? {}) as Prisma.InputJsonValue,
          status: NotificationStatus.QUEUED
        }
      });
      await tx.outboxEvent.create({
        data: outboxRecord({
          type: NotificationEvents.NOTIFICATION_QUEUED,
          aggregateType: 'notification',
          aggregateId: created.id,
          organizationId,
          payload: {
            notificationId: created.id,
            organizationId,
            recipientUserId: created.recipientUserId,
            channel: created.channel,
            subject: created.subject
          }
        })
      });
      return created;
    });
    this.relay.kick();
    return record;
  }

  /**
   * Delivers one notification. Idempotent under redelivery: a SENT row is a
   * no-op, and a lease prevents two consumers from sending concurrently.
   * Retries come from the event bus (bounded, with backoff), not from here.
   */
  async processQueued(notificationId: string, correlationId?: string) {
    const claimed = await this.prisma.notification.updateMany({
      where: {
        id: notificationId,
        deletedAt: null,
        status: { in: [NotificationStatus.QUEUED, NotificationStatus.FAILED] },
        OR: [{ deliveryLockedUntil: null }, { deliveryLockedUntil: { lt: new Date() } }]
      },
      data: { deliveryLockedUntil: new Date(Date.now() + DELIVERY_LEASE_MS) }
    });
    if (claimed.count === 0) return; // already sent, deleted, or owned by another consumer
    const notification = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notification) return;

    try {
      const result = await this.circuit.execute(async () => {
          const result = await this.dispatch({
            id: notification.id,
            organizationId: notification.organizationId,
            recipientUserId: notification.recipientUserId,
            subject: notification.subject,
            message: notification.message,
            metadata: this.metadata(notification.metadata),
          }, notification.channel as Channel, correlationId);
          if (result.status !== 'SUCCESS') {
            throw new NotificationProviderError(result.errorCategory ?? 'PROVIDER_ERROR', result.errorMessage ?? 'notification provider failed');
          }
          return result;
        });

      const sentAt = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.notification.update({
          where: { id: notification.id },
          data: {
            status: NotificationStatus.SENT,
            sentAt,
            providerMessageId: result.providerMessageId,
            errorReason: null,
            deliveryLockedUntil: null
          }
        });
        await tx.outboxEvent.create({
          data: outboxRecord({
            type: NotificationEvents.NOTIFICATION_SENT,
            aggregateType: 'notification',
            aggregateId: notification.id,
            organizationId: notification.organizationId,
            payload: {
              notificationId: notification.id,
              ...(result.providerMessageId ? { providerMessageId: result.providerMessageId } : {}),
              sentAt: sentAt.toISOString()
            }
          })
        });
      });
      this.relay.kick();
      this.logger.info({
        notificationId: notification.id,
        organizationId: notification.organizationId,
        channel: notification.channel,
        provider: result.provider,
        correlationId,
        status: result.status,
      }, 'Notification delivered');
    } catch (error) {
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.FAILED,
          retryCount: { increment: 1 },
          errorReason: this.failureReason(error),
          deliveryLockedUntil: null
        }
      });
      this.logger.error({
        notificationId: notification.id,
        organizationId: notification.organizationId,
        channel: notification.channel,
        correlationId,
        errorCategory: error instanceof NotificationProviderError ? error.category : 'PROVIDER_ERROR',
      }, 'Notification delivery failed');
      throw error;
    }
  }

  private async dispatch(notification: ProviderNotification, channel: Channel, correlationId?: string): Promise<ProviderResult> {
    if (channel === Channel.EMAIL) return this.email.send(notification);
    if (channel === Channel.WEBHOOK) return this.webhook.send(notification, correlationId);
    if (channel === Channel.IN_APP) return this.inapp.send(notification);
    return { status: 'NOT_CONFIGURED', provider: channel.toLowerCase(), errorCategory: 'NOT_CONFIGURED', errorMessage: `${channel} delivery is not configured` };
  }

  private metadata(value: Prisma.JsonValue | null): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }

  private failureReason(error: unknown): string {
    if (error instanceof NotificationProviderError) return `${error.category}: ${error.message}`;
    return `PROVIDER_ERROR: ${error instanceof Error ? error.message : 'unknown'}`;
  }

  list(organizationId: string, limit = 50) {
    return this.prisma.notification.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Math.trunc(limit) || 50, 1), 200)
    });
  }

  async listRetryable(maxRetries: number, baseDelaySeconds: number, limit: number) {
    const candidates = await this.prisma.notification.findMany({
      where: {
        deletedAt: null,
        status: NotificationStatus.FAILED,
        retryCount: { gt: 0, lt: maxRetries },
      },
      select: {
        id: true,
        organizationId: true,
        recipientUserId: true,
        channel: true,
        subject: true,
        retryCount: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });

    const now = Date.now();
    return candidates.filter((candidate) => {
      const backoffMs = baseDelaySeconds * 1000 * 2 ** (candidate.retryCount - 1);
      return candidate.updatedAt.getTime() + backoffMs <= now;
    });
  }
}
