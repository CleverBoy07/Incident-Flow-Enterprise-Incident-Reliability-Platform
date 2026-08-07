import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  const port = Number(process.env.NOTIFICATION_SERVICE_PORT ?? 4003);
  await app.listen(port);
  console.log(`Notification Service running on http://localhost:${port}`);
}
bootstrap();