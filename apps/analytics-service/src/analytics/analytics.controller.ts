import { Controller, Get, Query } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  overview(@Query('organizationId') organizationId: string) {
    return this.analytics.overview(organizationId);
  }

  @Get('incidents')
  incidents(
    @Query('organizationId') organizationId: string,
    @Query('limit') limit?: string
  ) {
    return this.analytics.listIncidents(organizationId, Number(limit ?? 50));
  }

  @Get('daily')
  daily(
    @Query('organizationId') organizationId: string,
    @Query('days') days?: string
  ) {
    return this.analytics.daily(organizationId, Number(days ?? 14));
  }
}