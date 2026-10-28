import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AiAuthUser } from './auth-user.interface';

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AiAuthUser =>
    context.switchToHttp().getRequest<{ user: AiAuthUser }>().user
);