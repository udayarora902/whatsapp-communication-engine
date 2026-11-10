import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpClientService, HttpError } from '../../../../infra/http/http-client.service';
import { HTTP_BODY_CAP_BYTES, HttpRequestConfig } from '../../definition/workflow-definition.types';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  TerminalStepError,
} from '../node-handler.interface';
import { renderRecord, renderString, renderValue } from '../render';

const DEFAULT_TIMEOUT_MS = 10000;

@Injectable()
export class HttpRequestHandler implements NodeHandler {
  readonly type = 'http_request' as const;

  constructor(
    private readonly http: HttpClientService,
    private readonly config: ConfigService,
  ) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as HttpRequestConfig;
    const url = renderString(config.url, ctx.evaluation);
    if (!/^https?:\/\//i.test(url)) {
      throw new TerminalStepError(
        'Rendered url must start with http:// or https://',
        'INVALID_URL',
      );
    }
    const headers = renderRecord(
      config.headers as Record<string, unknown> | undefined,
      ctx.evaluation,
    );
    const stringHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      stringHeaders[key] = String(value);
    }
    const body = config.body === undefined ? undefined : renderValue(config.body, ctx.evaluation);
    // Private targets are only reachable in the test environment so the e2e suite can hit a local
    // server. Production tenants always go through the SSRF guard.
    const allowPrivate =
      config.allowPrivateTargets === true && this.config.get<string>('env') === 'test';
    const response = await this.http.requestJson(url, {
      method: config.method,
      headers: stringHeaders,
      body,
      timeoutMs: Math.min(config.timeoutMs ?? DEFAULT_TIMEOUT_MS, 30000),
      retries: 0,
      enforcePublicTarget: !allowPrivate,
      allowHttp: allowPrivate || url.startsWith('http://'),
    });
    const status = response.status;
    const responseBody = capBody(response.rawBody, response.body);
    if (status >= 500 || status === 429) {
      throw new HttpError(`Upstream responded with ${status}`, status, '');
    }
    if (status >= 400) {
      throw new HttpError(`Request failed with status ${status}`, status, '');
    }
    const saved = { status, body: responseBody };
    const output = { status, url: redactUrl(url), saveAs: config.saveAs ?? null };
    return { output, contextPatch: config.saveAs ? { [config.saveAs]: saved } : undefined };
  }
}

// Responses are capped so a chatty upstream cannot bloat the execution context column.
function capBody(raw: string, parsed: unknown): unknown {
  if (Buffer.byteLength(raw, 'utf8') <= HTTP_BODY_CAP_BYTES) {
    return parsed;
  }
  return {
    truncated: true,
    text: Buffer.from(raw, 'utf8').subarray(0, HTTP_BODY_CAP_BYTES).toString('utf8'),
  };
}

function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.search = parsed.search.length > 0 ? '?[redacted]' : '';
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return url;
  }
}
