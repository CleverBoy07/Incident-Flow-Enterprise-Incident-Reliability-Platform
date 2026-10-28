import { Injectable } from '@nestjs/common';
import { WorkerService } from './worker.service';

@Injectable()
export class DlqReprocessor {
  constructor(private readonly worker: WorkerService) {}

  async requeueOnce(max = 20) {
    const result = await this.worker.reprocessDlqBatch(max);
    return result.processedCount;
  }
}
