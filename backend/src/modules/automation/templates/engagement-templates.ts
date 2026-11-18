import {
  CHANNEL_INPUT,
  DAY,
  edges,
  END,
  eq,
  FIRST_NAME,
  HOUR,
  LANGUAGE_INPUT,
  node,
  num,
  numberInput,
  sendTemplate,
  str,
  templateNameInput,
  trigger,
} from './template-builders';
import { WorkflowTemplate } from './template.types';

const CHECKOUT_URL = '{{event.payload.abandonedCheckoutUrl}}';
const TIMED_OUT = eq('context.wait.timedOut', true);

// Each wait listens for order.created from the same contact, so a purchase made at any point
// resumes the wait early with timedOut false and the flow ends without another message.
export const abandonedCartRecovery: WorkflowTemplate = {
  key: 'abandoned_cart_recovery',
  name: 'Abandoned cart recovery',
  description:
    'Reminds shoppers about their cart, then follows up with a single use discount code. Stops as soon as the shopper places an order.',
  category: 'cart',
  triggerType: 'cart.abandoned',
  messageTemplates: [
    { input: 'templateName', variables: ['customer first name', 'checkout link'] },
    {
      input: 'discountTemplateName',
      variables: ['customer first name', 'discount code', 'discount percent', 'checkout link'],
    },
  ],
  inputs: [
    CHANNEL_INPUT,
    templateNameInput('templateName', 'Approved cart reminder template'),
    templateNameInput('discountTemplateName', 'Approved template that carries the discount code'),
    LANGUAGE_INPUT,
    numberInput('firstDelayMinutes', 'Minutes before the first reminder', 30, 5, 1440),
    numberInput('secondDelayHours', 'Hours before the discount reminder', 24, 1, 168),
    numberInput('discountPercent', 'Discount offered in the second reminder', 10, 1, 50, 'number'),
    numberInput('discountExpiryHours', 'Hours the discount code stays valid', 48, 1, 720),
  ],
  build(inputs) {
    const percent = num(inputs, 'discountPercent');
    const waitForOrder = (seconds: number) => ({
      untilEvent: { event: 'order.created', timeoutSeconds: seconds },
    });
    return {
      name: abandonedCartRecovery.name,
      description: abandonedCartRecovery.description,
      triggerType: 'cart.abandoned',
      triggerConfig: {},
      definition: {
        entryNodeId: 'trigger',
        nodes: [
          trigger('cart.abandoned'),
          node('firstWait', 'wait', waitForOrder(num(inputs, 'firstDelayMinutes') * 60)),
          node('stillOpen', 'condition', { condition: TIMED_OUT }),
          sendTemplate('remind', inputs, 'templateName', [FIRST_NAME, CHECKOUT_URL], {
            trackLinks: true,
            name: 'Cart reminder',
          }),
          node('secondWait', 'wait', waitForOrder(num(inputs, 'secondDelayHours') * HOUR)),
          node('stillOpenLater', 'condition', { condition: TIMED_OUT }),
          node('discount', 'shopify_create_discount', {
            title: `Cart recovery ${percent}%`,
            percentage: percent,
            expiresInHours: num(inputs, 'discountExpiryHours'),
            prefix: 'CART',
            saveAs: 'discount',
          }),
          sendTemplate(
            'offer',
            inputs,
            'discountTemplateName',
            [FIRST_NAME, '{{context.discount.code}}', String(percent), CHECKOUT_URL],
            { trackLinks: true, name: 'Discount reminder' },
          ),
          END,
        ],
        edges: edges([
          ['trigger', 'firstWait'],
          ['firstWait', 'stillOpen'],
          ['stillOpen', 'remind', 'true'],
          ['stillOpen', 'done', 'false'],
          ['remind', 'secondWait'],
          ['secondWait', 'stillOpenLater'],
          ['stillOpenLater', 'discount', 'true'],
          ['stillOpenLater', 'done', 'false'],
          ['discount', 'offer'],
          ['offer', 'done'],
        ]),
      },
    };
  },
};

const FROM_SHOPIFY = eq('contact.source', 'shopify');

