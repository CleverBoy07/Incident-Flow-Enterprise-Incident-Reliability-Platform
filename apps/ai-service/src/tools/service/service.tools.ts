import { Injectable } from '@nestjs/common';
import { withTimeout } from '@incident/shared';
import { AiTool, ToolExecutionContext, ToolResult } from '../tool.types';

type ServiceInput = { service?: string };
const SERVICE_INPUT = { type: 'object' as const, properties: { service: { type: 'string' as const, description: 'Configured service name' } }, additionalProperties: false as const };
const DEPENDENCIES: Record<string, string[]> = {
  'incident-service': ['postgresql', 'redis', 'rabbitmq'],
  'notification-service': ['postgresql', 'redis', 'rabbitmq'],
  'analytics-service': ['postgresql', 'redis', 'rabbitmq'],
};
function configuredHealthUrl(service: string): string | undefined {
  const urls: Record<string, string | undefined> = { 'incident-service': process.env.INCIDENT_SERVICE_BASE_URL, 'notification-service': process.env.NOTIFICATION_SERVICE_BASE_URL, 'analytics-service': process.env.ANALYTICS_SERVICE_BASE_URL };
  return urls[service]?.replace(/\/$/, '');
}

@Injectable()
export class ServiceHealthTool implements AiTool<ServiceInput> {
  readonly name = 'service.get_health'; readonly description = 'Reads a configured service health endpoint. It reports reachability, not dependency readiness.'; readonly category = 'service' as const; readonly inputSchema = SERVICE_INPUT;
  async execute(_context: ToolExecutionContext, input: ServiceInput): Promise<ToolResult> {
    const service = input.service;
    if (!service || !DEPENDENCIES[service]) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: 'Service is not in the server-side health allowlist' };
    const baseUrl = configuredHealthUrl(service);
    if (!baseUrl) return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: `No health endpoint is configured for ${service}` };
    const startedAt = Date.now();
    try {
      const response = await withTimeout(() => fetch(`${baseUrl}/health`), Number(process.env.OBSERVABILITY_TIMEOUT_MS ?? 5_000), 'Health request timed out');
      const body = await response.json().catch(() => undefined) as { status?: unknown } | undefined;
      return { status: response.ok ? 'SUCCESS' : 'UNAVAILABLE', tool: this.name, data: { source: 'service-health-endpoint', service, reachable: true, statusCode: response.status, responseTimeMs: Date.now() - startedAt, healthState: typeof body?.status === 'string' ? body.status : undefined }, evidence: response.ok ? [{ sourceType: this.name, sourceId: service, summary: `${service} health endpoint returned HTTP ${response.status}.` }] : [], message: response.ok ? undefined : `${service} health endpoint returned HTTP ${response.status}` };
    } catch (error) {
      const timeout = error instanceof Error && error.message.includes('timed out');
      return { status: timeout ? 'TIMEOUT' : 'UNAVAILABLE', tool: this.name, evidence: [], message: timeout ? `${service} health request timed out` : `${service} health endpoint is unavailable` };
    }
  }
}

@Injectable()
export class ServiceDependenciesTool implements AiTool<ServiceInput> {
  readonly name = 'service.get_dependencies'; readonly description = 'Reads configured architecture dependencies; this does not claim their runtime health.'; readonly category = 'service' as const; readonly inputSchema = SERVICE_INPUT;
  async execute(_context: ToolExecutionContext, input: ServiceInput): Promise<ToolResult> {
    const service = input.service; const dependencies = service ? DEPENDENCIES[service] : undefined;
    if (!service || !dependencies) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: 'Service is not in the server-side dependency allowlist' };
    return { status: 'SUCCESS', tool: this.name, data: { source: 'service-configuration', service, dependencies: dependencies.map((name) => ({ name, state: 'CONFIGURED' })), runtimeHealth: 'NOT_CHECKED' }, evidence: [{ sourceType: this.name, sourceId: service, summary: `${service} has ${dependencies.length} configured dependencies; runtime health was not inferred.` }] };
  }
}
