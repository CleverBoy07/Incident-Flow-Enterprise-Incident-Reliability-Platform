import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  IncidentActivity,
  IncidentStatus,
  Prisma,
} from '../../generated/prisma';
import {
  EntitlementClient,
  EventBus,
  IdempotencyStore,
  OutboxRelay,
  RedisCache,
  RabbitMqClient,
  createLogger,
  outboxRecord,
  paymentRequiredMessage,
} from '@incident/shared';
import { IncidentEvents } from '@incident/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/interfaces/auth-user.interface';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { UpdateIncidentStatusDto } from './dto/update-incident-status.dto';
import { AddCommentDto } from './dto/add-comment.dto';
import { ListIncidentsDto } from './dto/list-incidents.dto';
import { CreateServiceDto } from './dto/create-service.dto';
import { AssignRespondersDto } from './dto/assign-responders.dto';
import { IncidentsGateway } from './incidents.gateway';

/**
 * Allowed lifecycle transitions. RESOLVED may be reopened into INVESTIGATING;
 * CLOSED is terminal.
 */
export const STATUS_TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'],
  ACKNOWLEDGED: ['INVESTIGATING', 'MITIGATED', 'RESOLVED'],
  INVESTIGATING: ['MITIGATED', 'RESOLVED'],
  MITIGATED: ['INVESTIGATING', 'RESOLVED'],
  RESOLVED: ['INVESTIGATING', 'CLOSED'],
  CLOSED: [],
};

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;

