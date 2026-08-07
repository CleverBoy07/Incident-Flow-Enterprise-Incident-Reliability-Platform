import { z } from 'zod';
import { NotificationChannel } from '../common/enums';

export const NotificationEvents = {
  NOTIFICATION_QUEUED: 'notification.queued',
  NOTIFICATION_SENT: 'notification.sent',
  NOTIFICATION_FAILED: 'notification.failed',
} as const;

export const NotificationQueuedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(NotificationEvents.NOTIFICATION_QUEUED),
  payload: z.object({
    notificationId: z.string(),
    organizationId: z.string(),
    recipientUserId: z.string(),
    channel: z.nativeEnum(NotificationChannel),
    subject: z.string(),
  }),
});

export const NotificationSentEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(NotificationEvents.NOTIFICATION_SENT),
  payload: z.object({
    notificationId: z.string(),
    providerMessageId: z.string().optional(),
    sentAt: z.string().datetime(),
  }),
});

export const NotificationFailedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(NotificationEvents.NOTIFICATION_FAILED),
  payload: z.object({
    notificationId: z.string(),
    reason: z.string(),
    retryable: z.boolean(),
  }),
});

export type NotificationQueuedEvent = z.infer<typeof NotificationQueuedEventSchema>;
export type NotificationSentEvent = z.infer<typeof NotificationSentEventSchema>;
export type NotificationFailedEvent = z.infer<typeof NotificationFailedEventSchema>;