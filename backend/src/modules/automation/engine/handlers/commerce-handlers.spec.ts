import { IntegrationRetryableError } from '../../../integrations/integrations.errors';
import { IntegrationActionRejectedError } from '../../../integrations/integrations.errors';
import { RetryableStepError, TerminalStepError } from '../node-handler.interface';
import { discountedAmount, RazorpayPaymentLinkHandler } from './razorpay-payment-link.handler';
import { SendMessageHandler } from './send-message.handler';
import { ShopifyCreateDiscountHandler } from './shopify-discount.handler';
import { ShopifyCancelOrderHandler, ShopifyTagOrderHandler } from './shopify-order.handlers';
import { WaitForReplyHandler } from './wait-for-reply.handler';

const SHOPIFY_EVENT = {
  name: 'order.created',
  payload: {
    orderId: '5612',
    integrationId: 'shop-int',
    provider: 'SHOPIFY',
    amount: 1499,
    currency: 'INR',
  },
};

function ctx(type: string, config: Record<string, unknown>, context: Record<string, unknown> = {}) {
  const contact = {
    id: 'c1',
    firstName: 'Priya',
    fullName: 'Priya Sharma',
    phoneE164: '+919876500001',
    email: null,
  };
  return {
    node: { id: 'n', type, config },
    execution: {
      id: 'x1',
      organizationId: 'org',
      conversationId: null,
      context,
      triggerEvent: SHOPIFY_EVENT,
    },
    contact,
    sequence: 4,
    evaluation: { now: '', contact, event: SHOPIFY_EVENT, context },
  } as never;
}

