import { Injectable } from '@nestjs/common';

@Injectable()
export class InAppProvider {
  async send(subject: string, message: string, recipientUserId: string): Promise<{ providerMessageId: string }> {
    await new Promise((r) => setTimeout(r, 10));
    return { providerMessageId: `inapp-${recipientUserId}-${Date.now()}` };
  }
}