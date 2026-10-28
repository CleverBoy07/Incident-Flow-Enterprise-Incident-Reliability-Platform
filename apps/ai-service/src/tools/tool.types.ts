export type ToolStatus =
  | 'SUCCESS' | 'TOOL_NOT_FOUND' | 'NOT_FOUND' | 'NOT_AUTHORIZED' | 'INVALID_INPUT'
  | 'NOT_CONFIGURED' | 'UNAVAILABLE' | 'TIMEOUT' | 'ERROR';

export type ToolExecutionContext = {
  organizationId: string;
  incidentId: string;
  investigationId: string;
  actorId?: string;
  correlationId: string;
};

export type ToolResult = {
  status: ToolStatus;
  tool: string;
  data?: unknown;
  evidence: Array<{ sourceType: string; sourceId?: string; summary: string }>;
  metadata?: Record<string, unknown>;
  message?: string;
};

export type ToolSchema = {
  type: 'object';
  properties: Record<string, { type: 'string'; description?: string }>;
  required?: string[];
  additionalProperties: false;
};

export interface AiTool<TInput = unknown> {
  readonly name: string;
  readonly description: string;
  readonly category: 'incident' | 'service' | 'observability' | 'git' | 'deployment' | 'kubernetes' | 'knowledge';
  readonly inputSchema: ToolSchema;
  execute(context: ToolExecutionContext, input: TInput): Promise<ToolResult>;
}

export type ToolRequest = { name: string; arguments?: unknown };
