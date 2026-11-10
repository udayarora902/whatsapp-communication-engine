import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Channel, ChannelStatus, ChannelType, Prisma, ProviderKind } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { assertChannelUsable, presentChannel } from './channel-guards';
import {
  asRecord,
  ChannelCredentialsService,
  ChannelWithAccount,
} from './channel-credentials.service';
import { CreateMetaChannelDto, CreateMockChannelDto, UpdateChannelDto } from './dto/channels.dto';
import { META_ACCESS_TOKEN_KIND } from './providers/meta-cloud/meta-cloud.provider';
import { ProviderContext } from './providers/provider.interface';
import { ProviderRegistry } from './providers/provider.registry';

// Response shape used everywhere. Credentials are a separate relation and are never selected.
export const CHANNEL_INCLUDE = {
  whatsappAccount: { include: { phoneNumbers: true } },
} satisfies Prisma.ChannelInclude;

export type ChannelView = Prisma.ChannelGetPayload<{ include: typeof CHANNEL_INCLUDE }>;

@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: ChannelCredentialsService,
    private readonly registry: ProviderRegistry,
    private readonly events: DomainEventPublisher,
    private readonly config: ConfigService,
    private readonly billing: BillingService,
  ) {}

  async list(organizationId: string): Promise<ChannelView[]> {
    const rows = await this.prisma.channel.findMany({
      where: { organizationId, deletedAt: null },
      include: CHANNEL_INCLUDE,
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return rows.map(presentChannel);
  }

  async get(organizationId: string, channelId: string): Promise<ChannelView> {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, organizationId, deletedAt: null },
      include: CHANNEL_INCLUDE,
    });
    if (!channel) {
      throw new NotFoundDomainError('Channel', channelId);
    }
    return presentChannel(channel);
  }

  // Plan enforcement shared by every creation path. Soft deleted channels do not count.
  async assertCanCreate(organizationId: string): Promise<void> {
    const count = await this.prisma.channel.count({ where: { organizationId, deletedAt: null } });
    await this.billing.assertEntityLimit(organizationId, 'channels', count);
  }

  // Used by the messaging domain before enqueueing. Also validates the requested capability.
  async requireConnected(
    organizationId: string,
    channelId: string,
    capability?: string,
  ): Promise<Channel> {
    const channel = await this.get(organizationId, channelId);
    assertChannelUsable(channel, capability);
    return channel;
  }

  async createMetaCloud(organizationId: string, dto: CreateMetaChannelDto): Promise<ChannelView> {
    const provider = this.registry.resolve(ProviderKind.META_CLOUD);
    await this.assertCanCreate(organizationId);
    await this.assertExternalIdFree(organizationId, ProviderKind.META_CLOUD, dto.phoneNumberId);
    const channel = await this.prisma.runInTransaction(async (tx) => {
      const created = await tx.channel.create({
        data: {
          organizationId,
          type: ChannelType.WHATSAPP,
          provider: ProviderKind.META_CLOUD,
          name: dto.name,
          status: ChannelStatus.PENDING,
          externalId: dto.phoneNumberId,
          capabilities: provider.getCapabilities() as unknown as Prisma.InputJsonValue,
          settings: (dto.settings ?? {}) as Prisma.InputJsonValue,
          whatsappAccount: {
            create: {
              organizationId,
              wabaId: dto.wabaId,
              phoneNumbers: {
                create: {
                  phoneNumberId: dto.phoneNumberId,
                  displayPhoneNumber: dto.displayPhoneNumber ?? 'unknown',
                  isDefault: true,
                },
              },
            },
          },
        },
      });
      await this.credentials.store(created.id, META_ACCESS_TOKEN_KIND, dto.accessToken, tx);
      return created;
    });
    return this.get(organizationId, channel.id);
  }

  async createMock(organizationId: string, dto: CreateMockChannelDto): Promise<ChannelView> {
    this.assertMockAllowed();
    const provider = this.registry.resolve(ProviderKind.MOCK);
    const externalId = dto.externalId ?? `mock-${randomUUID().slice(0, 12)}`;
    await this.assertCanCreate(organizationId);
    await this.assertExternalIdFree(organizationId, ProviderKind.MOCK, externalId);
    const channel = await this.prisma.channel.create({
      data: {
        organizationId,
        type: ChannelType.WHATSAPP,
        provider: ProviderKind.MOCK,
        name: dto.name,
        status: ChannelStatus.CONNECTED,
        externalId,
        capabilities: provider.getCapabilities() as unknown as Prisma.InputJsonValue,
        settings: {
          ...(dto.settings ?? {}),
          displayPhoneNumber: dto.displayPhoneNumber,
        } as Prisma.InputJsonValue,
        lastHealthAt: new Date(),
        healthDetails: { mock: true },
        whatsappAccount: {
          create: {
            organizationId,
            wabaId: `mock-waba-${externalId}`,
            webhookSubscribed: true,
            phoneNumbers: {
              create: {
                phoneNumberId: externalId,
                displayPhoneNumber: dto.displayPhoneNumber ?? '+10000000000',
                verifiedName: 'Mock Business',
                isDefault: true,
              },
            },
          },
        },
      },
    });
    this.events.publish(EVENTS.CHANNEL_STATUS_CHANGED, organizationId, {
      channelId: channel.id,
      previous: ChannelStatus.PENDING,
      status: ChannelStatus.CONNECTED,
    });
    return this.get(organizationId, channel.id);
  }

  async update(
    organizationId: string,
    channelId: string,
    dto: UpdateChannelDto,
  ): Promise<ChannelView> {
    const channel = await this.get(organizationId, channelId);
    const settings = dto.settings ? { ...asRecord(channel.settings), ...dto.settings } : undefined;
    await this.prisma.channel.update({
      where: { id: channel.id },
      data: { name: dto.name, settings: settings as Prisma.InputJsonValue | undefined },
    });
    return this.get(organizationId, channelId);
  }

  // Worker side loader: the id comes from a persisted Message row, so no tenant filter is needed
  // here, but callers must still compare channel.organizationId with the message organizationId.
  async loadWithContext(
    channelId: string,
  ): Promise<{ channel: ChannelWithAccount; ctx: ProviderContext } | null> {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, deletedAt: null },
      include: { whatsappAccount: true },
    });
    if (!channel) {
      return null;
    }
    return { channel, ctx: await this.credentials.buildContext(channel) };
  }

  findByExternalId(provider: ProviderKind, externalId: string): Promise<ChannelWithAccount | null> {
    return this.prisma.channel.findFirst({
      where: { provider, externalId, deletedAt: null },
      include: { whatsappAccount: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  findByWabaId(provider: ProviderKind, wabaId: string): Promise<ChannelWithAccount[]> {
    return this.prisma.channel.findMany({
      where: { provider, deletedAt: null, whatsappAccount: { wabaId } },
      include: { whatsappAccount: true },
      take: 50,
    });
  }

  async setStatus(
    channel: Channel,
    status: ChannelStatus,
    details?: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.channel.update({
      where: { id: channel.id },
      data: {
        status,
        lastHealthAt: new Date(),
        healthDetails: (details ?? {}) as Prisma.InputJsonValue,
      },
    });
    if (channel.status !== status) {
      this.publishStatusChange(channel, status);
    }
  }

  publishStatusChange(channel: Channel, status: ChannelStatus): void {
    this.events.publish(EVENTS.CHANNEL_STATUS_CHANGED, channel.organizationId, {
      channelId: channel.id,
      previous: channel.status,
      status,
    });
  }

  async assertExternalIdFree(organizationId: string, provider: ProviderKind, externalId: string) {
    const existing = await this.prisma.channel.findFirst({
      where: { organizationId, provider, externalId },
      select: { id: true },
    });
    if (existing) {
      const message = 'A channel with this phone number already exists';
      throw new DomainError('CHANNEL_EXISTS', message, HttpStatus.CONFLICT, { id: existing.id });
    }
  }

  assertMockAllowed(): void {
    if (this.config.get<string>('env') === 'production') {
      const message = 'Mock channels are disabled in production';
      throw new DomainError('MOCK_NOT_ALLOWED', message, HttpStatus.FORBIDDEN);
    }
  }
}
