import { Injectable, Logger } from '@nestjs/common';
import { ChannelStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ChannelCredentialsService, ChannelWithAccount } from './channel-credentials.service';
import { ChannelsService, ChannelView } from './channels.service';
import { isCredentialError, toProviderError } from './providers/provider.errors';
import { NormalizedAccountUpdate } from './providers/provider.interface';
import { ProviderRegistry } from './providers/provider.registry';

// Health, phone number sync and webhook subscription. Kept apart from ChannelsService so the CRUD
// surface stays small and this file can grow with provider specific status rules.
@Injectable()
export class ChannelHealthService {
  private readonly logger = new Logger(ChannelHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly credentials: ChannelCredentialsService,
    private readonly registry: ProviderRegistry,
  ) {}

  async check(organizationId: string, channelId: string): Promise<ChannelView> {
    const channel = await this.channels.get(organizationId, channelId);
    if (channel.status === ChannelStatus.DISCONNECTED) {
      return channel;
    }
    const provider = this.registry.resolve(channel.provider);
    try {
      const ctx = await this.credentials.buildContext(channel);
      const status = await provider.getAccountStatus(ctx);
      await this.prisma.whatsAppAccount.updateMany({
        where: { channelId: channel.id },
        data: { qualityRating: status.qualityRating, messagingTier: status.messagingTier },
      });
      if (channel.externalId) {
        await this.prisma.whatsAppPhoneNumber.updateMany({
          where: { account: { channelId: channel.id }, phoneNumberId: channel.externalId },
          data: {
            qualityRating: status.qualityRating,
            messagingLimitTier: status.messagingTier,
            verifiedName: status.verifiedName,
            displayPhoneNumber: status.displayPhoneNumber,
          },
        });
      }
      await this.channels.setStatus(channel, status.status, {
        ok: true,
        qualityRating: status.qualityRating,
        messagingTier: status.messagingTier,
        ...status.details,
      });
    } catch (error) {
      const failure = toProviderError(error);
      // Transient provider outages should not flip a working channel to ERROR; credential problems
      // and other terminal failures should, so operators see it in the channel list.
      const next =
        isCredentialError(failure) || !failure.isRetryable ? ChannelStatus.ERROR : channel.status;
      this.logger.warn({ channelId, code: failure.code }, 'Channel health check failed');
      await this.channels.setStatus(channel, next, {
        ok: false,
        code: failure.code,
        message: failure.message,
        providerCode: failure.providerCode,
      });
    }
    return this.channels.get(organizationId, channelId);
  }

  async syncPhoneNumbers(organizationId: string, channelId: string): Promise<ChannelView> {
    const channel = await this.channels.get(organizationId, channelId);
    const account = channel.whatsappAccount;
    if (!account) {
      return channel;
    }
    const ctx = await this.credentials.buildContext(channel);
    const numbers = await this.registry.resolve(channel.provider).listPhoneNumbers(ctx);
    for (const number of numbers) {
      await this.prisma.whatsAppPhoneNumber.upsert({
        where: {
          accountId_phoneNumberId: { accountId: account.id, phoneNumberId: number.phoneNumberId },
        },
        create: {
          accountId: account.id,
          phoneNumberId: number.phoneNumberId,
          displayPhoneNumber: number.displayPhoneNumber,
          verifiedName: number.verifiedName,
          qualityRating: number.qualityRating,
          messagingLimitTier: number.messagingLimitTier,
          status: number.status,
          isDefault: number.phoneNumberId === channel.externalId,
        },
        update: {
          displayPhoneNumber: number.displayPhoneNumber,
          verifiedName: number.verifiedName,
          qualityRating: number.qualityRating,
          messagingLimitTier: number.messagingLimitTier,
          status: number.status,
        },
      });
    }
    return this.channels.get(organizationId, channelId);
  }

  async subscribeWebhooks(organizationId: string, channelId: string): Promise<ChannelView> {
    const channel = await this.channels.get(organizationId, channelId);
    const ctx = await this.credentials.buildContext(channel);
    const subscribed = await this.registry.resolve(channel.provider).subscribeWebhooks(ctx);
    await this.prisma.whatsAppAccount.updateMany({
      where: { channelId: channel.id },
      data: { webhookSubscribed: subscribed },
    });
    return this.channels.get(organizationId, channelId);
  }

  // Gateway style providers (Evolution) report the socket state instead of quality ratings.
  private async applyConnectionState(channel: ChannelWithAccount, state?: string): Promise<void> {
    const next =
      state === 'open'
        ? ChannelStatus.CONNECTED
        : state === 'close'
          ? ChannelStatus.DISCONNECTED
          : ChannelStatus.PENDING;
    // A user initiated disconnect is final; a late gateway event must not resurrect the channel.
    if (channel.status === ChannelStatus.DISCONNECTED && next !== ChannelStatus.DISCONNECTED) {
      const reason = (channel.healthDetails as Record<string, unknown> | null)?.reason;
      if (reason === 'disconnected_by_user') {
        return;
      }
    }
    await this.channels.setStatus(channel, next, { connectionState: state ?? 'unknown' });
  }

  // Called by the inbound webhook processor for account and phone number quality webhooks.
  async applyAccountUpdate(
    channel: ChannelWithAccount,
    update: NormalizedAccountUpdate,
  ): Promise<void> {
    if (update.kind === 'connection') {
      await this.applyConnectionState(channel, update.status);
      return;
    }
    const account = channel.whatsappAccount;
    if (!account) {
      return;
    }
    const metadata = {
      ...(account.metadata as Record<string, unknown>),
      lastAccountUpdate: update.raw,
    };
    if (update.kind === 'phone_quality') {
      await this.prisma.whatsAppPhoneNumber.updateMany({
        where: {
          accountId: account.id,
          ...(update.displayPhoneNumber
            ? { displayPhoneNumber: { contains: update.displayPhoneNumber.replace(/\D/g, '') } }
            : {}),
        },
        data: { qualityRating: update.qualityRating, messagingLimitTier: update.messagingTier },
      });
      await this.prisma.whatsAppAccount.update({
        where: { id: account.id },
        data: {
          qualityRating: update.qualityRating,
          messagingTier: update.messagingTier,
          metadata: metadata as Prisma.InputJsonValue,
        },
      });
      if (update.qualityRating === 'FLAGGED' || update.qualityRating === 'RED') {
        await this.channels.setStatus(channel, ChannelStatus.RESTRICTED, {
          reason: 'phone_quality',
          ...update,
        });
      }
      return;
    }
    if (update.kind === 'account_review') {
      await this.prisma.whatsAppAccount.update({
        where: { id: account.id },
        data: { accountReviewStatus: update.status, metadata: metadata as Prisma.InputJsonValue },
      });
      return;
    }
    if (update.kind === 'account_update') {
      await this.prisma.whatsAppAccount.update({
        where: { id: account.id },
        data: { metadata: metadata as Prisma.InputJsonValue },
      });
      const restricted =
        update.status === 'ACCOUNT_RESTRICTION' || update.status === 'DISABLED_UPDATE';
      if (restricted) {
        await this.channels.setStatus(channel, ChannelStatus.RESTRICTED, { reason: update.status });
      } else if (
        update.status === 'VERIFIED_ACCOUNT' &&
        channel.status === ChannelStatus.RESTRICTED
      ) {
        await this.channels.setStatus(channel, ChannelStatus.CONNECTED, { reason: update.status });
      }
      return;
    }
    await this.prisma.whatsAppAccount.update({
      where: { id: account.id },
      data: {
        messagingTier: update.messagingTier ?? account.messagingTier,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }
}
