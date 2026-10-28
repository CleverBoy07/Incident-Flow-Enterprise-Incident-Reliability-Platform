import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { installMetrics } from '@incident/shared';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  // Prometheus scrape endpoint + request metrics (internal port only).
  installMetrics(app.getHttpAdapter().getInstance(), 'worker-service');
  const port = Number(process.env.WORKER_PORT ?? 4010);
  await app.listen(port);
  console.log(`Worker Service running on http://localhost:${port}`);
}
bootstrap();