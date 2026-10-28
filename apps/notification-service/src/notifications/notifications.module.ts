import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtStrategy } from '../auth/jwt.strategy';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { QueueConsumer } from './queue.consumer';
import { EmailProvider } from './providers/email.provider';
import { WebhookProvider } from './providers/webhook.provider';
import { InAppProvider } from './providers/inapp.provider';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    QueueConsumer,
    EmailProvider,
    WebhookProvider,
    InAppProvider,
    JwtStrategy
  ]
})
export class NotificationsModule {}