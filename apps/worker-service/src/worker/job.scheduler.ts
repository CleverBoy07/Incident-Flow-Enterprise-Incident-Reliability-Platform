import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createLogger } from '@incident/shared';
import { WorkerService } from './worker.service';
import { DlqReprocessor } from './dlq.reprocessor';

@Injectable()
export class JobScheduler {
  private readonly logger = createLogger('worker-scheduler');

  constructor(
    private readonly worker: WorkerService,
    private readonly dlq: DlqReprocessor
  ) {}

  @Cron(process.env.WORKER_ESCALATION_SCAN_CRON ?? '*/1 * * * *')
  async escalationScan() {
    try {
      await this.worker.runEscalationScan();
    } catch (e) {
      this.logger.error({ err: e }, 'Escalation scan failed');
    }
  }

  @Cron(process.env.WORKER_SLA_SCAN_CRON ?? '*/2 * * * *')
  async slaScan() {
    try {
      await this.worker.runSlaBreachScan();
    } catch (e) {
      this.logger.error({ err: e }, 'SLA scan failed');
    }
  }

  @Cron(process.env.WORKER_RETRY_SWEEP_CRON ?? '*/3 * * * *')
  async retrySweep() {
    try {
      await this.worker.runNotificationRetrySweep();
    } catch (e) {
      this.logger.error({ err: e }, 'Retry sweep failed');
    }
  }

  @Cron(process.env.WORKER_DLQ_REPROCESS_CRON ?? '*/2 * * * *')
  async dlqSweep() {
    try {
      const moved = await this.dlq.requeueOnce(10);
      this.logger.info({ moved }, 'DLQ reprocess sweep complete');
    } catch (e) {
      this.logger.error({ err: e }, 'DLQ reprocess failed');
    }
  }
}