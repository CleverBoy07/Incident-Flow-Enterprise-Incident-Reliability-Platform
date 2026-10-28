import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { EntitlementClient, paymentRequiredMessage } from '@incident/shared';
import { InvestigationStatus, Prisma } from '../../generated/prisma';
import { InvestigationInput } from '../llm/llm-provider';
import { PrismaService } from '../prisma/prisma.service';
import { AiAuthUser } from '../auth/auth-user.interface';
import { INCIDENT_EVENT_TOOL, INCIDENT_STATUS_EVENT_TOOL } from '../tools/tool-catalog';
import { InvestigationAgentService } from './investigation-agent.service';
import { IncidentInternalClient } from '../tools/incident/incident-client';

export type IncidentCreatedPayload = {
  incidentId: string;
  organizationId: string;
  title: string;
  severity: string;
  status: string;
  createdByUserId: string;
};

export type IncidentStatusChangedPayload = {
  incidentId: string;
  organizationId: string;
  previousStatus: string;
  newStatus: string;
  changedByUserId: string;
  note?: string;
};

@Injectable()
export class InvestigationService {
  private entitlements: Pick<EntitlementClient, 'check'> = new EntitlementClient();

  constructor(
    private readonly prisma: PrismaService,
    private readonly agent: InvestigationAgentService,
    private readonly incidents: IncidentInternalClient,
  ) {}

  async getByIncident(user: AiAuthUser, incidentId: string) {
    return this.prisma.investigation.findFirst({
      where: { organizationId: user.orgId, incidentId },
      include: {
        hypotheses: { orderBy: { rank: 'asc' } },
        evidence: true,
        toolCalls: { orderBy: { startedAt: 'asc' } },
        recommendations: true
      }
    });
  }

  async list(user: AiAuthUser, limit = 50) {
    return this.prisma.investigation.findMany({
      where: { organizationId: user.orgId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
      include: { hypotheses: { orderBy: { rank: 'asc' }, take: 3 }, recommendations: true }
    });
  }

  async processIncidentStatusChanged(
    eventId: string,
    payload: IncidentStatusChangedPayload,
    occurredAt: string
  ) {
    const existingEvent = await this.prisma.eventCheckpoint.findUnique({ where: { eventId } });
    if (existingEvent) return;

    const investigation = await this.prisma.investigation.findFirst({
      where: { organizationId: payload.organizationId, incidentId: payload.incidentId }
    });

    await this.prisma.$transaction(async (tx) => {
      if (investigation) {
        await tx.toolCall.create({
          data: {
            investigationId: investigation.id,
            toolName: INCIDENT_STATUS_EVENT_TOOL.name,
            status: 'COMPLETED',
            input: payload as Prisma.InputJsonValue,
            output: { occurredAt } as Prisma.InputJsonValue,
            completedAt: new Date()
          }
        });
      }

      await tx.eventCheckpoint.create({
        data: { eventId, eventType: 'incident.status_changed' }
      });
    });
  }

  async processIncidentCreated(eventId: string, payload: IncidentCreatedPayload, occurredAt: string) {
    const existingEvent = await this.prisma.eventCheckpoint.findUnique({ where: { eventId } });
    if (existingEvent) return;

    const input: InvestigationInput = {
      incidentId: payload.incidentId,
      organizationId: payload.organizationId,
      title: payload.title,
      severity: payload.severity,
      status: payload.status,
      occurredAt
    };
    const started = await this.begin(input);
    const investigation = started.investigation;
    await this.prisma.$transaction(async (tx) => {
      await tx.toolCall.create({ data: { investigationId: investigation.id, toolName: INCIDENT_EVENT_TOOL.name, status: 'COMPLETED', input: input as Prisma.InputJsonValue, output: { source: 'rabbitmq', eventId } as Prisma.InputJsonValue, completedAt: new Date() } });
      await tx.eventCheckpoint.create({ data: { eventId, eventType: 'incident.created' } });
    });
    if (started.shouldRun) await this.agent.run(investigation.id, input, eventId);
  }

  async startForUser(user: AiAuthUser, incidentId: string) {
    const entitlement = await this.entitlements.check(user.orgId);
    if (!entitlement.active) throw new HttpException(paymentRequiredMessage(entitlement.reason), HttpStatus.PAYMENT_REQUIRED);
    const response = await this.incidents.get(`incidents/${encodeURIComponent(incidentId)}`, user.orgId);
    if (response.status !== 200 || !response.body || typeof response.body !== 'object') return null;
    const incident = response.body as { title: string; severity: string; status: string; createdAt?: string };
    const input: InvestigationInput = { incidentId, organizationId: user.orgId, title: incident.title, severity: incident.severity, status: incident.status, occurredAt: incident.createdAt ?? new Date().toISOString() };
    const started = await this.begin(input);
    const investigation = started.investigation;
    if (started.shouldRun) void this.agent.run(investigation.id, input, `manual-${investigation.id}`);
    return { id: investigation.id, status: investigation.status };
  }

  private async begin(input: InvestigationInput) {
    const existing = await this.prisma.investigation.findUnique({ where: { organizationId_incidentId: { organizationId: input.organizationId, incidentId: input.incidentId } } });
    // A RUNNING row older than the run budget belongs to a crashed process
    // (the event checkpoint was already written), so it may be restarted.
    const staleAfterMs = Number(process.env.AI_MAX_INVESTIGATION_DURATION_MS ?? 60_000) * 2 + 30_000;
    const startedAt = existing?.startedAt?.getTime() ?? 0;
    if (existing?.status === InvestigationStatus.RUNNING && Date.now() - startedAt < staleAfterMs) {
      return { investigation: existing, shouldRun: false };
    }
    const investigation = await this.prisma.investigation.upsert({
      where: { organizationId_incidentId: { organizationId: input.organizationId, incidentId: input.incidentId } },
      create: { organizationId: input.organizationId, incidentId: input.incidentId, status: InvestigationStatus.RUNNING, startedAt: new Date() },
      update: { status: InvestigationStatus.RUNNING, errorMessage: null, startedAt: new Date(), completedAt: null, rootCause: null, confidence: null, summary: null },
    });
    return { investigation, shouldRun: true };
  }
}
