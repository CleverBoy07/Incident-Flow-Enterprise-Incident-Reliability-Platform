import { safeTokenEquals } from '@incident/shared';
import { Controller, Get, Headers, Param, UnauthorizedException } from '@nestjs/common';
import { IncidentsService } from './incidents.service';

/**
 * Private service-to-service read endpoint for scheduled worker scans. This
 * controller deliberately has no user JWT guard: it authenticates the worker
 * with its separately configured shared service token instead.
 */
@Controller('incidents/internal/worker')
export class WorkerInternalController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Get('active-candidates')
  async activeCandidates(@Headers('x-worker-service-token') token?: string) {
    const expected = process.env.WORKER_SERVICE_TOKEN;
    if (!safeTokenEquals(token, expected)) {
      throw new UnauthorizedException('invalid worker service token');
    }
    return this.incidentsService.listActiveWorkerCandidates();
  }

  @Get('/ai/incidents/:incidentId')
  incident(
    @Param('incidentId') incidentId: string,
    @Headers('x-ai-service-token') token?: string,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    this.assertAiAccess(token, organizationId);
    return this.incidentsService.getAiIncident(organizationId!, incidentId);
  }

  @Get('/ai/incidents/:incidentId/timeline')
  timeline(@Param('incidentId') incidentId: string, @Headers('x-ai-service-token') token?: string, @Headers('x-organization-id') organizationId?: string) {
    this.assertAiAccess(token, organizationId);
    return this.incidentsService.getAiTimeline(organizationId!, incidentId);
  }

  @Get('/ai/incidents/:incidentId/comments')
  comments(@Param('incidentId') incidentId: string, @Headers('x-ai-service-token') token?: string, @Headers('x-organization-id') organizationId?: string) {
    this.assertAiAccess(token, organizationId);
    return this.incidentsService.getAiComments(organizationId!, incidentId);
  }

  @Get('/ai/incidents/:incidentId/activity')
  activity(@Param('incidentId') incidentId: string, @Headers('x-ai-service-token') token?: string, @Headers('x-organization-id') organizationId?: string) {
    this.assertAiAccess(token, organizationId);
    return this.incidentsService.getAiActivity(organizationId!, incidentId);
  }

  private assertAiAccess(token?: string, organizationId?: string) {
    const expected = process.env.AI_SERVICE_TOKEN;
    if (!safeTokenEquals(token, expected) || !organizationId) {
      throw new UnauthorizedException('invalid AI service credentials');
    }
  }
}
