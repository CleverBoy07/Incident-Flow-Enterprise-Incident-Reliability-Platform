import { Module } from '@nestjs/common';
import { DisabledLlmProvider, OpenAiCompatibleProvider } from '../llm/llm-provider.service';
import { LLM_PROVIDER } from '../llm/llm-provider';
import { InvestigationConsumer } from './investigation.consumer';
import { InvestigationService } from './investigation.service';
import { InvestigationController } from './investigation.controller';
import { JwtStrategy } from '../auth/jwt.strategy';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ToolFrameworkModule } from '../tools/tool-framework.module';
import { InvestigationAgentService } from './investigation-agent.service';
import { KnowledgeController } from '../knowledge/knowledge.controller';
import { FileKnowledgeClient } from '../knowledge/file-knowledge-client';
import { KnowledgeInternalController } from '../knowledge/knowledge-internal.controller';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({}), ToolFrameworkModule],
  controllers: [InvestigationController, KnowledgeController, KnowledgeInternalController],
  providers: [
    InvestigationService,
    InvestigationAgentService,
    InvestigationConsumer,
    FileKnowledgeClient,
    JwtStrategy,
    JwtAuthGuard,
    DisabledLlmProvider,
    OpenAiCompatibleProvider,
    {
      provide: LLM_PROVIDER,
      inject: [DisabledLlmProvider, OpenAiCompatibleProvider],
      useFactory: (disabled: DisabledLlmProvider, compatible: OpenAiCompatibleProvider) =>
        process.env.AI_ENABLED === 'true' ? compatible : disabled
    }
  ]
})
export class InvestigationModule {}
