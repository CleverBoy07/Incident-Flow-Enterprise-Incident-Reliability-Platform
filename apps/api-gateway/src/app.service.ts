import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getRoot() {
    return {
      name: 'Incident Flow API Gateway',
      version: '1.0.0',
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }
}