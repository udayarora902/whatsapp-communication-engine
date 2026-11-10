import { CallHandler, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, Observable, of, timer, map } from 'rxjs';
import {
  isExemptRequest,
  RequestTimeoutDomainError,
  RequestTimeoutInterceptor,
} from './request-timeout.interceptor';
import { SKIP_TIMEOUT_KEY } from './skip-timeout.decorator';

function context(
  req: Record<string, unknown>,
  res: Record<string, unknown> = { headersSent: false },
  handler: () => void = () => undefined,
): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => class Fake {},
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
}

const slow = (ms: number): CallHandler => ({
  handle: (): Observable<unknown> => timer(ms).pipe(map(() => 'done')),
});

function build(timeoutMs: number): RequestTimeoutInterceptor {
  const config = { get: () => timeoutMs } as unknown as ConfigService;
  return new RequestTimeoutInterceptor(new Reflector(), config);
}

const getReq = { method: 'GET', path: '/api/v1/things', headers: {} };

describe('RequestTimeoutInterceptor', () => {
  it('passes fast handlers through', async () => {
    const result = await firstValueFrom(build(100).intercept(context(getReq), slow(5)));
    expect(result).toBe('done');
  });

  it('fails slow handlers with a 504 REQUEST_TIMEOUT error', async () => {
    const error = await firstValueFrom(build(20).intercept(context(getReq), slow(200))).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RequestTimeoutDomainError);
    expect((error as RequestTimeoutDomainError).getStatus()).toBe(504);
    expect((error as RequestTimeoutDomainError).code).toBe('REQUEST_TIMEOUT');
  });

  it('honours the SkipTimeout decorator', async () => {
    const handler = () => undefined;
    Reflect.defineMetadata(SKIP_TIMEOUT_KEY, true, handler);
    const result = await firstValueFrom(
      build(10).intercept(context(getReq, undefined, handler), slow(40)),
    );
    expect(result).toBe('done');
  });

  it('does nothing when the timeout is disabled', async () => {
    const result = await firstValueFrom(
      build(0).intercept(context(getReq), { handle: () => of('x') }),
    );
    expect(result).toBe('x');
  });
});

describe('isExemptRequest', () => {
  it('exempts multipart uploads, event streams and GET exports', () => {
    expect(
      isExemptRequest({
        method: 'POST',
        path: '/x',
        headers: { 'content-type': 'multipart/form-data; b=1' },
      }),
    ).toBe(true);
    expect(
      isExemptRequest({ method: 'GET', path: '/x', headers: { accept: 'text/event-stream' } }),
    ).toBe(true);
    expect(isExemptRequest({ method: 'GET', path: '/api/v1/contacts/export', headers: {} })).toBe(
      true,
    );
    expect(isExemptRequest({ method: 'POST', path: '/api/v1/contacts', headers: {} })).toBe(false);
  });
});
