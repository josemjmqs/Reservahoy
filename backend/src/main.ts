// Primero que todo: Sentry tiene que iniciarse antes de cargar el resto
import './instrument';
import * as Sentry from '@sentry/nestjs';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.enableCors({
    origin: process.env.FRONTEND_URL ?? 'http://localhost:3001',
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.listen(process.env.PORT ?? 3000);
}

// Si el arranque falla (la base no responde, el puerto está ocupado) el proceso
// termina con error. Sin este catch, con Sentry activo (escucha los rechazos sin
// manejar en modo "warn", lo que anula la caída normal de Node) el proceso
// terminaba con código 0, como si hubiera salido bien
bootstrap().catch(async (err: unknown) => {
  console.error(err);
  Sentry.captureException(err);
  await Sentry.flush(2000);
  process.exit(1);
});
