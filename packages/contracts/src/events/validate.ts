import { ZodTypeAny } from 'zod';
import {
  IncidentCommentAddedEventSchema,
  IncidentCreatedEventSchema,
  IncidentEvents,
  IncidentStatusChangedEventSchema,
} from '../incidents/incident.events';
import {
  NotificationEvents,
  NotificationFailedEventSchema,
  NotificationQueuedEventSchema,
  NotificationSentEventSchema,
} from '../notifications/notification.events';

const schemas: Record<string, ZodTypeAny> = {
  [IncidentEvents.INCIDENT_CREATED]: IncidentCreatedEventSchema,
  [IncidentEvents.INCIDENT_STATUS_CHANGED]: IncidentStatusChangedEventSchema,
  [IncidentEvents.INCIDENT_COMMENT_ADDED]: IncidentCommentAddedEventSchema,
  [NotificationEvents.NOTIFICATION_QUEUED]: NotificationQueuedEventSchema,
  [NotificationEvents.NOTIFICATION_SENT]: NotificationSentEventSchema,
  [NotificationEvents.NOTIFICATION_FAILED]: NotificationFailedEventSchema,
};

/**
 * Consumer-side contract check. Returns a short error description, or null
 * when the event matches its registered schema. Event types without a
 * registered schema are rejected so a consumer never acts on an unknown shape.
 */
export function validateDomainEvent(event: { type?: unknown }): string | null {
  const schema = typeof event.type === 'string' ? schemas[event.type] : undefined;
  if (!schema) return `no contract registered for event type ${String(event.type)}`;
  const result = schema.safeParse(event);
  if (result.success) return null;
  return result.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}
