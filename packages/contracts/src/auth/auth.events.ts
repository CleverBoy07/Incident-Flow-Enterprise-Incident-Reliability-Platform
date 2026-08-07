import { z } from 'zod';
import { UserRole } from '../common/enums';

export const AuthEvents = {
  USER_REGISTERED: 'auth.user.registered',
  USER_LOGGED_IN: 'auth.user.logged_in',
  USER_ROLE_UPDATED: 'auth.user.role_updated',
} as const;

export const UserRegisteredEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(AuthEvents.USER_REGISTERED),
  payload: z.object({
    userId: z.string(),
    email: z.string().email(),
    organizationId: z.string(),
    role: z.nativeEnum(UserRole),
  }),
});

export const UserLoggedInEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(AuthEvents.USER_LOGGED_IN),
  payload: z.object({
    userId: z.string(),
    organizationId: z.string(),
    ipAddress: z.string().optional(),
    userAgent: z.string().optional(),
  }),
});

export type UserRegisteredEvent = z.infer<typeof UserRegisteredEventSchema>;
export type UserLoggedInEvent = z.infer<typeof UserLoggedInEventSchema>;