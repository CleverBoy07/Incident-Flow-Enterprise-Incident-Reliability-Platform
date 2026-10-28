import { Injectable } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { createLogger } from '@incident/shared';

/**
 * Transactional email (invitations, password resets). When SMTP is not
 * configured, `send` returns false instead of pretending to deliver.
 */
@Injectable()
export class MailerService {
  private readonly logger = createLogger('auth-mailer');
  private transporter: Transporter | null = null;

  isConfigured(): boolean {
    return Boolean(process.env.SMTP_HOST);
  }

  async send(to: string, subject: string, text: string): Promise<boolean> {
    if (!this.isConfigured()) return false;
    this.transporter ??= nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      connectionTimeout: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS ?? 10_000),
    });
    try {
      await this.transporter.sendMail({ from: process.env.SMTP_FROM ?? 'IncidentFlow <no-reply@localhost>', to, subject, text });
      return true;
    } catch (error) {
      this.logger.error({ error: error instanceof Error ? error.message : String(error), subject }, 'Email delivery failed');
      return false;
    }
  }
}

export function appUrl(path: string): string {
  return `${(process.env.APP_PUBLIC_URL ?? 'http://localhost').replace(/\/$/, '')}${path}`;
}
