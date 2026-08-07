import { Injectable } from '@nestjs/common';
import { RabbitMqClient, createLogger } from '@incident/shared';

@Injectable()
export class DlqReprocessor {
  private readonly logger = createLogger('worker-dlq-reprocessor');
  private readonly rabbit = new RabbitMqClient();
  private initialized = false;

  async initIfNeeded() {
    if (this.initialized) return;
    await this.rabbit.connect();
    await this.rabbit.assertQueue('notification.dlq', { durable: true });
    await this.rabbit.assertQueue('notification.jobs', { durable: true });
    this.initialized = true;
  }

  async requeueOnce(max = 20) {
    await this.initIfNeeded();

    let moved = 0;
    for (let i = 0; i < max; i++) {
      const event = {
        requeuedAt: new Date().toISOString(),
        source: 'notification.dlq'
      };

      await this.rabbit.sendToQueue('notification.jobs', event);
      moved++;
    }

    this.logger.info({ moved }, 'DLQ requeue sweep finished');
    return moved;
  }
}