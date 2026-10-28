import { Injectable } from '@nestjs/common';
import { AiTool, ToolExecutionContext, ToolResult } from '../tool.types';
import { GitNotConfiguredError, GitNotFoundError, GitTimeoutError, LocalGitClient } from './git-client';

type GitInput = { commit?: string; limit?: string };
const RECENT_SCHEMA = { type: 'object' as const, properties: { limit: { type: 'string' as const } }, additionalProperties: false as const };
const COMMIT_SCHEMA = { type: 'object' as const, properties: { commit: { type: 'string' as const } }, required: ['commit'], additionalProperties: false as const };
const COMMIT = /^[0-9a-f]{7,64}$/i;
const SENSITIVE_PATH = /(^|\/)(\.env(?:\.[^/]+)?|[^/]*(?:credential|secret|private[_-]?key|id_rsa)[^/]*)(\/|$)/i;

// See IncidentReadTool: required so subclasses receive their dependencies.
@Injectable()
abstract class GitReadTool implements AiTool<GitInput> {
  abstract readonly name: string;
  abstract readonly description: string;
  readonly category = 'git' as const;
  abstract readonly inputSchema: typeof RECENT_SCHEMA | typeof COMMIT_SCHEMA;
  constructor(protected readonly git: LocalGitClient) {}
  abstract execute(context: ToolExecutionContext, input: GitInput): Promise<ToolResult>;

  protected commit(input: GitInput): string | ToolResult {
    if (!input.commit || !COMMIT.test(input.commit)) return this.invalid('commit must be a hexadecimal Git object ID');
    return input.commit;
  }
  protected limit(input: GitInput): number | ToolResult {
    const max = Number(process.env.AI_MAX_GIT_COMMITS ?? 20);
    const value = Number(input.limit ?? Math.min(10, max));
    if (!Number.isInteger(value) || value < 1 || value > max) return this.invalid(`limit must be between 1 and ${max}`);
    return value;
  }
  protected invalid(message: string): ToolResult { return { status: 'INVALID_INPUT', tool: this.name, evidence: [], message }; }
  protected failure(error: unknown): ToolResult {
    if (error instanceof GitNotConfiguredError) return { status: 'NOT_CONFIGURED', tool: this.name, evidence: [], message: 'Local Git repository access is not configured' };
    if (error instanceof GitNotFoundError) return { status: 'NOT_FOUND', tool: this.name, evidence: [], message: 'Git commit was not found' };
    if (error instanceof GitTimeoutError) return { status: 'TIMEOUT', tool: this.name, evidence: [], message: 'Git read timed out' };
    return { status: 'UNAVAILABLE', tool: this.name, evidence: [], message: 'Local Git repository is unavailable' };
  }
  protected files(output: string) {
    const max = Number(process.env.AI_MAX_GIT_CHANGED_FILES ?? 100);
    return output.split('\n').filter(Boolean).map((line) => {
      const [status, ...parts] = line.split('\t');
      const path = parts.at(-1) ?? '';
      return { status, path: SENSITIVE_PATH.test(path) ? '[REDACTED_PATH]' : path };
    }).slice(0, max + 1);
  }
}

@Injectable()
export class GitRecentCommitsTool extends GitReadTool {
  readonly name = 'git.get_recent_commits';
  readonly description = 'Reads a bounded set of commits from the configured local source repository; this is not production deployment history.';
  readonly inputSchema = RECENT_SCHEMA;
  async execute(_context: ToolExecutionContext, input: GitInput): Promise<ToolResult> {
    const limit = this.limit(input); if (typeof limit !== 'number') return limit;
    try {
      const output = await this.git.read(['log', `-${limit}`, '--format=%H%x00%P%x00%an%x00%aI%x00%s']);
      const commits = output.trim().split('\n').filter(Boolean).map((line) => {
        const [sha, parents, author, timestamp, message] = line.split('\0');
        return { sha, parents: parents ? parents.split(' ').filter(Boolean) : [], author, timestamp, message };
      });
      return { status: 'SUCCESS', tool: this.name, data: { source: 'local-source-repository', commits }, evidence: [{ sourceType: this.name, summary: `${commits.length} local source commits were observed; deployment state is unknown.` }] };
    } catch (error) { return this.failure(error); }
  }
}

