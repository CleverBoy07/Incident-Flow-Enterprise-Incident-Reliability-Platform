import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, RabbitMqClient } from '@incident/shared';
import { IncidentEvents, NotificationEvents } from '@incident/contracts';
import { AuditService } from './audit.service';

@Injectable()
export class AuditConsumer implements OnModuleInit {
  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);

  constructor(private readonly audit: AuditService) {}

  async onModuleInit() {
    await this.bus.init();

    await this.bus.subscribe(
      'audit.domain.events',
      [
        IncidentEvents.INCIDENT_CREATED,
        IncidentEvents.INCIDENT_STATUS_CHANGED,
        IncidentEvents.INCIDENT_COMMENT_ADDED,
        NotificationEvents.NOTIFICATION_QUEUED,
        NotificationEvents.NOTIFICATION_SENT
      ],
      async (event, ack, nack) => {
        try {
          if (event.type === IncidentEvents.INCIDENT_CREATED) {
            await this.audit.processIncidentCreated(
              event.eventId,
              event.occurredAt,
              event.payload as {
                incidentId: string;
                organizationId: string;
                title: string;
                severity: string;
                status: string;
                createdByUserId: string;
              }
            );
          }

          if (event.type === IncidentEvents.INCIDENT_STATUS_CHANGED) {
            await this.audit.processIncidentStatusChanged(
              event.eventId,
              event.occurredAt,
              event.payload as {
                incidentId: string;
                organizationId: string;
                previousStatus: string;
                newStatus: string;
                changedByUserId: string;
                note?: string;
              }
            );
          }

          if (event.type === IncidentEvents.INCIDENT_COMMENT_ADDED) {
            await this.audit.processIncidentCommentAdded(
              event.eventId,
              event.occurredAt,
              event.payload as {
                incidentId: string;
                organizationId: string;
                commentId: string;
                authorUserId: string;
                message: string;
              }
            );
          }

          if (event.type === NotificationEvents.NOTIFICATION_QUEUED) {
            await this.audit.processNotificationQueued(
              event.eventId,
              event.occurredAt,
              event.payload as {
                notificationId: string;
                organizationId: string;
                recipientUserId: string;
                channel: string;
                subject: string;
              }
            );
          }

          if (event.type === NotificationEvents.NOTIFICATION_SENT) {
            await this.audit.processNotificationSent(
              event.eventId,
              event.occurredAt,
              event.payload as {
                notificationId: string;
                providerMessageId?: string;
                sentAt: string;
              }
            );
          }

          ack();
        } catch {
          nack(true);
        }
      }
    );
  }
}