export const welcomeSeries: WorkflowTemplate = {
  key: 'welcome_series',
  name: 'Welcome series',
  description:
    'Welcomes new customers created from the Shopify store and follows up a few days later.',
  category: 'engagement',
  triggerType: 'contact.created',
  messageTemplates: [
    { input: 'templateName', variables: ['customer first name'] },
    { input: 'followUpTemplateName', variables: ['customer first name'] },
  ],
  inputs: [
    CHANNEL_INPUT,
    templateNameInput('templateName', 'Approved welcome template'),
    templateNameInput('followUpTemplateName', 'Approved follow up template'),
    LANGUAGE_INPUT,
    numberInput('followUpDelayDays', 'Days between the welcome and the follow up', 3, 1, 30),
  ],
  build(inputs) {
    return {
      name: welcomeSeries.name,
      description: welcomeSeries.description,
      triggerType: 'contact.created',
      triggerConfig: { filters: FROM_SHOPIFY },
      definition: {
        entryNodeId: 'trigger',
        nodes: [
          trigger('contact.created', { filters: FROM_SHOPIFY }),
          sendTemplate('welcome', inputs, 'templateName', [FIRST_NAME], { name: 'Welcome' }),
          node('delay', 'wait', { durationSeconds: num(inputs, 'followUpDelayDays') * DAY }),
          sendTemplate('followUp', inputs, 'followUpTemplateName', [FIRST_NAME], {
            name: 'Follow up',
          }),
          END,
        ],
        edges: edges([
          ['trigger', 'welcome'],
          ['welcome', 'delay'],
          ['delay', 'followUp'],
          ['followUp', 'done'],
        ]),
      },
    };
  },
};

export const WINBACK_TAG = 'winback-sent';

// Runs on a schedule over a segment the merchant defines (customers whose lastOrderAt is older
// than 60 days). The tag keeps a customer from receiving the offer again on the next run.
export const winback: WorkflowTemplate = {
  key: 'winback',
  name: 'Win back lapsed customers',
  description:
    'On a schedule, sends lapsed customers (segment of contacts with lastOrderAt older than 60 days) a single use discount, once per customer.',
  category: 'engagement',
  triggerType: 'scheduled',
  messageTemplates: [
    {
      input: 'templateName',
      variables: ['customer first name', 'discount code', 'discount percent'],
    },
  ],
  inputs: [
    CHANNEL_INPUT,
    templateNameInput('templateName', 'Approved win back template'),
    LANGUAGE_INPUT,
    {
      key: 'segmentId',
      type: 'uuid',
      required: true,
      description: 'Segment of customers whose lastOrderAt is older than 60 days',
    },
    {
      key: 'cron',
      type: 'cron',
      required: false,
      default: '0 11 * * *',
      description: 'Schedule in the organization timezone',
    },
    numberInput('discountPercent', 'Discount offered', 15, 1, 50, 'number'),
    numberInput('discountExpiryHours', 'Hours the discount code stays valid', 72, 1, 720),
  ],
  build(inputs) {
    const percent = num(inputs, 'discountPercent');
    const schedule = { cron: str(inputs, 'cron'), segmentId: str(inputs, 'segmentId') };
    return {
      name: winback.name,
      description: winback.description,
      triggerType: 'scheduled',
      triggerConfig: schedule,
      definition: {
        entryNodeId: 'trigger',
        nodes: [
          trigger('scheduled', schedule),
          node('notYetSent', 'condition', {
            condition: {
              combinator: 'and',
              rules: [{ left: 'contact.tags', operator: 'not_has_tag', right: WINBACK_TAG }],
            },
          }),
          node('discount', 'shopify_create_discount', {
            title: `Win back ${percent}%`,
            percentage: percent,
            expiresInHours: num(inputs, 'discountExpiryHours'),
            prefix: 'BACK',
            saveAs: 'discount',
          }),
          sendTemplate('offer', inputs, 'templateName', [
            FIRST_NAME,
            '{{context.discount.code}}',
            String(percent),
          ]),
          node('mark', 'add_tag', { tag: WINBACK_TAG }),
          END,
        ],
        edges: edges([
          ['trigger', 'notYetSent'],
          ['notYetSent', 'discount', 'true'],
          ['notYetSent', 'done', 'false'],
          ['discount', 'offer'],
          ['offer', 'mark'],
          ['mark', 'done'],
        ]),
      },
    };
  },
};
