import { JwtService } from '@nestjs/jwt';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { AuthUser } from '../common/interfaces/auth-user.interface';

@WebSocketGateway({
  namespace: '/incidents',
  cors: { origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000' },
})
export class IncidentsGateway {
  @WebSocketServer()
  server!: Namespace;

  private readonly jwt: JwtService;

  constructor() {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) throw new Error('JWT_ACCESS_SECRET is required');
    this.jwt = new JwtService({ secret });
  }

  afterInit(server: Namespace) {
    server.use((socket, next) => {
      try {
        const token = socket.handshake.auth?.token;
        if (typeof token !== 'string' || !token) throw new Error('missing token');
        const user = this.jwt.verify<AuthUser>(token);
        if (!user.sub || !user.orgId || !user.role) throw new Error('invalid token');
        socket.data.user = user;
        socket.join(this.organizationRoom(user.orgId));
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });
  }

  handleDisconnect(_socket: Socket) {
    // Socket.IO removes the socket from its organization room automatically.
  }

  emitIncidentCreated(incident: RealtimeIncident) {
    this.toOrganization(incident.organizationId).emit('incident.created', this.incidentPayload(incident));
  }

  emitIncidentUpdated(incident: RealtimeIncident) {
    this.toOrganization(incident.organizationId).emit('incident.updated', this.incidentPayload(incident));
  }

  emitIncidentCommentAdded(comment: RealtimeComment) {
    this.toOrganization(comment.organizationId).emit('incident.comment.added', {
      id: comment.id, incidentId: comment.incidentId, authorUserId: comment.authorUserId,
      message: comment.message, createdAt: comment.createdAt,
    });
  }

  private toOrganization(organizationId: string) {
    return this.server.to(this.organizationRoom(organizationId));
  }

  private organizationRoom(organizationId: string) {
    return `organization:${organizationId}`;
  }

  private incidentPayload(incident: RealtimeIncident) {
    return {
      id: incident.id, serviceId: incident.serviceId, title: incident.title,
      description: incident.description, severity: incident.severity, status: incident.status,
      startedAt: incident.startedAt, acknowledgedAt: incident.acknowledgedAt,
      mitigatedAt: incident.mitigatedAt, resolvedAt: incident.resolvedAt,
      closedAt: incident.closedAt, createdAt: incident.createdAt, updatedAt: incident.updatedAt,
    };
  }
}

type RealtimeIncident = { id: string; organizationId: string; serviceId: string; title: string; description: string; severity: string; status: string; startedAt: Date; acknowledgedAt?: Date | null; mitigatedAt?: Date | null; resolvedAt?: Date | null; closedAt?: Date | null; createdAt: Date; updatedAt: Date };
type RealtimeComment = { id: string; organizationId: string; incidentId: string; authorUserId: string; message: string; createdAt: Date };
