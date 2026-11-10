import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { catchError, EMPTY, Observable, throwError, timeout } from 'rxjs';
import { DomainError } from '../../common/errors/domain.errors';
import { SKIP_TIMEOUT_KEY } from './skip-timeout.decorator';

export class RequestTimeoutDomainError extends DomainError {
  constructor(timeoutMs: number) {
    super('REQUEST_TIMEOUT', 'The request took too long to complete', HttpStatus.GATEWAY_TIMEOUT, {
      timeoutMs,
    });
  }
}

// Streaming exports and multipart uploads are exempt even without the decorator, because a
// timeout after headers were sent cannot produce a clean 504.
export function isExemptRequest(req: Pick<Request, 'method' | 'path' | 'headers'>): boolean {
  const contentType = String(req.headers['content-type'] ?? '');
  const accept = String(req.headers.accept ?? '');
  if (contentType.startsWith('multipart/form-data')) {
    return true;
  }
  if (accept.includes('text/event-stream')) {
    return true;
  }
  return req.method === 'GET' && /\/export(\/|$)/.test(req.path ?? '');
}

@Injectable()
export class RequestTimeoutInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RequestTimeoutInterceptor.name);
  private readonly timeoutMs: number;

  constructor(
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    this.timeoutMs = config.get<number>('observability.requestTimeoutMs') ?? 30000;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http' || this.timeoutMs <= 0) {
      return next.handle();
    }
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_TIMEOUT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    if (skip || isExemptRequest(req)) {
      return next.handle();
    }
    const res = http.getResponse<Response>();
    const limit = this.timeoutMs;
    return next.handle().pipe(
      timeout({ first: limit, with: () => throwError(() => new RequestTimeoutDomainError(limit)) }),
      catchError((error: unknown) => {
        if (error instanceof RequestTimeoutDomainError) {
          this.logger.warn(
            { path: req.route?.path, method: req.method, limit },
            'Request timed out',
          );
          if (res.headersSent) {
            return EMPTY;
          }
        }
        return throwError(() => error);
      }),
    );
  }
}
