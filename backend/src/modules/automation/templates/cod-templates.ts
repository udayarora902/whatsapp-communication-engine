import {
  CHANNEL_INPUT,
  COD_FILTER,
  edges,
  END,
  FIRST_NAME,
  HOUR,
  LANGUAGE_INPUT,
  node,
  num,
  numberInput,
  ORDER_AMOUNT,
  ORDER_NUMBER,
  sendTemplate,
  templateNameInput,
  trigger,
} from './template-builders';
import { WorkflowTemplate } from './template.types';

export const COD_CONFIRM_REPLY = 'cod_confirm';
export const COD_CANCEL_REPLY = 'cod_cancel';
const COD_REPLIES = [COD_CONFIRM_REPLY, COD_CANCEL_REPLY];

// Asks COD buyers to confirm before the order ships, the single biggest lever on RTO for Indian
// D2C brands. Unanswered orders get one reminder and are then tagged for manual follow up.
export const codOrderConfirmation: WorkflowTemplate = {
  key: 'cod_order_confirmation',
  name: 'COD order confirmation',
  description:
    'Sends a Confirm or Cancel prompt for every cash on delivery order, tags confirmed orders, cancels declined ones and reminds once before tagging the order cod-unconfirmed.',
  category: 'cod',
  triggerType: 'order.created',
  messageTemplates: [
    {
      input: 'templateName',
      variables: ['customer first name', 'order number', 'order amount'],
      buttons: ['Confirm (quick reply)', 'Cancel (quick reply)'],
    },
    {
      input: 'reminderTemplateName',
      variables: ['customer first name', 'order number'],
      buttons: ['Confirm (quick reply)', 'Cancel (quick reply)'],
    },
  ],
  inputs: [
    CHANNEL_INPUT,
    templateNameInput('templateName', 'Approved template with Confirm and Cancel quick replies'),
    templateNameInput('reminderTemplateName', 'Approved reminder template with the same buttons'),
    LANGUAGE_INPUT,
    numberInput('replyTimeoutHours', 'Hours to wait for the first answer', 24, 1, 72),
    numberInput('reminderTimeoutHours', 'Hours to wait after the reminder', 24, 1, 72),
  ],
  build(inputs) {
    const replyTimeout = num(inputs, 'replyTimeoutHours') * HOUR;
    return {
      name: 'COD order confirmation',
      description: codOrderConfirmation.description,
      triggerType: 'order.created',
      triggerConfig: { filters: COD_FILTER },
      definition: {
        entryNodeId: 'trigger',
        nodes: [
          trigger('order.created', { filters: COD_FILTER }),
          sendTemplate('ask', inputs, 'templateName', [FIRST_NAME, ORDER_NUMBER, ORDER_AMOUNT], {
            quickReplyPayloads: COD_REPLIES,
            name: 'Ask to confirm',
          }),
          node('await', 'wait_for_reply', { replyIds: COD_REPLIES, timeoutSeconds: replyTimeout }),
          node('choice', 'branch', { expression: 'context.reply.id', cases: COD_REPLIES }),
          node('confirmed', 'shopify_tag_order', { tags: ['cod-confirmed'] }, 'Tag confirmed'),
          node(
            'cancelled',
            'shopify_cancel_order',
            { reason: 'customer', tags: ['cod-cancelled'] },
            'Cancel order',
          ),
          sendTemplate('remind', inputs, 'reminderTemplateName', [FIRST_NAME, ORDER_NUMBER], {
            quickReplyPayloads: COD_REPLIES,
            name: 'Reminder',
          }),
          // The customer may answer on the original message, so the reminder wait accepts
          // replies quoting any message.
          node('awaitReminder', 'wait_for_reply', {
            replyIds: COD_REPLIES,
            timeoutSeconds: num(inputs, 'reminderTimeoutHours') * HOUR,
            matchRepliedMessage: false,
          }),
          node(
            'unconfirmed',
            'shopify_tag_order',
            { tags: ['cod-unconfirmed'] },
            'Tag unconfirmed',
          ),
          END,
        ],
        edges: edges([
          ['trigger', 'ask'],
          ['ask', 'await'],
          ['await', 'choice'],
          ['await', 'remind', 'timeout'],
          ['choice', 'confirmed', COD_CONFIRM_REPLY],
          ['choice', 'cancelled', COD_CANCEL_REPLY],
          ['choice', 'done', 'default'],
          ['confirmed', 'done'],
          ['cancelled', 'done'],
          ['remind', 'awaitReminder'],
          ['awaitReminder', 'choice'],
          ['awaitReminder', 'unconfirmed', 'timeout'],
          ['unconfirmed', 'done'],
        ]),
      },
    };
  },
};

// Offers COD buyers a payment link (optionally discounted) shortly after the order. The flow
// ends when Razorpay reports the link paid or the link expires.
export const codToPrepaid: WorkflowTemplate = {
  key: 'cod_to_prepaid',
  name: 'COD to prepaid conversion',
  description:
    'Waits a few minutes after a cash on delivery order, sends a Razorpay payment link with an optional prepaid discount and ends once the payment arrives.',
  category: 'cod',
  triggerType: 'order.created',
  messageTemplates: [
    {
      input: 'templateName',
      variables: ['customer first name', 'order number', 'payment link', 'amount to pay'],
    },
  ],
  inputs: [
    CHANNEL_INPUT,
    templateNameInput('templateName', 'Approved template that carries the payment link'),
    LANGUAGE_INPUT,
    numberInput('delayMinutes', 'Minutes to wait after the order is placed', 10, 1, 1440),
    numberInput('discountPercent', 'Prepaid discount in percent (0 for none)', 0, 0, 50, 'number'),
    numberInput('linkExpiryHours', 'Hours the payment link stays valid', 24, 1, 168),
  ],
  build(inputs) {
    const expiryHours = num(inputs, 'linkExpiryHours');
    return {
      name: 'COD to prepaid conversion',
      description: codToPrepaid.description,
      triggerType: 'order.created',
      triggerConfig: { filters: COD_FILTER },
      definition: {
        entryNodeId: 'trigger',
        nodes: [
          trigger('order.created', { filters: COD_FILTER }),
          node('delay', 'wait', { durationSeconds: num(inputs, 'delayMinutes') * 60 }),
          node('link', 'razorpay_payment_link', {
            discountPercent: num(inputs, 'discountPercent'),
            expiresInHours: expiryHours,
            saveAs: 'paymentLink',
          }),
          sendTemplate('offer', inputs, 'templateName', [
            FIRST_NAME,
            ORDER_NUMBER,
            '{{context.paymentLink.shortUrl}}',
            '{{context.paymentLink.currency}} {{context.paymentLink.amount}}',
          ]),
          node('paid', 'wait', {
            untilEvent: { event: 'order.prepaid_converted', timeoutSeconds: expiryHours * HOUR },
          }),
          END,
        ],
        edges: edges([
          ['trigger', 'delay'],
          ['delay', 'link'],
          ['link', 'offer'],
          ['offer', 'paid'],
          ['paid', 'done'],
        ]),
      },
    };
  },
};
