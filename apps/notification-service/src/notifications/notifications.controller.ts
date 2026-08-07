import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { EventBus, RabbitMqClient } from '@incident/shared';
import { NotificationsService } from './notifications.service';
import { SendNotificationDto } from './dto/send-notification.dto';

@Controller('notifications')
export class NotificationsController {
  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);
  private initialized = false;

  constructor(private readonly notifications: NotificationsService) {}

  private async initBus() {
    if (this.initialized) return;
    await this.bus.init();
    this.initialized = true;
  }

  @Post()
  async send(@Body() dto: SendNotificationDto) {
    await this.initBus();
    const record = await this.notifications.queue(dto);

    await this.bus.publish('notification.queued', {
      notificationId: record.id,
      organizationId: record.organizationId,
      recipientUserId: record.recipientUserId,
      channel: record.channel,
      subject: record.subject
    });

    return { success: true, id: record.id, status: record.status };
  }

  @Get()
  list(@Query('limit') limit?: string) {
    const take = limit ? Number(limit) : 50;
    return this.notifications.list(Number.isFinite(take) ? take : 50);
  }
}