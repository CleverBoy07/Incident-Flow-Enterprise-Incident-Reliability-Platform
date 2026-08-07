import { Injectable } from '@nestjs/common';
import { NotificationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SendNotificationDto } from './dto/send-notification.dto';
import { EmailProvider } from './providers/email.provider';
import { WebhookProvider } from './providers/webhook.provider';
import { InAppProvider } from './providers/inapp.provider';
import { Channel } from '../common/enums/channel.enum';
import { CircuitBreaker, withRetry } from '@incident/shared';

@Injectable()
export class NotificationsService {
  private readonly circuit = new CircuitBreaker({
    failureThreshold: 5,
    resetTimeoutMs: 10000,
    halfOpenSuccessThreshold: 2
  });

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailProvider,
    private readonly webhook: WebhookProvider,
    private readonly inapp: InAppProvider
  ) {}

  async queue(dto: SendNotificationDto) {
    return this.prisma.notification.create({
      data: {
        organizationId: dto.organizationId,
        recipientUserId: dto.recipientUserId,
        channel: dto.channel as Prisma.NotificationCreateInput['channel'],
        subject: dto.subject,
        message: dto.message,
        metadata: dto.metadata ?? {},
        status: NotificationStatus.QUEUED
      }
    });
  }

  async processQueued(notificationId: string) {
    const notification = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notification || notification.deletedAt) return;

    try {
      const result = await withRetry(
        () => this.circuit.execute(() => this.dispatch(notification.channel as Channel, notification.subject, notification.message, notification.recipientUserId)),
        {
          retries: 3,
          initialDelayMs: 200,
          backoffFactor: 2
        }
      );

      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.SENT,
          sentAt: new Date(),
          providerMessageId: result.providerMessageId,
          errorReason: null
        }
      });
    } catch (error) {
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.FAILED,
          retryCount: { increment: 1 },
          errorReason: error instanceof Error ? error.message : 'unknown'
        }
      });
      throw error;
    }
  }

  private async dispatch(channel: Channel, subject: string, message: string, recipientUserId: string) {
    if (channel === Channel.EMAIL) return this.email.send(subject, message, recipientUserId);
    if (channel === Channel.WEBHOOK) return this.webhook.send(subject, message, recipientUserId);
    return this.inapp.send(subject, message, recipientUserId);
  }

  list(limit = 50) {
    return this.prisma.notification.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: limit
    });
  }
}