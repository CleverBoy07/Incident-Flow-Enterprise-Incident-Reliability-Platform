# Phase 2 — Real Notification Providers

## Architecture retained

Notification records are persisted before `notification.queued` is published. The RabbitMQ consumer loads the record, dispatches by channel, persists `SENT` or `FAILED`, and rethrows failures to the existing DLQ and Worker retry flow. No notification delivery logic moved into Worker.

## Dummy behavior removed

The Email, Webhook, and In-App providers no longer use simulated delays or fabricated provider IDs.

## Email

`EmailProvider` uses Nodemailer with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`. It has connection/socket timeouts and persists Nodemailer's actual `messageId` when accepted by SMTP. Empty SMTP settings return `NOT_CONFIGURED`; no successful delivery is reported. Email recipients are supplied as `metadata.recipientEmail` because a notification has an opaque user ID and this service has no authorized identity lookup boundary. Optional incident template fields are `incidentTitle`, `severity`, `status`, `incidentId`, `service`, `timestamp`, and `actionUrl`.

## Webhook and security

`WebhookProvider` POSTs actual JSON to `metadata.webhookUrl` or `WEBHOOK_URL`, requires HTTPS in production, uses `WEBHOOK_TIMEOUT_MS`, validates 2xx responses, and forwards the RabbitMQ event ID as `X-Correlation-Id`. When configured, `metadata.webhookSecret` or `WEBHOOK_SECRET` adds an `X-Webhook-Signature: sha256=...` HMAC header. Server-side validation blocks credentials in URLs, localhost, loopback, private, link-local, CGNAT, benchmark, and metadata-service addresses. `WEBHOOK_ALLOW_HTTP=true` is only honored outside production for development.

## In-app

The existing persisted `Notification` record is retained as the authoritative in-app notification. The provider now reports that durable store delivery without inventing an external provider ID. There is no Notification Service realtime gateway in the existing architecture, so this phase does not claim a WebSocket push.

## Retry and DLQ

Provider errors are classified and persisted in `errorReason`. Failures continue through the existing consumer/DLQ path. Phase 1's Worker discovers persisted failed records, applies its configured bounded exponential backoff, and republishes real notification IDs. No provider-level retry loop was added beyond the existing `NotificationsService` retry wrapper.

## Configuration and database

New optional configuration: `SMTP_CONNECTION_TIMEOUT_MS`, `SMTP_SOCKET_TIMEOUT_MS`, `WEBHOOK_URL`, `WEBHOOK_SECRET`, `WEBHOOK_TIMEOUT_MS`, and `WEBHOOK_ALLOW_HTTP`. `.env.example` contains placeholders only. No Prisma schema change or migration was needed: `status`, `providerMessageId`, `errorReason`, `retryCount`, and `updatedAt` already cover this phase.

## Validation

- `node_modules/.bin/nest build` in `apps/notification-service`: passed.
- `node --test dist/notifications/providers/providers.spec.js`: 5 passed (SMTP configuration/auth classification, webhook SSRF rejection/status handling, and in-app persistence result).
- `git diff --check`: pending final workspace check.

## Remaining limitations

- Recipient identity/email lookup and authenticated in-app realtime delivery need an explicit service boundary, so were not added here.
- DNS validation reduces SSRF risk but a controlled egress proxy is needed to fully mitigate DNS rebinding.
- Existing DLQ poison-message limits and publisher confirms remain outside this phase.
