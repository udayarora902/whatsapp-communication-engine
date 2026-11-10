import { createServer, Server } from 'node:http';
import { isMetricsRequestAuthorized } from './metrics-auth';
import { ensureDefaultMetrics, metricsRegistry, renderMetrics } from './metrics.registry';

export const DEFAULT_WORKER_METRICS_PORT = 9464;

// The worker has no Nest HTTP server, so it exposes the registry on a tiny node http listener.
export function startMetricsServer(options: { port: number; token?: string }): Server {
  ensureDefaultMetrics();
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method !== 'GET' || (path !== '/metrics' && path !== '/health/live')) {
      res.statusCode = 404;
      res.end();
      return;
    }
    if (path === '/health/live') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', uptime: process.uptime() }));
      return;
    }
    if (!isMetricsRequestAuthorized(req.headers.authorization, options.token)) {
      res.statusCode = 401;
      res.end();
      return;
    }
    renderMetrics()
      .then((body) => {
        res.setHeader('content-type', metricsRegistry.contentType);
        res.end(body);
      })
      .catch(() => {
        res.statusCode = 500;
        res.end();
      });
  });
  server.listen(options.port);
  return server;
}
