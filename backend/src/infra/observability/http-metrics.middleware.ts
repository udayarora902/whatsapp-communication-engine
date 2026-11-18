import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { httpRequestHistogram } from './metrics.registry';

// Route templates (not raw urls) keep label cardinality bounded.
export function routeTemplate(req: Pick<Request, 'baseUrl' | 'route'>): string {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof path !== 'string') {
    return 'unmatched';
  }
  return `${req.baseUrl ?? ''}${path}` || '/';
}

// A middleware rather than an interceptor, because interceptors run after guards and would miss
// requests rejected by authentication, authorization or throttling. The route template is read
// on finish, when Express has resolved req.route.
@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const startedAt = process.hrtime.bigint();
    res.once('finish', () => {
      const route = routeTemplate(req);
      if (route.endsWith('/metrics')) {
        return;
      }
      const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      httpRequestHistogram().observe(
        { method: req.method, route, status: String(res.statusCode) },
        seconds,
      );
    });
    next();
  }
}
