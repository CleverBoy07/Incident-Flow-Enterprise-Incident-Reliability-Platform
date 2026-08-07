import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.WORKER_PORT ?? 4010);
  await app.listen(port);
  console.log(`Worker Service running on http://localhost:${port}`);
}
bootstrap();