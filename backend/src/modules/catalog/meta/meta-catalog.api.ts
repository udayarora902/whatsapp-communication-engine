import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProviderKind } from '@prisma/client';
import { NotFoundDomainError, ValidationDomainError } from '../../../common/errors/domain.errors';
import { HttpClientService, HttpResponse } from '../../../infra/http/http-client.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ChannelCredentialsService } from '../../channels/channel-credentials.service';
import { META_ACCESS_TOKEN_KIND } from '../../channels/providers/meta-cloud/meta-context';
import { CatalogSyncRetryableError, CatalogSyncTerminalError } from '../catalog.errors';
import { MetaBatchRequest, buildItemsBatchBody } from './meta-batch.builder';

const GRAPH_HOST = 'https://graph.facebook.com';

export interface MetaChannelAccess {
  channelId: string;
  phoneNumberId: string | null;
  token: string;
}

export interface MetaBatchItemError {
  id?: string;
  message: string;
}

export interface MetaBatchStatus {
  status: string;
  errors: MetaBatchItemError[];
  errorsTotal: number;
}

interface GraphErrorBody {
  error?: { code?: number; error_subcode?: number; type?: string };
}

// Catalog specific Graph calls. They go through HttpClientService directly because the shared
// MetaGraphClient belongs to the channels domain; this class only borrows its token storage.
// Tokens are sent as bearer headers and never logged.
@Injectable()
export class MetaCatalogApi {
  private readonly logger = new Logger(MetaCatalogApi.name);
  private readonly baseUrl: string;

  constructor(
    private readonly http: HttpClientService,
    private readonly prisma: PrismaService,
    private readonly channelCredentials: ChannelCredentialsService,
    config: ConfigService,
  ) {
    const version = config.get<string>('meta.graphApiVersion') ?? 'v21.0';
    this.baseUrl = `${GRAPH_HOST}/${version}`;
  }

  async channelAccess(organizationId: string, channelId: string): Promise<MetaChannelAccess> {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, organizationId, deletedAt: null },
      select: { id: true, provider: true, externalId: true },
    });
    if (!channel) {
      throw new NotFoundDomainError('Channel', channelId);
    }
    if (channel.provider !== ProviderKind.META_CLOUD) {
      throw new ValidationDomainError('Catalogs can only be linked to a Meta Cloud API channel');
    }
    const credentials = await this.channelCredentials.decryptAll(channel.id);
    const token = credentials[META_ACCESS_TOKEN_KIND];
    if (!token) {
      throw new ValidationDomainError('The channel has no Meta access token');
    }
    return { channelId: channel.id, phoneNumberId: channel.externalId, token };
  }

  async verifyCatalog(
    token: string,
    metaCatalogId: string,
  ): Promise<{ id: string; name?: string }> {
    const response = await this.call<{ id?: string; name?: string }>(
      'GET',
      `${encodeURIComponent(metaCatalogId)}?fields=id,name`,
      token,
    );
    if (response.status >= 400 || !response.body?.id) {
      throw new ValidationDomainError('The Meta catalog could not be verified with this channel', {
        status: response.status,
        metaCode: (response.body as GraphErrorBody | undefined)?.error?.code,
      });
    }
    return { id: String(response.body.id), name: response.body.name };
  }

  async itemsBatch(
    token: string,
    metaCatalogId: string,
    requests: MetaBatchRequest[],
  ): Promise<string[]> {
    const response = await this.call<{ handles?: string[] }>(
      'POST',
      `${encodeURIComponent(metaCatalogId)}/items_batch`,
      token,
      buildItemsBatchBody(requests),
    );
    this.assertOk(response, 'items_batch');
    return response.body?.handles ?? [];
  }

  async batchStatus(
    token: string,
    metaCatalogId: string,
    handle: string,
  ): Promise<MetaBatchStatus> {
    const response = await this.call<{
      data?: Array<{
        status?: string;
        errors_total_count?: number;
        errors?: Array<{ id?: string; retailer_id?: string; message?: string }>;
      }>;
    }>(
      'GET',
      `${encodeURIComponent(metaCatalogId)}/check_batch_request_status?handle=${encodeURIComponent(handle)}`,
      token,
    );
    this.assertOk(response, 'check_batch_request_status');
    const entry = response.body?.data?.[0];
    const errors = (entry?.errors ?? []).map((error) => ({
      id: error.retailer_id ?? error.id,
      message: (error.message ?? 'Unknown error').slice(0, 300),
    }));
    return {
      status: entry?.status ?? 'unknown',
      errors,
      errorsTotal: entry?.errors_total_count ?? errors.length,
    };
  }

  async commerceSettings(
    token: string,
    phoneNumberId: string,
    flags: { isCatalogVisible: boolean; isCartEnabled: boolean },
  ): Promise<void> {
    const response = await this.call(
      'POST',
      `${encodeURIComponent(phoneNumberId)}/whatsapp_commerce_settings?is_catalog_visible=${flags.isCatalogVisible}&is_cart_enabled=${flags.isCartEnabled}`,
      token,
    );
    this.assertOk(response, 'whatsapp_commerce_settings');
  }

  private call<T>(
    method: 'GET' | 'POST',
    path: string,
    token: string,
    body?: unknown,
  ): Promise<HttpResponse<T>> {
    return this.http.requestJson<T>(`${this.baseUrl}/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      body,
      retries: 2,
      timeoutMs: 30000,
    });
  }

  private assertOk(response: HttpResponse<unknown>, operation: string): void {
    if (response.status < 400) {
      return;
    }
    const metaCode = (response.body as GraphErrorBody | undefined)?.error?.code;
    this.logger.warn({ operation, status: response.status, metaCode }, 'Meta catalog call failed');
    const details = { operation, status: response.status, metaCode };
    // Meta uses code 4, 17, 32 and 613 for rate limits; those and 5xx are worth retrying.
    const rateLimited = metaCode !== undefined && [4, 17, 32, 613].includes(metaCode);
    if (response.status >= 500 || response.status === 429 || rateLimited) {
      throw new CatalogSyncRetryableError(`Meta ${operation} failed`, details);
    }
    throw new CatalogSyncTerminalError(`Meta ${operation} failed`, details);
  }
}
