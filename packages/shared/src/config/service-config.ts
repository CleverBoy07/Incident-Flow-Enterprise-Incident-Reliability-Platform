import { BaseEnv, parseBaseEnv } from './env';

export type ServiceConfig = BaseEnv & {
  serviceName: string;
  servicePort: number;
  serviceVersion: string;
};

export function buildServiceConfig(args: {
  serviceName: string;
  portEnvKey: string;
  defaultPort: number;
  version?: string;
}): ServiceConfig {
  const env = parseBaseEnv();

  const portRaw = process.env[args.portEnvKey];
  const servicePort = portRaw ? Number(portRaw) : args.defaultPort;
  if (!Number.isFinite(servicePort) || servicePort <= 0) {
    throw new Error(`Invalid ${args.portEnvKey} value: ${portRaw}`);
  }

  return {
    ...env,
    serviceName: args.serviceName,
    servicePort,
    serviceVersion: args.version ?? '1.0.0',
  };
}