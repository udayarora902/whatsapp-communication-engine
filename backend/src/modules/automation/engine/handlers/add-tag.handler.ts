import { Injectable } from '@nestjs/common';
import { TagsService } from '../../../contacts/tags.service';
import { TagConfig } from '../../definition/workflow-definition.types';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  TerminalStepError,
} from '../node-handler.interface';
import { renderString } from '../render';

@Injectable()
export class AddTagHandler implements NodeHandler {
  readonly type = 'add_tag' as const;

  constructor(private readonly tags: TagsService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    if (!ctx.contact) {
      throw new TerminalStepError(
        'add_tag requires an execution bound to a contact',
        'CONTACT_REQUIRED',
      );
    }
    const config = ctx.node.config as unknown as TagConfig;
    const tag = renderString(config.tag, ctx.evaluation).trim();
    if (tag.length === 0) {
      throw new TerminalStepError('Rendered tag name is empty', 'INVALID_CONFIG');
    }
    await this.tags.addTagByName(ctx.execution.organizationId, ctx.contact.id, tag);
    return { output: { tag } };
  }
}
