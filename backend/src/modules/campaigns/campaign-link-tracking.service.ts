import { Injectable, Logger } from '@nestjs/common';
import { TrackedLinkContext } from '../links/links.contracts';
import { LinksService } from '../links/links.service';
import { SendMessageInput } from '../messaging/messaging.contracts';
import { trackableButtonParameters } from './campaign-link-tracking';

// Makes outbound campaign URLs measurable. Tracking is best effort: when the links domain fails,
// the message goes out with the original URL instead of failing the recipient.
@Injectable()
export class CampaignLinkTrackingService {
  private readonly logger = new Logger(CampaignLinkTrackingService.name);

  constructor(private readonly links: LinksService) {}

  async apply(input: SendMessageInput, context: TrackedLinkContext): Promise<SendMessageInput> {
    if (input.type === 'TEXT' && input.text) {
      return { ...input, text: await this.rewrite(input.text, context) };
    }
    if (input.type !== 'TEMPLATE' || !input.template?.components) {
      return input;
    }
    const refs = trackableButtonParameters(input.template.components);
    if (refs.length === 0) {
      return input;
    }
    const components = input.template.components.map((c) => ({
      ...c,
      parameters: c.parameters.map((p) => ({ ...p })),
    }));
    for (const ref of refs) {
      const tracked = await this.track(ref.value, context);
      components[ref.componentIndex].parameters[ref.parameterIndex].value = tracked;
    }
    return { ...input, template: { ...input.template, components } };
  }

  private async rewrite(text: string, context: TrackedLinkContext): Promise<string> {
    try {
      return await this.links.rewriteText(text, context);
    } catch (error) {
      this.logger.warn(
        `Link rewrite failed for campaign ${context.campaignId}: ${(error as Error).message}`,
      );
      return text;
    }
  }

  private async track(url: string, context: TrackedLinkContext): Promise<string> {
    try {
      return (await this.links.createTrackedLink(url, context)).shortUrl;
    } catch (error) {
      this.logger.warn(
        `Tracked link creation failed for campaign ${context.campaignId}: ${(error as Error).message}`,
      );
      return url;
    }
  }
}
