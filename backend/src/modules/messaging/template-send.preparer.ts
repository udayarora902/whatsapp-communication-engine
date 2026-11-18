import { HttpStatus, Injectable } from '@nestjs/common';
import { Channel, TemplateStatus } from '@prisma/client';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { asComponents } from '../templates/template-components.util';
import { validateTemplateParameters } from '../templates/template-variables';
import { TemplatesService } from '../templates/templates.service';
import { FlowLinkService } from '../whatsapp-flows/core/flow-link.service';
import { SendMessageInput, TemplateComponentInput } from './messaging.contracts';

export interface PreparedTemplate {
  templateId: string;
  components: TemplateComponentInput[] | undefined;
}

// Checks that a template send matches an approved template and fills flow button tokens so flow
// responses started from templates can be linked back to the flow.
@Injectable()
export class TemplateSendPreparer {
  constructor(
    private readonly templates: TemplatesService,
    private readonly flows: FlowLinkService,
  ) {}

  async prepare(input: SendMessageInput, channel: Channel): Promise<PreparedTemplate | undefined> {
    if (input.type !== 'TEMPLATE' || !input.template) {
      return undefined;
    }
    const template = await this.templates.findByName(
      input.organizationId,
      channel.id,
      input.template.name,
      input.template.language,
    );
    if (!template) {
      throw new NotFoundDomainError(
        'Template',
        `${input.template.name}/${input.template.language}`,
      );
    }
    if (template.status !== TemplateStatus.APPROVED) {
      throw new DomainError(
        'TEMPLATE_NOT_APPROVED',
        `Template is ${template.status.toLowerCase()}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
        { templateId: template.id, status: template.status },
      );
    }
    const validation = validateTemplateParameters(template.components, input.template.components);
    if (!validation.ok) {
      throw new DomainError(
        'TEMPLATE_PARAM_MISMATCH',
        'Template parameters do not match the template',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { errors: validation.errors },
      );
    }
    const components = await this.withFlowTokens(
      input.organizationId,
      channel.id,
      template.components,
      input.template.components,
    );
    return { templateId: template.id, components };
  }

  // For every FLOW button whose flow_id is a synced flow of this channel, a missing token is
  // replaced by flow:{rowId}:{random}. Unknown flows keep Meta's default token.
  private async withFlowTokens(
    organizationId: string,
    channelId: string,
    stored: unknown,
    supplied: TemplateComponentInput[] | undefined,
  ): Promise<TemplateComponentInput[] | undefined> {
    const buttons = asComponents(stored).find((c) => c.type?.toUpperCase() === 'BUTTONS')?.buttons;
    const flowButtons = (buttons ?? [])
      .map((b, index) => ({ index, flowId: (b as { flow_id?: unknown }).flow_id, type: b.type }))
      .filter((b) => b.type?.toUpperCase() === 'FLOW' && b.flowId !== undefined);
    if (flowButtons.length === 0) {
      return supplied;
    }
    const out = [...(supplied ?? [])];
    for (const button of flowButtons) {
      const at = out.findIndex((c) => c.type === 'button' && (c.index ?? 0) === button.index);
      const current = at >= 0 ? out[at].parameters[0] : undefined;
      if (current?.action?.flowToken) {
        continue;
      }
      const flow = await this.flows.findByMetaFlowId(
        organizationId,
        channelId,
        String(button.flowId),
      );
      if (!flow) {
        continue;
      }
      const parameter = {
        type: 'action' as const,
        value: '',
        action: { ...(current?.action ?? {}), flowToken: this.flows.newToken(flow.id) },
      };
      const component: TemplateComponentInput = {
        type: 'button',
        subType: 'flow',
        index: button.index,
        parameters: [parameter],
      };
      if (at >= 0) {
        out[at] = component;
      } else {
        out.push(component);
      }
    }
    return out;
  }
}
