import { HttpStatus, Injectable } from '@nestjs/common';
import { FlowStatus, Prisma, WhatsAppFlow } from '@prisma/client';
import {
  DomainError,
  InvalidStateDomainError,
  NotFoundDomainError,
  ProviderDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ChannelCredentialsService } from '../channels/channel-credentials.service';
import {
  MetaFlowPreview,
  MetaFlowsApi,
  MetaFlowValidationError,
} from '../channels/providers/meta-cloud/meta-flows.api';
import { ProviderError } from '../channels/providers/provider.errors';
import { ProviderContext } from '../channels/providers/provider.interface';
import { metaFlowJson } from './core/flow-definition';

export interface FlowSyncResult {
  flow: WhatsAppFlow;
  metaStatus: string;
  validationErrors: MetaFlowValidationError[];
}

const STATUS_FROM_META: Record<string, FlowStatus> = {
  DRAFT: FlowStatus.DRAFT,
  PUBLISHED: FlowStatus.PUBLISHED,
  DEPRECATED: FlowStatus.DEPRECATED,
};

// Meta side of the flow lifecycle, through the Graph client. Provider failures become 502 errors
// that carry the stable provider code but never the token or raw response.
@Injectable()
export class WhatsAppFlowsMetaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: ChannelCredentialsService,
    private readonly api: MetaFlowsApi,
  ) {}

  // Creates the flow at Meta on first sync, uploads the stored JSON while the flow is a draft and
  // refreshes status and validation errors. The Meta id is saved before the upload so a failed
  // upload never creates a second remote flow on retry.
  async sync(organizationId: string, id: string): Promise<FlowSyncResult> {
    let flow = await this.load(organizationId, id);
    const ctx = await this.context(flow);
    return this.guard(async () => {
      if (!flow.metaFlowId) {
        const created = await this.api.createFlow(ctx, {
          name: flow.name,
          categories: flow.categories,
        });
        flow = await this.save(flow, { metaFlowId: created.id });
      } else if (flow.status === FlowStatus.DRAFT) {
        await this.api.updateMetadata(ctx, flow.metaFlowId, {
          name: flow.name,
          categories: flow.categories,
        });
      }
      const metaFlowId = flow.metaFlowId as string;
      let uploadErrors: MetaFlowValidationError[] = [];
      if (flow.status === FlowStatus.DRAFT) {
        uploadErrors = (
          await this.api.uploadFlowJson(ctx, metaFlowId, metaFlowJson(flow.definition))
        ).validationErrors;
      }
      const remote = await this.api.getFlow(ctx, metaFlowId);
      const validationErrors = remote.validationErrors.length
        ? remote.validationErrors
        : uploadErrors;
      const status = STATUS_FROM_META[remote.status] ?? flow.status;
      flow = await this.save(flow, {
        status,
        validationErrors: validationErrors.length
          ? (validationErrors as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        publishedAt: status === FlowStatus.PUBLISHED ? (flow.publishedAt ?? new Date()) : undefined,
      });
      return { flow, metaStatus: remote.status, validationErrors };
    });
  }

  async publish(organizationId: string, id: string): Promise<FlowSyncResult> {
    const current = await this.load(organizationId, id);
    if (current.status !== FlowStatus.DRAFT) {
      throw new InvalidStateDomainError(`Flow is ${current.status.toLowerCase()}`, {
        code: 'FLOW_NOT_DRAFT',
      });
    }
    const synced = await this.sync(organizationId, id);
    if (synced.validationErrors.length > 0) {
      throw new DomainError(
        'FLOW_VALIDATION_FAILED',
        'Meta reported validation errors for this flow',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { validationErrors: synced.validationErrors },
      );
    }
    const ctx = await this.context(synced.flow);
    return this.guard(async () => {
      await this.api.publish(ctx, synced.flow.metaFlowId as string);
      const flow = await this.save(synced.flow, {
        status: FlowStatus.PUBLISHED,
        publishedAt: new Date(),
      });
      return { flow, metaStatus: 'PUBLISHED', validationErrors: [] };
    });
  }

  async deprecate(organizationId: string, id: string): Promise<WhatsAppFlow> {
    const flow = await this.load(organizationId, id);
    if (flow.status !== FlowStatus.PUBLISHED || !flow.metaFlowId) {
      throw new InvalidStateDomainError('Only published flows can be deprecated', {
        code: 'FLOW_NOT_PUBLISHED',
      });
    }
    const ctx = await this.context(flow);
    return this.guard(async () => {
      await this.api.deprecate(ctx, flow.metaFlowId as string);
      return this.save(flow, { status: FlowStatus.DEPRECATED });
    });
  }

  async preview(organizationId: string, id: string): Promise<MetaFlowPreview & { flowId: string }> {
    const flow = await this.load(organizationId, id);
    if (!flow.metaFlowId) {
      throw new InvalidStateDomainError('Sync the flow to Meta before previewing it', {
        code: 'FLOW_NOT_SYNCED',
      });
    }
    const ctx = await this.context(flow);
    const preview = await this.guard(() => this.api.getPreview(ctx, flow.metaFlowId as string));
    return { flowId: flow.id, ...preview };
  }

  async deleteRemote(flow: WhatsAppFlow): Promise<void> {
    if (flow.metaFlowId) {
      const ctx = await this.context(flow);
      await this.guard(() => this.api.deleteFlow(ctx, flow.metaFlowId as string));
    }
  }

  private async load(organizationId: string, id: string): Promise<WhatsAppFlow> {
    const flow = await this.prisma.whatsAppFlow.findFirst({ where: { id, organizationId } });
    if (!flow) {
      throw new NotFoundDomainError('WhatsApp flow', id);
    }
    return flow;
  }

  private async context(flow: WhatsAppFlow): Promise<ProviderContext> {
    const channel = await this.prisma.channel.findFirst({
      where: { id: flow.channelId, organizationId: flow.organizationId, deletedAt: null },
      include: { whatsappAccount: true },
    });
    if (!channel) {
      throw new NotFoundDomainError('Channel', flow.channelId);
    }
    return this.credentials.buildContext(channel);
  }

  private async save(
    flow: WhatsAppFlow,
    data: Prisma.WhatsAppFlowUpdateManyMutationInput,
  ): Promise<WhatsAppFlow> {
    await this.prisma.whatsAppFlow.updateMany({
      where: { id: flow.id, organizationId: flow.organizationId },
      data,
    });
    return this.load(flow.organizationId, flow.id);
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ProviderError) {
        throw new ProviderDomainError('Meta rejected the flow request', {
          code: error.code,
          providerCode: error.providerCode,
          retryable: error.isRetryable,
          reason: error.message,
        });
      }
      throw error;
    }
  }
}
