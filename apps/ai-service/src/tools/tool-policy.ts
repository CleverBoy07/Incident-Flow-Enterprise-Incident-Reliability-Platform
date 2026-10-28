import { Injectable } from '@nestjs/common';
import { AiTool, ToolExecutionContext } from './tool.types';

@Injectable()
export class ToolPolicy {
  authorize(tool: AiTool, context: ToolExecutionContext): boolean {
    // Phase 3 contains only explicitly registered read tools.  The context is
    // loaded server-side from the investigation, never from model arguments.
    return ['incident', 'service', 'observability', 'git', 'deployment', 'kubernetes', 'knowledge'].includes(tool.category)
      ? Boolean(context.organizationId && context.incidentId && context.investigationId)
      : false;
  }
}
