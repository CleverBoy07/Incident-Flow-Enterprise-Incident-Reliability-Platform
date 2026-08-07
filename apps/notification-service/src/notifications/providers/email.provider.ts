import { Injectable } from '@nestjs/common';

@Injectable()
export class EmailProvider {
  async send(subject: string, message: string, recipientUserId: string): Promise<{ providerMessageId: string }> {
    await new Promise((r) => setTimeout(r, 50));
    return { providerMessageId: `email-${recipientUserId}-${Date.now()}` };
  }
}