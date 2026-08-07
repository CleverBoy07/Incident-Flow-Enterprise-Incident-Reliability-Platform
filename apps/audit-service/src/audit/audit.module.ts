import { Module } from '@nestjs/common';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { AuditConsumer } from './audit.consumer';

@Module({
  controllers: [AuditController],
  providers: [AuditService, AuditConsumer]
})
export class AuditModule {}