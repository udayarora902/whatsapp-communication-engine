import { Server } from 'node:http';
import { INestApplicationContext, Logger } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { WorkerHost } from '@nestjs/bullmq';

export const API_DRAIN_TIMEOUT_MS = 25000;
export const WORKER_SHUTDOWN_TIMEOUT_MS = 30000;

// Readiness reads this flag so load balancers stop routing new traffic while the process drains.
export const shutdownState = { draining: false };

export interface InFlightTracker {
  count(): number;
}

export function trackInFlightRequests(server: Server): InFlightTracker {
  let inFlight = 0;
  server.on('request', (_req, res) => {
    inFlight += 1;
    res.once('close', () => {
      inFlight -= 1;
    });
  });
  return { count: () => inFlight };
}

// Stops accepting connections, waits for in flight requests up to the deadline, then forces the
// remaining sockets closed so a stuck client cannot block the rollout.
export async function drainHttpServer(
  server: Server,
  tracker: InFlightTracker,
  timeoutMs = API_DRAIN_TIMEOUT_MS,
): Promise<{ timedOut: boolean; remaining: number }> {
  shutdownState.draining = true;
  server.close();
  server.closeIdleConnections();
  const deadline = Date.now() + timeoutMs;
  while (tracker.count() > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    server.closeIdleConnections();
  }
  const remaining = tracker.count();
  server.closeAllConnections();
  return { timedOut: remaining > 0, remaining };
}

// Nest calls onModuleDestroy (Prisma and Redis disconnect) before BullMQ closes its workers, so
// the worker entrypoint closes them first and lets active jobs finish against live connections.
export async function closeBullWorkers(
  app: INestApplicationContext,
  logger: Logger,
): Promise<void> {
  let discovery: DiscoveryService;
  try {
    discovery = app.get(DiscoveryService, { strict: false });
  } catch {
    logger.warn('DiscoveryService unavailable; BullMQ workers close during app shutdown');
    return;
  }
  const hosts = discovery
    .getProviders()
    .map((wrapper) => wrapper.instance as unknown)
    .filter((instance): instance is WorkerHost => instance instanceof WorkerHost);
  await Promise.all(
    hosts.map(async (host) => {
      try {
        await host.worker.close();
      } catch (error) {
        logger.warn(`Failed to close BullMQ worker: ${(error as Error).message}`);
      }
    }),
  );
  logger.log(`Closed ${hosts.length} BullMQ workers`);
}

export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
    timer.unref();
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
