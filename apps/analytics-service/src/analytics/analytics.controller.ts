import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';

@Controller('analytics')
@UseGuards(JwtAuthGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.analytics.overview(user.orgId);
  }

  @Get('incidents')
  incidents(
    @CurrentUser() user: AuthUser,
    @Query('limit') limit?: string
  ) {
    return this.analytics.listIncidents(user.orgId, Number(limit ?? 50));
  }

  @Get('daily')
  daily(
    @CurrentUser() user: AuthUser,
    @Query('days') days?: string
  ) {
    return this.analytics.daily(user.orgId, Number(days ?? 14));
  }
}