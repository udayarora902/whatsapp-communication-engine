import { Injectable, Logger } from '@nestjs/common';
import { request } from 'undici';
import { recordHttpClientRequest } from '../observability/metrics.registry';
import { assertPublicUrl } from './ssrf-guard';

export interface HttpRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  retries?: number;
  retryOnStatuses?: number[];
  enforcePublicTarget?: boolean;
  allowHttp?: boolean;
}

export interface HttpResponse<T = unknown> {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: T;
  rawBody: string;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly responseBody: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const DEFAULT_RETRY_STATUSES = [408, 425, 429, 500, 502, 503, 504];

@Injectable()
export class HttpClientService {
  private readonly logger = new Logger(HttpClientService.name);

  async requestJson<T = unknown>(
    url: string,
    options: HttpRequestOptions = {},
  ): Promise<HttpResponse<T>> {
    const retries = options.retries ?? 2;
    const retryStatuses = options.retryOnStatuses ?? DEFAULT_RETRY_STATUSES;
    if (options.enforcePublicTarget) {
      await assertPublicUrl(url, options.allowHttp);
    }
    let attempt = 0;
    let lastError: unknown;
    while (attempt <= retries) {
      try {
        const response = await this.performRequest<T>(url, options);
        if (retryStatuses.includes(response.status) && attempt < retries) {
          await this.backoff(attempt, response.headers['retry-after']);
          attempt += 1;
          continue;
        }
        return response;
      } catch (error) {
        lastError = error;
        if (attempt >= retries) {
          break;
        }
        await this.backoff(attempt);
        attempt += 1;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('HTTP request failed');
  }

  private async performRequest<T>(
    url: string,
    options: HttpRequestOptions,
  ): Promise<HttpResponse<T>> {
    const startedAt = Date.now();
    let status: number | undefined;
    try {
      const response = await this.sendOnce<T>(url, options);
      status = response.status;
      return response;
    } finally {
      recordHttpClientRequest({
        method: options.method ?? 'GET',
        url,
        tenantTarget: options.enforcePublicTarget === true,
        status,
        durationMs: Date.now() - startedAt,
      });
    }
  }

  private async sendOnce<T>(url: string, options: HttpRequestOptions): Promise<HttpResponse<T>> {
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    let body: string | undefined;
    if (options.body !== undefined) {
      body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
      headers['content-type'] = headers['content-type'] ?? 'application/json';
    }
    const res = await request(url, {
      method: options.method ?? 'GET',
      headers,
      body,
      headersTimeout: options.timeoutMs ?? 10000,
      bodyTimeout: options.timeoutMs ?? 10000,
    });
    const rawBody = await res.body.text();
    let parsed: unknown = rawBody;
    const contentType = String(res.headers['content-type'] ?? '');
    if (contentType.includes('json') && rawBody.length > 0) {
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        parsed = rawBody;
      }
    }
    return {
      status: res.statusCode,
      headers: res.headers as Record<string, string | string[] | undefined>,
      body: parsed as T,
      rawBody,
    };
  }

  private async backoff(attempt: number, retryAfter?: string | string[]): Promise<void> {
    let delay = Math.min(200 * 2 ** attempt, 5000) + Math.floor(Math.random() * 100);
    const header = Array.isArray(retryAfter) ? retryAfter[0] : retryAfter;
    if (header && /^\d+$/.test(header)) {
      delay = Math.min(Number(header) * 1000, 30000);
    }
    this.logger.debug(`Retrying HTTP request after ${delay}ms (attempt ${attempt + 1})`);
    await new Promise((r) => setTimeout(r, delay));
  }
}
