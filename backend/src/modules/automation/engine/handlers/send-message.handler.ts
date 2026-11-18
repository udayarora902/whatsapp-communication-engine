import { Injectable, Logger } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import { TrackedLinkContext } from '../../../links/links.contracts';
import { LinksService } from '../../../links/links.service';
import { SendMessageInput, TemplateComponentInput } from '../../../messaging/messaging.contracts';
import { MessagingService } from '../../../messaging/messaging.service';
import { SendMessageConfig } from '../../definition/workflow-definition.types';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  TerminalStepError,
} from '../node-handler.interface';
import { renderString } from '../render';
import { stepIdempotencyKey } from '../step-job';

const URL_PATTERN = /^https?:\/\/\S+$/i;

@Injectable()
export class SendMessageHandler implements NodeHandler {
  readonly type = 'send_message' as const;
  private readonly logger = new Logger(SendMessageHandler.name);

  constructor(
    private readonly messaging: MessagingService,
    private readonly links: LinksService,
  ) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    if (!ctx.contact) {
      throw new TerminalStepError(
        'send_message requires an execution bound to a contact',
        'CONTACT_REQUIRED',
      );
    }
    const config = ctx.node.config as unknown as SendMessageConfig;
    const linkContext: TrackedLinkContext | null = config.trackLinks
      ? {
          organizationId: ctx.execution.organizationId,
          contactId: ctx.contact.id,
          workflowExecutionId: ctx.execution.id,
        }
      : null;
    // The idempotency key ties the message to the step so a retried job never sends twice.
    const input: SendMessageInput = {
      organizationId: ctx.execution.organizationId,
      channelId: config.channelId,
      contactId: ctx.contact.id,
      conversationId: ctx.execution.conversationId ?? undefined,
      type: config.type,
      executionId: ctx.execution.id,
      idempotencyKey: stepIdempotencyKey(ctx.execution.id, ctx.sequence),
      senderType: ActorType.SYSTEM,
    };
    if (config.type === 'TEXT') {
      input.text = await this.trackText(
        renderString(config.text ?? '', ctx.evaluation),
        linkContext,
      );
      if (input.text.trim().length === 0) {
        throw new TerminalStepError('Rendered message text is empty', 'INVALID_CONFIG');
      }
    } else {
      if (!config.template) {
        throw new TerminalStepError('Template configuration is missing', 'INVALID_CONFIG');
      }
      const variables: string[] = [];
      for (const variable of config.template.variables ?? []) {
        variables.push(await this.trackUrl(renderString(variable, ctx.evaluation), linkContext));
      }
      const components: TemplateComponentInput[] =
        variables.length > 0
          ? [
              {
                type: 'body',
                parameters: variables.map((value) => ({ type: 'text' as const, value })),
              },
            ]
          : [];
      (config.template.quickReplyPayloads ?? []).forEach((payload, index) => {
        components.push({
          type: 'button',
          subType: 'quick_reply',
          index,
          parameters: [{ type: 'payload', value: renderString(payload, ctx.evaluation) }],
        });
      });
      input.template = {
        name: config.template.name,
        language: config.template.language,
        components,
      };
    }
    const message = await this.messaging.enqueue(input);
    return {
      output: { messageId: message.id, type: config.type, channelId: config.channelId },
      contextPatch: { lastMessageId: message.id },
    };
  }

  // Link tracking is an enhancement: when it fails the original URL is sent instead.
  private async trackUrl(value: string, context: TrackedLinkContext | null): Promise<string> {
    if (!context || !URL_PATTERN.test(value.trim())) {
      return value;
    }
    try {
      return (await this.links.createTrackedLink(value.trim(), context)).shortUrl;
    } catch (error) {
      this.logger.warn(`Link tracking skipped: ${(error as Error).message}`);
      return value;
    }
  }

  private async trackText(text: string, context: TrackedLinkContext | null): Promise<string> {
    if (!context) {
      return text;
    }
    try {
      return await this.links.rewriteText(text, context);
    } catch (error) {
      this.logger.warn(`Link tracking skipped: ${(error as Error).message}`);
      return text;
    }
  }
}
