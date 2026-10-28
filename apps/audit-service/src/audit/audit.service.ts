import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';

type IncidentCreatedPayload = {
  incidentId: string;
  organizationId: string;
  title: string;
  severity: string;
  status: string;
  createdByUserId: string;
};

type IncidentStatusChangedPayload = {
  incidentId: string;
  organizationId: string;
  previousStatus: string;
  newStatus: string;
  changedByUserId: string;
  note?: string;
};

type IncidentCommentAddedPayload = {
  incidentId: string;
  organizationId: string;
  commentId: string;
  authorUserId: string;
  message: string;
};

type NotificationQueuedPayload = {
  notificationId: string;
  organizationId: string;
  recipientUserId: string;
  channel: string;
  subject: string;
};

type NotificationSentPayload = {
  notificationId: string;
  providerMessageId?: string;
  sentAt: string;
};

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async processIncidentCreated(eventId: string, occurredAt: string, payload: IncidentCreatedPayload) {
    await this.writeOnce(eventId, 'incident.created', async (tx) => {
      await tx.auditLog.create({
        data: {
          eventId,
          organizationId: payload.organizationId,
          actorUserId: payload.createdByUserId,
          action: 'INCIDENT_CREATED',
          entityType: 'incident',
          entityId: payload.incidentId,
          metadata: {
            title: payload.title,
            severity: payload.severity,
            status: payload.status
          },
          sourceEvent: 'incident.created',
          occurredAt: new Date(occurredAt)
        }
      });
    });
  }

  async processIncidentStatusChanged(eventId: string, occurredAt: string, payload: IncidentStatusChangedPayload) {
    await this.writeOnce(eventId, 'incident.status_changed', async (tx) => {
      await tx.auditLog.create({
        data: {
          eventId,
          organizationId: payload.organizationId,
          actorUserId: payload.changedByUserId,
          action: 'INCIDENT_STATUS_CHANGED',
          entityType: 'incident',
          entityId: payload.incidentId,
          metadata: {
            previousStatus: payload.previousStatus,
            newStatus: payload.newStatus,
            note: payload.note ?? null
          },
          sourceEvent: 'incident.status_changed',
          occurredAt: new Date(occurredAt)
        }
      });
    });
  }

  async processIncidentCommentAdded(eventId: string, occurredAt: string, payload: IncidentCommentAddedPayload) {
    await this.writeOnce(eventId, 'incident.comment_added', async (tx) => {
      await tx.auditLog.create({
        data: {
          eventId,
          organizationId: payload.organizationId,
          actorUserId: payload.authorUserId,
          action: 'INCIDENT_COMMENT_ADDED',
          entityType: 'incident_comment',
          entityId: payload.commentId,
          metadata: {
            incidentId: payload.incidentId,
            messageLength: payload.message.length
          },
          sourceEvent: 'incident.comment_added',
          occurredAt: new Date(occurredAt)
        }
      });
    });
  }

  async processNotificationQueued(eventId: string, occurredAt: string, payload: NotificationQueuedPayload) {
    await this.writeOnce(eventId, 'notification.queued', async (tx) => {
      await tx.auditLog.create({
        data: {
          eventId,
          organizationId: payload.organizationId,
          actorUserId: null,
          action: 'NOTIFICATION_QUEUED',
          entityType: 'notification',
          entityId: payload.notificationId,
          metadata: {
            recipientUserId: payload.recipientUserId,
            channel: payload.channel,
            subject: payload.subject
          },
          sourceEvent: 'notification.queued',
          occurredAt: new Date(occurredAt)
        }
      });
    });
  }

  async processNotificationSent(eventId: string, occurredAt: string, payload: NotificationSentPayload) {
    await this.writeOnce(eventId, 'notification.sent', async (tx) => {
      await tx.auditLog.create({
        data: {
          eventId,
          organizationId: 'unknown_org',
          actorUserId: null,
          action: 'NOTIFICATION_SENT',
          entityType: 'notification',
          entityId: payload.notificationId,
          metadata: {
            providerMessageId: payload.providerMessageId ?? null,
            sentAt: payload.sentAt
          },
          sourceEvent: 'notification.sent',
          occurredAt: new Date(occurredAt)
        }
      });
    });
  }

  async list(query: {
    organizationId: string;
    actorUserId?: string;
    action?: string;
    entityType?: string;
    entityId?: string;
    page?: number;
    limit?: number;
  }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.AuditLogWhereInput = {
      organizationId: query.organizationId,
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {})
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip,
        take: limit
      }),
      this.prisma.auditLog.count({ where })
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  private async writeOnce(
    eventId: string,
    eventType: string,
    writer: (tx: Prisma.TransactionClient) => Promise<void>
  ) {
    const exists = await this.prisma.eventCheckpoint.findUnique({ where: { eventId } });
    if (exists) return;

    await this.prisma.$transaction(async (tx) => {
      await writer(tx);
      await tx.eventCheckpoint.create({
        data: {
          consumerName: 'audit-consumer',
          eventId,
          eventType
        }
      });
    });
  }
}