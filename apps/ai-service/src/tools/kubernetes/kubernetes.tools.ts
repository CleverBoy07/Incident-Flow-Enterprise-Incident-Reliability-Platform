import { Injectable } from '@nestjs/common';
import { AiTool, ToolExecutionContext, ToolResult } from '../tool.types';

const EMPTY_SCHEMA = { type: 'object' as const, properties: {}, additionalProperties: false as const };

/** No kubeconfig, Kubernetes API, manifests, or tenant namespace mapping exists. */
@Injectable()
export class KubernetesForIncidentTool implements AiTool<Record<string, never>> {
  readonly name = 'kubernetes.get_for_incident';
  readonly description = 'Reads Kubernetes state for the server-authorized incident service from a configured tenant-safe cluster.';
  readonly category = 'kubernetes' as const;
  readonly inputSchema = EMPTY_SCHEMA;
  async execute(_context: ToolExecutionContext): Promise<ToolResult> {
    return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'No tenant-safe Kubernetes API, namespace mapping, or static Kubernetes manifest source is configured' };
  }
}
