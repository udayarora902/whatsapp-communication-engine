import { ConditionGroup } from '../expressions/condition.types';
import { WorkflowEdge, WorkflowNode } from '../definition/workflow-definition.types';
import { TemplateInputs, TemplateInputSpec } from './template.types';

export const HOUR = 3600;
export const DAY = 24 * HOUR;

export const FIRST_NAME = '{{default contact.firstName "there"}}';
export const ORDER_NUMBER = '{{event.payload.orderNumber}}';
export const ORDER_AMOUNT = '{{event.payload.currency}} {{event.payload.amount}}';

export const CHANNEL_INPUT: TemplateInputSpec = {
  key: 'channelId',
  type: 'uuid',
  required: true,
  description: 'WhatsApp channel the messages are sent from',
};

export const LANGUAGE_INPUT: TemplateInputSpec = {
  key: 'templateLanguage',
  type: 'string',
  required: false,
  default: 'en',
  description: 'Language code of the approved message templates',
};

export function templateNameInput(key: string, description: string): TemplateInputSpec {
  return { key, type: 'string', required: true, description };
}

export function numberInput(
  key: string,
  description: string,
  defaultValue: number,
  min: number,
  max: number,
  type: 'integer' | 'number' = 'integer',
): TemplateInputSpec {
  return { key, type, required: false, default: defaultValue, min, max, description };
}

export function str(inputs: TemplateInputs, key: string): string {
  return String(inputs[key]);
}

export function num(inputs: TemplateInputs, key: string): number {
  return Number(inputs[key]);
}

export function eq(left: string, right: unknown): ConditionGroup {
  return { combinator: 'and', rules: [{ left, operator: 'eq', right }] };
}

export const COD_FILTER = eq('event.payload.isCod', true);

export function trigger(type: string, extra: Record<string, unknown> = {}): WorkflowNode {
  return { id: 'trigger', type: 'trigger', name: 'Trigger', config: { type, ...extra } };
}

export function sendTemplate(
  id: string,
  inputs: TemplateInputs,
  templateKey: string,
  variables: string[],
  options: { quickReplyPayloads?: string[]; trackLinks?: boolean; name?: string } = {},
): WorkflowNode {
  return {
    id,
    type: 'send_message',
    name: options.name ?? 'Send message',
    config: {
      channelId: str(inputs, 'channelId'),
      type: 'TEMPLATE',
      template: {
        name: str(inputs, templateKey),
        language: str(inputs, 'templateLanguage'),
        variables,
        ...(options.quickReplyPayloads ? { quickReplyPayloads: options.quickReplyPayloads } : {}),
      },
      ...(options.trackLinks ? { trackLinks: true } : {}),
    },
  };
}

export function node(
  id: string,
  type: WorkflowNode['type'],
  config: Record<string, unknown>,
  name?: string,
): WorkflowNode {
  return { id, type, config, ...(name ? { name } : {}) };
}

export const END: WorkflowNode = { id: 'done', type: 'end', name: 'Done', config: {} };

// Builds edges from [from, to, when?] tuples with stable generated ids.
export function edges(list: Array<[string, string, string?]>): WorkflowEdge[] {
  return list.map(([from, to, when], index) => ({
    id: `e${index + 1}`,
    from,
    to,
    ...(when ? { when } : {}),
  }));
}
