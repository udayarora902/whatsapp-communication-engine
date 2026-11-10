import { HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.errors';
import { HttpError } from '../../../infra/http/http-client.service';
import { LockUnavailableError } from '../../../infra/redis/distributed-lock.service';
import { RetryableStepError, TerminalStepError } from './node-handler.interface';

export interface ClassifiedError {
  retryable: boolean;
  code: string;
  message: string;
}

const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function truncate(message: string): string {
  return message.length > 500 ? `${message.slice(0, 500)}...` : message;
}

// Decides whether a failed step should be retried by BullMQ or recorded as a terminal failure.
// Network and upstream 5xx errors are transient. Validation, 4xx, missing records and explicit
// terminal errors are not, because repeating them yields the same result.
export function classifyError(error: unknown): ClassifiedError {
  if (error instanceof TerminalStepError) {
    return { retryable: false, code: error.code, message: truncate(error.message) };
  }
  if (error instanceof RetryableStepError || error instanceof LockUnavailableError) {
    const code = error instanceof RetryableStepError ? error.code : 'LOCK_UNAVAILABLE';
    return { retryable: true, code, message: truncate(error.message) };
  }
  if (error instanceof HttpError) {
    const retryable = error.status >= 500 || error.status === 429 || error.status === 408;
    return { retryable, code: `HTTP_${error.status}`, message: truncate(error.message) };
  }
  if (error instanceof DomainError) {
    const status = error.getStatus();
    const retryable = status >= 500 && status !== HttpStatus.NOT_IMPLEMENTED;
    return { retryable, code: error.code, message: truncate(error.message) };
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // P2002 (unique) and P2025 (not found) will repeat; connection level codes (P1xxx) may recover.
    const retryable = error.code.startsWith('P1');
    return { retryable, code: `PRISMA_${error.code}`, message: truncate(error.message) };
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return { retryable: true, code: 'DATABASE_UNAVAILABLE', message: truncate(error.message) };
  }
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && NETWORK_CODES.has(code)) {
      return { retryable: true, code, message: truncate(error.message) };
    }
    if (error.name === 'SsrfBlockedError') {
      return { retryable: false, code: 'SSRF_BLOCKED', message: truncate(error.message) };
    }
    if (/not implemented/i.test(error.message)) {
      return { retryable: false, code: 'NOT_IMPLEMENTED', message: truncate(error.message) };
    }
    return { retryable: false, code: 'STEP_FAILED', message: truncate(error.message) };
  }
  return { retryable: false, code: 'STEP_FAILED', message: 'Unknown error' };
}
