import { shutdownTracing } from './tracing';
import { Server } from 'node:http';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { API_PREFIX_EXCLUDES } from './infra/observability/global-prefix';
import {
  API_DRAIN_TIMEOUT_MS,
  drainHttpServer,
  trackInFlightRequests,
  withTimeout,
} from './infra/observability/shutdown';
import { setupSwagger } from './swagger';

const APP_CLOSE_TIMEOUT_MS = 10000;

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  const config = app.get(ConfigService);
  const logger = app.get(Logger);
  app.useLogger(logger);
  app.set('trust proxy', 1);
  // SAML responses from identity providers arrive as large form posts; JSON keeps the default cap.
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });
  app.disable('x-powered-by');
  app.use(helmet());
  app.enableCors({
    origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3001').split(','),
    credentials: true,
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Organization-Id',
      'X-Api-Key',
      'Idempotency-Key',
      'X-Request-Id',
    ],
  });
  app.setGlobalPrefix(config.get<string>('apiPrefix') ?? 'api', { exclude: API_PREFIX_EXCLUDES });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: undefined });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      stopAtFirstError: false,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  if (config.get<string>('env') !== 'production') {
    setupSwagger(app);
  }
  const port = config.get<number>('port') ?? 3000;
  const server = app.getHttpServer() as Server;
  const inFlight = trackInFlightRequests(server);
  await app.listen(port);
  logger.log(`API listening on port ${port}`);

  // Custom signal handling instead of enableShutdownHooks: Nest would disconnect Prisma and Redis
  // before closing the HTTP server, failing requests that are still in flight.
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.log(`Received ${signal}, draining ${inFlight.count()} in flight requests`);
    const drained = await drainHttpServer(server, inFlight, API_DRAIN_TIMEOUT_MS);
    if (drained.timedOut) {
      logger.warn(`Drain deadline reached with ${drained.remaining} requests still open`);
    }
    if ((await withTimeout(app.close(), APP_CLOSE_TIMEOUT_MS)) === 'timeout') {
      logger.warn('Application close timed out');
    }
    await shutdownTracing();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void bootstrap();
