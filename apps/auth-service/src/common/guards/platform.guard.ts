import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

/** Platform-operator routes (the company running IncidentFlow), never tenant admins. */
@Injectable()
export class PlatformGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user as { platform?: boolean } | undefined;
    if (!user?.platform) throw new ForbiddenException('platform administrator access required');
    return true;
  }
}
