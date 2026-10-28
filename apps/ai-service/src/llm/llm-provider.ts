export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export type InvestigationInput = {
  incidentId: string;
  organizationId: string;
  title: string;
  severity: string;
  status: string;
  occurredAt: string;
};

export type InvestigationOutput = {
  provider: string;
  model?: string;
  summary: string;
  rootCause?: string;
  confidence?: number;
  hypotheses: Array<{ statement: string; confidence?: number; rank: number }>;
  evidence: Array<{ sourceType: string; sourceId?: string; summary: string }>;
  recommendations: Array<{
    action: string;
    rationale: string;
    riskLevel: string;
    requiresApproval: boolean;
  }>;
};

export type AgentHypothesis = {
  statement: string;
  description?: string;
  status: 'OPEN' | 'SUPPORTED' | 'REFUTED' | 'INCONCLUSIVE';
  confidence?: number;
  rank: number;
  supportingEvidence?: string[];
  contradictingEvidence?: string[];
};

export type AgentFinal = {
  summary: string;
  rootCause?: string;
  confidence?: number;
  hypotheses: AgentHypothesis[];
  recommendations: InvestigationOutput['recommendations'];
};

export type AgentTurn =
  | { kind: 'tool'; toolName: string; arguments: unknown }
  | { kind: 'final'; result: AgentFinal };

export type AgentRequest = {
  incident: InvestigationInput;
  tools: Array<{ name: string; description: string; inputSchema: unknown }>;
  evidence: Array<{ sourceType: string; sourceId?: string; summary: string }>;
  stepsRemaining: number;
};

export interface LlmProvider {
  investigate(input: InvestigationInput): Promise<InvestigationOutput>;
  nextAgentTurn(input: AgentRequest): Promise<AgentTurn>;
}
