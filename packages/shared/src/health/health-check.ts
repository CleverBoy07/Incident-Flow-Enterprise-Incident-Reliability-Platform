export type DependencyHealth = {
  name: string;
  status: 'up' | 'down';
  latencyMs?: number;
  error?: string;
};

export type ServiceHealth = {
  status: 'ok' | 'degraded' | 'down';
  service: string;
  version: string;
  timestamp: string;
  dependencies: DependencyHealth[];
};

export async function checkDependency(
  name: string,
  fn: () => Promise<void>,
): Promise<DependencyHealth> {
  const started = Date.now();
  try {
    await fn();
    return {
      name,
      status: 'up',
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      name,
      status: 'down',
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : 'unknown error',
    };
  }
}

export function aggregateHealth(
  service: string,
  version: string,
  deps: DependencyHealth[],
): ServiceHealth {
  const downCount = deps.filter((d) => d.status === 'down').length;
  const status = downCount === 0 ? 'ok' : downCount === deps.length ? 'down' : 'degraded';

  return {
    status,
    service,
    version,
    timestamp: new Date().toISOString(),
    dependencies: deps,
  };
}