import { Injectable } from '@nestjs/common';
import {
  IncidentSeverity,
  IncidentStatus,
  Prisma
} from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';

type IncidentCreatedPayload = {
  incidentId: string;
  organizationId: string;
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  createdByUserId: string;
};

type IncidentStatusChangedPayload = {
  incidentId: string;
  organizationId: string;
  previousStatus: IncidentStatus;
  newStatus: IncidentStatus;
  changedByUserId: string;
  note?: string;
};

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async processIncidentCreated(eventId: string, payload: IncidentCreatedPayload, occurredAt: string) {
    const processed = await this.isProcessed(eventId);
    if (processed) return;

    const createdAt = new Date(occurredAt);

    await this.prisma.$transaction(async (tx) => {
      await tx.incidentProjection.upsert({
        where: { id: payload.incidentId },
        update: {
          title: payload.title,
          severity: payload.severity,
          status: payload.status
        },
        create: {
          id: payload.incidentId,
          organizationId: payload.organizationId,
          title: payload.title,
          severity: payload.severity,
          status: payload.status,
          createdByUserId: payload.createdByUserId,
          createdAtEvent: createdAt
        }
      });

      await tx.incidentMetric.upsert({
        where: { incidentId: payload.incidentId },
        update: {},
        create: {
          incidentId: payload.incidentId,
          organizationId: payload.organizationId,
          breachedSla: false,
          slaTargetMin: this.defaultSlaBySeverity(payload.severity)
        }
      });

      await this.incrementDailyCreate(tx, payload.organizationId, createdAt, payload.severity);
      await this.markProcessed(tx, eventId, 'incident.created', 'analytics-consumer');
    });
  }

  async processIncidentStatusChanged(eventId: string, payload: IncidentStatusChangedPayload, occurredAt: string) {
    const processed = await this.isProcessed(eventId);
    if (processed) return;

    const at = new Date(occurredAt);

    await this.prisma.$transaction(async (tx) => {
      const incident = await tx.incidentProjection.findUnique({
        where: { id: payload.incidentId }
      });

      if (!incident) {
        await this.markProcessed(tx, eventId, 'incident.status_changed', 'analytics-consumer');
        return;
      }

      const data: Prisma.IncidentProjectionUpdateInput = {
        status: payload.newStatus
      };

      if (payload.newStatus === IncidentStatus.ACKNOWLEDGED) data.acknowledgedAt = at;
      if (payload.newStatus === IncidentStatus.MITIGATED) data.mitigatedAt = at;
      if (payload.newStatus === IncidentStatus.RESOLVED) data.resolvedAt = at;
      if (payload.newStatus === IncidentStatus.CLOSED) data.closedAt = at;

      const updated = await tx.incidentProjection.update({
        where: { id: incident.id },
        data
      });

      const mttaMinutes = updated.acknowledgedAt
        ? this.diffMinutes(updated.createdAtEvent, updated.acknowledgedAt)
        : null;
      const mttrMinutes = updated.resolvedAt
        ? this.diffMinutes(updated.createdAtEvent, updated.resolvedAt)
        : null;
      const timeToMitigate = updated.mitigatedAt
        ? this.diffMinutes(updated.createdAtEvent, updated.mitigatedAt)
        : null;

      const target = this.defaultSlaBySeverity(updated.severity);
      const breached = mttrMinutes !== null ? mttrMinutes > target : false;

      await tx.incidentMetric.upsert({
        where: { incidentId: updated.id },
        update: {
          mttaMinutes,
          mttrMinutes,
          timeToMitigate,
          breachedSla: breached,
          slaTargetMin: target
        },
        create: {
          incidentId: updated.id,
          organizationId: updated.organizationId,
          mttaMinutes,
          mttrMinutes,
          timeToMitigate,
          breachedSla: breached,
          slaTargetMin: target
        }
      });

      if (payload.newStatus === IncidentStatus.RESOLVED) {
        await this.incrementDailyResolved(tx, updated.organizationId, at);
      }

      await this.recomputeDailyAverages(tx, updated.organizationId, at);
      await this.markProcessed(tx, eventId, 'incident.status_changed', 'analytics-consumer');
    });
  }

  async overview(organizationId: string) {
    const [total, open, resolved, breached, metricsAgg] = await Promise.all([
      this.prisma.incidentProjection.count({ where: { organizationId } }),
      this.prisma.incidentProjection.count({
        where: {
          organizationId,
          status: { in: [IncidentStatus.OPEN, IncidentStatus.ACKNOWLEDGED, IncidentStatus.INVESTIGATING, IncidentStatus.MITIGATED] }
        }
      }),
      this.prisma.incidentProjection.count({
        where: { organizationId, status: IncidentStatus.RESOLVED }
      }),
      this.prisma.incidentMetric.count({
        where: { organizationId, breachedSla: true }
      }),
      this.prisma.incidentMetric.aggregate({
        where: { organizationId },
        _avg: { mttaMinutes: true, mttrMinutes: true }
      })
    ]);

    return {
      organizationId,
      totals: { total, open, resolved, breachedSla: breached },
      averages: {
        mttaMinutes: metricsAgg._avg.mttaMinutes ?? null,
        mttrMinutes: metricsAgg._avg.mttrMinutes ?? null
      }
    };
  }

  async listIncidents(organizationId: string, limit: number) {
    return this.prisma.incidentProjection.findMany({
      where: { organizationId },
      orderBy: { createdAtEvent: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
      include: { metrics: true }
    });
  }

  async daily(organizationId: string, days: number) {
    const safeDays = Math.min(Math.max(days, 1), 90);
    const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);
    return this.prisma.dailyAggregate.findMany({
      where: { organizationId, date: { gte: since } },
      orderBy: { date: 'asc' }
    });
  }

  private async isProcessed(eventId: string): Promise<boolean> {
    const row = await this.prisma.eventCheckpoint.findUnique({ where: { eventId } });
    return !!row;
  }

  private async markProcessed(
    tx: Prisma.TransactionClient,
    eventId: string,
    eventType: string,
    consumerName: string
  ) {
    await tx.eventCheckpoint.create({
      data: { eventId, eventType, consumerName }
    });
  }

  private async incrementDailyCreate(
    tx: Prisma.TransactionClient,
    organizationId: string,
    at: Date,
    severity: IncidentSeverity
  ) {
    const day = this.dayStart(at);
    const existing = await tx.dailyAggregate.findUnique({
      where: { organizationId_date: { organizationId, date: day } }
    });

    const sevField =
      severity === IncidentSeverity.SEV1 ? 'sev1Count'
        : severity === IncidentSeverity.SEV2 ? 'sev2Count'
        : severity === IncidentSeverity.SEV3 ? 'sev3Count'
        : 'sev4Count';

    if (!existing) {
      await tx.dailyAggregate.create({
        data: {
          organizationId,
          date: day,
          incidentsCreated: 1,
          incidentsResolved: 0,
          sev1Count: sevField === 'sev1Count' ? 1 : 0,
          sev2Count: sevField === 'sev2Count' ? 1 : 0,
          sev3Count: sevField === 'sev3Count' ? 1 : 0,
          sev4Count: sevField === 'sev4Count' ? 1 : 0
        }
      });
      return;
    }

    await tx.dailyAggregate.update({
      where: { organizationId_date: { organizationId, date: day } },
      data: {
        incidentsCreated: { increment: 1 },
        [sevField]: { increment: 1 }
      }
    });
  }

  private async incrementDailyResolved(
    tx: Prisma.TransactionClient,
    organizationId: string,
    at: Date
  ) {
    const day = this.dayStart(at);
    const existing = await tx.dailyAggregate.findUnique({
      where: { organizationId_date: { organizationId, date: day } }
    });

    if (!existing) {
      await tx.dailyAggregate.create({
        data: {
          organizationId,
          date: day,
          incidentsCreated: 0,
          incidentsResolved: 1,
          sev1Count: 0,
          sev2Count: 0,
          sev3Count: 0,
          sev4Count: 0
        }
      });
      return;
    }

    await tx.dailyAggregate.update({
      where: { organizationId_date: { organizationId, date: day } },
      data: { incidentsResolved: { increment: 1 } }
    });
  }

  private async recomputeDailyAverages(
    tx: Prisma.TransactionClient,
    organizationId: string,
    at: Date
  ) {
    const day = this.dayStart(at);
    const dayEnd = new Date(day);
    dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

    const incidents = await tx.incidentProjection.findMany({
      where: {
        organizationId,
        createdAtEvent: { gte: day, lt: dayEnd }
      },
      include: { metrics: true }
    });

    const mttaVals = incidents
      .map((i) => i.metrics?.mttaMinutes)
      .filter((v): v is number => typeof v === 'number');
    const mttrVals = incidents
      .map((i) => i.metrics?.mttrMinutes)
      .filter((v): v is number => typeof v === 'number');

    const avgMtta =
      mttaVals.length > 0 ? mttaVals.reduce((a, b) => a + b, 0) / mttaVals.length : null;
    const avgMttr =
      mttrVals.length > 0 ? mttrVals.reduce((a, b) => a + b, 0) / mttrVals.length : null;

    await tx.dailyAggregate.upsert({
      where: { organizationId_date: { organizationId, date: day } },
      update: {
        avgMttaMinutes: avgMtta,
        avgMttrMinutes: avgMttr
      },
      create: {
        organizationId,
        date: day,
        incidentsCreated: 0,
        incidentsResolved: 0,
        sev1Count: 0,
        sev2Count: 0,
        sev3Count: 0,
        sev4Count: 0,
        avgMttaMinutes: avgMtta,
        avgMttrMinutes: avgMttr
      }
    });
  }

  private defaultSlaBySeverity(sev: IncidentSeverity): number {
    if (sev === IncidentSeverity.SEV1) return 60;
    if (sev === IncidentSeverity.SEV2) return 120;
    if (sev === IncidentSeverity.SEV3) return 240;
    return 480;
  }

  private diffMinutes(a: Date, b: Date): number {
    return Math.max(0, Math.floor((b.getTime() - a.getTime()) / 60000));
  }

  private dayStart(input: Date): Date {
    return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
  }
}