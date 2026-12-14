import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { join } from 'path';
import * as fs from 'fs';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Реальний IP клієнта за nginx (для обмеження спроб входу)
  app.set('trust proxy', 'loopback');

  const uploadsDir = join(__dirname, '..', 'uploads', 'recipes');
  fs.mkdirSync(uploadsDir, { recursive: true });
  // /uploads більше не роздається публічно — файли віддає GET /api/uploads/... з JWT

  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({ origin: 'http://localhost:5173', credentials: true });

  await app.listen(process.env.API_PORT || 3000);
  console.log(`API запущено на http://localhost:3000/api`);
}

bootstrap();
