import { Controller, Get, HttpCode, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AiAuthUser } from '../auth/auth-user.interface';
import { InvestigationService } from './investigation.service';

@Controller('investigations')
@UseGuards(JwtAuthGuard)
export class InvestigationController {
  constructor(private readonly investigations: InvestigationService) {}

  @Get()
  list(@CurrentUser() user: AiAuthUser, @Query('limit') limit?: string) {
    // Absent or malformed limit falls back to the default instead of a 400.
    return this.investigations.list(user, limit && /^\d+$/.test(limit) ? Number(limit) : undefined);
  }

  @Get('incidents/:incidentId')
  getByIncident(@CurrentUser() user: AiAuthUser, @Param('incidentId') incidentId: string) {
    return this.investigations.getByIncident(user, incidentId);
  }

  @Post('incidents/:incidentId/investigate')
  @HttpCode(202)
  async investigate(@CurrentUser() user: AiAuthUser, @Param('incidentId') incidentId: string) {
    const investigation = await this.investigations.startForUser(user, incidentId);
    if (!investigation) throw new NotFoundException('incident not found');
    return investigation;
  }
}
