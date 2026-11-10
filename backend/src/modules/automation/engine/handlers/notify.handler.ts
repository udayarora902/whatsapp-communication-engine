import { Injectable } from '@nestjs/common';
import { NotificationsService } from '../../../notifications/notifications.service';
import { NotifyConfig } from '../../definition/workflow-definition.types';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';
import { renderString } from '../render';

@Injectable()
export class NotifyHandler implements NodeHandler {
  readonly type = 'notify' as const;

  constructor(private readonly notifications: NotificationsService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as NotifyConfig;
    const title = renderString(config.title, ctx.evaluation).slice(0, 200);
    const body = config.body ? renderString(config.body, ctx.evaluation).slice(0, 2000) : undefined;
    await this.notifications.notify({
      organizationId: ctx.execution.organizationId,
      userId: config.userId,
      type: 'automation.notify',
      title,
      body,
      data: {
        executionId: ctx.execution.id,
        workflowId: ctx.execution.workflowId,
        contactId: ctx.execution.contactId,
        nodeId: ctx.node.id,
      },
    });
    return { output: { title, userId: config.userId ?? null } };
  }
}
