import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { FlowStatus, Prisma, ProviderKind, WhatsAppFlow } from '@prisma/client';
import { paginate, Paginated } from '../../common/dto/pagination.dto';
import {
  DomainError,
  InvalidStateDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ChannelsService } from '../channels/channels.service';
import {
  CreateWhatsAppFlowDto,
  ListWhatsAppFlowsQueryDto,
  UpdateWhatsAppFlowDto,
} from './dto/whatsapp-flows.dto';
import { validateFlowDefinition } from './flow-json.validator';
import { WhatsAppFlowsMetaService } from './whatsapp-flows-meta.service';

// Local lifecycle of WhatsApp Flows. Rows start as DRAFT; Meta side effects (sync, publish,
// deprecate, preview) live in WhatsAppFlowsMetaService.
@Injectable()
export class WhatsAppFlowsService {
  private readonly logger = new Logger(WhatsAppFlowsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly meta: WhatsAppFlowsMetaService,
  ) {}

  async create(organizationId: string, dto: CreateWhatsAppFlowDto): Promise<WhatsAppFlow> {
    assertDefinition(dto.definition);
    const channel = await this.channels.get(organizationId, dto.channelId);
    if (channel.provider !== ProviderKind.META_CLOUD) {
      throw new DomainError(
        'FLOW_CHANNEL_UNSUPPORTED',
        'WhatsApp Flows require a Meta Cloud API channel',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { channelId: channel.id, provider: channel.provider },
      );
    }
    await this.assertNameFree(organizationId, dto.channelId, dto.name);
    return this.prisma.whatsAppFlow.create({
      data: {
        organizationId,
        channelId: dto.channelId,
        name: dto.name,
        categories: dto.categories,
        status: FlowStatus.DRAFT,
        definition: dto.definition as Prisma.InputJsonValue,
      },
    });
  }

  async list(
    organizationId: string,
    query: ListWhatsAppFlowsQueryDto,
  ): Promise<Paginated<WhatsAppFlow>> {
    const where: Prisma.WhatsAppFlowWhereInput = {
      organizationId,
      channelId: query.channelId,
      status: query.status,
    };
    const [items, total] = await Promise.all([
      this.prisma.whatsAppFlow.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.whatsAppFlow.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async get(organizationId: string, id: string): Promise<WhatsAppFlow> {
    const flow = await this.prisma.whatsAppFlow.findFirst({ where: { id, organizationId } });
    if (!flow) {
      throw new NotFoundDomainError('WhatsApp flow', id);
    }
    return flow;
  }

  // Meta only accepts JSON changes on draft flows. Synced drafts are re-uploaded on the next sync
  // or publish, which always uploads the stored definition first.
  async update(
    organizationId: string,
    id: string,
    dto: UpdateWhatsAppFlowDto,
  ): Promise<WhatsAppFlow> {
    const flow = await this.get(organizationId, id);
    if (flow.status !== FlowStatus.DRAFT) {
      throw new InvalidStateDomainError('Only draft flows can be edited', {
        code: 'FLOW_NOT_EDITABLE',
        status: flow.status,
      });
    }
    if (dto.definition) {
      assertDefinition(dto.definition);
    }
    if (dto.name && dto.name !== flow.name) {
      await this.assertNameFree(organizationId, flow.channelId, dto.name);
    }
    const updated = await this.prisma.whatsAppFlow.updateMany({
      where: { id, organizationId, status: FlowStatus.DRAFT },
      data: {
        name: dto.name,
        categories: dto.categories,
        definition: dto.definition as Prisma.InputJsonValue | undefined,
        validationErrors: dto.definition ? Prisma.DbNull : undefined,
      },
    });
    if (updated.count === 0) {
      throw new InvalidStateDomainError('The flow changed while it was being edited');
    }
    return this.get(organizationId, id);
  }

  // Published flows must be deprecated first. Drafts are also deleted at Meta (best effort);
  // deprecated flows cannot be deleted there and are only removed locally.
  async remove(organizationId: string, id: string): Promise<WhatsAppFlow> {
    const flow = await this.get(organizationId, id);
    if (flow.status === FlowStatus.PUBLISHED) {
      throw new InvalidStateDomainError('Deprecate a published flow before deleting it', {
        code: 'FLOW_PUBLISHED',
      });
    }
    if (flow.status === FlowStatus.DRAFT && flow.metaFlowId) {
      try {
        await this.meta.deleteRemote(flow);
      } catch (error) {
        this.logger.warn(
          { flowId: flow.id, err: (error as Error).message },
          'Meta flow delete failed',
        );
      }
    }
    await this.prisma.whatsAppFlow.deleteMany({ where: { id, organizationId } });
    return flow;
  }

  private async assertNameFree(organizationId: string, channelId: string, name: string) {
    const existing = await this.prisma.whatsAppFlow.findFirst({
      where: { organizationId, channelId, name },
      select: { id: true },
    });
    if (existing) {
      throw new DomainError(
        'FLOW_EXISTS',
        'A flow with this name exists on the channel',
        HttpStatus.CONFLICT,
        { flowId: existing.id },
      );
    }
  }
}

function assertDefinition(definition: unknown): void {
  const errors = validateFlowDefinition(definition);
  if (errors.length > 0) {
    throw new ValidationDomainError('The flow definition is invalid', { errors });
  }
}
