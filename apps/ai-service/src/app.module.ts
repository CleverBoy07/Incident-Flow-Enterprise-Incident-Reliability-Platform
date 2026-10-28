import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthController } from './health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { InvestigationModule } from './investigation/investigation.module';
import { ToolFrameworkModule } from './tools/tool-framework.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, ToolFrameworkModule, InvestigationModule],
  controllers: [HealthController]
})
export class AppModule {}
