import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, RabbitMqClient } from '@incident/shared';
import { IncidentEvents } from '@incident/contracts';
import { AnalyticsService } from './analytics.service';

@Injectable()
export class AnalyticsConsumer implements OnModuleInit {
  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);

  constructor(private readonly analytics: AnalyticsService) {}

  async onModuleInit() {
    await this.bus.init();

    await this.bus.subscribe(
      'analytics.incident.events',
      [IncidentEvents.INCIDENT_CREATED, IncidentEvents.INCIDENT_STATUS_CHANGED],
      async (event, ack, nack) => {
        try {
          if (event.type === IncidentEvents.INCIDENT_CREATED) {
            await this.analytics.processIncidentCreated(
              event.eventId,
              event.payload as {
                incidentId: string;
                organizationId: string;
                title: string;
                severity: 'SEV1' | 'SEV2' | 'SEV3' | 'SEV4';
                status: 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING' | 'MITIGATED' | 'RESOLVED' | 'CLOSED';
                createdByUserId: string;
              },
              event.occurredAt
            );
          }

          if (event.type === IncidentEvents.INCIDENT_STATUS_CHANGED) {
            await this.analytics.processIncidentStatusChanged(
              event.eventId,
              event.payload as {
                incidentId: string;
                organizationId: string;
                previousStatus: 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING' | 'MITIGATED' | 'RESOLVED' | 'CLOSED';
                newStatus: 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING' | 'MITIGATED' | 'RESOLVED' | 'CLOSED';
                changedByUserId: string;
                note?: string;
              },
              event.occurredAt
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