import { Injectable } from '@nestjs/common';
import { AiTool, ToolExecutionContext, ToolResult } from '../tool.types';

type QueryInput = { service?: string; startTime?: string; endTime?: string; level?: string; query?: string; limit?: string; metric?: string; traceId?: string };
const QUERY_SCHEMA = { type: 'object' as const, properties: { service: { type: 'string' as const }, startTime: { type: 'string' as const }, endTime: { type: 'string' as const }, level: { type: 'string' as const }, query: { type: 'string' as const }, limit: { type: 'string' as const }, metric: { type: 'string' as const }, traceId: { type: 'string' as const } }, additionalProperties: false as const };
const ALLOWED_METRICS = new Set<string>(); // Prometheus has no tenant-safe application metrics configured.
function validateWindow(input: QueryInput): string | undefined {
  if (!input.startTime || !input.endTime) return undefined;
  const start = Date.parse(input.startTime); const end = Date.parse(input.endTime);
  const maximum = Number(process.env.OBSERVABILITY_MAX_LOG_QUERY_RANGE_MS ?? 3_600_000); const lookback = Number(process.env.OBSERVABILITY_MAX_LOOKBACK_MS ?? 86_400_000);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 'Invalid observation time range';
  if (end - start > maximum || Date.now() - start > lookback) return 'Observation time range exceeds server-side limits';
  return undefined;
}
@Injectable()
export class ObservabilityLogsTool implements AiTool<QueryInput> {
  readonly name = 'observability.logs.query'; readonly description = 'Queries a configured tenant-safe log backend within bounded limits.'; readonly category = 'observability' as const; readonly inputSchema = QUERY_SCHEMA;
  async execute(_context: ToolExecutionContext, input: QueryInput): Promise<ToolResult> {
    const invalid = validateWindow(input); if (invalid) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: invalid };
    const limit = Number(input.limit ?? 100); const max = Number(process.env.OBSERVABILITY_MAX_LOG_RESULTS ?? 100);
    if (!Number.isInteger(limit) || limit < 1 || limit > max) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: `limit must be between 1 and ${max}` };
    return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'No tenant-safe log query backend is configured' };
  }
}
@Injectable()
export class ObservabilityMetricsTool implements AiTool<QueryInput> {
  readonly name = 'observability.metrics.query'; readonly description = 'Queries a server-allowlisted, tenant-safe Prometheus metric within a bounded window.'; readonly category = 'observability' as const; readonly inputSchema = QUERY_SCHEMA;
  async execute(_context: ToolExecutionContext, input: QueryInput): Promise<ToolResult> {
    const invalid = validateWindow(input); if (invalid) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: invalid };
    if (input.query) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: 'Arbitrary PromQL is not supported' };
    if (!input.metric || !ALLOWED_METRICS.has(input.metric)) return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'No tenant-safe application metrics are allowlisted in Prometheus' };
    return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'No tenant-safe application metrics are configured' };
  }
}
@Injectable()
export class ObservabilityTracesTool implements AiTool<QueryInput> {
  readonly name = 'observability.traces.get'; readonly description = 'Reads a trace from a configured tenant-safe tracing backend.'; readonly category = 'observability' as const; readonly inputSchema = QUERY_SCHEMA;
  async execute(_context: ToolExecutionContext, input: QueryInput): Promise<ToolResult> {
    if (!input.traceId) return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message: 'traceId is required' };
    return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'No tracing backend is configured' };
  }
}
