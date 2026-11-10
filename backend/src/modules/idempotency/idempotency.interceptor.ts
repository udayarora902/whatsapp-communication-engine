import { CallHandler, ExecutionContext, HttpStatus, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { Observable, from, of, switchMap, tap } from 'rxjs';
import { DomainError } from '../../common/errors/domain.errors';
import { IdempotencyService } from './idempotency.service';

export const IDEMPOTENT_KEY = 'idempotent';
export const IDEMPOTENCY_HEADER = 'idempotency-key';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly idempotency: IdempotencyService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const scope = this.reflector.get<string | undefined>(IDEMPOTENT_KEY, context.getHandler());
    if (!scope) {
      return next.handle();
    }
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const key = request.headers[IDEMPOTENCY_HEADER];
    const organizationId = request.organizationId;
    if (typeof key !== 'string' || key.length === 0 || !organizationId) {
      return next.handle();
    }
    if (key.length > 128) {
      throw new DomainError('IDEMPOTENCY_KEY_INVALID', 'Idempotency key too long', HttpStatus.BAD_REQUEST);
    }
    return from(this.idempotency.begin(organizationId, scope, key, request.body)).pipe(
      switchMap((state) => {
        if (state.kind === 'replay') {
          response.status(state.status);
          response.setHeader('idempotent-replayed', 'true');
          return of(state.body);
        }
        if (state.kind === 'in_progress') {
          throw new DomainError('IDEMPOTENCY_IN_PROGRESS', 'A request with this key is still processing', HttpStatus.CONFLICT);
        }
        return next.handle().pipe(
          tap({
            next: (body) => void this.idempotency.complete(state.id, response.statusCode, body),
            error: () => void this.idempotency.abandon(state.id),
          }),
        );
      }),
    );
  }
}
