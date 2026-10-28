import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AuthUser } from './auth-user.interface';

/** Platform-operator routes (the company running IncidentFlow), never tenant admins. */
@Injectable()
export class PlatformGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user as AuthUser | undefined;
    if (!user?.platform) throw new ForbiddenException('platform administrator access required');
    return true;
  }
}
