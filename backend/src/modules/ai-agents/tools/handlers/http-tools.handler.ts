import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { renderTemplate } from '../../../../common/utils/template-render';
import { EncryptionService } from '../../../../infra/crypto/encryption.service';
import { HttpClientService, HttpRequestOptions } from '../../../../infra/http/http-client.service';
import {
  ToolExecutionContext,
  ToolExecutionError,
  ToolHandler,
  configString,
  configStringArray,
} from '../tool-handler.interface';

const MAX_RESPONSE_CHARS = 4000;
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type HttpMethod = (typeof HTTP_METHODS)[number];

export interface HttpToolRequest {
  url: string;
  method: HttpMethod;
  headers: Record<string, string>;
  body?: string;
}

// Shared plumbing for tools that call tenant configured endpoints: templated urls and headers,
// secrets decrypted only for the duration of the call, and the SSRF guard on every request.
@Injectable()
export class HttpToolGateway {
  constructor(
    private readonly http: HttpClientService,
    private readonly encryption: EncryptionService,
    private readonly config: ConfigService,
  ) {}

  renderContext(
    input: Record<string, unknown>,
    config: Record<string, unknown>,
  ): Record<string, unknown> {
    const secrets = this.decryptSecrets(config);
    return { ...input, input, secrets };
  }

  buildFromTemplate(
    input: Record<string, unknown>,
    context: ToolExecutionContext,
  ): HttpToolRequest {
    const template = configString(context.config, 'urlTemplate');
    if (!template) {
      throw new ToolExecutionError(
        'TOOL_NOT_CONFIGURED',
        'This tool has no urlTemplate configured',
      );
    }
    const vars = this.renderContext(input, context.config);
    const url = renderTemplate(template, vars).trim();
    const method = this.parseMethod(configString(context.config, 'method') ?? 'GET');
    return { url, method, headers: this.renderHeaders(context.config, vars) };
  }

  renderHeaders(
    config: Record<string, unknown>,
    vars: Record<string, unknown>,
  ): Record<string, string> {
    const raw = config.headers;
    const headers: Record<string, string> = {};
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof value === 'string' && /^[a-z0-9-]+$/i.test(name)) {
          headers[name.toLowerCase()] = renderTemplate(value, vars);
        }
      }
    }
    return headers;
  }

  parseMethod(value: string): HttpMethod {
    const upper = value.toUpperCase();
    if (!(HTTP_METHODS as readonly string[]).includes(upper)) {
      throw new ToolExecutionError('INVALID_METHOD', `HTTP method ${value} is not allowed`);
    }
    return upper as HttpMethod;
  }

  async send(request: HttpToolRequest, context: ToolExecutionContext): Promise<unknown> {
    this.assertNotPlatformUrl(request.url);
    // The private target override exists for tests that run a local http server. It is ignored
    // outside the test environment so tenants cannot reach internal addresses.
    const testOverride =
      context.config.allowPrivateTargets === true && this.config.get<string>('env') === 'test';
    const options: HttpRequestOptions = {
      method: request.method,
      headers: request.headers,
      body: request.body,
      enforcePublicTarget: !testOverride,
      allowHttp: testOverride,
      timeoutMs: 8_000,
      retries: 0,
    };
    const response = await this.http.requestJson<unknown>(request.url, options);
    const body =
      typeof response.body === 'string'
        ? response.body.slice(0, MAX_RESPONSE_CHARS)
        : response.body;
    if (response.status >= 400) {
      throw new ToolExecutionError(
        'HTTP_ERROR',
        `Endpoint returned HTTP ${response.status}: ${String(response.rawBody).slice(0, 200)}`,
      );
    }
    return { status: response.status, body };
  }

  assertNotPlatformUrl(url: string): void {
    const appUrl = (this.config.get<string>('appUrl') ?? '').replace(/\/$/, '');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new ToolExecutionError('INVALID_URL', 'The resolved url is not valid');
    }
    if (appUrl.length > 0) {
      const platform = new URL(appUrl);
      if (parsed.host.toLowerCase() === platform.host.toLowerCase()) {
        throw new ToolExecutionError('URL_NOT_ALLOWED', 'Tools may not call the platform API');
      }
    }
  }

  private decryptSecrets(config: Record<string, unknown>): Record<string, string> {
    const ciphertext = configString(config, 'secretCiphertext');
    if (!ciphertext) {
      return {};
    }
    try {
      const parsed = this.encryption.decryptJson<Record<string, unknown>>(ciphertext);
      const secrets: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') {
          secrets[k] = v;
        }
      }
      return secrets;
    } catch {
      throw new ToolExecutionError('SECRETS_UNAVAILABLE', 'Tool secrets could not be decrypted');
    }
  }
}

// Subclasses declare their own constructors so Nest emits injection metadata for them.
abstract class TemplatedHttpTool implements ToolHandler {
  abstract readonly key: ToolHandler['key'];

  constructor(protected readonly gateway: HttpToolGateway) {}

  execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    const request = this.gateway.buildFromTemplate(input, context);
    return this.gateway.send(request, context);
  }
}

@Injectable()
export class FetchOrderHandler extends TemplatedHttpTool {
  readonly key = 'fetch_order' as const;

  constructor(gateway: HttpToolGateway) {
    super(gateway);
  }
}

@Injectable()
export class CheckInventoryHandler extends TemplatedHttpTool {
  readonly key = 'check_inventory' as const;

  constructor(gateway: HttpToolGateway) {
    super(gateway);
  }
}

@Injectable()
export class FetchShippingStatusHandler extends TemplatedHttpTool {
  readonly key = 'fetch_shipping_status' as const;

  constructor(gateway: HttpToolGateway) {
    super(gateway);
  }
}

@Injectable()
export class HttpRequestHandler implements ToolHandler {
  readonly key = 'http_request' as const;

  constructor(private readonly gateway: HttpToolGateway) {}

  async execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    const allowedBaseUrls = configStringArray(context.config, 'allowedBaseUrls').map((u) =>
      u.replace(/\/$/, ''),
    );
    if (allowedBaseUrls.length === 0) {
      throw new ToolExecutionError(
        'TOOL_NOT_CONFIGURED',
        'http_request has no allowedBaseUrls configured',
      );
    }
    const path = String(input.path);
    const url = /^https?:\/\//i.test(path)
      ? path
      : `${allowedBaseUrls[0]}/${path.replace(/^\//, '')}`;
    if (
      !allowedBaseUrls.some(
        (base) => url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`),
      )
    ) {
      throw new ToolExecutionError('URL_NOT_ALLOWED', 'The url is outside the allowed base urls');
    }
    const method = this.gateway.parseMethod(
      typeof input.method === 'string' ? input.method : 'GET',
    );
    const vars = this.gateway.renderContext(input, context.config);
    const body =
      method === 'GET' || method === 'DELETE'
        ? undefined
        : typeof input.body === 'string'
          ? input.body
          : undefined;
    return this.gateway.send(
      { url, method, headers: this.gateway.renderHeaders(context.config, vars), body },
      context,
    );
  }
}
