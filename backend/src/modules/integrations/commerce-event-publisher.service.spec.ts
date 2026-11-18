import { Integration } from '@prisma/client';
import { parseShopifyWebhook } from './connectors/shopify/shopify.parser';
import { parseRazorpayWebhook } from './connectors/razorpay/razorpay.connector';
import { CommerceEventPublisher } from './commerce-event-publisher.service';
import { IntegrationActionRejectedError, IntegrationRetryableError } from './integrations.errors';
import { codOrderPayload, paymentLinkPaidPayload, refundPayload } from './testing/shopify-fixtures';

const integration = { id: 'shop-1', organizationId: 'org', provider: 'SHOPIFY' } as Integration;

function setup(overrides: { addOrderTags?: jest.Mock } = {}) {
  const events = { publish: jest.fn() };
  const commerce = {
    resolveContact: jest.fn(async (_org: string, contact: { phone?: string }) =>
      contact.phone ? { id: 'contact-1' } : null,
    ),
    applyOrder: jest.fn(),
  };
  const actions = {
    getShopifyOrder: jest.fn().mockResolvedValue(codOrderPayload()),
    addOrderTags: overrides.addOrderTags ?? jest.fn().mockResolvedValue({}),
  };
  const publisher = new CommerceEventPublisher(
    events as never,
    commerce as never,
    actions as never,
  );
  return { publisher, events, commerce, actions };
}

describe('CommerceEventPublisher', () => {
  it('fetches the order to find the customer of a refund', async () => {
    const { publisher, actions } = setup();
    const [refund] = parseShopifyWebhook(refundPayload(), { 'x-shopify-topic': 'refunds/create' });
    const contact = await publisher.resolveContact(integration, refund);
    expect(actions.getShopifyOrder).toHaveBeenCalledWith('org', 'shop-1', '5612345678901');
    expect(contact).toEqual({ id: 'contact-1' });
  });

  it('publishes refund.created with the order payload', async () => {
    const { publisher, events } = setup();
    const [refund] = parseShopifyWebhook(refundPayload(), { 'x-shopify-topic': 'refunds/create' });
    expect(await publisher.publish(integration, refund, 'contact-1')).toBe(true);
    expect(events.publish).toHaveBeenCalledWith(
      'refund.created',
      'org',
      expect.objectContaining({
        orderId: '5612345678901',
        refundId: '9312345678901',
        refundAmount: 1349,
      }),
    );
  });

  it('tags the order and publishes order.prepaid_converted', async () => {
    const { publisher, events, actions } = setup();
    const [paid] = parseRazorpayWebhook(
      paymentLinkPaidPayload({
        orderId: '77',
        shopifyIntegrationId: 'shop-1',
        phone: '+919800000001',
      }),
      {},
    );
    await publisher.publish({ ...integration, provider: 'RAZORPAY', id: 'rzp' }, paid, 'contact-1');
    expect(actions.addOrderTags).toHaveBeenCalledWith('org', 'shop-1', '77', ['prepaid-converted']);
    expect(events.publish).toHaveBeenCalledWith(
      'order.prepaid_converted',
      'org',
      expect.objectContaining({
        orderId: '77',
        amount: 1424.05,
        paymentLinkId: 'plink_PaidLink001',
      }),
    );
  });

  it('still publishes when tagging is rejected but retries transient failures', async () => {
    const [paid] = parseRazorpayWebhook(
      paymentLinkPaidPayload({ orderId: '77', phone: '+919800000001' }),
      {},
    );
    const rejected = setup({
      addOrderTags: jest.fn().mockRejectedValue(new IntegrationActionRejectedError('no')),
    });
    await rejected.publisher.publish(integration, paid, 'contact-1');
    expect(rejected.events.publish).toHaveBeenCalled();
    const transient = setup({
      addOrderTags: jest.fn().mockRejectedValue(new IntegrationRetryableError('503')),
    });
    await expect(
      transient.publisher.publish(integration, paid, 'contact-1'),
    ).rejects.toBeInstanceOf(IntegrationRetryableError);
    expect(transient.events.publish).not.toHaveBeenCalled();
  });
});
