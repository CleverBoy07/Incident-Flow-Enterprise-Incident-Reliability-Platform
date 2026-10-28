import { Injectable } from '@nestjs/common';
import { IncidentClientNotConfiguredError, IncidentInternalClient } from './incident-client';
import { AiTool, ToolExecutionContext, ToolResult } from '../tool.types';

const emptySchema = { type: 'object' as const, properties: {}, additionalProperties: false as const };

// @Injectable on the base emits constructor metadata the subclasses inherit;
// without it Nest injects `undefined` for the client.
@Injectable()
abstract class IncidentReadTool implements AiTool {
  abstract readonly name: string;
  abstract readonly description: string;
  readonly category = 'incident' as const;
  readonly inputSchema = emptySchema;
  protected abstract readonly endpoint: string;
  constructor(protected readonly client: IncidentInternalClient) {}

  async execute(context: ToolExecutionContext): Promise<ToolResult> {
    try {
      const response = await this.client.get(`incidents/${encodeURIComponent(context.incidentId)}${this.endpoint}`, context.organizationId);
      if (response.status === 404 || response.body === null) return { status: 'NOT_FOUND', tool: this.name, evidence: [], message: 'Incident was not found in the authorized organization' };
      if (response.status === 401 || response.status === 403) return { status: 'NOT_AUTHORIZED', tool: this.name, evidence: [], message: 'Incident service denied the authorized request' };
      if (!response.status || response.status >= 500) return { status: 'UNAVAILABLE', tool: this.name, evidence: [], message: 'Incident service is unavailable' };
      if (response.status >= 400) return { status: 'ERROR', tool: this.name, evidence: [], message: 'Incident service rejected the request' };
      return { status: 'SUCCESS', tool: this.name, data: response.body, evidence: [{ sourceType: this.name, sourceId: context.incidentId, summary: this.description }], metadata: { correlationId: context.correlationId } };
    } catch (error) {
      if (error instanceof IncidentClientNotConfiguredError) return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'Incident service tool provider is not configured' };
      const timeout = error instanceof Error && error.message.includes('timed out');
      return { status: timeout ? 'TIMEOUT' : 'UNAVAILABLE', tool: this.name, evidence: [], message: timeout ? 'Incident service request timed out' : 'Incident service is unavailable' };
    }
  }
}

@Injectable()
export class IncidentGetTool extends IncidentReadTool {
  readonly name = 'incident.get'; readonly description = 'Reads the authorized investigation incident.'; protected readonly endpoint = '';
}
@Injectable()
export class IncidentTimelineTool extends IncidentReadTool {
  readonly name = 'incident.get_timeline'; readonly description = 'Reads actual incident activity in chronological order.'; protected readonly endpoint = '/timeline';
}
@Injectable()
export class IncidentCommentsTool extends IncidentReadTool {
  readonly name = 'incident.get_comments'; readonly description = 'Reads actual non-deleted incident comments.'; protected readonly endpoint = '/comments';
}
@Injectable()
export class IncidentActivityTool extends IncidentReadTool {
  readonly name = 'incident.get_activity'; readonly description = 'Reads actual incident audit activity.'; protected readonly endpoint = '/activity';
}
