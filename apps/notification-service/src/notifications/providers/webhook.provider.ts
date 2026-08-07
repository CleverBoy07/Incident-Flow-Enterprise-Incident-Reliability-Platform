import { Injectable } from '@nestjs/common';

@Injectable()
export class WebhookProvider {
  async send(subject: string, message: string, recipientUserId: string): Promise<{ providerMessageId: string }> {
    await new Promise((r) => setTimeout(r, 30));
    return { providerMessageId: `webhook-${recipientUserId}-${Date.now()}` };
  }
}