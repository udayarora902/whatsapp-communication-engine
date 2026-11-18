import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ChannelStatus, ChannelType, Prisma, ProviderKind } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  DomainError,
  InvalidStateDomainError,
  ProviderDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ChannelCredentialsService } from './channel-credentials.service';
import { ChannelsService, ChannelView } from './channels.service';
import { CreateEvolutionChannelDto } from './dto/channel-onboarding.dto';
import { EvolutionClient } from './providers/evolution/evolution.client';
import {
  EVOLUTION_CAPABILITIES,
  EVOLUTION_INSTANCE_TOKEN_KIND,
  EVOLUTION_WEBHOOK_SECRET_KIND,
  EvolutionProvider,
  EvolutionQrCode,
} from './providers/evolution/evolution.provider';
import { ProviderError } from './providers/provider.errors';

export interface EvolutionQrView extends EvolutionQrCode {
  channelId: string;
  status: ChannelStatus;
  unofficial: true;
}

export interface EvolutionChannelCreated {
  channel: ChannelView;
  qr: EvolutionQrView;
}

// Creation and QR pairing for unofficial Evolution channels. Gated by the platform flag
// integrations.evolutionEnabled and the organization setting channels.evolutionEnabled at every
// entry point; see providers/evolution/README.md for the risk assessment.
@Injectable()
export class EvolutionChannelsService {
  private readonly logger = new Logger(EvolutionChannelsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly credentials: ChannelCredentialsService,
    private readonly client: EvolutionClient,
    private readonly provider: EvolutionProvider,
  ) {}

  // Organizations opt in through settings.channels.evolutionEnabled, which platform admins set with
  // the regular organization settings update. Both switches must be on.
  async isEnabledFor(organizationId: string): Promise<boolean> {
    if (!this.client.enabled) {
      return false;
    }
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const settings = (organization?.settings ?? {}) as Record<string, unknown>;
    const channels = (settings.channels ?? {}) as Record<string, unknown>;
    return channels.evolutionEnabled === true;
  }

  async assertSelectable(organizationId: string): Promise<void> {
    if (!this.client.enabled) {
      throw new DomainError(
        'PROVIDER_DISABLED',
        'The Evolution provider is disabled on this platform',
        HttpStatus.FORBIDDEN,
      );
    }
    try {
      this.client.assertEnabled();
    } catch (error) {
      throw new DomainError(
        'PROVIDER_NOT_CONFIGURED',
        (error as Error).message,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!(await this.isEnabledFor(organizationId))) {
      throw new DomainError(
        'PROVIDER_DISABLED_FOR_ORGANIZATION',
        'The Evolution provider is not enabled for this organization',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  async create(
    organizationId: string,
    dto: CreateEvolutionChannelDto,
  ): Promise<EvolutionChannelCreated> {
    await this.assertSelectable(organizationId);
    await this.channels.assertCanCreate(organizationId);
    const id = randomUUID();
    const instanceName = `qr-${id}`;
    await this.prisma.runInTransaction(async (tx) => {
      await tx.channel.create({
        data: {
          id,
          organizationId,
          type: ChannelType.WHATSAPP,
          provider: ProviderKind.EVOLUTION,
          name: dto.name,
          status: ChannelStatus.PENDING,
          externalId: instanceName,
          capabilities: EVOLUTION_CAPABILITIES as unknown as Prisma.InputJsonValue,
          settings: {
            ...(dto.settings ?? {}),
            unofficialAcknowledged: true,
          } as Prisma.InputJsonValue,
          whatsappAccount: { create: { organizationId, metadata: { unofficial: true } } },
        },
      });
      await this.credentials.store(id, EVOLUTION_INSTANCE_TOKEN_KIND, secret(24), tx);
      await this.credentials.store(id, EVOLUTION_WEBHOOK_SECRET_KIND, secret(32), tx);
    });
    const channel = await this.channels.get(organizationId, id);
    const ctx = await this.credentials.buildContext(channel);
    let details: Record<string, unknown>;
    try {
      details = (await this.provider.connectAccount(ctx, { externalId: instanceName })).details;
    } catch (error) {
      // Without a gateway instance the row is useless, so it is removed rather than left PENDING.
      await this.prisma.channel.deleteMany({ where: { id, organizationId } });
      throw toDomain(error, 'Evolution API rejected the instance creation');
    }
    await this.prisma.channel.updateMany({
      where: { id, organizationId },
      data: { healthDetails: { state: details.state ?? 'connecting', unofficial: true } },
    });
    await this.prisma.whatsAppAccount.updateMany({
      where: { channelId: id, organizationId },
      data: { webhookSubscribed: true },
    });
    return {
      channel: await this.channels.get(organizationId, id),
      qr: {
        channelId: id,
        status: ChannelStatus.PENDING,
        base64: (details.qrCode as string | null) ?? null,
        pairingCode: (details.pairingCode as string | null) ?? null,
        code: null,
        unofficial: true,
      },
    };
  }

  async qr(organizationId: string, channelId: string): Promise<EvolutionQrView> {
    const channel = await this.channels.get(organizationId, channelId);
    if (channel.provider !== ProviderKind.EVOLUTION) {
      throw new InvalidStateDomainError('QR pairing is only available for EVOLUTION channels');
    }
    await this.assertSelectable(organizationId);
    const base = { channelId, status: channel.status, unofficial: true as const };
    if (channel.status === ChannelStatus.CONNECTED) {
      return { ...base, base64: null, pairingCode: null, code: null };
    }
    if (channel.status === ChannelStatus.DISCONNECTED) {
      throw new InvalidStateDomainError('The channel was disconnected; create a new one to pair');
    }
    try {
      const ctx = await this.credentials.buildContext(channel);
      return { ...base, ...(await this.provider.getQrCode(ctx)) };
    } catch (error) {
      throw toDomain(error, 'Evolution API did not return a QR code');
    }
  }
}

function secret(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

function toDomain(error: unknown, message: string): Error {
  if (error instanceof ProviderError) {
    return new ProviderDomainError(message, {
      code: error.code,
      providerCode: error.providerCode,
      retryable: error.isRetryable,
    });
  }
  return error as Error;
}
