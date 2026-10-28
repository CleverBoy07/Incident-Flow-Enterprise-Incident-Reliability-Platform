import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtStrategy } from '../auth/jwt.strategy';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { AnalyticsConsumer } from './analytics.consumer';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AnalyticsConsumer, JwtStrategy]
})
export class AnalyticsModule {}