import { IntegrationCommerceService } from '../src/modules/integrations/integration-commerce.service';
import { CommerceFlowHarness } from '../src/modules/automation/testing/commerce-flow-harness';
import {
  paymentLinkPaidPayload,
  prepaidOrderPayload,
} from '../src/modules/integrations/testing/shopify-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

const SECRET = 'store-webhook-secret';
const CONFIRM = { id: 'cod_confirm', title: 'Confirm' };
const CANCEL = { id: 'cod_cancel', title: 'Cancel' };

describe('Commerce flows (e2e)', () => {
  const t = new TestApp();
  const h = new CommerceFlowHarness();
  let tenant: TestTenant;
  let channelId: string;
  let stores: { shopId: string; razorpayId: string };

  beforeAll(async () => {
    await t.init(h.overrides);
    await t.resetDatabase();
    await h.start(t.app);
    tenant = await t.createTenant();
    channelId = (await t.createMockChannel(tenant.organizationId)).id;
    stores = await h.connectStores(t.app, tenant.organizationId, SECRET);
  });

  afterAll(async () => {
    await h.close();
    await t.close();
  });

  const deliver = (provider: 'shopify' | 'razorpay', payload: object, topic = '') =>
    h.deliver(() => t.http(), t.app, provider, payload, topic);
  const codOrder = (id: number, phone: string) => h.codOrder(() => t.http(), t.app, id, phone);
  const status = (id: string) => h.status(t.app, id);
  const install = (key: string, inputs: Record<string, unknown>, headers = tenant.headers) =>
    h.install(() => t.http(), headers, key, { channelId, templateName: 'tpl_main', ...inputs });

  const archive = (id: string) =>
    t.http().post(`/api/v1/automations/${id}/archive`).set(tenant.headers).expect(200);

  it('lists templates with their inputs and rejects bad installs', async () => {
    const res = await t.http().get('/api/v1/automations/templates').set(tenant.headers).expect(200);
    const cod = res.body.items.find((i: { key: string }) => i.key === 'cod_order_confirmation');
    expect(cod.inputs.map((i: { key: string }) => i.key)).toEqual(
      expect.arrayContaining(['channelId', 'templateName', 'reminderTemplateName']),
    );
    expect(res.body.items).toHaveLength(9);
    await t
      .http()
      .post('/api/v1/automations/templates/nope/install')
      .set(tenant.headers)
      .send({ inputs: {} })
      .expect(404);
    const bad = await t
      .http()
      .post('/api/v1/automations/templates/cod_order_confirmation/install')
      .set(tenant.headers)
      .send({ inputs: { channelId: 'x' } })
      .expect(422);
    expect(bad.body.error.details.errors).toContain('channelId must be a UUID');
  });

  let codWorkflow: string;

  it('confirms a COD order through a quick reply and tags it in Shopify', async () => {
    codWorkflow = await install('cod_order_confirmation', { reminderTemplateName: 'tpl_remind' });
    await codOrder(9001, '+919811000001');
    const execution = await h.waitForExecution(t.app, { workflowId: codWorkflow });
    await h.drain(execution.id);
    const [ask] = h.messagesFor(execution.id);
    expect(ask).toMatchObject({ channelId, type: 'TEMPLATE', template: { name: 'tpl_main' } });
    expect((ask.template as { components: unknown[] }).components).toEqual(
      expect.arrayContaining([
        { type: 'body', parameters: expect.arrayContaining([{ type: 'text', value: '#9001' }]) },
        expect.objectContaining({ subType: 'quick_reply', index: 1 }),
      ]),
    );
    expect(await status(execution.id)).toBe('WAITING');

    // A free text message does not count as an answer.
    h.publishReply(t.app, tenant.organizationId, execution.contactId!, null, null);
    await new Promise((r) => setTimeout(r, 150));
    expect(await status(execution.id)).toBe('WAITING');

    h.publishReply(t.app, tenant.organizationId, execution.contactId!, CONFIRM, 'msg-1');
    await new Promise((r) => setTimeout(r, 150));
    await h.drain(execution.id);
    expect(await status(execution.id)).toBe('COMPLETED');
    const [tag] = h.graphqlCalls('tagsAdd');
    expect(tag.body.variables).toEqual({ id: 'gid://shopify/Order/9001', tags: ['cod-confirmed'] });
    expect(tag.headers).toEqual({ 'X-Shopify-Access-Token': 'shpat_test' });
  });

  it('does not message twice when the same order is delivered again', async () => {
    const before = h.messages.length;
    await codOrder(9001, '+919811000001');
    await new Promise((r) => setTimeout(r, 200));
    expect(await t.prisma.workflowExecution.count({ where: { workflowId: codWorkflow } })).toBe(1);
    expect(h.messages.length).toBe(before);
    const contact = await t.prisma.contact.findFirstOrThrow({
      where: { phoneE164: '+919811000001' },
    });
    expect(contact.orderCount).toBe(1);
  });

  it('cancels the order in Shopify when the customer taps Cancel', async () => {
    await codOrder(9002, '+919811000002');
    const execution = await h.waitForExecution(t.app, {
      workflowId: codWorkflow,
      contact: { phoneE164: '+919811000002' },
    });
    await h.drain(execution.id);
    const lastMessage = h.messagesFor(execution.id).length;
    h.publishReply(
      t.app,
      tenant.organizationId,
      execution.contactId!,
      CANCEL,
      `msg-${h.messages.length}`,
    );
    await new Promise((r) => setTimeout(r, 150));
    await h.drain(execution.id);
    expect(await status(execution.id)).toBe('COMPLETED');
    expect(h.calls('/orders/9002/cancel.json', 'POST')[0].body).toEqual({
      reason: 'customer',
      email: false,
    });
    expect(h.graphqlCalls('tagsAdd').at(-1)?.body.variables).toMatchObject({
      tags: ['cod-cancelled'],
    });
    expect(h.messagesFor(execution.id)).toHaveLength(lastMessage);
  });

  it('reminds once, then tags the order unconfirmed', async () => {
    await codOrder(9003, '+919811000003');
    const execution = await h.waitForExecution(t.app, {
      workflowId: codWorkflow,
      contact: { phoneE164: '+919811000003' },
    });
    await h.drain(execution.id);
    await h.fireTimeout(execution.id);
    await h.drain(execution.id);
    const sent = h.messagesFor(execution.id);
    expect(sent.map((m) => (m.template as { name: string }).name)).toEqual([
      'tpl_main',
      'tpl_remind',
    ]);
    await h.fireTimeout(execution.id);
    await h.drain(execution.id);
    expect(await status(execution.id)).toBe('COMPLETED');
    expect(h.graphqlCalls('tagsAdd').at(-1)?.body.variables).toMatchObject({
      id: 'gid://shopify/Order/9003',
      tags: ['cod-unconfirmed'],
    });
  });

  it('stops a waiting order flow when Shopify reports the order cancelled', async () => {
    const payload = await codOrder(9004, '+919811000004');
    const execution = await h.waitForExecution(t.app, {
      workflowId: codWorkflow,
      contact: { phoneE164: '+919811000004' },
    });
    await h.drain(execution.id);
    expect(
      await deliver(
        'shopify',
        { ...payload, cancelled_at: new Date().toISOString(), cancel_reason: 'customer' },
        'orders/cancelled',
      ),
    ).toBe('PROCESSED');
    await new Promise((r) => setTimeout(r, 150));
    const row = await t.prisma.workflowExecution.findUniqueOrThrow({ where: { id: execution.id } });
    expect(row).toMatchObject({ status: 'CANCELLED', error: 'ORDER_CANCELLED' });
    // The pending reply timeout was removed; a stale copy of it is a no-op.
    expect(
      await h.queue.getJob(`execution:${execution.id}:timeout-${row.stepCount + 1}`),
    ).toBeUndefined();
    const stale = {
      name: 'wait_timeout',
      data: { executionId: execution.id, nodeId: 'remind', sequence: row.stepCount + 1 },
    };
    expect(await h.processor.process(stale as never)).toBe('skipped');
    expect(h.messagesFor(execution.id)).toHaveLength(1);
    await archive(codWorkflow);
  });

  it('recovers abandoned carts and stops once the shopper orders', async () => {
    const cartWorkflow = await install('abandoned_cart_recovery', {
      discountTemplateName: 'tpl_discount',
    });
    const commerce = t.app.get(IntegrationCommerceService);
    const cart = (checkoutId: string, phone: string) =>
      commerce.emitCartAbandoned({
        integrationId: stores.shopId,
        organizationId: tenant.organizationId,
        checkoutId,
        contact: { phone, firstName: 'Kabir' },
        amount: 999,
        currency: 'INR',
        items: [],
        createdAt: new Date().toISOString(),
        abandonedCheckoutUrl: `https://acme.myshopify.com/checkouts/${checkoutId}/recover`,
      });

    await cart('chk-buy', '+919811000005');
    const buyer = await h.waitForExecution(t.app, { workflowId: cartWorkflow });
    await h.drain(buyer.id);
    expect(await status(buyer.id)).toBe('WAITING');
    const order = prepaidOrderPayload();
    order.customer = { id: 1, first_name: 'Kabir', phone: '+919811000005' };
    expect(await deliver('shopify', order, 'orders/create')).toBe('PROCESSED');
    await new Promise((r) => setTimeout(r, 150));
    await h.drain(buyer.id);
    expect(await status(buyer.id)).toBe('COMPLETED');
    expect(h.messagesFor(buyer.id)).toHaveLength(0);

    await cart('chk-idle', '+919811000006');
    const idle = await h.waitForExecution(t.app, {
      workflowId: cartWorkflow,
      contact: { phoneE164: '+919811000006' },
    });
    await h.drain(idle.id);
    await h.fireTimeout(idle.id);
    await h.drain(idle.id);
    await h.fireTimeout(idle.id);
    await h.drain(idle.id);
    const [reminder, offer] = h.messagesFor(idle.id);
    expect(
      (reminder.template as { components: Array<{ parameters: unknown[] }> }).components[0]
        .parameters[1],
    ).toEqual({
      type: 'text',
      value: expect.stringMatching(/^https:\/\/qr\.test\/l\//),
    });
    const code = h.graphqlCalls('discountCodeBasicCreate')[0].body.variables as {
      basicCodeDiscount: { code: string };
    };
    expect(JSON.stringify(offer.template)).toContain(code.basicCodeDiscount.code);
    expect(await status(idle.id)).toBe('COMPLETED');
    await archive(cartWorkflow);
  });

  it('converts a COD order to prepaid through a Razorpay payment link', async () => {
    const prepaidWorkflow = await install('cod_to_prepaid', { discountPercent: 5 });
    await codOrder(9005, '+919811000007');
    const execution = await h.waitForExecution(t.app, { workflowId: prepaidWorkflow });
    await h.drain(execution.id);
    const [linkCall] = h.calls('api.razorpay.com/v1/payment_links', 'POST');
    expect(linkCall.body).toMatchObject({
      amount: 142405,
      currency: 'INR',
      reference_id: '9005',
      notify: { sms: false, email: false },
      notes: { orderId: '9005', shopifyIntegrationId: stores.shopId },
    });
    expect(JSON.stringify(h.messagesFor(execution.id)[0].template)).toContain(
      'https://rzp.io/i/e2e',
    );
    expect(await status(execution.id)).toBe('WAITING');
    const paid = paymentLinkPaidPayload({
      orderId: '9005',
      shopifyIntegrationId: stores.shopId,
      phone: '+919811000007',
    });
    expect(await deliver('razorpay', paid)).toBe('PROCESSED');
    await new Promise((r) => setTimeout(r, 150));
    await h.drain(execution.id);
    expect(await status(execution.id)).toBe('COMPLETED');
    expect(h.graphqlCalls('tagsAdd').at(-1)?.body.variables).toEqual({
      id: 'gid://shopify/Order/9005',
      tags: ['prepaid-converted'],
    });
  });

  it('enforces the workflow plan limit on install', async () => {
    const other = await t.createTenant();
    await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(other.headers)
      .send({ planKey: 'free', billingInterval: 'MONTHLY' })
      .expect(200);
    const otherChannel = (await t.createMockChannel(other.organizationId)).id;
    const attempt = () =>
      t
        .http()
        .post('/api/v1/automations/templates/order_confirmation/install')
        .set(other.headers)
        .send({ inputs: { channelId: otherChannel, templateName: 'tpl' } });
    for (let i = 0; i < 3; i += 1) await attempt().expect(201);
    const blocked = await attempt().expect(402);
    expect(blocked.body.error.code).toBe('PLAN_LIMIT_EXCEEDED');
  });
});
