import { Module, OnModuleInit } from '@nestjs/common';
import { IncidentInternalClient } from './incident/incident-client';
import { IncidentActivityTool, IncidentCommentsTool, IncidentGetTool, IncidentTimelineTool } from './incident/incident.tools';
import { ServiceDependenciesTool, ServiceHealthTool } from './service/service.tools';
import { ObservabilityLogsTool, ObservabilityMetricsTool, ObservabilityTracesTool } from './observability/observability.tools';
import { GitChangedFilesTool, GitCommitTool, GitDiffSummaryTool, GitRecentCommitsTool } from './git/git.tools';
import { LocalGitClient } from './git/git-client';
import { DeploymentForIncidentTool } from './deployment/deployment.tools';
import { KubernetesForIncidentTool } from './kubernetes/kubernetes.tools';
import { KnowledgeSearchTool } from './knowledge/knowledge.tools';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { ToolExecutor } from './tool-executor';
import { ToolPolicy } from './tool-policy';
import { ToolRegistry } from './tool-registry';
import { ToolValidator } from './tool-validator';

@Module({
  providers: [
    ToolRegistry, ToolValidator, ToolPolicy, ToolExecutor, IncidentInternalClient,
    IncidentGetTool, IncidentTimelineTool, IncidentCommentsTool, IncidentActivityTool,
    ServiceHealthTool, ServiceDependenciesTool,
    ObservabilityLogsTool, ObservabilityMetricsTool, ObservabilityTracesTool,
    LocalGitClient, GitRecentCommitsTool, GitCommitTool, GitChangedFilesTool, GitDiffSummaryTool,
    DeploymentForIncidentTool, KubernetesForIncidentTool, KnowledgeService, KnowledgeSearchTool,
  ],
  exports: [ToolRegistry, ToolExecutor, IncidentInternalClient, KnowledgeService],
})
export class ToolFrameworkModule implements OnModuleInit {
  constructor(private readonly registry: ToolRegistry, private readonly incident: IncidentGetTool, private readonly timeline: IncidentTimelineTool, private readonly comments: IncidentCommentsTool, private readonly activity: IncidentActivityTool, private readonly health: ServiceHealthTool, private readonly dependencies: ServiceDependenciesTool, private readonly logs: ObservabilityLogsTool, private readonly metrics: ObservabilityMetricsTool, private readonly traces: ObservabilityTracesTool, private readonly gitRecent: GitRecentCommitsTool, private readonly gitCommit: GitCommitTool, private readonly gitFiles: GitChangedFilesTool, private readonly gitDiff: GitDiffSummaryTool, private readonly deployment: DeploymentForIncidentTool, private readonly kubernetes: KubernetesForIncidentTool, private readonly knowledge: KnowledgeSearchTool) {}
  onModuleInit() {
    [this.incident, this.timeline, this.comments, this.activity, this.health, this.dependencies, this.logs, this.metrics, this.traces, this.gitRecent, this.gitCommit, this.gitFiles, this.gitDiff, this.deployment, this.kubernetes, this.knowledge].forEach((tool) => this.registry.register(tool));
  }
}
