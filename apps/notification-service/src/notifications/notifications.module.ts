import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { QueueConsumer } from './queue.consumer';
import { EmailProvider } from './providers/email.provider';
import { WebhookProvider } from './providers/webhook.provider';
import { InAppProvider } from './providers/inapp.provider';

@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    QueueConsumer,
    EmailProvider,
    WebhookProvider,
    InAppProvider
  ]
})
export class NotificationsModule {}