@Injectable()
export class GitCommitTool extends GitReadTool {
  readonly name = 'git.get_commit'; readonly description = 'Reads metadata for one configured local-source commit.'; readonly inputSchema = COMMIT_SCHEMA;
  async execute(_context: ToolExecutionContext, input: GitInput): Promise<ToolResult> {
    const commit = this.commit(input); if (typeof commit !== 'string') return commit;
    try {
      const [sha, parents, author, timestamp, message] = (await this.git.read(['show', '-s', '--format=%H%x00%P%x00%an%x00%aI%x00%s', '--no-patch', commit])).trim().split('\0');
      return { status: 'SUCCESS', tool: this.name, data: { source: 'local-source-repository', sha, parents: parents ? parents.split(' ').filter(Boolean) : [], author, timestamp, message }, evidence: [{ sourceType: this.name, sourceId: sha, summary: `Local source commit ${sha} was observed; deployment state is unknown.` }] };
    } catch (error) { return this.failure(error); }
  }
}

@Injectable()
export class GitChangedFilesTool extends GitReadTool {
  readonly name = 'git.get_changed_files'; readonly description = 'Reads a bounded, secret-safe changed-file list for one local-source commit.'; readonly inputSchema = COMMIT_SCHEMA;
  async execute(_context: ToolExecutionContext, input: GitInput): Promise<ToolResult> {
    const commit = this.commit(input); if (typeof commit !== 'string') return commit;
    try {
      const max = Number(process.env.AI_MAX_GIT_CHANGED_FILES ?? 100);
      const observed = this.files(await this.git.read(['diff-tree', '--no-commit-id', '--name-status', '-r', '--no-renames', commit]));
      const files = observed.slice(0, max);
      return { status: 'SUCCESS', tool: this.name, data: { source: 'local-source-repository', commit, changedFiles: files, truncated: observed.length > max }, evidence: [{ sourceType: this.name, sourceId: commit, summary: `${files.length} changed local-source files were observed for ${commit}; deployment state is unknown.` }] };
    } catch (error) { return this.failure(error); }
  }
}

@Injectable()
export class GitDiffSummaryTool extends GitReadTool {
  readonly name = 'git.get_diff_summary'; readonly description = 'Reads bounded per-file additions/deletions for one local-source commit without exposing diff contents.'; readonly inputSchema = COMMIT_SCHEMA;
  async execute(_context: ToolExecutionContext, input: GitInput): Promise<ToolResult> {
    const commit = this.commit(input); if (typeof commit !== 'string') return commit;
    try {
      const max = Number(process.env.AI_MAX_GIT_CHANGED_FILES ?? 100);
      const observed = (await this.git.read(['show', '--format=', '--numstat', '--no-renames', commit])).split('\n').filter(Boolean).slice(0, max + 1).map((line) => {
        const [additions, deletions, path] = line.split('\t');
        return { path: SENSITIVE_PATH.test(path ?? '') ? '[REDACTED_PATH]' : path, additions: additions === '-' ? null : Number(additions), deletions: deletions === '-' ? null : Number(deletions) };
      });
      const files = observed.slice(0, max);
      return { status: 'SUCCESS', tool: this.name, data: { source: 'local-source-repository', commit, files, truncated: observed.length > max, diffContentsIncluded: false }, evidence: [{ sourceType: this.name, sourceId: commit, summary: `A bounded local-source diff summary for ${commit} was observed; it does not establish deployment or causation.` }] };
    } catch (error) { return this.failure(error); }
  }
}
