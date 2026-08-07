import * as Joi from 'joi';

const envSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'staging', 'production')
    .default('development'),
  GATEWAY_PORT: Joi.number().port().default(8080),
  CORS_ORIGIN: Joi.string().uri().default('http://localhost:3000'),
  THROTTLE_TTL: Joi.number().integer().min(1).default(60),
  THROTTLE_LIMIT: Joi.number().integer().min(1).default(120),
}).unknown(true);

export function validateEnv(config: Record<string, unknown>) {
  const { error, value } = envSchema.validate(config, { abortEarly: false });
  if (error) {
    throw new Error(`Environment validation error: ${error.message}`);
  }
  return value;
}