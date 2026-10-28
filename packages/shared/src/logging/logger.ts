import pino, { Logger, LoggerOptions } from 'pino';

export type LoggerContext = {
  service: string;
  correlationId?: string;
  userId?: string;
  organizationId?: string;
};

export function createLogger(service: string, level = process.env.LOG_LEVEL ?? 'info'): Logger {
  const options: LoggerOptions = {
    name: service,
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ['req.headers.authorization', 'password', 'passwordHash', 'token', 'accessToken', 'refreshToken', 'code', 'otp'],
      censor: '[REDACTED]',
    },
  };

  return pino(options);
}

export function childLogger(logger: Logger, context: LoggerContext): Logger {
  return logger.child(context);
}