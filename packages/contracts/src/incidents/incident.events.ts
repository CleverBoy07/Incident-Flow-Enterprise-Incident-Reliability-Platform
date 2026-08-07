import { z } from 'zod';
import { IncidentSeverity, IncidentStatus } from '../common/enums';

export const IncidentEvents = {
  INCIDENT_CREATED: 'incident.created',
  INCIDENT_STATUS_CHANGED: 'incident.status_changed',
  INCIDENT_COMMENT_ADDED: 'incident.comment_added',
  INCIDENT_ESCALATED: 'incident.escalated',
} as const;

export const IncidentCreatedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(IncidentEvents.INCIDENT_CREATED),
  payload: z.object({
    incidentId: z.string(),
    organizationId: z.string(),
    title: z.string(),
    severity: z.nativeEnum(IncidentSeverity),
    status: z.nativeEnum(IncidentStatus),
    createdByUserId: z.string(),
  }),
});

export const IncidentStatusChangedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(IncidentEvents.INCIDENT_STATUS_CHANGED),
  payload: z.object({
    incidentId: z.string(),
    organizationId: z.string(),
    previousStatus: z.nativeEnum(IncidentStatus),
    newStatus: z.nativeEnum(IncidentStatus),
    changedByUserId: z.string(),
    note: z.string().optional(),
  }),
});

export const IncidentCommentAddedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(IncidentEvents.INCIDENT_COMMENT_ADDED),
  payload: z.object({
    incidentId: z.string(),
    organizationId: z.string(),
    commentId: z.string(),
    authorUserId: z.string(),
    message: z.string(),
  }),
});

export type IncidentCreatedEvent = z.infer<typeof IncidentCreatedEventSchema>;
export type IncidentStatusChangedEvent = z.infer<typeof IncidentStatusChangedEventSchema>;
export type IncidentCommentAddedEvent = z.infer<typeof IncidentCommentAddedEventSchema>;