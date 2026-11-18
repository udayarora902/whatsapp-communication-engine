import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { HttpClientService, HttpRequestOptions } from '../../../../infra/http/http-client.service';
import {
  IntegrationActionRejectedError,
  IntegrationCredentialsInvalidError,
  IntegrationRetryableError,
  providerStatusError,
} from '../../integrations.errors';
import { asRecord, asString, ConnectorCredentials } from '../connector.interface';
import { assertShopDomain, SHOPIFY_API_VERSION } from './shopify.connector';

export const SHOPIFY_CANCEL_REASONS = ['customer', 'inventory', 'fraud', 'declined', 'other'];

export interface DiscountCodeInput {
  title: string;
  percentage?: number;
  fixedAmount?: number;
  usageLimit?: number;
  expiresInHours: number;
  prefix?: string;
}

export interface CreatedDiscountCode {
  id: string | null;
  code: string;
  endsAt: string;
}

const TAGS_ADD = `mutation tagsAdd($id: ID!, $tags: [String!]!) {
  tagsAdd(id: $id, tags: $tags) { node { id } userErrors { field message } }
}`;

const DISCOUNT_CREATE = `mutation discountCodeBasicCreate($basicCodeDiscount: DiscountCodeBasicInput!) {
  discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) {
    codeDiscountNode { id }
    userErrors { field message }
  }
}`;

export function orderGid(orderId: string): string {
  return orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`;
}

// Short, unguessable, uppercase codes. The prefix keeps them recognisable in the Shopify admin.
export function generateDiscountCode(prefix = ''): string {
  const clean = prefix
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 20);
  return `${clean}${randomBytes(4).toString('hex').toUpperCase()}`;
}

export function discountInput(input: DiscountCodeInput, code: string, now = new Date()) {
  const endsAt = new Date(now.getTime() + input.expiresInHours * 3600 * 1000);
  const value =
    input.percentage !== undefined
      ? { percentage: Math.round(input.percentage * 100) / 10000 }
      : { discountAmount: { amount: input.fixedAmount ?? 0, appliesOnEachItem: false } };
  return {
    title: input.title,
    code,
    startsAt: now.toISOString(),
    endsAt: endsAt.toISOString(),
    usageLimit: input.usageLimit ?? 1,
    appliesOncePerCustomer: true,
    customerSelection: { all: true },
    customerGets: { value, items: { all: true } },
  };
}

// Admin API calls used by commerce flows. Every method takes the decrypted credential bundle and
// never logs it. REST is used where the endpoint is simple, GraphQL where it is atomic (tags) or
// the only option without price rule bookkeeping (discount codes).
@Injectable()
export class ShopifyAdminApi {
  constructor(private readonly http: HttpClientService) {}

  async getOrder(
    credentials: ConnectorCredentials,
    orderId: string,
  ): Promise<Record<string, unknown> | null> {
    const response = await this.call(credentials, 'get order', `orders/${orderId}.json`, {}, [404]);
    return response.status === 404 ? null : asRecord(asRecord(response.body).order);
  }

  async addOrderTags(credentials: ConnectorCredentials, orderId: string, tags: string[]) {
    const data = await this.graphql(credentials, 'add order tags', TAGS_ADD, {
      id: orderGid(orderId),
      tags,
    });
    this.assertNoUserErrors('add order tags', asRecord(data.tagsAdd));
    return { orderId, tags };
  }

  // Shopify answers 422 for an order that is already cancelled, which counts as success because
  // the flow only needs the order to end up cancelled.
  async cancelOrder(credentials: ConnectorCredentials, orderId: string, reason: string) {
    const response = await this.call(
      credentials,
      'cancel order',
      `orders/${orderId}/cancel.json`,
      { method: 'POST', body: { reason, email: false } },
      [422],
    );
    return { orderId, alreadyCancelled: response.status === 422 };
  }

  // Appends to the existing note so the flow never wipes notes written by the merchant.
  async markOrderNote(credentials: ConnectorCredentials, orderId: string, note: string) {
    const order = await this.getOrder(credentials, orderId);
    if (!order) {
      throw new IntegrationActionRejectedError('Shopify order was not found', { orderId });
    }
    const existing = asString(order.note);
    // A retried step finds its note already present and leaves the order untouched.
    if (existing?.includes(note)) {
      return { orderId, note: existing };
    }
    const merged = existing ? `${existing}\n${note}` : note;
    await this.call(credentials, 'update order note', `orders/${orderId}.json`, {
      method: 'PUT',
      body: { order: { id: Number(orderId) || orderId, note: merged.slice(0, 5000) } },
    });
    return { orderId, note: merged };
  }

  async createDiscountCode(
    credentials: ConnectorCredentials,
    input: DiscountCodeInput,
  ): Promise<CreatedDiscountCode> {
    const code = generateDiscountCode(input.prefix);
    const basicCodeDiscount = discountInput(input, code);
    // Only throttling is retried: a 5xx after Shopify created the code would otherwise mint a
    // second code for the same customer.
    const data = await this.graphql(
      credentials,
      'create discount code',
      DISCOUNT_CREATE,
      { basicCodeDiscount },
      [429],
    );
    const result = asRecord(data.discountCodeBasicCreate);
    this.assertNoUserErrors('create discount code', result);
    return {
      id: asString(asRecord(result.codeDiscountNode).id) ?? null,
      code,
      endsAt: basicCodeDiscount.endsAt,
    };
  }

  private async graphql(
    credentials: ConnectorCredentials,
    action: string,
    query: string,
    variables: Record<string, unknown>,
    retryOnStatuses?: number[],
  ): Promise<Record<string, unknown>> {
    const response = await this.call(credentials, action, 'graphql.json', {
      method: 'POST',
      body: { query, variables },
      retryOnStatuses,
    });
    const body = asRecord(response.body);
    const errors = Array.isArray(body.errors) ? body.errors.map(asRecord) : [];
    if (errors.length > 0) {
      const throttled = errors.some((e) => asRecord(e.extensions).code === 'THROTTLED');
      if (throttled) {
        throw new IntegrationRetryableError(`Shopify throttled ${action}`);
      }
      throw new IntegrationActionRejectedError(`Shopify rejected ${action}`, {
        errors: errors.map((e) => asString(e.message)).slice(0, 5),
      });
    }
    return asRecord(body.data);
  }

  private assertNoUserErrors(action: string, result: Record<string, unknown>): void {
    const userErrors = Array.isArray(result.userErrors) ? result.userErrors.map(asRecord) : [];
    if (userErrors.length > 0) {
      throw new IntegrationActionRejectedError(`Shopify rejected ${action}`, {
        errors: userErrors.map((e) => asString(e.message)).slice(0, 5),
      });
    }
  }

  private async call(
    credentials: ConnectorCredentials,
    action: string,
    path: string,
    options: HttpRequestOptions,
    acceptedStatuses: number[] = [],
  ) {
    const shop = assertShopDomain(credentials.shop);
    if (!credentials.accessToken) {
      throw new IntegrationCredentialsInvalidError('Shopify integration has no access token');
    }
    let response;
    try {
      response = await this.http.requestJson(
        `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/${path}`,
        {
          retries: 2,
          timeoutMs: 15000,
          ...options,
          headers: { 'X-Shopify-Access-Token': credentials.accessToken },
        },
      );
    } catch (error) {
      throw new IntegrationRetryableError(`Shopify ${action} failed: ${(error as Error).message}`);
    }
    if (response.status >= 300 && !acceptedStatuses.includes(response.status)) {
      throw providerStatusError('Shopify', action, response.status);
    }
    return response;
  }
}