@Injectable()
export class IncidentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger('incident-service');
  private readonly cache = new RedisCache();
  private readonly idempotency = new IdempotencyStore(this.cache);
  private readonly rabbit = new RabbitMqClient();
  private readonly eventBus = new EventBus(this.rabbit);
  private relay: Pick<OutboxRelay, 'start' | 'stop' | 'kick'>;
  private entitlements: Pick<EntitlementClient, 'check'> = new EntitlementClient();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: IncidentsGateway,
  ) {
    this.relay = new OutboxRelay(prisma, this.eventBus, { service: 'incident-service' });
  }

  async onModuleInit() {
    await this.cache.connect();
    // Writes never depend on the broker: events wait in the outbox and the
    // client reconnects in the background if RabbitMQ is down at startup.
    await this.eventBus.init().catch((error: unknown) => {
      this.logger.warn({ error: error instanceof Error ? error.message : String(error) }, 'RabbitMQ unavailable at startup; outbox will retry');
    });
    this.relay.start();
  }

  async onModuleDestroy() {
    await this.relay.stop();
    await this.rabbit.close().catch(() => undefined);
  }

  async createIncident(
    user: AuthUser,
    dto: CreateIncidentDto,
    idempotencyKey?: string,
  ) {
    if (!idempotencyKey) {
      throw new BadRequestException('x-idempotency-key header is required');
    }
    if (!IDEMPOTENCY_KEY.test(idempotencyKey)) {
      throw new BadRequestException('x-idempotency-key must be 8-128 characters of [A-Za-z0-9._:-]');
    }
    // Keys are scoped to the tenant and caller so one tenant can never
    // replay (and read) another tenant's cached response.
    const scopedKey = `incident:create:${user.orgId}:${user.sub}:${idempotencyKey}`;

    const cached = await this.idempotency.getResult<unknown>(scopedKey);
    if (cached) return cached;

    // Declaring incidents is a paid action; reads stay available regardless.
    const entitlement = await this.entitlements.check(user.orgId);
    if (!entitlement.active) {
      throw new HttpException(paymentRequiredMessage(entitlement.reason), HttpStatus.PAYMENT_REQUIRED);
    }

    const lock = await this.idempotency.acquireKey(scopedKey, 120);
    if (!lock) {
      throw new ConflictException('request with this idempotency key is already in progress');
    }

    try {
      const service = await this.prisma.service.findFirst({
        where: {
          id: dto.serviceId,
          organizationId: user.orgId,
          deletedAt: null,
        },
      });

      if (!service) throw new NotFoundException('service not found');

      const responderIds = [...new Set(dto.responderIds ?? [])];
      const incident = await this.prisma.$transaction(async (tx) => {
        const created = await tx.incident.create({
          data: {
            organizationId: user.orgId,
            serviceId: dto.serviceId,
            title: dto.title,
            description: dto.description,
            severity: dto.severity,
            status: IncidentStatus.OPEN,
            createdByUserId: user.sub,
            responders: {
              create: responderIds.map((responderId) => ({ userId: responderId })),
            },
          },
          include: { responders: true },
        });

        await tx.incidentActivity.create({
          data: {
            incidentId: created.id,
            actorUserId: user.sub,
            action: 'INCIDENT_CREATED',
            metadata: {
              severity: created.severity,
              responderCount: created.responders.length,
            },
          },
        });

        await tx.outboxEvent.create({
          data: outboxRecord({
            type: IncidentEvents.INCIDENT_CREATED,
            aggregateType: 'incident',
            aggregateId: created.id,
            organizationId: created.organizationId,
            payload: {
              incidentId: created.id,
              organizationId: created.organizationId,
              title: created.title,
              severity: created.severity,
              status: created.status,
              createdByUserId: user.sub,
            },
          }),
        });

        return created;
      });

      this.relay.kick();
      await this.cache.delByPrefix(this.listCacheKey(user.orgId));
      this.gateway.emitIncidentCreated(incident);

      await this.idempotency.storeResult(scopedKey, incident, 3600);
      return incident;
    } finally {
      await this.idempotency.releaseKey(scopedKey);
    }
  }

  async listIncidents(user: AuthUser, query: ListIncidentsDto) {
    const cacheKey = `${this.listCacheKey(user.orgId)}:${JSON.stringify(query)}`;
    const cached = await this.cache.get<unknown>(cacheKey);
    if (cached) return cached;

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.IncidentWhereInput = {
      organizationId: user.orgId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { description: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.incident.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          responders: true,
          service: true,
        },
      }),
      this.prisma.incident.count({ where }),
    ]);

    const result = {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };

    await this.cache.set(cacheKey, result, 20);
    return result;
  }

  async listServices(user: AuthUser) {
    return this.prisma.service.findMany({
      where: { organizationId: user.orgId, deletedAt: null, isActive: true },
      select: { id: true, name: true, slug: true, description: true },
      orderBy: { name: 'asc' },
    });
  }

  async createService(user: AuthUser, dto: CreateServiceDto) {
    try {
      return await this.prisma.service.create({
        data: {
          organizationId: user.orgId,
          name: dto.name,
          slug: dto.slug,
          description: dto.description,
        },
        select: { id: true, name: true, slug: true, description: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('a service with this slug already exists');
      }
      throw error;
    }
  }

  /**
   * Read model used by the scheduler.  Keeping this query in the incident
   * service prevents the worker from reaching into the incident database.
   */
  async listActiveWorkerCandidates() {
    return this.prisma.incident.findMany({
      where: {
        deletedAt: null,
        status: {
          in: [
            IncidentStatus.OPEN,
            IncidentStatus.ACKNOWLEDGED,
            IncidentStatus.INVESTIGATING,
          ],
        },
      },
      select: {
        id: true,
        organizationId: true,
        severity: true,
        status: true,
        startedAt: true,
      },
      orderBy: { startedAt: 'asc' },
      take: 500,
    });
  }

  /**
   * Private, tenant-scoped read model for the AI service.  Keeping this query
   * here preserves Incident Service ownership of its data.
   */
  async getAiIncident(organizationId: string, incidentId: string) {
    return this.prisma.incident.findFirst({
      where: { id: incidentId, organizationId, deletedAt: null },
      select: {
        id: true, organizationId: true, title: true, description: true,
        severity: true, status: true, serviceId: true, startedAt: true,
        acknowledgedAt: true, mitigatedAt: true, resolvedAt: true, closedAt: true,
        createdAt: true, updatedAt: true,
      },
    });
  }

  async getAiTimeline(organizationId: string, incidentId: string) {
    const incident = await this.getAiIncident(organizationId, incidentId);
    if (!incident) return null;
    const activity = await this.prisma.incidentActivity.findMany({
      where: { incidentId }, orderBy: { createdAt: 'asc' }, take: 200,
    });
    return { incidentId, activity };
  }

  async getAiComments(organizationId: string, incidentId: string) {
    const incident = await this.getAiIncident(organizationId, incidentId);
    if (!incident) return null;
    const comments = await this.prisma.incidentComment.findMany({
      where: { incidentId, deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 200,
    });
    return { incidentId, comments };
  }

  async getAiActivity(organizationId: string, incidentId: string) {
    return this.getAiTimeline(organizationId, incidentId);
  }

  async getIncidentById(user: AuthUser, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: {
        id: incidentId,
        organizationId: user.orgId,
        deletedAt: null,
      },
      include: {
        responders: true,
        service: { select: { id: true, name: true, slug: true } },
        comments: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'asc' },
        },
        attachments: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'desc' },
        },
        activityLogs: {
          orderBy: { createdAt: 'desc' },
          take: 100,
        },
      },
    });

    if (!incident) throw new NotFoundException('incident not found');
    return incident;
  }

  async updateIncidentStatus(
    user: AuthUser,
    incidentId: string,
    dto: UpdateIncidentStatusDto,
  ) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, organizationId: user.orgId, deletedAt: null },
    });
    if (!incident) throw new NotFoundException('incident not found');
    const previousStatus = incident.status;

    if (!STATUS_TRANSITIONS[previousStatus].includes(dto.status)) {
      throw new BadRequestException(`cannot transition incident from ${previousStatus} to ${dto.status}`);
    }

    const now = new Date();
    const data: Prisma.IncidentUpdateManyMutationInput = {
      status: dto.status,
    };
    // The first move out of OPEN counts as acknowledgement (MTTA).
    if (!incident.acknowledgedAt) {
      data.acknowledgedAt = now;
      data.acknowledgedById = user.sub;
    }
    if (dto.status === IncidentStatus.MITIGATED) data.mitigatedAt = now;
    if (dto.status === IncidentStatus.RESOLVED) {
      data.resolvedAt = now;
      data.resolvedById = user.sub;
    }
    if (dto.status === IncidentStatus.CLOSED) data.closedAt = now;
    if (dto.status === IncidentStatus.INVESTIGATING && previousStatus === IncidentStatus.RESOLVED) {
      data.resolvedAt = null;
      data.resolvedById = null;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // Compare-and-set on the observed status: a concurrent transition makes
      // this match zero rows instead of silently overwriting it.
      const result = await tx.incident.updateMany({
        where: { id: incident.id, organizationId: user.orgId, status: previousStatus },
        data,
      });
      if (result.count !== 1) {
        throw new ConflictException('incident status changed concurrently; reload and retry');
      }

      await tx.incidentActivity.create({
        data: {
          incidentId: incident.id,
          actorUserId: user.sub,
          action: 'INCIDENT_STATUS_CHANGED',
          metadata: {
            from: previousStatus,
            to: dto.status,
            note: dto.note ?? null,
          },
        },
      });

      await tx.outboxEvent.create({
        data: outboxRecord({
          type: IncidentEvents.INCIDENT_STATUS_CHANGED,
          aggregateType: 'incident',
          aggregateId: incident.id,
          organizationId: user.orgId,
          payload: {
            incidentId: incident.id,
            organizationId: user.orgId,
            previousStatus,
            newStatus: dto.status,
            changedByUserId: user.sub,
            ...(dto.note ? { note: dto.note } : {}),
          },
        }),
      });

      return tx.incident.findFirstOrThrow({ where: { id: incident.id } });
    });

    this.relay.kick();
    await this.cache.delByPrefix(this.listCacheKey(user.orgId));
    this.gateway.emitIncidentUpdated(updated);

    return updated;
  }

  async assignResponders(user: AuthUser, incidentId: string, dto: AssignRespondersDto) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, organizationId: user.orgId, deletedAt: null },
      include: { responders: true },
    });
    if (!incident) throw new NotFoundException('incident not found');

    const desired = new Set(dto.userIds);
    const current = new Set(incident.responders.map((r) => r.userId));
    const added = [...desired].filter((id) => !current.has(id));
    const removed = [...current].filter((id) => !desired.has(id));
    if (added.length === 0 && removed.length === 0) return incident;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (removed.length) {
        await tx.incidentResponder.deleteMany({ where: { incidentId, userId: { in: removed } } });
      }
      if (added.length) {
        await tx.incidentResponder.createMany({
          data: added.map((userId) => ({ incidentId, userId })),
          skipDuplicates: true,
        });
      }
      await tx.incidentActivity.create({
        data: {
          incidentId,
          actorUserId: user.sub,
          action: 'INCIDENT_RESPONDERS_CHANGED',
          metadata: { added, removed },
        },
      });
      return tx.incident.findFirstOrThrow({ where: { id: incidentId }, include: { responders: true } });
    });

    await this.cache.delByPrefix(this.listCacheKey(user.orgId));
    this.gateway.emitIncidentUpdated(updated);
    return updated;
  }

  async addComment(user: AuthUser, incidentId: string, dto: AddCommentDto) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, organizationId: user.orgId, deletedAt: null },
    });
    if (!incident) throw new NotFoundException('incident not found');

    const comment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.incidentComment.create({
        data: {
          incidentId,
          authorUserId: user.sub,
          message: dto.message,
        },
      });
      await tx.incidentActivity.create({
        data: {
          incidentId,
          actorUserId: user.sub,
          action: 'INCIDENT_COMMENT_ADDED',
          metadata: { messageLength: dto.message.length },
        },
      });
      await tx.outboxEvent.create({
        data: outboxRecord({
          type: IncidentEvents.INCIDENT_COMMENT_ADDED,
          aggregateType: 'incident',
          aggregateId: incidentId,
          organizationId: user.orgId,
          payload: {
            incidentId,
            organizationId: user.orgId,
            commentId: created.id,
            authorUserId: user.sub,
            message: dto.message,
          },
        }),
      });
      return created;
    });

    this.relay.kick();
    this.gateway.emitIncidentCommentAdded({ ...comment, organizationId: incident.organizationId });
    return comment;
  }

  async activity(user: AuthUser, incidentId: string): Promise<IncidentActivity[]> {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, organizationId: user.orgId, deletedAt: null },
      select: { id: true },
    });

    if (!incident) throw new NotFoundException('incident not found');

    return this.prisma.incidentActivity.findMany({
      where: { incidentId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async listComments(user: AuthUser, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, organizationId: user.orgId, deletedAt: null },
      select: { id: true },
    });

    if (!incident) throw new NotFoundException('incident not found');

    return this.prisma.incidentComment.findMany({
      where: { incidentId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  private listCacheKey(orgId: string): string {
    return `incidents:list:${orgId}`;
  }
}
