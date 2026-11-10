import { Injectable, Logger } from '@nestjs/common';
import { ChannelHealthService } from '../channels/channel-health.service';
import { ChannelWithAccount } from '../channels/channel-credentials.service';
import { ChannelsService } from '../channels/channels.service';
import { ParsedWebhookEntry } from '../channels/providers/provider.interface';
import { ProviderRegistry } from '../channels/providers/provider.registry';
import { TemplatesService } from '../templates/templates.service';
import { InboundMessageHandler } from './inbound-message.handler';
import { StatusUpdateHandler } from './status-update.handler';
import { WebhookInboundJobData } from './webhook-jobs';

export interface DispatchSummary {
  messages: number;
  statuses: number;
  templates: number;
  accounts: number;
  unmatched: number;
}

// Routes each parsed webhook entry to the right channel and handler. Channel resolution uses the
// phone number id for message traffic and the WABA id for template and account events.
@Injectable()
export class WebhookDispatchService {
  private readonly logger = new Logger(WebhookDispatchService.name);

  constructor(
    private readonly channels: ChannelsService,
    private readonly registry: ProviderRegistry,
    private readonly health: ChannelHealthService,
    private readonly templates: TemplatesService,
    private readonly inbound: InboundMessageHandler,
    private readonly statuses: StatusUpdateHandler,
  ) {}

  async dispatch(job: WebhookInboundJobData): Promise<DispatchSummary> {
    const summary: DispatchSummary = {
      messages: 0,
      statuses: 0,
      templates: 0,
      accounts: 0,
      unmatched: 0,
    };
    const parsed = this.registry.resolve(job.provider).parseWebhook(job.body);
    for (const entry of parsed.entries) {
      const channels = await this.resolveChannels(job, entry);
      if (channels.length === 0) {
        summary.unmatched += 1;
        this.logger.warn(
          { provider: job.provider, phoneNumberId: entry.phoneNumberId },
          'Webhook entry has no channel',
        );
        continue;
      }
      for (const channel of channels) {
        await this.handleEntry(channel, entry, summary);
      }
    }
    return summary;
  }

  private async handleEntry(
    channel: ChannelWithAccount,
    entry: ParsedWebhookEntry,
    summary: DispatchSummary,
  ) {
    for (const message of entry.messages) {
      if (await this.inbound.handle(channel, message)) {
        summary.messages += 1;
      }
    }
    for (const status of entry.statuses) {
      await this.statuses.handle(channel.id, status);
      summary.statuses += 1;
    }
    for (const update of entry.templateUpdates) {
      await this.templates.applyStatusUpdate(
        channel.id,
        { externalId: update.externalId, name: update.name, language: update.language },
        update.status,
        update.reason,
      );
      summary.templates += 1;
    }
    for (const update of entry.accountUpdates) {
      await this.health.applyAccountUpdate(channel, update);
      summary.accounts += 1;
    }
  }

  private async resolveChannels(
    job: WebhookInboundJobData,
    entry: ParsedWebhookEntry,
  ): Promise<ChannelWithAccount[]> {
    // Mock and Evolution webhooks are routed by the channel id in the URL, which the controller
    // has already authenticated; the provider must still match so ids cannot be crossed.
    if (job.channelId) {
      const loaded = await this.channels.loadWithContext(job.channelId);
      return loaded && loaded.channel.provider === job.provider ? [loaded.channel] : [];
    }
    if (entry.phoneNumberId) {
      const channel = await this.channels.findByExternalId(job.provider, entry.phoneNumberId);
      return channel ? [channel] : [];
    }
    if (entry.wabaId) {
      return this.channels.findByWabaId(job.provider, entry.wabaId);
    }
    return [];
  }
}
