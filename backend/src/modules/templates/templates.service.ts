import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { MessageTemplate, Prisma, ProviderKind, TemplateStatus } from '@prisma/client';
import { paginate, Paginated } from '../../common/dto/pagination.dto';
import {
  DomainError,
  InvalidStateDomainError,
  NotFoundDomainError,
  ProviderDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { asRecord, ChannelCredentialsService } from '../channels/channel-credentials.service';
import { ChannelsService } from '../channels/channels.service';
import { ProviderError } from '../channels/providers/provider.errors';
import { ProviderTemplate } from '../channels/providers/provider.interface';
import { ProviderRegistry } from '../channels/providers/provider.registry';
import { CreateTemplateDto, ListTemplatesQueryDto } from './dto/templates.dto';
import { assertTemplateComponentsShape, extractTemplateVariables } from './template-variables';

export interface TemplateStatusRef {
  externalId?: string;
  name?: string;
  language?: string;
}

@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly credentials: ChannelCredentialsService,
    private readonly registry: ProviderRegistry,
    private readonly events: DomainEventPublisher,
  ) {}

  async list(
    organizationId: string,
    query: ListTemplatesQueryDto,
  ): Promise<Paginated<MessageTemplate>> {
    const where: Prisma.MessageTemplateWhereInput = {
      organizationId,
      channelId: query.channelId,
      status: query.status,
      category: query.category,
      language: query.language,
      name: query.search ? { contains: query.search, mode: 'insensitive' } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.messageTemplate.findMany({
        where,
        orderBy: [{ name: 'asc' }, { language: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.messageTemplate.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async get(organizationId: string, templateId: string): Promise<MessageTemplate> {
    const template = await this.prisma.messageTemplate.findFirst({
      where: { id: templateId, organizationId },
    });
    if (!template) {
      throw new NotFoundDomainError('Template', templateId);
    }
    return template;
  }

  findByName(organizationId: string, channelId: string, name: string, language: string) {
    return this.prisma.messageTemplate.findFirst({
      where: { organizationId, channelId, name, language },
    });
  }

  async create(organizationId: string, dto: CreateTemplateDto): Promise<MessageTemplate> {
    const shapeErrors = assertTemplateComponentsShape(dto.components);
    if (shapeErrors.length > 0) {
      throw new ValidationDomainError('Template components are invalid', { errors: shapeErrors });
    }
    const channel = await this.channels.get(organizationId, dto.channelId);
    // Unofficial gateways have no template approval process, so drafts would never be usable.
    if (asRecord(channel.capabilities).templateManagement === false) {
      throw new DomainError(
        'CAPABILITY_NOT_SUPPORTED',
        'This channel does not support message templates',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { channelId: channel.id, provider: channel.provider },
      );
    }
    const existing = await this.findByName(organizationId, dto.channelId, dto.name, dto.language);
    if (existing) {
      throw new DomainError(
        'TEMPLATE_EXISTS',
        'A template with this name and language exists',
        HttpStatus.CONFLICT,
        {
          templateId: existing.id,
        },
      );
    }
    const draft = await this.prisma.messageTemplate.create({
      data: {
        organizationId,
        channelId: dto.channelId,
        name: dto.name,
        language: dto.language,
        category: dto.category,
        status: TemplateStatus.DRAFT,
        components: dto.components as Prisma.InputJsonValue,
        variables: extractTemplateVariables(dto.components) as unknown as Prisma.InputJsonValue,
      },
    });
    return this.submit(organizationId, draft.id);
  }

  // Submits a DRAFT to the provider. Kept separate so a failed submission can be retried without
  // recreating the row.
  async submit(organizationId: string, templateId: string): Promise<MessageTemplate> {
    const template = await this.get(organizationId, templateId);
    if (template.status !== TemplateStatus.DRAFT && template.status !== TemplateStatus.REJECTED) {
      throw new InvalidStateDomainError(
        `Template is ${template.status.toLowerCase()} and cannot be submitted`,
      );
    }
    const channel = await this.channels.get(organizationId, template.channelId);
    const provider = this.registry.resolve(channel.provider);
    const ctx = await this.credentials.buildContext(channel);
    let result: ProviderTemplate;
    try {
      result = await provider.createTemplate(ctx, {
        name: template.name,
        language: template.language,
        category: template.category,
        components: template.components as unknown[],
      });
    } catch (error) {
      const failure = error instanceof ProviderError ? error : undefined;
      await this.prisma.messageTemplate.update({
        where: { id: template.id },
        data: { rejectionReason: failure?.message ?? 'Submission failed' },
      });
      throw new ProviderDomainError('Template submission was rejected by the provider', {
        code: failure?.code,
        providerCode: failure?.providerCode,
        reason: failure?.message,
      });
    }
    const status = channel.provider === ProviderKind.MOCK ? TemplateStatus.APPROVED : result.status;
    const updated = await this.prisma.messageTemplate.update({
      where: { id: template.id },
      data: {
        externalId: result.externalId,
        status,
        rejectionReason: null,
        syncedAt: new Date(),
      },
    });
    this.publishStatus(updated, template.status);
    return updated;
  }

  async sync(organizationId: string, channelId: string): Promise<{ synced: number }> {
    const channel = await this.channels.get(organizationId, channelId);
    const ctx = await this.credentials.buildContext(channel);
    const remote = await this.registry.resolve(channel.provider).getTemplates(ctx);
    let synced = 0;
    for (const t of remote) {
      const existing = await this.findByName(organizationId, channelId, t.name, t.language);
      const data = {
        externalId: t.externalId,
        category: t.category,
        status: t.status,
        components: t.components as Prisma.InputJsonValue,
        variables: extractTemplateVariables(t.components) as unknown as Prisma.InputJsonValue,
        rejectionReason: t.rejectionReason ?? null,
        qualityScore: t.qualityScore,
        syncedAt: new Date(),
      };
      const saved = existing
        ? await this.prisma.messageTemplate.update({ where: { id: existing.id }, data })
        : await this.prisma.messageTemplate.create({
            data: { ...data, organizationId, channelId, name: t.name, language: t.language },
          });
      if (!existing || existing.status !== saved.status) {
        this.publishStatus(saved, existing?.status);
      }
      synced += 1;
    }
    return { synced };
  }

  async remove(organizationId: string, templateId: string): Promise<void> {
    const template = await this.get(organizationId, templateId);
    if (template.externalId) {
      const channel = await this.channels.get(organizationId, template.channelId);
      try {
        const ctx = await this.credentials.buildContext(channel);
        await this.registry.resolve(channel.provider).deleteTemplate(ctx, template.name);
      } catch (error) {
        this.logger.warn(
          { templateId, err: (error as Error).message },
          'Provider template delete failed',
        );
      }
    }
    await this.prisma.messageTemplate.delete({ where: { id: template.id } });
  }

  // Webhook entry point. Resolves the template by external id first, then by name and language.
  async applyStatusUpdate(
    channelId: string,
    ref: TemplateStatusRef,
    status: TemplateStatus,
    reason?: string,
  ): Promise<MessageTemplate | null> {
    const template =
      (ref.externalId
        ? await this.prisma.messageTemplate.findFirst({
            where: { channelId, externalId: ref.externalId },
          })
        : null) ??
      (ref.name && ref.language
        ? await this.prisma.messageTemplate.findFirst({
            where: { channelId, name: ref.name, language: ref.language },
          })
        : null);
    if (!template) {
      this.logger.debug({ channelId, ref }, 'Template status update for unknown template');
      return null;
    }
    if (template.status === status && (reason ?? null) === template.rejectionReason) {
      return template;
    }
    const updated = await this.prisma.messageTemplate.update({
      where: { id: template.id },
      data: {
        status,
        externalId: template.externalId ?? ref.externalId,
        rejectionReason:
          status === TemplateStatus.REJECTED || status === TemplateStatus.PAUSED
            ? (reason ?? null)
            : null,
        syncedAt: new Date(),
      },
    });
    this.publishStatus(updated, template.status);
    return updated;
  }

  private publishStatus(template: MessageTemplate, previous?: TemplateStatus): void {
    this.events.publish(EVENTS.TEMPLATE_STATUS_CHANGED, template.organizationId, {
      templateId: template.id,
      channelId: template.channelId,
      name: template.name,
      language: template.language,
      previous: previous ?? null,
      status: template.status,
      reason: template.rejectionReason,
    });
  }
}
