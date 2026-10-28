import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventBus, RabbitMqClient } from '@incident/shared';
import { NotificationEvents, validateDomainEvent } from '@incident/contracts';
import { NotificationsService } from './notifications.service';

/**
 * Consumes `notification.queued`. Failures are retried by the event bus with
 * backoff; exhausted or invalid messages land in `notification.dlq`, which the
 * Worker drains and re-drives (and quarantines poison messages).
 */
@Injectable()
export class QueueConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);

  constructor(private readonly notifications: NotificationsService) {}

  async onModuleInit() {
    await this.bus.init().catch(() => undefined); // reconnects in the background
    await this.bus.subscribe(
      'notification.jobs',
      [NotificationEvents.NOTIFICATION_QUEUED],
      (event) => this.handleQueued(event),
      { deadLetterQueue: 'notification.dlq', maxAttempts: 4, validate: validateDomainEvent },
    );
  }

  async onModuleDestroy() {
    await this.rabbit.close().catch(() => undefined);
  }

  async handleQueued(event: { eventId: string; payload: Record<string, unknown> }) {
    await this.notifications.processQueued(String(event.payload.notificationId), event.eventId);
  }
}
