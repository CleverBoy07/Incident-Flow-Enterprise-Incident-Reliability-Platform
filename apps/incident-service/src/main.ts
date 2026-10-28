import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { correlationIdMiddleware, installMetrics } from '@incident/shared';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  // Prometheus scrape endpoint + request metrics (internal port only).
  installMetrics(app.getHttpAdapter().getInstance(), 'incident-service');

  app.use(json({ limit: '2mb' }));
  app.use(correlationIdMiddleware);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());

  // Browsers reach services only through the same-origin Nginx edge.
  app.enableCors({ origin: (process.env.CORS_ORIGIN ?? 'http://localhost').split(','), credentials: false });

  const port = Number(process.env.INCIDENT_SERVICE_PORT ?? 4002);
  await app.listen(port);
  console.log(`Incident Service running on http://localhost:${port}`);
}

bootstrap();