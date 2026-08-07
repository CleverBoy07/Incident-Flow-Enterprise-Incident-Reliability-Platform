import { z } from 'zod';
import { UserRole } from '../common/enums';

export const RegisterRequestSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(120),
  password: z
    .string()
    .min(10)
    .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
      message: 'password must contain uppercase, lowercase, and number',
    }),
  organizationName: z.string().min(2).max(120),
  organizationSlug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/),
});

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(10),
});

export const TokenPairSchema = z.object({
  accessToken: z.string().min(16),
  refreshToken: z.string().min(16),
});

export const AuthUserSchema = z.object({
  id: z.string().min(8),
  email: z.string().email(),
  fullName: z.string().min(2),
  role: z.nativeEnum(UserRole),
  organizationId: z.string().min(8),
});

export const RegisterResponseSchema = z.object({
  user: AuthUserSchema,
  tokens: TokenPairSchema,
});

export const LoginResponseSchema = z.object({
  user: AuthUserSchema,
  tokens: TokenPairSchema,
});

export const MeResponseSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  fullName: z.string(),
  role: z.nativeEnum(UserRole),
  organization: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
  }),
});

export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type TokenPair = z.infer<typeof TokenPairSchema>;
export type AuthUser = z.infer<typeof AuthUserSchema>;
export type RegisterResponse = z.infer<typeof RegisterResponseSchema>;
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
export type MeResponse = z.infer<typeof MeResponseSchema>;