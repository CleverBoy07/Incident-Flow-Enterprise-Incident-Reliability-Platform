import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway({
  namespace: '/incidents',
  cors: { origin: '*' },
})
export class IncidentsGateway {
  @WebSocketServer()
  server!: Server;

  emitIncidentCreated(payload: unknown) {
    this.server.emit('incident.created', payload);
  }

  emitIncidentUpdated(payload: unknown) {
    this.server.emit('incident.updated', payload);
  }

  emitIncidentCommentAdded(payload: unknown) {
    this.server.emit('incident.comment.added', payload);
  }
}