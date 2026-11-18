import { EventEmitter2 } from '@nestjs/event-emitter';
import { MetaGraphClient } from '../src/modules/channels/providers/meta-cloud/meta-graph.client';
import { OutboundSendHandler } from '../src/modules/messaging/outbound-send.handler';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import { inviteMember } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';
import {
  fakeGraph,
  graphCalls,
  leadFlow,
  META_FLOW,
  metaInbound,
  nfmReply,
  PHONE,
  remote,
  WABA,
} from './whatsapp-flows.harness';

describe('WhatsApp Flows (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let other: TestTenant;
  let channelId: string;
  let flowId: string;
  let sentFlowMessage: { id: string; providerMessageId: string; token: string };
  const completed: Array<Record<string, unknown>> = [];
  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    headers = tenant.headers,
  ) => t.http()[method](`/api/v1${path}`).set(headers);
  const dispatch = (body: unknown) =>
    t.app
      .get(WebhookDispatchService, { strict: false })
      .dispatch({ provider: 'META_CLOUD', body, receivedAt: new Date().toISOString() });

  beforeAll(async () => {
    await t.init((b) => b.overrideProvider(MetaGraphClient).useValue(fakeGraph));
    await t.resetDatabase();
    tenant = await t.createTenant();
    other = await t.createTenant();
    const channel = await call('post', '/channels/meta-cloud')
      .send({
        name: 'Acme',
        wabaId: WABA,
        phoneNumberId: PHONE,
        accessToken: 'EAAG-flows-token-0001',
      })
      .expect(201);
    channelId = channel.body.id;
    expect(channel.body.status).toBe('CONNECTED');
    t.app
      .get(EventEmitter2)
      .on('whatsapp_flow.completed', (e: { payload: Record<string, unknown> }) =>
        completed.push(e.payload),
      );
  });

  afterAll(async () => {
    await t.close();
  });

  it('validates definitions and creates drafts on Meta Cloud channels only', async () => {
    const invalid = await call('post', '/whatsapp-flows')
      .send({ channelId, name: 'bad', categories: ['SURVEY'], definition: { version: 6 } })
      .expect(422);
    expect(invalid.body.error.details.errors).toContain('version must be a string such as "6.0"');
    await call('post', '/whatsapp-flows')
      .send({ channelId, name: 'x', categories: ['PARTY'], definition: leadFlow })
      .expect(400);
    const mock = await call('post', '/channels/mock').send({ name: 'Mock' }).expect(201);
    const wrong = await call('post', '/whatsapp-flows')
      .send({ channelId: mock.body.id, name: 'lead', categories: ['SURVEY'], definition: leadFlow })
      .expect(422);
    expect(wrong.body.error.code).toBe('FLOW_CHANNEL_UNSUPPORTED');
    const created = await call('post', '/whatsapp-flows')
      .send({
        channelId,
        name: 'lead_capture',
        categories: ['LEAD_GENERATION'],
        definition: leadFlow,
      })
      .expect(201);
    flowId = created.body.id;
    expect(created.body).toMatchObject({ status: 'DRAFT', metaFlowId: null });
    const dup = await call('post', '/whatsapp-flows')
      .send({ channelId, name: 'lead_capture', categories: ['SURVEY'], definition: leadFlow })
      .expect(409);
    expect(dup.body.error.code).toBe('FLOW_EXISTS');
    const list = await call('get', `/whatsapp-flows?channelId=${channelId}`).expect(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ id: flowId }] });
  });

  it('syncs to Meta, blocks publishing on validation errors and publishes once clean', async () => {
    remote.validationErrors = [{ error: 'INVALID_PROPERTY_VALUE', message: 'Bad type' }];
    graphCalls.length = 0;
    const synced = await call('post', `/whatsapp-flows/${flowId}/sync`).expect(200);
    expect(synced.body).toMatchObject({
      metaStatus: 'DRAFT',
      flow: { metaFlowId: META_FLOW, status: 'DRAFT' },
      validationErrors: [{ error: 'INVALID_PROPERTY_VALUE', message: 'Bad type' }],
    });
    expect(graphCalls.map((c) => c.path)).toEqual([
      `${WABA}/flows`,
      `${META_FLOW}/assets`,
      META_FLOW,
    ]);
    expect(graphCalls[0].options.body).toEqual({
      name: 'lead_capture',
      categories: ['LEAD_GENERATION'],
    });
    const upload = graphCalls[1].options;
    expect(String((upload.headers as Record<string, string>)['content-type'])).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    expect(upload.body).toContain('filename="flow.json"');
    expect(upload.body).toContain('"screens"');
    expect(upload.body).not.toContain('"whatsapp_communication_engine"');
    const blocked = await call('post', `/whatsapp-flows/${flowId}/publish`).expect(422);
    expect(blocked.body.error.code).toBe('FLOW_VALIDATION_FAILED');

    remote.validationErrors = [];
    graphCalls.length = 0;
    const published = await call('post', `/whatsapp-flows/${flowId}/publish`).expect(200);
    expect(published.body.flow).toMatchObject({ status: 'PUBLISHED', validationErrors: null });
    expect(graphCalls.map((c) => c.path)).toEqual([
      META_FLOW,
      `${META_FLOW}/assets`,
      META_FLOW,
      `${META_FLOW}/publish`,
    ]);
    const edit = await call('patch', `/whatsapp-flows/${flowId}`)
      .send({ name: 'renamed' })
      .expect(409);
    expect(edit.body.error.details.code).toBe('FLOW_NOT_EDITABLE');
    const preview = await call('get', `/whatsapp-flows/${flowId}/preview`).expect(200);
    expect(preview.body.previewUrl).toMatch(/^https:\/\/business\.facebook\.com\//);
  });

  it('sends a flow message with a generated token and the first screen', async () => {
    await dispatch(metaInbound({ id: 'wamid.in.1', type: 'text', text: { body: 'Hi' } }));
    const contact = await t.prisma.contact.findFirstOrThrow({
      where: { organizationId: tenant.organizationId, phoneE164: '+919811122222' },
    });
    const res = await call('post', '/messages')
      .send({
        channelId,
        contactId: contact.id,
        type: 'FLOW',
        flow: { flowId, flowCta: 'Get started', body: 'Tell us about you' },
      })
      .expect(201);
    expect(res.body).toMatchObject({ type: 'INTERACTIVE', payload: { flowRowId: flowId } });
    graphCalls.length = 0;
    await t.app.get(OutboundSendHandler, { strict: false }).handle({
      data: { messageId: res.body.id, organizationId: tenant.organizationId },
      attemptsMade: 0,
      opts: { attempts: 5 },
    });
    const body = graphCalls.find((c) => c.path === `${PHONE}/messages`)?.options.body as {
      interactive: { action: { parameters: Record<string, unknown> } };
    };
    const params = body.interactive.action.parameters;
    expect(params).toMatchObject({
      flow_message_version: '3',
      flow_id: META_FLOW,
      flow_cta: 'Get started',
      flow_action: 'navigate',
      flow_action_payload: { screen: 'WELCOME' },
    });
    expect(params).not.toHaveProperty('mode');
    expect(String(params.flow_token)).toMatch(new RegExp(`^flow:${flowId}:`));
    const row = await t.prisma.message.findUniqueOrThrow({ where: { id: res.body.id } });
    sentFlowMessage = {
      id: row.id,
      providerMessageId: row.providerMessageId as string,
      token: String(params.flow_token),
    };
  });

  it('stores nfm_reply responses, maps attributes and links custom tokens by context', async () => {
    const answers = { full_name: 'Asha Rao', email: 'asha@example.com', topics: ['a', 'b'] };
    await dispatch(nfmReply('wamid.in.2', { flow_token: sentFlowMessage.token, ...answers }));
    await dispatch(nfmReply('wamid.in.2', { flow_token: sentFlowMessage.token, ...answers }));
    const response = await t.prisma.flowResponse.findFirstOrThrow({ where: { flowId } });
    expect(response).toMatchObject({
      flowToken: sentFlowMessage.token,
      organizationId: tenant.organizationId,
    });
    const contact = await t.prisma.contact.findUniqueOrThrow({ where: { id: response.contactId } });
    expect(contact.attributes).toMatchObject({
      lead_name: 'Asha Rao',
      lead_email: 'asha@example.com',
    });
    expect(completed[0]).toEqual({
      flowId,
      responseId: response.id,
      contactId: contact.id,
      conversationId: response.conversationId,
      fields: answers,
    });
    await dispatch(
      nfmReply(
        'wamid.in.3',
        { flow_token: 'custom', full_name: 'A, "R"' },
        sentFlowMessage.providerMessageId,
      ),
    );
    expect(await t.prisma.flowResponse.count({ where: { flowId } })).toBe(2);
  });

  it('lists and exports responses as CSV', async () => {
    const list = await call('get', `/whatsapp-flows/${flowId}/responses?pageSize=1`).expect(200);
    expect(list.body).toMatchObject({ total: 2, pageSize: 1, hasMore: true });
    const csv = await call('get', `/whatsapp-flows/${flowId}/responses/export`).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toContain('lead_capture-responses.csv');
    const [header, ...rows] = csv.text.trim().split('\r\n');
    expect(header).toBe(
      'responseId,receivedAt,contactId,phone,conversationId,email,full_name,topics',
    );
    expect(rows).toHaveLength(2);
    expect(csv.text).toContain('+919811122222');
    expect(csv.text).toContain('"A, ""R"""');
  });

  it('enforces permissions and tenant isolation', async () => {
    const agent = await inviteMember(t, tenant, `agent-${Date.now()}@example.com`, 'support_agent');
    await call('get', '/whatsapp-flows', agent.headers).expect(200);
    await call('get', `/whatsapp-flows/${flowId}/responses`, agent.headers).expect(200);
    await call('post', `/whatsapp-flows/${flowId}/sync`, agent.headers).expect(403);
    await call('post', '/whatsapp-flows', agent.headers)
      .send({ channelId, name: 'x', categories: ['SURVEY'], definition: leadFlow })
      .expect(403);
    await call('get', `/whatsapp-flows/${flowId}`, other.headers).expect(404);
    await call('get', `/whatsapp-flows/${flowId}/responses`, other.headers).expect(404);
    await call('get', `/whatsapp-flows/${flowId}/responses/export`, other.headers).expect(404);
    await call('post', `/whatsapp-flows/${flowId}/publish`, other.headers).expect(404);
    const otherList = await call('get', '/whatsapp-flows', other.headers).expect(200);
    expect(otherList.body.total).toBe(0);
  });

  it('deprecates published flows and refuses to send them', async () => {
    const deprecated = await call('post', `/whatsapp-flows/${flowId}/deprecate`).expect(200);
    expect(deprecated.body.status).toBe('DEPRECATED');
    expect(graphCalls.some((c) => c.path === `${META_FLOW}/deprecate`)).toBe(true);
    const contact = await t.prisma.contact.findFirstOrThrow({
      where: { organizationId: tenant.organizationId, phoneE164: '+919811122222' },
    });
    const refused = await call('post', '/messages')
      .send({
        channelId,
        contactId: contact.id,
        type: 'FLOW',
        flow: { flowId, flowCta: 'Go', body: 'x' },
      })
      .expect(422);
    expect(refused.body.error.code).toBe('FLOW_DEPRECATED');
    await call('delete', `/whatsapp-flows/${flowId}`).expect(204);
    expect(await t.prisma.flowResponse.count({ where: { flowId: null } })).toBe(2);
    const audit = await t.prisma.auditLog.findMany({ where: { resourceId: flowId } });
    expect(audit.map((a) => a.action).sort()).toEqual([
      'whatsapp_flow.deleted',
      'whatsapp_flow.deprecated',
      'whatsapp_flow.published',
    ]);
  });
});
