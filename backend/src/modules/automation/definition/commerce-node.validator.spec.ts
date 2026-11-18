import { validateNodeConfig } from './node-config.validator';
import { validateWorkflowDefinition } from './workflow-definition.validator';
import { NodeType } from './workflow-definition.types';

const UUID = '33333333-3333-4333-8333-333333333333';
const errorsFor = (type: NodeType, config: Record<string, unknown>) =>
  validateNodeConfig({ id: 'n', type, config });

describe('commerce node config validation', () => {
  it('validates wait_for_reply', () => {
    expect(errorsFor('wait_for_reply', { replyIds: ['yes', 'no'], timeoutSeconds: 3600 })).toEqual(
      [],
    );
    expect(errorsFor('wait_for_reply', { replyIds: [], timeoutSeconds: 3600 })).toContain(
      'replyIds must be 1 to 10 non empty strings',
    );
    expect(errorsFor('wait_for_reply', { replyIds: ['a', 'a'], timeoutSeconds: 10 })).toEqual([
      'replyIds must be unique',
      'timeoutSeconds must be an integer between 60 and 7776000',
    ]);
  });

  it('validates Shopify order nodes', () => {
    expect(errorsFor('shopify_tag_order', { tags: ['cod-confirmed'] })).toEqual([]);
    expect(errorsFor('shopify_tag_order', { tags: ['a,b'], integrationId: 'x' })).toEqual([
      'integrationId must be a UUID when present',
      'tags must be 1 to 10 tags of at most 40 characters without commas',
    ]);
    expect(errorsFor('shopify_cancel_order', { reason: 'customer', integrationId: UUID })).toEqual(
      [],
    );
    expect(errorsFor('shopify_cancel_order', { reason: 'bored' })[0]).toContain(
      'reason must be one of',
    );
    expect(errorsFor('shopify_add_note', { note: '' })).toEqual([
      'note is required (max 2000 characters)',
    ]);
  });

  it('validates discount and payment link nodes', () => {
    const discount = { title: 'Back', percentage: 10, expiresInHours: 48, saveAs: 'discount' };
    expect(errorsFor('shopify_create_discount', discount)).toEqual([]);
    expect(errorsFor('shopify_create_discount', { ...discount, fixedAmount: 100 })).toContain(
      'exactly one of percentage or fixedAmount is required',
    );
    expect(
      errorsFor('shopify_create_discount', { ...discount, saveAs: '1x', prefix: 'a b' }),
    ).toEqual([
      'saveAs is required and must be an identifier (letters, digits, underscore)',
      'prefix may only contain letters, digits, dash and underscore (max 20)',
    ]);
    expect(errorsFor('razorpay_payment_link', { saveAs: 'link', discountPercent: 5 })).toEqual([]);
    expect(
      errorsFor('razorpay_payment_link', {
        saveAs: 'link',
        discountPercent: 95,
        callbackUrl: 'http://x',
      }),
    ).toEqual([
      'discountPercent must be a number between 0 and 90',
      'callbackUrl must be an https URL',
    ]);
  });

  it('validates send_message quick replies and link tracking', () => {
    const base = { channelId: UUID, type: 'TEMPLATE', template: { name: 't', language: 'en' } };
    expect(
      errorsFor('send_message', {
        ...base,
        trackLinks: true,
        template: { ...base.template, quickReplyPayloads: ['cod_confirm'] },
      }),
    ).toEqual([]);
    expect(
      errorsFor('send_message', {
        ...base,
        trackLinks: 'yes',
        template: { ...base.template, quickReplyPayloads: [] },
      }),
    ).toEqual([
      'template.quickReplyPayloads must be 1 to 10 strings of at most 256 characters',
      'trackLinks must be a boolean',
    ]);
  });

  it('requires reply and timeout edges on wait_for_reply', () => {
    const definition = (edges: Array<Record<string, unknown>>) => ({
      entryNodeId: 't',
      nodes: [
        { id: 't', type: 'trigger', config: { type: 'order.created' } },
        { id: 'w', type: 'wait_for_reply', config: { replyIds: ['ok'], timeoutSeconds: 600 } },
        { id: 'e', type: 'end', config: {} },
      ],
      edges: [{ id: 'e0', from: 't', to: 'w' }, ...edges],
    });
    expect(
      validateWorkflowDefinition(
        definition([
          { id: 'e1', from: 'w', to: 'e' },
          { id: 'e2', from: 'w', to: 'e', when: 'timeout' },
        ]),
      ).valid,
    ).toBe(true);
    const missing = validateWorkflowDefinition(definition([{ id: 'e1', from: 'w', to: 'e' }]));
    expect(missing.errors.map((e) => e.message)).toEqual([
      'Wait for reply w needs an edge with when "timeout"',
    ]);
    const noReply = validateWorkflowDefinition(
      definition([{ id: 'e2', from: 'w', to: 'e', when: 'timeout' }]),
    );
    expect(noReply.errors.map((e) => e.message)).toEqual([
      'Wait for reply w needs an unlabeled edge for replies',
    ]);
  });

  it('accepts the new commerce triggers and waitable events', () => {
    for (const type of [
      'order.cancelled',
      'order.shipped',
      'order.out_for_delivery',
      'refund.created',
      'order.prepaid_converted',
    ]) {
      expect(errorsFor('trigger', { type })).toEqual([]);
    }
    expect(
      errorsFor('wait', { untilEvent: { event: 'order.prepaid_converted', timeoutSeconds: 60 } }),
    ).toEqual([]);
  });
});
