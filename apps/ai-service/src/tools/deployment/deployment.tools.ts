import { Injectable } from '@nestjs/common';
import { AiTool, ToolExecutionContext, ToolResult } from '../tool.types';

const EMPTY_SCHEMA = { type: 'object' as const, properties: {}, additionalProperties: false as const };

/**
 * Deployment APIs are intentionally not guessed from source control or Docker
 * Compose. This placeholder stays in the normal tool path so a future
 * configured deployment adapter gains the same validation, policy, limits,
 * redaction, and audit controls.
 */
@Injectable()
export class DeploymentForIncidentTool implements AiTool<Record<string, never>> {
  readonly name = 'deployment.get_for_incident';
  readonly description = 'Reads deployments for the server-authorized incident service from a configured deployment backend.';
  readonly category = 'deployment' as const;
  readonly inputSchema = EMPTY_SCHEMA;
  async execute(_context: ToolExecutionContext): Promise<ToolResult> {
    return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'No deployment history backend is configured; local Git and Docker configuration do not represent production deployment state' };
  }
}
