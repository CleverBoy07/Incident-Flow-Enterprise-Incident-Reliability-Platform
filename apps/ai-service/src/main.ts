import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { installMetrics } from '@incident/shared';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  // Prometheus scrape endpoint + request metrics (internal port only).
  installMetrics(app.getHttpAdapter().getInstance(), 'ai-service');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true })
  );
  const port = Number(process.env.AI_SERVICE_PORT ?? 4011);
  await app.listen(port);
  console.log(`AI Service running on http://localhost:${port}`);
}
bootstrap();
