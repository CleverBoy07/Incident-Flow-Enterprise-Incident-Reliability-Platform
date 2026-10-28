import { Injectable, Inject } from '@nestjs/common';
import { HypothesisStatus, InvestigationStatus, Prisma } from '../../generated/prisma';
import { createLogger, withTimeout } from '@incident/shared';
import { LLM_PROVIDER, AgentFinal, InvestigationInput, LlmProvider } from '../llm/llm-provider';
import { PrismaService } from '../prisma/prisma.service';
import { ToolExecutor } from '../tools/tool-executor';
import { ToolRegistry } from '../tools/tool-registry';
import { ToolExecutionContext, ToolResult } from '../tools/tool.types';
import { redact } from '../tools/redaction';

@Injectable()
export class InvestigationAgentService {
  private readonly logger = createLogger('ai-investigation-agent');
  constructor(private readonly prisma: PrismaService, private readonly executor: ToolExecutor, private readonly registry: ToolRegistry, @Inject(LLM_PROVIDER) private readonly provider: LlmProvider) {}

  async run(investigationId: string, input: InvestigationInput, correlationId: string): Promise<void> {
    const beganAt = Date.now();
    const maxSteps = Number(process.env.AI_MAX_INVESTIGATION_STEPS ?? 8);
    const maxDuration = Number(process.env.AI_MAX_INVESTIGATION_DURATION_MS ?? 60_000);
    const context: ToolExecutionContext = { organizationId: input.organizationId, incidentId: input.incidentId, investigationId, correlationId };
    const evidence: Array<{ sourceType: string; sourceId?: string; summary: string }> = [];
    this.logger.info({ investigationId, incidentId: input.incidentId, organizationId: input.organizationId, correlationId }, 'AI investigation started');
    try {
      // A baseline authorized read establishes that the incident belongs to the context.
      const baseline = await this.executeAndPersistEvidence(context, { name: 'incident.get', arguments: {} });
      if (baseline.status !== 'SUCCESS') return this.finishInsufficient(investigationId, evidence, 'Unable to retrieve authorized incident evidence.');
      evidence.push(...baseline.evidence);
      for (let step = 0; step < maxSteps; step++) {
        if (Date.now() - beganAt >= maxDuration) return this.finishInsufficient(investigationId, evidence, 'Investigation duration limit reached before sufficient evidence was collected.');
        const turn = await withTimeout(() => this.provider.nextAgentTurn({ incident: input, tools: this.registry.metadata(), evidence, stepsRemaining: maxSteps - step }), Math.max(1, maxDuration - (Date.now() - beganAt)), 'LLM investigation duration limit reached');
        if (turn.kind === 'final') return this.finishFinal(investigationId, turn.result, evidence);
        this.logger.info({ investigationId, incidentId: input.incidentId, organizationId: input.organizationId, correlationId, toolName: turn.toolName }, 'AI tool requested');
        const result = await this.executeAndPersistEvidence(context, { name: turn.toolName, arguments: turn.arguments });
        if (result.status === 'SUCCESS') evidence.push(...result.evidence);
        if (result.status === 'TOOL_NOT_FOUND' || result.status === 'INVALID_INPUT' || result.status === 'NOT_AUTHORIZED') this.logger.warn({ investigationId, toolName: turn.toolName, status: result.status, correlationId }, 'AI tool request rejected');
      }
      return this.finishInsufficient(investigationId, evidence, 'Investigation step limit reached before sufficient evidence was collected.');
    } catch (error) {
      const message = this.safeError(error);
      await this.prisma.investigation.update({ where: { id: investigationId }, data: { status: InvestigationStatus.FAILED, errorMessage: message, completedAt: new Date() } });
      this.logger.error({ investigationId, incidentId: input.incidentId, organizationId: input.organizationId, correlationId, error: message }, 'AI investigation failed');
    }
  }

  private async executeAndPersistEvidence(context: ToolExecutionContext, request: { name: string; arguments: unknown }): Promise<ToolResult> {
    const result = await this.executor.execute(context, request);
    if (result.status === 'SUCCESS') {
      const summary = this.evidenceSummary(result);
      const sourceType = result.tool === 'knowledge.search' ? 'HISTORICAL_KNOWLEDGE' : result.tool;
      await this.prisma.evidence.create({ data: { investigationId: context.investigationId, sourceType, sourceId: result.tool === 'knowledge.search' ? undefined : context.incidentId, summary, metadata: { observedAt: new Date().toISOString(), tool: result.tool, data: redact(result.data), untrustedContext: result.tool === 'knowledge.search' } as Prisma.InputJsonValue } });
      result.evidence = [{ sourceType, sourceId: result.tool === 'knowledge.search' ? undefined : context.incidentId, summary }];
    }
    return result;
  }

  private evidenceSummary(result: ToolResult): string {
    const serialized = JSON.stringify(redact(result.data));
    const cap = Math.min(Number(process.env.AI_MAX_TOOL_RESULT_SIZE ?? process.env.MAX_INVESTIGATION_TOOL_RESULT_SIZE ?? 65_536), 4_000);
    return `${result.tool} observed: ${serialized.slice(0, cap)}${serialized.length > cap ? '…' : ''}`;
  }

  private async finishFinal(investigationId: string, result: AgentFinal, evidence: Array<{ sourceType: string; sourceId?: string; summary: string }>) {
    const confidence = this.confidence(result.confidence);
    const hasEvidence = evidence.length > 0;
    const rootCause = hasEvidence && result.rootCause?.trim() ? result.rootCause.trim() : 'Insufficient evidence to determine the root cause.';
    const status = rootCause.startsWith('Insufficient evidence') ? InvestigationStatus.INSUFFICIENT_EVIDENCE : InvestigationStatus.COMPLETED;
    await this.prisma.investigation.update({ where: { id: investigationId }, data: { status, summary: result.summary.slice(0, 4_000), rootCause, confidence, completedAt: new Date(), hypotheses: { create: result.hypotheses.slice(0, 10).map((item, index) => ({ statement: item.statement.slice(0, 1_000), description: item.description?.slice(0, 2_000), status: this.hypothesisStatus(item.status), confidence: this.confidence(item.confidence), rank: Number.isInteger(item.rank) ? item.rank : index + 1, supportingEvidence: item.supportingEvidence ?? [], contradictingEvidence: item.contradictingEvidence ?? [] })) }, recommendations: { create: result.recommendations.slice(0, 10).map((item) => ({ action: item.action.slice(0, 1_000), rationale: item.rationale.slice(0, 2_000), riskLevel: item.riskLevel.slice(0, 50), requiresApproval: true })) } } });
    this.logger.info({ investigationId, status }, 'AI investigation completed');
  }

  private async finishInsufficient(investigationId: string, _evidence: unknown, summary: string) {
    await this.prisma.investigation.update({ where: { id: investigationId }, data: { status: InvestigationStatus.INSUFFICIENT_EVIDENCE, summary, rootCause: 'Insufficient evidence to determine the root cause.', confidence: 0, completedAt: new Date() } });
    this.logger.warn({ investigationId }, 'AI investigation completed with insufficient evidence');
  }
  private confidence(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : undefined; }
  private hypothesisStatus(value: string): HypothesisStatus { return Object.values(HypothesisStatus).includes(value as HypothesisStatus) ? value as HypothesisStatus : HypothesisStatus.INCONCLUSIVE; }
  private safeError(error: unknown) { return error instanceof Error ? error.message.replace(/Bearer\s+\S+|api[_-]?key\s*[:=]\s*\S+|token\s*[:=]\s*\S+/gi, '[REDACTED]') : 'Unexpected investigation error'; }
}
