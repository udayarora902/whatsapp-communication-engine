import { getQueueToken } from '@nestjs/bullmq';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { API_PREFIX_EXCLUDES } from '../src/infra/observability/global-prefix';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { RedisService } from '../src/infra/redis/redis.service';
import { HttpClientService, HttpRequestOptions } from '../src/infra/http/http-client.service';
import { EncryptionService } from '../src/infra/crypto/encryption.service';
import { QUEUES } from '../src/infra/queue/queue-names';
import { CatalogWorkerModule } from '../src/modules/catalog/catalog-worker.module';
import { CatalogJobData } from '../src/modules/catalog/catalog-jobs.service';
import { MetaCatalogSyncService } from '../src/modules/catalog/meta-catalog-sync.service';
import { CatalogSyncProcessor } from '../src/modules/catalog/processors/catalog-sync.processor';
import { ShopifyProductsClient } from '../src/modules/catalog/shopify/shopify-products.client';
import { ShopifyProductNode } from '../src/modules/catalog/shopify/shopify-product.types';
import { ChannelCredentialsService } from '../src/modules/channels/channel-credentials.service';
import { TestApp } from './utils/test-app';

export const SHOP = 'catalog-shop.myshopify.com';
export const META_CATALOG_ID = '1234567890';
export const PHONE_NUMBER_ID = '555000111';

export function shopifyProduct(id: number, variants: Array<[string | null, string]>, extra = {}) {
  return {
    id: `gid://shopify/Product/${id}`,
    title: `Product ${id}`,
    descriptionHtml: `<p>About <b>${id}</b></p>`,
    handle: `product-${id}`,
    status: 'ACTIVE',
    vendor: 'Acme',
    onlineStoreUrl: null,
    featuredImage: { url: `https://cdn.shopify.com/${id}.jpg` },
    variants: {
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: variants.map(([sku, price], i) => ({
        id: `gid://shopify/ProductVariant/${id}${i}`,
        title: `V${i}`,
        sku,
        price,
        compareAtPrice: null,
        inventoryQuantity: 3,
        availableForSale: true,
      })),
    },
    ...extra,
  } as ShopifyProductNode;
}

interface Recorded {
  url: string;
  options: HttpRequestOptions;
}

// Serves Shopify GraphQL pages (two products per page) and Meta Graph catalog endpoints.
export class FakeHttp {
  products: ShopifyProductNode[] = [];
  metaItemErrors: Array<{ id: string; message: string }> = [];
  calls: Recorded[] = [];

  async requestJson(url: string, options: HttpRequestOptions = {}) {
    this.calls.push({ url, options });
    const ok = (body: unknown, status = 200) => ({ status, headers: {}, body, rawBody: '' });
    if (url.startsWith(`https://${SHOP}/admin/api/`)) {
      return ok(
        this.graphql(options.body as { query: string; variables: Record<string, unknown> }),
      );
    }
    if (url.startsWith('https://graph.facebook.com/')) {
      const path = new URL(url).pathname.split('/').slice(2).join('/');
      if (path === META_CATALOG_ID && url.includes('fields=id,name')) {
        return ok({ id: META_CATALOG_ID, name: 'Acme catalog' });
      }
      if (path === `${META_CATALOG_ID}/items_batch`) {
        return ok({ handles: [`handle-${this.calls.length}`] });
      }
      if (path === `${META_CATALOG_ID}/check_batch_request_status`) {
        const errors = this.metaItemErrors.map((e, line) => ({ line, ...e }));
        return ok({ data: [{ status: 'finished', errors_total_count: errors.length, errors }] });
      }
      if (path === `${PHONE_NUMBER_ID}/whatsapp_commerce_settings`) {
        return ok({ success: true });
      }
      return ok({ error: { code: 100, message: 'Unsupported get request' } }, 400);
    }
    return ok({}, 404);
  }

  metaCalls(suffix: string): Recorded[] {
    return this.calls.filter((c) => c.url.includes('graph.facebook.com') && c.url.includes(suffix));
  }

  private graphql(body: { query: string; variables: Record<string, unknown> }) {
    const cost = {
      requestedQueryCost: 500,
      throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 1500, restoreRate: 100 },
    };
    if (body.query.includes('CatalogProducts')) {
      const start = body.variables.after ? Number(body.variables.after) : 0;
      const nodes = this.products.slice(start, start + 2);
      const next = start + 2 < this.products.length;
      return {
        data: {
          products: {
            nodes,
            pageInfo: { hasNextPage: next, endCursor: next ? String(start + 2) : null },
          },
        },
        extensions: { cost },
      };
    }
    const product = this.products.find((p) => p.id === body.variables.id) ?? null;
    return { data: { product }, extensions: { cost } };
  }
}

export class CatalogHarness {
  readonly t = new TestApp();
  readonly http = new FakeHttp();
  queue!: Queue<CatalogJobData>;
  processor!: CatalogSyncProcessor;

  async init(): Promise<void> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, CatalogWorkerModule],
    })
      .overrideProvider(HttpClientService)
      .useValue(this.http)
      .compile();
    this.t.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    this.t.app.setGlobalPrefix('api', { exclude: API_PREFIX_EXCLUDES });
    this.t.app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    this.t.app.useGlobalFilters(new HttpExceptionFilter());
    await this.t.app.init();
    this.t.prisma = this.t.app.get(PrismaService);
    this.t.redis = this.t.app.get(RedisService);
    this.processor = this.t.app.get(CatalogSyncProcessor);
    // Jobs are driven explicitly, so the background BullMQ worker is stopped.
    await this.processor.worker.close();
    this.queue = this.t.app.get(getQueueToken(QUEUES.CATALOG_SYNC));
    this.t.app.get(ShopifyProductsClient).sleep = async () => undefined;
    this.t.app.get(MetaCatalogSyncService).sleep = async () => undefined;
    await this.t.resetDatabase();
  }

  async runJob(jobId: string): Promise<unknown> {
    const job = await this.queue.getJob(jobId);
    if (!job) {
      throw new Error(`Job ${jobId} was not queued`);
    }
    const result = await this.processor.process(job);
    // Removing the job lets a later request in the same minute queue a fresh one.
    await job.remove();
    return result;
  }

  async shopifyIntegration(organizationId: string, status: 'CONNECTED' | 'ERROR' = 'CONNECTED') {
    const encryption = this.t.app.get(EncryptionService);
    return this.t.prisma.integration.create({
      data: {
        organizationId,
        provider: 'SHOPIFY',
        name: 'Shop',
        authType: 'oauth',
        status,
        externalAccountId: status === 'CONNECTED' ? SHOP : `${status}-${SHOP}`,
        credentialsCiphertext: encryption.encryptJson({ shop: SHOP, accessToken: 'shpat_test' })
          .ciphertext,
      },
    });
  }

  async metaChannel(organizationId: string) {
    const channel = await this.t.prisma.channel.create({
      data: {
        organizationId,
        type: 'WHATSAPP',
        provider: 'META_CLOUD',
        name: 'Meta',
        status: 'CONNECTED',
        externalId: PHONE_NUMBER_ID,
      },
    });
    await this.t.app.get(ChannelCredentialsService).store(channel.id, 'access_token', 'EAAG-test');
    return channel;
  }
}
