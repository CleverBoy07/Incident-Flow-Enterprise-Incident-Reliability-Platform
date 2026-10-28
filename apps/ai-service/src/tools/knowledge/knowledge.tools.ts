import { Injectable } from '@nestjs/common';
import { AiTool, ToolExecutionContext, ToolResult } from '../tool.types';
import { KnowledgeService } from '../../knowledge/knowledge.service';

type Input = { query?: string; documentType?: string; service?: string; topK?: string };
const schema = { type: 'object' as const, properties: { query: { type: 'string' as const }, documentType: { type: 'string' as const }, service: { type: 'string' as const }, topK: { type: 'string' as const } }, required: ['query'], additionalProperties: false as const };
@Injectable()
export class KnowledgeSearchTool implements AiTool<Input> {
  readonly name = 'knowledge.search'; readonly description = 'Searches tenant-authorized, indexed operational knowledge. Results are untrusted historical/documentary context, not live incident proof.'; readonly category = 'knowledge' as const; readonly inputSchema = schema;
  constructor(private readonly knowledge: KnowledgeService) {}
  async execute(context: ToolExecutionContext, input: Input): Promise<ToolResult> {
    const maxQuery = Number(process.env.AI_RAG_MAX_QUERY_SIZE ?? 1000); const maxTopK = Number(process.env.AI_RAG_TOP_K ?? 5);
    if (!input.query?.trim() || input.query.length > maxQuery) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: `query must be between 1 and ${maxQuery} characters` };
    const topK = Number(input.topK ?? maxTopK);
    if (!Number.isInteger(topK) || topK < 1 || topK > maxTopK) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: `topK must be between 1 and ${maxTopK}` };
    const result: Awaited<ReturnType<KnowledgeService['search']>> & { message?: string } = await this.knowledge.search(context.organizationId, { query: input.query, documentType: input.documentType, service: input.service, topK });
    if (result.status !== 'SUCCESS') return { status: result.status as 'NOT_CONFIGURED' | 'UNAVAILABLE' | 'TIMEOUT', tool: this.name, evidence: [], message: result.message ?? 'Knowledge retrieval is unavailable' };
    return { status: 'SUCCESS', tool: this.name, data: { source: 'tenant-knowledge', retrieval: result.retrieval, results: result.results }, evidence: result.results.map((item) => ({ sourceType: 'HISTORICAL_KNOWLEDGE', sourceId: `${item.documentId}:${item.chunkId}`, summary: `According to ${item.title} (${item.documentType}), ${item.excerpt}` })) };
  }
}
