import { Module } from '@nestjs/common';
import { WorkerService } from './worker.service';
import { JobScheduler } from './job.scheduler';
import { DlqReprocessor } from './dlq.reprocessor';

@Module({
  providers: [WorkerService, JobScheduler, DlqReprocessor]
})
export class WorkerModule {}