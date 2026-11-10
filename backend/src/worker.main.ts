import { shutdownTracing } from './tracing';
import { Logger as NestLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import {
  DEFAULT_WORKER_METRICS_PORT,
  startMetricsServer,
} from './infra/observability/metrics-server';
import {
  closeBullWorkers,
  WORKER_SHUTDOWN_TIMEOUT_MS,
  withTimeout,
} from './infra/observability/shutdown';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  const logger = app.get(Logger);
  app.useLogger(logger);
  const config = app.get(ConfigService);
  const metricsServer =
    config.get<boolean>('observability.metricsEnabled') === false
      ? undefined
      : startMetricsServer({
          port: Number(process.env.WORKER_METRICS_PORT ?? DEFAULT_WORKER_METRICS_PORT),
          token: config.get<string>('observability.metricsToken'),
        });
  logger.log(`Worker started with concurrency ${config.get<number>('worker.concurrency')}`);

  // Signals are handled here rather than through enableShutdownHooks so BullMQ workers finish
  // their active jobs before Prisma and Redis disconnect, and a hung job cannot block exit forever.
  const shutdownLogger = new NestLogger('WorkerShutdown');
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.log(`Received ${signal}, shutting down worker`);
    const sequence = async () => {
      metricsServer?.close();
      await closeBullWorkers(app, shutdownLogger);
      await app.close();
    };
    if ((await withTimeout(sequence(), WORKER_SHUTDOWN_TIMEOUT_MS)) === 'timeout') {
      logger.warn(`Worker shutdown exceeded ${WORKER_SHUTDOWN_TIMEOUT_MS}ms, exiting anyway`);
    }
    await shutdownTracing();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void bootstrap();
