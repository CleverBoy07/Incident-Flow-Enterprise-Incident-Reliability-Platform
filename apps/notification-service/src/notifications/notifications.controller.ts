import { Body, Controller, ForbiddenException, Get, Headers, Post, Query, UnauthorizedException, UseGuards } from '@nestjs/common';
import { safeTokenEquals } from '@incident/shared';
import { NotificationsService } from './notifications.service';
import { SendNotificationDto } from './dto/send-notification.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  async send(@CurrentUser() user: AuthUser, @Body() dto: SendNotificationDto) {
    // Sending reaches external channels (email/webhook); viewers are read-only.
    if (!['OWNER', 'ADMIN', 'RESPONDER'].includes(user.role)) {
      throw new ForbiddenException('your role cannot send notifications');
    }
    // The notification row and its event commit together (transactional outbox).
    const record = await this.notifications.queue(dto, user.orgId);
    return { success: true, id: record.id, status: record.status };
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  list(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    const take = limit ? Number(limit) : 50;
    return this.notifications.list(user.orgId, Number.isFinite(take) ? take : 50);
  }

  @Get('internal/worker/retryable')
  async retryable(
    @Headers('x-worker-service-token') token?: string,
    @Query('maxRetries') maxRetries?: string,
    @Query('baseDelaySeconds') baseDelaySeconds?: string,
    @Query('limit') limit?: string,
  ) {
    this.assertWorkerToken(token);
    const retries = this.boundedNumber(maxRetries, 3, 1, 20);
    const delaySeconds = this.boundedNumber(baseDelaySeconds, 60, 1, 86_400);
    const take = this.boundedNumber(limit, 100, 1, 500);
    return this.notifications.listRetryable(retries, delaySeconds, take);
  }

  private assertWorkerToken(token?: string) {
    const expected = process.env.WORKER_SERVICE_TOKEN;
    if (!safeTokenEquals(token, expected)) {
      throw new UnauthorizedException('invalid worker service token');
    }
  }

  private boundedNumber(value: string | undefined, fallback: number, min: number, max: number) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) return fallback;
    return Math.min(Math.max(parsed, min), max);
  }
}
