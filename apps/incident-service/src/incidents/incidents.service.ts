import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IncidentActivity,
  IncidentStatus,
  Prisma,
} from '@prisma/client';
import {
  CircuitBreaker,
  EventBus,
  IdempotencyStore,
  RedisCache,
  RabbitMqClient,
  createLogger,
  withRetry,
} from '@incident/shared';
import { IncidentEvents } from '@incident/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/interfaces/auth-user.interface';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { UpdateIncidentStatusDto } from './dto/update-incident-status.dto';
import { AddCommentDto } from './dto/add-comment.dto';
import { ListIncidentsDto } from './dto/list-incidents.dto';
import { IncidentsGateway } from './incidents.gateway';

@Injectable()
export class IncidentsService {
  private readonly logger = createLogger('incident-service');
  private readonly cache = new RedisCache();
  private readonly idempotency = new IdempotencyStore(this.cache);
  private readonly rabbit = new RabbitMqClient();
  private readonly eventBus = new EventBus(this.rabbit);
  private readonly eventCircuit = new CircuitBreaker({
    failureThreshold: 5,
    resetTimeoutMs: 15_000,
    halfOpenSuccessThreshold: 2,
  });

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: IncidentsGateway,
  ) {}

  async onModuleInit() {
    await this.cache.connect();
    await this.eventBus.init();
  }

  async createIncident(
    user: AuthUser,
    dto: CreateIncidentDto,
    idempotencyKey?: string,
  ) {
    if (!idempotencyKey) {
      throw new BadRequestException('x-idempotency-key header is required');
    }

    const cached = await this.idempotency.getResult<unknown>(idempotencyKey);
    if (cached) return cached;

    const lock = await this.idempotency.acquireKey(idempotencyKey, 120);
    if (!lock) {
      throw new BadRequestException('request already in progress');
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
              create: (dto.responderIds ?? []).map((responderId) => ({
                userId: responderId,
              })),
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

        return created;
      });

      await this.cache.del(this.listCacheKey(user.orgId));

      await withRetry(
        async () =>
          this.eventCircuit.execute(async () => {
            await this.eventBus.publish(IncidentEvents.INCIDENT_CREATED, {
              incidentId: incident.id,
              organizationId: incident.organizationId,
              title: incident.title,
              severity: incident.severity,
              status: incident.status,
              createdByUserId: user.sub,
            });
          }),
        { retries: 3, initialDelayMs: 200 },
      );

      this.gateway.emitIncidentCreated(incident);

      await this.idempotency.storeResult(idempotencyKey, incident, 3600);
      return incident;
    } finally {
      await this.idempotency.releaseKey(idempotencyKey);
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

  async getIncidentById(user: AuthUser, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: {
        id: incidentId,
        organizationId: user.orgId,
        deletedAt: null,
      },
      include: {
        responders: true,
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

    const now = new Date();
    const timestamps: Partial<Record<string, Date>> = {};
    if (dto.status === IncidentStatus.ACKNOWLEDGED) timestamps.acknowledgedAt = now;
    if (dto.status === IncidentStatus.MITIGATED) timestamps.mitigatedAt = now;
    if (dto.status === IncidentStatus.RESOLVED) timestamps.resolvedAt = now;
    if (dto.status === IncidentStatus.CLOSED) timestamps.closedAt = now;

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.incident.update({
        where: { id: incident.id },
        data: {
          status: dto.status,
          ...timestamps,
          ...(dto.status === IncidentStatus.ACKNOWLEDGED
            ? { acknowledgedById: user.sub }
            : {}),
          ...(dto.status === IncidentStatus.RESOLVED
            ? { resolvedById: user.sub }
            : {}),
        },
      });

      await tx.incidentActivity.create({
        data: {
          incidentId: incident.id,
          actorUserId: user.sub,
          action: 'INCIDENT_STATUS_CHANGED',
          metadata: {
            from: incident.status,
            to: dto.status,
            note: dto.note ?? null,
          },
        },
      });

      return next;
    });

    await this.cache.del(this.listCacheKey(user.orgId));
    await this.publishStatusChanged(incident.id, user.orgId, incident.status, dto.status, user.sub, dto.note);
    this.gateway.emitIncidentUpdated(updated);

    return updated;
  }

  async addComment(user: AuthUser, incidentId: string, dto: AddCommentDto) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, organizationId: user.orgId, deletedAt: null },
    });
    if (!incident) throw new NotFoundException('incident not found');

    const [comment] = await this.prisma.$transaction([
      this.prisma.incidentComment.create({
        data: {
          incidentId,
          authorUserId: user.sub,
          message: dto.message,
        },
      }),
      this.prisma.incidentActivity.create({
        data: {
          incidentId,
          actorUserId: user.sub,
          action: 'INCIDENT_COMMENT_ADDED',
          metadata: { messageLength: dto.message.length },
        },
      }),
    ]);

    await this.publishCommentAdded(incidentId, user.orgId, comment.id, user.sub, dto.message);
    this.gateway.emitIncidentCommentAdded(comment);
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

  private async publishStatusChanged(
    incidentId: string,
    organizationId: string,
    previousStatus: IncidentStatus,
    newStatus: IncidentStatus,
    changedByUserId: string,
    note?: string,
  ) {
    await withRetry(
      async () =>
        this.eventCircuit.execute(async () => {
          await this.eventBus.publish(IncidentEvents.INCIDENT_STATUS_CHANGED, {
            incidentId,
            organizationId,
            previousStatus,
            newStatus,
            changedByUserId,
            note,
          });
        }),
      { retries: 3, initialDelayMs: 200 },
    );
  }

  private async publishCommentAdded(
    incidentId: string,
    organizationId: string,
    commentId: string,
    authorUserId: string,
    message: string,
  ) {
    await withRetry(
      async () =>
        this.eventCircuit.execute(async () => {
          await this.eventBus.publish(IncidentEvents.INCIDENT_COMMENT_ADDED, {
            incidentId,
            organizationId,
            commentId,
            authorUserId,
            message,
          });
        }),
      { retries: 3, initialDelayMs: 200 },
    );
  }

  private listCacheKey(orgId: string): string {
    return `incidents:list:${orgId}`;
  }
}