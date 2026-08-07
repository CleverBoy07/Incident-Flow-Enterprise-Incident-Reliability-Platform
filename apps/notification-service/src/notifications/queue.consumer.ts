import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, RabbitMqClient } from '@incident/shared';
import { NotificationsService } from './notifications.service';

@Injectable()
export class QueueConsumer implements OnModuleInit {
  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);

  constructor(private readonly notifications: NotificationsService) {}

  async onModuleInit() {
    await this.bus.init();

    await this.rabbit.assertQueue('notification.jobs', { durable: true });
    await this.rabbit.assertQueue('notification.dlq', { durable: true });

    await this.bus.subscribe(
      'notification.jobs',
      ['notification.queued'],
      async (event, ack, nack) => {
        try {
          const notificationId = String((event.payload as Record<string, unknown>).notificationId);
          await this.notifications.processQueued(notificationId);
          ack();
        } catch {
          await this.rabbit.sendToQueue('notification.dlq', event);
          nack(false);
        }
      }
    );
  }
}