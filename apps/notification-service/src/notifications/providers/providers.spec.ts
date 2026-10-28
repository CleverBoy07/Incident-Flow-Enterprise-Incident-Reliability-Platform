import assert from 'node:assert/strict';
import test from 'node:test';
import { EmailProvider } from './email.provider';
import { InAppProvider } from './inapp.provider';
import { WebhookProvider } from './webhook.provider';

const notification = {
  id: 'notification_1',
  organizationId: 'organization_1',
  recipientUserId: 'user_1',
  subject: 'Incident alert',
  message: 'A service is degraded.',
  metadata: {},
};

test('email provider reports NOT_CONFIGURED instead of fabricating delivery', async () => {
  const previous = [process.env.SMTP_HOST, process.env.SMTP_USER, process.env.SMTP_PASS];
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  const result = await new EmailProvider().send(notification);
  [process.env.SMTP_HOST, process.env.SMTP_USER, process.env.SMTP_PASS] = previous;
  assert.equal(result.status, 'NOT_CONFIGURED');
  assert.equal(result.errorCategory, 'NOT_CONFIGURED');
});

test('email provider returns the SMTP message ID and classifies authentication failures', async () => {
  const previous = [process.env.SMTP_HOST, process.env.SMTP_USER, process.env.SMTP_PASS];
  [process.env.SMTP_HOST, process.env.SMTP_USER, process.env.SMTP_PASS] = ['smtp.example.test', 'user', 'password'];
  const provider = new EmailProvider();
  (provider as unknown as { transporter: { sendMail: (input: unknown) => Promise<{ messageId: string }> } }).transporter = { sendMail: async () => ({ messageId: '<smtp-message-id@example.test>' }) };
  const success = await provider.send({ ...notification, metadata: { recipientEmail: 'operator@example.test' } });
  assert.deepEqual(success, { status: 'SUCCESS', provider: 'smtp', providerMessageId: '<smtp-message-id@example.test>' });

  (provider as unknown as { transporter: { sendMail: (input: unknown) => Promise<{ messageId: string }> } }).transporter = { sendMail: async () => { throw Object.assign(new Error('authentication failed'), { code: 'EAUTH' }); } };
  const failed = await provider.send({ ...notification, metadata: { recipientEmail: 'operator@example.test' } });
  [process.env.SMTP_HOST, process.env.SMTP_USER, process.env.SMTP_PASS] = previous;
  assert.equal(failed.errorCategory, 'AUTHENTICATION_FAILED');
});

test('webhook provider rejects localhost and unsupported schemes', async () => {
  const provider = new WebhookProvider();
  for (const webhookUrl of ['http://localhost:4000/hook', 'file:///tmp/hook', 'http://127.0.0.1/hook']) {
    const result = await provider.send({ ...notification, metadata: { webhookUrl } });
    assert.equal(result.status, 'FAILED');
    assert.equal(result.errorCategory, 'INVALID_RESPONSE');
  }
});

test('webhook provider uses actual HTTP status and response request IDs', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', { status: 202, headers: { 'x-request-id': 'receiver-request-1' } })) as typeof fetch;
  const provider = new WebhookProvider();
  const success = await provider.send({ ...notification, metadata: { webhookUrl: 'https://8.8.8.8/hook' } }, 'correlation-1');
  globalThis.fetch = (async () => new Response('', { status: 429 })) as typeof fetch;
  const limited = await provider.send({ ...notification, metadata: { webhookUrl: 'https://8.8.8.8/hook' } });
  globalThis.fetch = originalFetch;
  assert.equal(success.providerMessageId, 'receiver-request-1');
  assert.equal(limited.errorCategory, 'RATE_LIMITED');
});

test('in-app provider treats the pre-persisted notification record as delivery', async () => {
  const result = await new InAppProvider().send(notification);
  assert.deepEqual(result, { status: 'SUCCESS', provider: 'notification-store' });
});

test('webhook SSRF guard blocks private, loopback, link-local, mapped, and NAT64 destinations in every notation', async () => {
  const provider = new WebhookProvider() as unknown as { validateEndpoint(url: string): Promise<URL> };
  const blocked = [
    'https://127.0.0.1/hook', 'https://10.1.2.3/hook', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/hook',
    'https://[::ffff:127.0.0.1]/hook', 'https://[::ffff:7f00:1]/hook', 'https://[::]/hook', 'https://[fe90::1]/hook',
    'https://[fd12:3456::1]/hook', 'https://[64:ff9b::a00:1]/hook', 'https://localhost/hook', 'https://0x7f000001/hook',
  ];
  for (const url of blocked) {
    await assert.rejects(provider.validateEndpoint(url), /unsafe|blocked|invalid/i, url);
  }
  const ok = await provider.validateEndpoint('https://93.184.215.14/hook');
  assert.equal(ok.hostname, '93.184.215.14');
});
