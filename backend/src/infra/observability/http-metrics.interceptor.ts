import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { httpRequestHistogram } from './metrics.registry';

// Route templates (not raw urls) keep label cardinality bounded.
export function routeTemplate(req: Pick<Request, 'baseUrl' | 'route'>): string {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof path !== 'string') {
    return 'unmatched';
  }
  return `${req.baseUrl ?? ''}${path}` || '/';
}

// Duration is recorded on the response finish event so the status reflects what the exception
// filter actually sent, including errors thrown by handlers and later interceptors.
@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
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
    return next.handle();
  }
}
