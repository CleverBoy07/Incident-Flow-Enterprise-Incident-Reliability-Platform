import { z } from 'zod';
import { NotificationChannel } from '../common/enums';

export const SendNotificationRequestSchema = z.object({
  organizationId: z.string().min(8),
  recipientUserId: z.string().min(8),
  channel: z.nativeEnum(NotificationChannel),
  subject: z.string().min(1).max(200),
  message: z.string().min(1).max(5000),
  metadata: z.record(z.string(), z.any()).optional(),
});

export const NotificationResultSchema = z.object({
  id: z.string(),
  channel: z.nativeEnum(NotificationChannel),
  status: z.enum(['QUEUED', 'SENT', 'FAILED']),
  sentAt: z.string().datetime().optional(),
});

export type SendNotificationRequest = z.infer<typeof SendNotificationRequestSchema>;
export type NotificationResult = z.infer<typeof NotificationResultSchema>;