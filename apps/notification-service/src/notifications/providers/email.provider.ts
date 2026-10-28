import { Injectable } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { emailHtml, metadataString } from './notification-metadata';
import { ProviderNotification, ProviderResult } from './provider.types';

@Injectable()
export class EmailProvider {
  private readonly transporter: Transporter | null;

  constructor() {
    const { SMTP_HOST, SMTP_USER, SMTP_PASS } = process.env;
    this.transporter = SMTP_HOST && SMTP_USER && SMTP_PASS
      ? nodemailer.createTransport({
          host: SMTP_HOST,
          port: Number(process.env.SMTP_PORT ?? 587),
          secure: process.env.SMTP_SECURE === 'true',
          auth: { user: SMTP_USER, pass: SMTP_PASS },
          connectionTimeout: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS ?? 10_000),
          socketTimeout: Number(process.env.SMTP_SOCKET_TIMEOUT_MS ?? 15_000),
        })
      : null;
  }

  async send(notification: ProviderNotification): Promise<ProviderResult> {
    if (!this.transporter) {
      return { status: 'NOT_CONFIGURED', provider: 'smtp', errorCategory: 'NOT_CONFIGURED', errorMessage: 'SMTP delivery is not configured' };
    }

    const recipientEmail = metadataString(notification.metadata, 'recipientEmail');
    if (!recipientEmail) {
      return { status: 'NOT_CONFIGURED', provider: 'smtp', errorCategory: 'NOT_CONFIGURED', errorMessage: 'notification metadata.recipientEmail is required for email delivery' };
    }

    try {
      const result = await this.transporter.sendMail({
        from: process.env.SMTP_FROM ?? process.env.SMTP_USER,
        to: recipientEmail,
        subject: notification.subject,
        text: notification.message,
        html: emailHtml(notification.subject, notification.message, notification.metadata),
        headers: { 'X-Notification-Id': notification.id },
      });
      return { status: 'SUCCESS', provider: 'smtp', providerMessageId: result.messageId };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'SMTP provider error';
      const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
      const responseCode = typeof error === 'object' && error && 'responseCode' in error ? Number(error.responseCode) : 0;
      const category = code === 'ETIMEDOUT' ? 'TIMEOUT'
        : code === 'EAUTH' || responseCode === 535 ? 'AUTHENTICATION_FAILED'
        : ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH'].includes(code) ? 'CONNECTION_FAILED'
        : 'PROVIDER_ERROR';
      return { status: 'FAILED', provider: 'smtp', errorCategory: category, errorMessage: message };
    }
  }
}
