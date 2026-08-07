import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { AnalyticsConsumer } from './analytics.consumer';

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AnalyticsConsumer]
})
export class AnalyticsModule {}