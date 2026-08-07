import { z } from 'zod';

export const BaseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),

  POSTGRES_HOST: z.string().min(1).default('localhost'),
  POSTGRES_PORT: z.coerce.number().int().positive().default(5432),
  POSTGRES_USER: z.string().min(1).default('incident_user'),
  POSTGRES_PASSWORD: z.string().min(1).default('incident_pass'),
  POSTGRES_DB: z.string().min(1).default('incident_flow'),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),

  RABBITMQ_HOST: z.string().min(1).default('localhost'),
  RABBITMQ_PORT: z.coerce.number().int().positive().default(5672),
  RABBITMQ_USER: z.string().min(1).default('incident'),
  RABBITMQ_PASS: z.string().min(1).default('incident'),
  RABBITMQ_VHOST: z.string().default('/'),
});

export type BaseEnv = z.infer<typeof BaseEnvSchema>;

export function parseBaseEnv(raw: Record<string, unknown> = process.env): BaseEnv {
  return BaseEnvSchema.parse(raw);
}