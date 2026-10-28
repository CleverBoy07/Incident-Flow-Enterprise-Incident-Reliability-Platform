import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import { safeTokenEquals } from '@incident/shared';
import { BillingService } from './billing.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformGuard } from '../auth/platform.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';

class CheckoutDto {
  @IsIn(['RAZORPAY', 'STRIPE'])
  provider!: 'RAZORPAY' | 'STRIPE';
}

class ExtendTrialDto {
  @IsInt()
  @Min(1)
  @Max(90)
  days!: number;
}

/** Customer-facing billing for the caller's organization. */
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('pricing')
  pricing() {
    return this.billing.pricing();
  }

  @Get('subscription')
  @UseGuards(JwtAuthGuard)
  summary(@CurrentUser() user: AuthUser) {
    return this.billing.summary(user);
  }

  /** Lightweight status for every signed-in user (drives the trial banner). */
  @Get('entitlement')
  @UseGuards(JwtAuthGuard)
  entitlement(@CurrentUser() user: AuthUser) {
    return this.billing.entitlement(user.orgId);
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  checkout(@CurrentUser() user: AuthUser, @Body() dto: CheckoutDto) {
    return this.billing.startCheckout(user, dto.provider);
  }

  @Post('cancel')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  cancel(@CurrentUser() user: AuthUser) {
    return this.billing.cancel(user);
  }

  @Post('manage')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  manage(@CurrentUser() user: AuthUser) {
    return this.billing.managementUrl(user);
  }
}

/** Provider webhooks: unauthenticated by design, authenticated by signature. */
@Controller('billing/webhooks')
export class BillingWebhookController {
  constructor(private readonly billing: BillingService) {}

  @Post('razorpay')
  @HttpCode(200)
  razorpay(@Req() req: { rawBody?: Buffer; headers: Record<string, string | string[] | undefined> }) {
    return this.billing.handleWebhook('RAZORPAY', req.rawBody, req.headers);
  }

  @Post('stripe')
  @HttpCode(200)
  stripe(@Req() req: { rawBody?: Buffer; headers: Record<string, string | string[] | undefined> }) {
    return this.billing.handleWebhook('STRIPE', req.rawBody, req.headers);
  }
}

/** Service-to-service entitlement checks (blocked at the edge). */
@Controller('billing/internal')
export class BillingInternalController {
  constructor(private readonly billing: BillingService) {}

  @Get('entitlements/:organizationId')
  entitlement(@Param('organizationId') organizationId: string, @Headers('x-billing-service-token') token?: string) {
    if (!safeTokenEquals(token, process.env.BILLING_SERVICE_TOKEN)) throw new UnauthorizedException('invalid billing service token');
    return this.billing.entitlement(organizationId);
  }
}

/** The company operating IncidentFlow: all customers' billing. */
@Controller('billing/platform')
@UseGuards(JwtAuthGuard, PlatformGuard)
export class BillingPlatformController {
  constructor(private readonly billing: BillingService) {}

  @Get('accounts')
  accounts(@Query('status') status?: string, @Query('limit') limit?: string) {
    return this.billing.platformAccounts({ status, limit: optionalInt(limit) });
  }

  @Get('metrics')
  metrics() {
    return this.billing.platformMetrics();
  }

  @Get('payments')
  payments(@Query('limit') limit?: string) {
    return this.billing.platformPayments(optionalInt(limit));
  }

  @Get('webhooks')
  webhooks(@Query('limit') limit?: string) {
    return this.billing.platformWebhooks(optionalInt(limit));
  }

  @Post('accounts/:organizationId/extend-trial')
  @HttpCode(200)
  extendTrial(@Param('organizationId') organizationId: string, @Body() dto: ExtendTrialDto) {
    return this.billing.extendTrial(organizationId, dto.days);
  }
}

/** Optional numeric query param: absent or malformed → undefined (never a 400). */
function optionalInt(value?: string): number | undefined {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined;
}
