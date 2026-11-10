import { Injectable, Logger } from '@nestjs/common';
import { ChannelStatus, ProviderKind } from '@prisma/client';
import { InvalidStateDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ChannelCredentialsService } from './channel-credentials.service';
import { ChannelsService, ChannelView } from './channels.service';
import { META_ACCESS_TOKEN_KIND } from './providers/meta-cloud/meta-cloud.provider';
import { ProviderRegistry } from './providers/provider.registry';

// Disconnect and credential rotation. Split from ChannelsService so the CRUD surface stays small.
@Injectable()
export class ChannelLifecycleService {
  private readonly logger = new Logger(ChannelLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly credentials: ChannelCredentialsService,
    private readonly registry: ProviderRegistry,
  ) {}

  async disconnect(organizationId: string, channelId: string): Promise<ChannelView> {
    const channel = await this.channels.get(organizationId, channelId);
    if (channel.status === ChannelStatus.DISCONNECTED) {
      return channel;
    }
    try {
      const ctx = await this.credentials.buildContext(channel);
      await this.registry.resolve(channel.provider).disconnectAccount(ctx);
    } catch (error) {
      this.logger.warn(
        { channelId, err: (error as Error).message },
        'Provider disconnect failed, continuing',
      );
    }
    await this.prisma.runInTransaction(async (tx) => {
      await this.credentials.remove(channel.id, tx);
      await tx.channel.update({
        where: { id: channel.id },
        data: {
          status: ChannelStatus.DISCONNECTED,
          healthDetails: { reason: 'disconnected_by_user' },
        },
      });
      await tx.whatsAppAccount.updateMany({
        where: { channelId: channel.id },
        data: { webhookSubscribed: false },
      });
    });
    this.channels.publishStatusChange(channel, ChannelStatus.DISCONNECTED);
    return this.channels.get(organizationId, channelId);
  }

  async rotateCredentials(
    organizationId: string,
    channelId: string,
    accessToken: string,
  ): Promise<ChannelView> {
    const channel = await this.channels.get(organizationId, channelId);
    if (channel.provider !== ProviderKind.META_CLOUD) {
      throw new InvalidStateDomainError('Only META_CLOUD channels carry rotatable credentials');
    }
    await this.credentials.store(channel.id, META_ACCESS_TOKEN_KIND, accessToken);
    if (channel.status === ChannelStatus.DISCONNECTED || channel.status === ChannelStatus.ERROR) {
      await this.channels.setStatus(channel, ChannelStatus.PENDING, {
        reason: 'credentials_rotated',
      });
    }
    return this.channels.get(organizationId, channelId);
  }
}
