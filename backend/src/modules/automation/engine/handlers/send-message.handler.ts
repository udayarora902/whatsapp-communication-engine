import { Injectable } from '@nestjs/common';
import { ActorType } from '@prisma/client';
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

@Injectable()
export class SendMessageHandler implements NodeHandler {
  readonly type = 'send_message' as const;

  constructor(private readonly messaging: MessagingService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    if (!ctx.contact) {
      throw new TerminalStepError(
        'send_message requires an execution bound to a contact',
        'CONTACT_REQUIRED',
      );
    }
    const config = ctx.node.config as unknown as SendMessageConfig;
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
      input.text = renderString(config.text ?? '', ctx.evaluation);
      if (input.text.trim().length === 0) {
        throw new TerminalStepError('Rendered message text is empty', 'INVALID_CONFIG');
      }
    } else {
      if (!config.template) {
        throw new TerminalStepError('Template configuration is missing', 'INVALID_CONFIG');
      }
      const variables = (config.template.variables ?? []).map((v) =>
        renderString(v, ctx.evaluation),
      );
      const components: TemplateComponentInput[] =
        variables.length > 0
          ? [
              {
                type: 'body',
                parameters: variables.map((value) => ({ type: 'text' as const, value })),
              },
            ]
          : [];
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
}
