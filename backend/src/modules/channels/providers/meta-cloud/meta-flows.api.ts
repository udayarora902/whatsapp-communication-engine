import { Injectable } from '@nestjs/common';
import { ProviderError } from '../provider.errors';
import { ProviderContext } from '../provider.interface';
import { metaToken, requireWabaId } from './meta-context';
import { MetaGraphClient } from './meta-graph.client';
import { buildMultipartBody } from './meta-multipart';

export interface MetaFlowValidationError {
  error: string;
  errorType?: string;
  message: string;
  lineStart?: number;
  lineEnd?: number;
  columnStart?: number;
  columnEnd?: number;
}

export interface MetaFlowStatus {
  id: string;
  name?: string;
  status: string;
  categories: string[];
  validationErrors: MetaFlowValidationError[];
  jsonVersion?: string;
}

export interface MetaFlowPreview {
  previewUrl: string | null;
  expiresAt: string | null;
}

interface RawValidationError {
  error?: string;
  error_type?: string;
  message?: string;
  line_start?: number;
  line_end?: number;
  column_start?: number;
  column_end?: number;
}

export const FLOW_STATUS_FIELDS = 'id,name,categories,status,validation_errors,json_version';

function mapValidationErrors(raw: unknown): MetaFlowValidationError[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return (raw as RawValidationError[]).map((e) => ({
    error: e.error ?? 'UNKNOWN',
    errorType: e.error_type,
    message: e.message ?? 'Flow JSON is invalid',
    lineStart: e.line_start,
    lineEnd: e.line_end,
    columnStart: e.column_start,
    columnEnd: e.column_end,
  }));
}

// Graph calls for WhatsApp Flows. The flow JSON is uploaded as a multipart asset named flow.json,
// which is the only upload format the assets endpoint accepts.
@Injectable()
export class MetaFlowsApi {
  constructor(private readonly graph: MetaGraphClient) {}

  async createFlow(
    ctx: ProviderContext,
    input: { name: string; categories: string[] },
  ): Promise<{ id: string }> {
    const response = await this.graph.call<{ id?: string }>(
      `${requireWabaId(ctx)}/flows`,
      metaToken(ctx),
      { method: 'POST', retries: 0, body: { name: input.name, categories: input.categories } },
    );
    if (!response.id) {
      throw new ProviderError('Meta did not return a flow id', {
        code: 'PROVIDER_UNKNOWN',
        kind: 'TERMINAL',
      });
    }
    return { id: String(response.id) };
  }

  async updateMetadata(
    ctx: ProviderContext,
    flowId: string,
    input: { name: string; categories: string[] },
  ): Promise<boolean> {
    const response = await this.graph.call<{ success?: boolean }>(flowId, metaToken(ctx), {
      method: 'POST',
      retries: 0,
      body: { name: input.name, categories: input.categories },
    });
    return response.success === true;
  }

  async uploadFlowJson(
    ctx: ProviderContext,
    flowId: string,
    flowJson: string,
  ): Promise<{ success: boolean; validationErrors: MetaFlowValidationError[] }> {
    const multipart = buildMultipartBody([
      { name: 'file', filename: 'flow.json', contentType: 'application/json', value: flowJson },
      { name: 'name', value: 'flow.json' },
      { name: 'asset_type', value: 'FLOW_JSON' },
    ]);
    const response = await this.graph.call<{ success?: boolean; validation_errors?: unknown }>(
      `${flowId}/assets`,
      metaToken(ctx),
      {
        method: 'POST',
        retries: 0,
        body: multipart.body,
        headers: { 'content-type': multipart.contentType },
      },
    );
    return {
      success: response.success === true,
      validationErrors: mapValidationErrors(response.validation_errors),
    };
  }

  async getFlow(ctx: ProviderContext, flowId: string): Promise<MetaFlowStatus> {
    const response = await this.graph.call<{
      id?: string;
      name?: string;
      status?: string;
      categories?: string[];
      validation_errors?: unknown;
      json_version?: string;
    }>(flowId, metaToken(ctx), { query: { fields: FLOW_STATUS_FIELDS } });
    return {
      id: String(response.id ?? flowId),
      name: response.name,
      status: response.status ?? 'DRAFT',
      categories: Array.isArray(response.categories) ? response.categories : [],
      validationErrors: mapValidationErrors(response.validation_errors),
      jsonVersion: response.json_version,
    };
  }

  async publish(ctx: ProviderContext, flowId: string): Promise<boolean> {
    return this.action(ctx, `${flowId}/publish`);
  }

  async deprecate(ctx: ProviderContext, flowId: string): Promise<boolean> {
    return this.action(ctx, `${flowId}/deprecate`);
  }

  async deleteFlow(ctx: ProviderContext, flowId: string): Promise<boolean> {
    const response = await this.graph.call<{ success?: boolean }>(flowId, metaToken(ctx), {
      method: 'DELETE',
      retries: 0,
    });
    return response.success === true;
  }

  async getPreview(ctx: ProviderContext, flowId: string): Promise<MetaFlowPreview> {
    const response = await this.graph.call<{
      preview?: { preview_url?: string; expires_at?: string };
    }>(flowId, metaToken(ctx), { query: { fields: 'preview.invalidate(false)' } });
    return {
      previewUrl: response.preview?.preview_url ?? null,
      expiresAt: response.preview?.expires_at ?? null,
    };
  }

  private async action(ctx: ProviderContext, path: string): Promise<boolean> {
    const response = await this.graph.call<{ success?: boolean }>(path, metaToken(ctx), {
      method: 'POST',
      retries: 0,
    });
    return response.success === true;
  }
}