describe('commerce node handlers', () => {
  it('tags the order from the trigger event integration', async () => {
    const actions = { addOrderTags: jest.fn().mockResolvedValue({}) };
    const result = await new ShopifyTagOrderHandler(actions as never).execute(
      ctx('shopify_tag_order', { tags: ['cod-confirmed'] }),
    );
    expect(actions.addOrderTags).toHaveBeenCalledWith('org', 'shop-int', '5612', ['cod-confirmed']);
    expect(result.output).toEqual({ orderId: '5612', tags: ['cod-confirmed'] });
  });

  it('marks the execution before cancelling and tags afterwards', async () => {
    const calls: string[] = [];
    const prisma = {
      workflowExecution: { updateMany: jest.fn(async () => void calls.push('mark')) },
    };
    const actions = {
      cancelOrder: jest.fn(async () => (calls.push('cancel'), { alreadyCancelled: false })),
      addOrderTags: jest.fn(async () => void calls.push('tag')),
    };
    const result = await new ShopifyCancelOrderHandler(actions as never, prisma as never).execute(
      ctx('shopify_cancel_order', { tags: ['cod-cancelled'] }),
    );
    expect(calls).toEqual(['mark', 'cancel', 'tag']);
    expect(actions.cancelOrder).toHaveBeenCalledWith('org', 'shop-int', '5612', 'customer');
    expect(result.contextPatch).toEqual({ orderCancelledByFlow: '5612' });
  });

  it('maps integration failures onto step errors', async () => {
    const retry = {
      addOrderTags: jest.fn().mockRejectedValue(new IntegrationRetryableError('429')),
    };
    await expect(
      new ShopifyTagOrderHandler(retry as never).execute(ctx('shopify_tag_order', { tags: ['a'] })),
    ).rejects.toBeInstanceOf(RetryableStepError);
    const rejected = {
      addOrderTags: jest.fn().mockRejectedValue(new IntegrationActionRejectedError('no')),
    };
    await expect(
      new ShopifyTagOrderHandler(rejected as never).execute(
        ctx('shopify_tag_order', { tags: ['a'] }),
      ),
    ).rejects.toBeInstanceOf(TerminalStepError);
  });

  it('saves created discount codes under saveAs', async () => {
    const actions = {
      createDiscountCode: jest
        .fn()
        .mockResolvedValue({ id: 'd1', code: 'CARTAB12CD34', endsAt: 'later' }),
    };
    const result = await new ShopifyCreateDiscountHandler(actions as never).execute(
      ctx('shopify_create_discount', {
        title: 'Back',
        percentage: 10,
        expiresInHours: 24,
        saveAs: 'discount',
      }),
    );
    expect(actions.createDiscountCode).toHaveBeenCalledWith('org', 'shop-int', {
      title: 'Back',
      percentage: 10,
      fixedAmount: undefined,
      usageLimit: 1,
      expiresInHours: 24,
      prefix: undefined,
    });
    expect(result.contextPatch).toEqual({
      discount: { code: 'CARTAB12CD34', endsAt: 'later', id: 'd1' },
    });
  });

  it('creates a discounted payment link with the Shopify store in the notes', async () => {
    const actions = {
      createPaymentLink: jest.fn().mockResolvedValue({
        id: 'plink_1',
        shortUrl: 'https://rzp.io/i/a',
        amount: 1424.05,
        currency: 'INR',
        expireBy: null,
      }),
    };
    const result = await new RazorpayPaymentLinkHandler(actions as never).execute(
      ctx('razorpay_payment_link', {
        discountPercent: 5,
        expiresInHours: 24,
        saveAs: 'paymentLink',
      }),
    );
    const [org, integrationId, input] = actions.createPaymentLink.mock.calls[0];
    expect([org, integrationId]).toEqual(['org', null]);
    expect(input).toMatchObject({
      amount: 1424.05,
      currency: 'INR',
      referenceId: '5612',
      customer: { name: 'Priya Sharma', contact: '+919876500001' },
      notes: {
        orderId: '5612',
        shopifyIntegrationId: 'shop-int',
        contactId: 'c1',
        executionId: 'x1',
      },
    });
    expect(result.contextPatch).toMatchObject({
      paymentLink: { shortUrl: 'https://rzp.io/i/a', originalAmount: 1499 },
    });
    expect(discountedAmount(999, 10)).toBe(899.1);
  });

  it('waits for listed replies on the last sent message with a timeout edge', async () => {
    const result = await new WaitForReplyHandler().execute(
      ctx(
        'wait_for_reply',
        { replyIds: ['ok_{{event.payload.orderId}}'], timeoutSeconds: 600 },
        { lastMessageId: 'm9' },
      ),
    );
    expect(result.wait).toMatchObject({
      kind: 'event',
      untilEvent: 'message.received',
      replyIds: ['ok_5612'],
      contextMessageId: 'm9',
      timeoutEdge: 'timeout',
    });
    expect(result.contextPatch).toEqual({ reply: null });
  });

  it('fills quick reply payloads and tracks URL variables', async () => {
    const messaging = { enqueue: jest.fn().mockResolvedValue({ id: 'm1' }) };
    const links = {
      createTrackedLink: jest.fn().mockResolvedValue({ shortUrl: 'https://qr.example/l/abc' }),
      rewriteText: jest.fn(),
    };
    await new SendMessageHandler(messaging as never, links as never).execute(
      ctx('send_message', {
        channelId: 'ch',
        type: 'TEMPLATE',
        trackLinks: true,
        template: {
          name: 'ship',
          language: 'en',
          variables: ['{{contact.firstName}}', 'https://track.example/1'],
          quickReplyPayloads: ['ok'],
        },
      }),
    );
    expect(links.createTrackedLink).toHaveBeenCalledWith('https://track.example/1', {
      organizationId: 'org',
      contactId: 'c1',
      workflowExecutionId: 'x1',
    });
    expect(messaging.enqueue.mock.calls[0][0].template.components).toEqual([
      {
        type: 'body',
        parameters: [
          { type: 'text', value: 'Priya' },
          { type: 'text', value: 'https://qr.example/l/abc' },
        ],
      },
      {
        type: 'button',
        subType: 'quick_reply',
        index: 0,
        parameters: [{ type: 'payload', value: 'ok' }],
      },
    ]);
  });
});
