import { ConditionGroup } from '../expressions/condition.types';
import {
  CHANNEL_INPUT,
  DAY,
  edges,
  END,
  FIRST_NAME,
  LANGUAGE_INPUT,
  node,
  num,
  numberInput,
  ORDER_AMOUNT,
  ORDER_NUMBER,
  sendTemplate,
  str,
  templateNameInput,
  trigger,
} from './template-builders';
import { TemplateInputs, WorkflowBlueprint, WorkflowTemplate } from './template.types';

const TEMPLATE_INPUTS = [
  CHANNEL_INPUT,
  templateNameInput('templateName', 'Approved message template to send'),
  LANGUAGE_INPUT,
];

// Trigger, one template message, end. Most order notifications have exactly this shape.
function singleMessage(
  template: Pick<WorkflowTemplate, 'name' | 'description' | 'triggerType'>,
  inputs: TemplateInputs,
  variables: string[],
  options: { filters?: ConditionGroup; trackLinks?: boolean } = {},
): WorkflowBlueprint {
  const triggerExtra = options.filters ? { filters: options.filters } : {};
  return {
    name: template.name,
    description: template.description,
    triggerType: template.triggerType,
    triggerConfig: { ...triggerExtra },
    definition: {
      entryNodeId: 'trigger',
      nodes: [
        trigger(template.triggerType, triggerExtra),
        sendTemplate('notify', inputs, 'templateName', variables, {
          trackLinks: options.trackLinks,
        }),
        END,
      ],
      edges: edges([
        ['trigger', 'notify'],
        ['notify', 'done'],
      ]),
    },
  };
}

export const orderConfirmation: WorkflowTemplate = {
  key: 'order_confirmation',
  name: 'Order confirmation',
  description: 'Confirms every new order on WhatsApp with the order number and amount.',
  category: 'orders',
  triggerType: 'order.created',
  messageTemplates: [
    { input: 'templateName', variables: ['customer first name', 'order number', 'order amount'] },
  ],
  inputs: TEMPLATE_INPUTS,
  build(inputs) {
    return singleMessage(orderConfirmation, inputs, [FIRST_NAME, ORDER_NUMBER, ORDER_AMOUNT]);
  },
};

// Only shipments that carry a tracking URL start the flow. A shipment announced first without
// tracking therefore does not consume the once per order dedupe before the tracked update.
export const shippingUpdate: WorkflowTemplate = {
  key: 'shipping_update',
  name: 'Shipping update',
  description:
    'Tells the customer the order has shipped, with the courier tracking URL as a tracked link.',
  category: 'orders',
  triggerType: 'order.shipped',
  messageTemplates: [
    { input: 'templateName', variables: ['customer first name', 'order number', 'tracking link'] },
  ],
  inputs: TEMPLATE_INPUTS,
  build(inputs) {
    return singleMessage(
      shippingUpdate,
      inputs,
      [FIRST_NAME, ORDER_NUMBER, '{{event.payload.trackingUrl}}'],
      {
        trackLinks: true,
        filters: {
          combinator: 'and',
          rules: [{ left: 'event.payload.trackingUrl', operator: 'is_set' }],
        },
      },
    );
  },
};

export const outForDelivery: WorkflowTemplate = {
  key: 'out_for_delivery',
  name: 'Out for delivery',
  description: 'Lets the customer know the courier is delivering the order today.',
  category: 'orders',
  triggerType: 'order.out_for_delivery',
  messageTemplates: [{ input: 'templateName', variables: ['customer first name', 'order number'] }],
  inputs: TEMPLATE_INPUTS,
  build(inputs) {
    return singleMessage(outForDelivery, inputs, [FIRST_NAME, ORDER_NUMBER]);
  },
};

export const deliveredReviewRequest: WorkflowTemplate = {
  key: 'delivered_review_request',
  name: 'Review request after delivery',
  description: 'Asks for a review a couple of days after the order is delivered.',
  category: 'orders',
  triggerType: 'order.delivered',
  messageTemplates: [
    {
      input: 'templateName',
      variables: ['customer first name', 'order number', 'review link (when reviewUrl is set)'],
    },
  ],
  inputs: [
    ...TEMPLATE_INPUTS,
    numberInput('delayDays', 'Days to wait after delivery', 2, 1, 30),
    {
      key: 'reviewUrl',
      type: 'string',
      required: false,
      description: 'Optional review page URL, sent as a tracked link in the third variable',
    },
  ],
  build(inputs) {
    const reviewUrl = inputs.reviewUrl === undefined ? undefined : str(inputs, 'reviewUrl');
    const variables = reviewUrl
      ? [FIRST_NAME, ORDER_NUMBER, reviewUrl]
      : [FIRST_NAME, ORDER_NUMBER];
    return {
      name: deliveredReviewRequest.name,
      description: deliveredReviewRequest.description,
      triggerType: 'order.delivered',
      triggerConfig: {},
      definition: {
        entryNodeId: 'trigger',
        nodes: [
          trigger('order.delivered'),
          node('delay', 'wait', { durationSeconds: num(inputs, 'delayDays') * DAY }),
          sendTemplate('ask', inputs, 'templateName', variables, { trackLinks: !!reviewUrl }),
          END,
        ],
        edges: edges([
          ['trigger', 'delay'],
          ['delay', 'ask'],
          ['ask', 'done'],
        ]),
      },
    };
  },
};
