import { randomUUID } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { RequestContext } from './request-context';

export function correlationIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.header('x-correlation-id');
  const correlationId = incoming && incoming.trim() ? incoming : randomUUID();

  res.setHeader('x-correlation-id', correlationId);

  RequestContext.run({ correlationId }, () => next());
}