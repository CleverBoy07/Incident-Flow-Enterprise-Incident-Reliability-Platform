import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma';
import { createLogger } from '@incident/shared';
import { PrismaService } from '../prisma/prisma.service';
import { redact } from './redaction';
import { ToolPolicy } from './tool-policy';
import { ToolRegistry } from './tool-registry';
import { ToolRequest, ToolExecutionContext, ToolResult } from './tool.types';
import { ToolValidator } from './tool-validator';

@Injectable()
export class ToolExecutor {
  private readonly logger = createLogger('ai-tool-executor');
  constructor(private readonly prisma: PrismaService, private readonly registry: ToolRegistry, private readonly validator: ToolValidator, private readonly policy: ToolPolicy) {}

  async execute(context: ToolExecutionContext, request: ToolRequest): Promise<ToolResult> {
    const started = Date.now();
    const tool = this.registry.get(request.name);
    if (!tool) return this.audit(context, request.name, request.arguments, { status: 'TOOL_NOT_FOUND', tool: request.name, evidence: [], message: 'Tool is not registered' }, started);
    const validation = this.validator.validate(tool.inputSchema, request.arguments ?? {});
    if (validation.ok === false) return this.audit(context, tool.name, request.arguments, { status: 'INVALID_INPUT', tool: tool.name, evidence: [], message: validation.message }, started);
    if (!this.policy.authorize(tool, context)) return this.audit(context, tool.name, validation.value, { status: 'NOT_AUTHORIZED', tool: tool.name, evidence: [], message: 'Tool policy denied this request' }, started);
    const calls = await this.prisma.toolCall.count({ where: { investigationId: context.investigationId } });
    if (calls >= Number(process.env.AI_MAX_TOOL_CALLS ?? process.env.MAX_TOOL_CALLS ?? 20)) return this.audit(context, tool.name, validation.value, { status: 'ERROR', tool: tool.name, evidence: [], message: 'AI_MAX_TOOL_CALLS exceeded' }, started);
    const result = await tool.execute(context, validation.value);
    return this.audit(context, tool.name, validation.value, result, started);
  }

  private async audit(context: ToolExecutionContext, toolName: string, input: unknown, result: ToolResult, started: number) {
    const durationMs = Date.now() - started;
    const capped = JSON.stringify(redact(result));
    const max = Number(process.env.OBSERVABILITY_MAX_RESULT_SIZE ?? process.env.AI_MAX_TOOL_RESULT_SIZE ?? process.env.MAX_INVESTIGATION_TOOL_RESULT_SIZE ?? 65_536);
    const output = capped.length > max
      ? { status: result.status, tool: result.tool, message: 'Tool result exceeded configured size limit and was truncated' }
      : redact(result) as ToolResult;
    await this.prisma.toolCall.create({ data: { investigationId: context.investigationId, toolName, status: result.status, input: redact(input) as Prisma.InputJsonValue, output: output as Prisma.InputJsonValue, errorMessage: result.status === 'SUCCESS' ? null : result.message, correlationId: context.correlationId, durationMs, completedAt: new Date() } });
    this.logger.info({ organizationId: context.organizationId, correlationId: context.correlationId, toolName, status: result.status, durationMs }, 'AI tool execution completed');
    // The same sanitized, bounded result is used for the audit record and for
    // the agent.  A tool must never be able to leak a secret only because its
    // caller is the model rather than the persistence layer.
    return output as ToolResult;
  }
}
