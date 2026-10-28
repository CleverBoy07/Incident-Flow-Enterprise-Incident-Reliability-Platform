import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { installMetrics } from '@incident/shared';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  // Prometheus scrape endpoint + request metrics (internal port only).
  installMetrics(app.getHttpAdapter().getInstance(), 'notification-service');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  const port = Number(process.env.NOTIFICATION_SERVICE_PORT ?? 4003);
  await app.listen(port);
  console.log(`Notification Service running on http://localhost:${port}`);
}
bootstrap();