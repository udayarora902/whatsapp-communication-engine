import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CircuitBreaker, CircuitOpenError } from '../../../../infra/http/circuit-breaker';
import { HttpClientService, HttpResponse } from '../../../../infra/http/http-client.service';
import { ProviderError } from '../provider.errors';

export interface EvolutionRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  // Instance token. Evolution accepts either the instance token or the global key per instance.
  apiKey?: string;
  retries?: number;
}

interface EvolutionErrorBody {
  status?: number;
  error?: string;
  response?: { message?: unknown };
  message?: unknown;
}

// Evolution API v2 REST wrapper. Configuration is read per call so the feature flag can be toggled
// without a restart, and every call fails fast with PROVIDER_DISABLED when the flag is off.
@Injectable()
export class EvolutionClient {
  private readonly logger = new Logger(EvolutionClient.name);
  private readonly breaker = new CircuitBreaker('evolution', {
    failureThreshold: 5,
    resetTimeoutMs: 30000,
  });

  constructor(
    private readonly http: HttpClientService,
    private readonly config: ConfigService,
  ) {}

  get enabled(): boolean {
    return this.config.get<boolean>('integrations.evolutionEnabled') === true;
  }

  globalApiKey(): string | undefined {
    return this.config.get<string>('integrations.evolutionApiKey');
  }

  webhookUrl(channelId: string): string {
    const appUrl = (this.config.get<string>('appUrl') ?? '').replace(/\/$/, '');
    const prefix = this.config.get<string>('apiPrefix') ?? 'api';
    return `${appUrl}/${prefix}/v1/webhooks/whatsapp/evolution/${channelId}`;
  }

  assertEnabled(): { baseUrl: string; apiKey: string } {
    if (!this.enabled) {
      throw new ProviderError('The Evolution provider is disabled on this platform', {
        code: 'PROVIDER_DISABLED',
        kind: 'TERMINAL',
      });
    }
    const baseUrl = this.config.get<string>('integrations.evolutionBaseUrl');
    const apiKey = this.globalApiKey();
    if (!baseUrl || !apiKey) {
      throw new ProviderError('Evolution API base url or api key is not configured', {
        code: 'PROVIDER_NOT_CONFIGURED',
        kind: 'TERMINAL',
      });
    }
    return { baseUrl: baseUrl.replace(/\/$/, ''), apiKey };
  }

  async request<T>(path: string, options: EvolutionRequestOptions = {}): Promise<T> {
    const { baseUrl, apiKey } = this.assertEnabled();
    const url = `${baseUrl}/${path.replace(/^\//, '')}`;
    let response: HttpResponse<T>;
    try {
      response = await this.breaker.execute(async () => {
        const res = await this.http.requestJson<T>(url, {
          method: options.method ?? 'GET',
          headers: { apikey: options.apiKey ?? apiKey },
          body: options.body,
          retries: options.retries ?? 2,
          timeoutMs: 20000,
        });
        if (res.status >= 500) {
          throw evolutionErrorFromResponse(res.status, res.body);
        }
        return res;
      });
    } catch (error) {
      if (error instanceof ProviderError) {
        throw error;
      }
      if (error instanceof CircuitOpenError) {
        throw new ProviderError('Evolution API circuit is open, retry later', {
          code: 'PROVIDER_UNAVAILABLE',
          kind: 'RETRYABLE',
          retryAfterMs: 30000,
        });
      }
      throw new ProviderError('Evolution API is unreachable', {
        code: 'PROVIDER_UNAVAILABLE',
        kind: 'RETRYABLE',
        details: { reason: (error as Error).message },
      });
    }
    if (response.status >= 400) {
      const failure = evolutionErrorFromResponse(response.status, response.body);
      this.logger.warn(
        { path, status: response.status, code: failure.code },
        'Evolution request failed',
      );
      throw failure;
    }
    return response.body;
  }
}

export function evolutionErrorFromResponse(status: number, body: unknown): ProviderError {
  const parsed = (body && typeof body === 'object' ? body : {}) as EvolutionErrorBody;
  const raw = parsed.response?.message ?? parsed.message ?? parsed.error;
  const message =
    (Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '') ||
    `Evolution API request failed with status ${status}`;
  const mapping: Record<number, { code: string; kind: 'RETRYABLE' | 'TERMINAL' }> = {
    400: { code: 'INVALID_PARAMETER', kind: 'TERMINAL' },
    401: { code: 'AUTH_EXCEPTION', kind: 'TERMINAL' },
    403: { code: 'PERMISSION_DENIED', kind: 'TERMINAL' },
    404: { code: 'INSTANCE_NOT_FOUND', kind: 'TERMINAL' },
    429: { code: 'API_RATE_LIMITED', kind: 'RETRYABLE' },
  };
  const mapped =
    mapping[status] ??
    (status >= 500
      ? { code: 'PROVIDER_UNAVAILABLE', kind: 'RETRYABLE' as const }
      : { code: 'PROVIDER_REJECTED', kind: 'TERMINAL' as const });
  return new ProviderError(message.slice(0, 300), {
    code: mapped.code,
    kind: mapped.kind,
    providerCode: status,
    httpStatus: status,
  });
}
