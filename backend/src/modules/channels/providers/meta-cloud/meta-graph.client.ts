import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { request as undiciRequest } from 'undici';
import { CircuitBreaker, CircuitOpenError } from '../../../../infra/http/circuit-breaker';
import { HttpClientService, HttpResponse } from '../../../../infra/http/http-client.service';
import { metaErrorFromResponse, ProviderError } from '../provider.errors';

export interface GraphRequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | undefined>;
  retries?: number;
  timeoutMs?: number;
  // Extra request headers, used for multipart uploads that set their own content type.
  headers?: Record<string, string>;
}

export const GRAPH_HOST = 'https://graph.facebook.com';

// Thin wrapper over the Graph API. It owns the base URL, bearer auth, the circuit breaker and error
// translation so the provider stays focused on WhatsApp semantics. Tokens are passed per call and
// never logged; only the path is logged, never the query string, because the OAuth code exchange
// carries the app secret there.
@Injectable()
export class MetaGraphClient {
  private readonly logger = new Logger(MetaGraphClient.name);
  readonly version: string;
  private readonly baseUrl: string;
  // Only outages (network errors, 5xx, 429) count towards opening the circuit. A tenant with a bad
  // token gets 4xx responses and must not block every other tenant.
  private readonly breaker = new CircuitBreaker('meta-graph', {
    failureThreshold: 10,
    resetTimeoutMs: 30000,
    halfOpenMaxCalls: 2,
  });

  constructor(
    private readonly http: HttpClientService,
    config: ConfigService,
  ) {
    this.version = config.get<string>('meta.graphApiVersion') ?? 'v21.0';
    this.baseUrl = `${GRAPH_HOST}/${this.version}`;
  }

  // Pass null as the token for endpoints authenticated through query parameters (OAuth exchange).
  async call<T = Record<string, unknown>>(
    path: string,
    accessToken: string | null,
    options: GraphRequestOptions = {},
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}/${path.replace(/^\//, '')}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(key, value);
      }
    }
    const headers: Record<string, string> = {
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...(options.headers ?? {}),
    };
    const response = await this.guarded(() =>
      this.http.requestJson<T>(url.toString(), {
        method: options.method ?? 'GET',
        headers,
        body: options.body,
        retries: options.retries ?? 2,
        timeoutMs: options.timeoutMs ?? 15000,
      }),
    );
    if (response.status >= 400) {
      const error = metaErrorFromResponse(response.status, response.body);
      this.logger.warn(
        {
          path: url.pathname,
          status: response.status,
          code: error.code,
          providerCode: error.providerCode,
        },
        'Graph API request failed',
      );
      throw error;
    }
    return response.body;
  }

  // Media bodies are binary, which HttpClientService cannot return without corrupting them, so
  // this single download path talks to undici directly with the same timeout discipline.
  async downloadBinary(
    url: string,
    accessToken: string,
    maxBytes?: number,
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const res = await undiciRequest(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${accessToken}` },
      headersTimeout: 20000,
      bodyTimeout: 60000,
      maxRedirections: 2,
    });
    if (res.statusCode >= 400) {
      const text = await res.body.text();
      throw metaErrorFromResponse(res.statusCode, safeJson(text));
    }
    const declared = Number(res.headers['content-length'] ?? 0);
    if (maxBytes && declared > maxBytes) {
      res.body.destroy();
      throw mediaTooLarge(declared, maxBytes);
    }
    const buffer = Buffer.from(await res.body.arrayBuffer());
    if (maxBytes && buffer.length > maxBytes) {
      throw mediaTooLarge(buffer.length, maxBytes);
    }
    const mimeType = String(res.headers['content-type'] ?? 'application/octet-stream').split(
      ';',
    )[0];
    if (buffer.length === 0) {
      throw new ProviderError('Media download returned an empty body', {
        code: 'MEDIA_DOWNLOAD_FAILED',
        kind: 'TERMINAL',
      });
    }
    return { buffer, mimeType };
  }

  private async guarded<T>(fn: () => Promise<HttpResponse<T>>): Promise<HttpResponse<T>> {
    let passthrough: HttpResponse<T> | undefined;
    try {
      return await this.breaker.execute(async () => {
        const response = await fn();
        if (response.status === 429 || response.status >= 500) {
          passthrough = response;
          throw new ProviderError('Graph API unavailable', {
            code: 'PROVIDER_UNAVAILABLE',
            kind: 'RETRYABLE',
          });
        }
        return response;
      });
    } catch (error) {
      if (passthrough) {
        // The outage was counted by the breaker; the caller still gets the mapped Meta error.
        return passthrough;
      }
      if (error instanceof CircuitOpenError) {
        throw new ProviderError('Meta Graph API circuit is open, retry later', {
          code: 'PROVIDER_UNAVAILABLE',
          kind: 'RETRYABLE',
          retryAfterMs: 30000,
        });
      }
      if (error instanceof ProviderError) {
        throw error;
      }
      throw new ProviderError('Meta Graph API is unreachable', {
        code: 'PROVIDER_UNAVAILABLE',
        kind: 'RETRYABLE',
        details: { reason: (error as Error).message },
      });
    }
  }
}

function mediaTooLarge(size: number, maxBytes: number): ProviderError {
  return new ProviderError('Media exceeds the size limit', {
    code: 'MEDIA_TOO_LARGE',
    kind: 'TERMINAL',
    details: { size, maxBytes },
  });
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { error: { message: text.slice(0, 200) } };
  }
}
