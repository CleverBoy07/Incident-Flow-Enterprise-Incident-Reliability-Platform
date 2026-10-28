import { Injectable } from '@nestjs/common';
import { ProviderNotification, ProviderResult } from './provider.types';

@Injectable()
export class InAppProvider {
  async send(_notification: ProviderNotification): Promise<ProviderResult> {
    // The Notification row is created before the queue event is published, so
    // durable in-app persistence is the delivery mechanism for this channel.
    return { status: 'SUCCESS', provider: 'notification-store' };
  }
}
