import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  get() {
    return {
      status: 'ok',
      service: 'worker-service',
      timestamp: new Date().toISOString()
    };
  }
}