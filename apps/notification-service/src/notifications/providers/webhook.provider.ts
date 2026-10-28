import { Injectable } from '@nestjs/common';
import { createHmac } from 'crypto';
import { lookup } from 'dns/promises';
import { BlockList, isIP } from 'net';

/**
 * Destinations a webhook may never reach (SSRF). Subnet matching avoids
 * string-prefix bypasses such as `::ffff:7f00:1` (= 127.0.0.1), which is how
 * WHATWG URL normalizes `[::ffff:127.0.0.1]`. BlockList applies the IPv4 rules
 * to IPv4-mapped IPv6 addresses itself, so no separate ::ffff:0:0/96 rule.
 */
const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) BLOCKED.addSubnet(net, prefix, 'ipv6');
import { metadataString } from './notification-metadata';
import { ProviderErrorCategory, ProviderNotification, ProviderResult } from './provider.types';

@Injectable()
export class WebhookProvider {
  async send(notification: ProviderNotification, correlationId?: string): Promise<ProviderResult> {
    const endpoint = metadataString(notification.metadata, 'webhookUrl') ?? process.env.WEBHOOK_URL;
    if (!endpoint) {
      return { status: 'NOT_CONFIGURED', provider: 'webhook', errorCategory: 'NOT_CONFIGURED', errorMessage: 'webhook URL is not configured' };
    }

    try {
      const url = await this.validateEndpoint(endpoint);
      const body = JSON.stringify({
        notificationId: notification.id,
        organizationId: notification.organizationId,
        recipientUserId: notification.recipientUserId,
        subject: notification.subject,
        message: notification.message,
        metadata: notification.metadata,
      });
      const secret = metadataString(notification.metadata, 'webhookSecret') ?? process.env.WEBHOOK_SECRET;
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-notification-id': notification.id,
      };
      if (correlationId) headers['x-correlation-id'] = correlationId;
      if (secret) headers['x-webhook-signature'] = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(Number(process.env.WEBHOOK_TIMEOUT_MS ?? 10_000)),
      });
      if (!response.ok) {
        const category: ProviderErrorCategory = response.status === 429 ? 'RATE_LIMITED'
          : response.status >= 400 && response.status < 500 ? 'INVALID_RESPONSE'
          : 'PROVIDER_ERROR';
        return { status: 'FAILED', provider: 'webhook', errorCategory: category, errorMessage: `webhook returned HTTP ${response.status}` };
      }
      return {
        status: 'SUCCESS',
        provider: 'webhook',
        providerMessageId: response.headers.get('x-webhook-id') ?? response.headers.get('x-request-id') ?? undefined,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'webhook provider error';
      const category: ProviderErrorCategory = error instanceof DOMException && error.name === 'TimeoutError' ? 'TIMEOUT'
        : message.startsWith('unsafe webhook URL') || message.startsWith('invalid webhook URL') ? 'INVALID_RESPONSE'
        : 'CONNECTION_FAILED';
      return { status: 'FAILED', provider: 'webhook', errorCategory: category, errorMessage: message };
    }
  }

  private async validateEndpoint(value: string): Promise<URL> {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error('invalid webhook URL');
    }
    const isProduction = process.env.NODE_ENV === 'production';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !isProduction && process.env.WEBHOOK_ALLOW_HTTP === 'true')) {
      throw new Error('unsafe webhook URL: only HTTPS is allowed');
    }
    if (url.username || url.password || url.port === '0') throw new Error('unsafe webhook URL');
    if (this.isBlockedHost(url.hostname)) throw new Error('unsafe webhook URL: blocked host');

    // URL keeps IPv6 literals bracketed ("[::1]"); strip them before checks.
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
    const addresses = isIP(host)
      ? [{ address: host }]
      : await lookup(host, { all: true, verbatim: true });
    if (addresses.length === 0 || addresses.some(({ address }) => this.isBlockedAddress(address))) {
      throw new Error('unsafe webhook URL: resolved to a non-public address');
    }
    return url;
  }

  private isBlockedHost(hostname: string) {
    const normalized = hostname.toLowerCase().replace(/\.$/, '');
    return normalized === 'localhost' || normalized.endsWith('.localhost') || normalized === 'metadata.google.internal';
  }

  private isBlockedAddress(address: string) {
    const family = isIP(address);
    if (family === 4) return BLOCKED.check(address, 'ipv4');
    if (family === 6) return BLOCKED.check(address, 'ipv6');
    return true; // not an IP literal: fail closed
  }
}
