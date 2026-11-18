import { TestingModuleBuilder } from '@nestjs/testing';
import { HttpClientService, HttpRequestOptions } from '../../../infra/http/http-client.service';
import { LinksService } from '../../links/links.service';
import { MessagingService } from '../../messaging/messaging.service';

export interface RecordedHttpCall {
  url: string;
  method: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

// Recording fakes for outbound messaging, link tracking and every provider HTTP call (Shopify
// Admin, Razorpay) used by the commerce flow e2e suite. Not imported by production code.
export class CommerceFakes {
  readonly messages: Array<Record<string, unknown>> = [];
  readonly http: RecordedHttpCall[] = [];
  readonly shopifyOrders = new Map<string, Record<string, unknown>>();

  readonly fakes = {
    messaging: {
      enqueue: async (input: Record<string, unknown>) => {
        this.messages.push(input);
        return { id: `msg-${this.messages.length}` };
      },
    },
    links: {
      createTrackedLink: async (url: string) => ({
        id: 'l',
        code: 'c',
        shortUrl: `https://qr.test/l/${Buffer.from(url).toString('hex').slice(-8)}`,
      }),
      rewriteText: async (text: string) => text,
    },
    http: {
      requestJson: async (url: string, options: HttpRequestOptions = {}) =>
        this.respond(url, options),
    },
  };

  overrides = (builder: TestingModuleBuilder): TestingModuleBuilder =>
    builder
      .overrideProvider(MessagingService)
      .useValue(this.fakes.messaging)
      .overrideProvider(LinksService)
      .useValue(this.fakes.links)
      .overrideProvider(HttpClientService)
      .useValue(this.fakes.http);

  protected respond(url: string, options: HttpRequestOptions) {
    const method = options.method ?? 'GET';
    const body = (options.body ?? {}) as Record<string, unknown>;
    this.http.push({ url, method, body, headers: options.headers ?? {} });
    const ok = (payload: unknown) => ({ status: 200, headers: {}, body: payload, rawBody: '' });
    if (url.includes('api.razorpay.com/v1/payment_links') && method === 'POST') {
      return ok({
        id: `plink_${this.http.length}`,
        short_url: `https://rzp.io/i/e2e${this.http.length}`,
        status: 'created',
        amount: body.amount,
        currency: body.currency,
        reference_id: body.reference_id,
      });
    }
    if (url.endsWith('/graphql.json')) {
      const query = String(body.query);
      return ok({
        data: query.includes('discountCodeBasicCreate')
          ? { discountCodeBasicCreate: { codeDiscountNode: { id: 'gid://d/1' }, userErrors: [] } }
          : { tagsAdd: { node: { id: 'gid://o/1' }, userErrors: [] } },
      });
    }
    const order = /\/orders\/(\d+)\.json$/.exec(url);
    if (order && method === 'GET') {
      const stored = this.shopifyOrders.get(order[1]);
      return stored ? ok({ order: stored }) : { status: 404, headers: {}, body: {}, rawBody: '' };
    }
    return ok({});
  }
}
