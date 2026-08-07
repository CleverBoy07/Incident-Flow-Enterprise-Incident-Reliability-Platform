import { z } from 'zod';

export const AuditEvents = {
  AUDIT_LOG_CREATED: 'audit.log.created',
} as const;

export const AuditLogCreatedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(AuditEvents.AUDIT_LOG_CREATED),
  payload: z.object({
    organizationId: z.string(),
    actorUserId: z.string().nullable(),
    action: z.string(),
    entityType: z.string(),
    entityId: z.string(),
    metadata: z.record(z.string(), z.any()).optional(),
  }),
});

export type AuditLogCreatedEvent = z.infer<typeof AuditLogCreatedEventSchema>;