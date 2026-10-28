import { Injectable } from '@nestjs/common';
import { withTimeout } from '@incident/shared';

export class IncidentClientNotConfiguredError extends Error {}

@Injectable()
export class IncidentInternalClient {
  private readonly baseUrl = process.env.INCIDENT_SERVICE_BASE_URL?.replace(/\/$/, '');
  private readonly token = process.env.AI_SERVICE_TOKEN;

  async get(path: string, organizationId: string): Promise<{ status: number; body: unknown }> {
    if (!this.baseUrl || !this.token) throw new IncidentClientNotConfiguredError('INCIDENT_SERVICE_BASE_URL and AI_SERVICE_TOKEN are required for incident tools');
    const token = this.token;
    const response = await withTimeout(
      () => fetch(`${this.baseUrl}/incidents/internal/worker/ai/${path}`, { headers: { 'x-ai-service-token': token, 'x-organization-id': organizationId } }),
      Number(process.env.AI_TOOL_EXECUTION_TIMEOUT_MS ?? 5_000),
      'Incident service request timed out',
    );
    const body = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    return { status: response.status, body };
  }
}
