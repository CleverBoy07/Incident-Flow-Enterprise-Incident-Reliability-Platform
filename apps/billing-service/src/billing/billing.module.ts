import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtStrategy } from '../auth/jwt.strategy';
import { BillingService } from './billing.service';
import { BillingController, BillingInternalController, BillingPlatformController, BillingWebhookController } from './billing.controller';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
  controllers: [BillingController, BillingWebhookController, BillingInternalController, BillingPlatformController],
  providers: [BillingService, JwtStrategy],
})
export class BillingModule {}
