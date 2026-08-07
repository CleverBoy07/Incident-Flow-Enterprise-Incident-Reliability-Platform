import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export default () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.GATEWAY_PORT ?? 8080),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  throttleTtl: Number(process.env.THROTTLE_TTL ?? 60),
  throttleLimit: Number(process.env.THROTTLE_LIMIT ?? 120),
});

@Injectable()
export class AppConfig {
  constructor(private readonly configService: ConfigService) {}

  get nodeEnv(): string {
    return this.configService.get<string>('nodeEnv', 'development');
  }

  get port(): number {
    return this.configService.get<number>('port', 8080);
  }

  get corsOrigin(): string {
    return this.configService.get<string>('corsOrigin', 'http://localhost:3000');
  }

  get throttleTtl(): number {
    return this.configService.get<number>('throttleTtl', 60);
  }

  get throttleLimit(): number {
    return this.configService.get<number>('throttleLimit', 120);
  }
}