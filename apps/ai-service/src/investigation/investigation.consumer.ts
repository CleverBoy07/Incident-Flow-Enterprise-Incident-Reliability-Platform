import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, RabbitMqClient } from '@incident/shared';
import { IncidentEvents, validateDomainEvent } from '@incident/contracts';
import { InvestigationService } from './investigation.service';

@Injectable()
export class InvestigationConsumer implements OnModuleInit {
  private readonly rabbit = new RabbitMqClient();
  private readonly bus = new EventBus(this.rabbit);

  constructor(private readonly investigations: InvestigationService) {}

  async onModuleInit() {
    await this.bus.init().catch(() => undefined); // reconnects in the background
    await this.bus.subscribe(
      'ai.incident.events',
      [IncidentEvents.INCIDENT_CREATED, IncidentEvents.INCIDENT_STATUS_CHANGED],
      async (event) => {
        if (event.type === IncidentEvents.INCIDENT_CREATED) {
          await this.investigations.processIncidentCreated(
            event.eventId,
            event.payload as {
              incidentId: string;
              organizationId: string;
              title: string;
              severity: string;
              status: string;
              createdByUserId: string;
            },
            event.occurredAt
          );
        }

        if (event.type === IncidentEvents.INCIDENT_STATUS_CHANGED) {
          await this.investigations.processIncidentStatusChanged(
            event.eventId,
            event.payload as {
              incidentId: string;
              organizationId: string;
              previousStatus: string;
              newStatus: string;
              changedByUserId: string;
              note?: string;
            },
            event.occurredAt
          );
        }
      },
      { validate: validateDomainEvent },
    );
  }
}
