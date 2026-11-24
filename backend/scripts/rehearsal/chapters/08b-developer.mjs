import { randomUUID } from 'node:crypto';
import { api, check, get, items, post, request, session } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';
import { startWebhookReceiver, verifySignature } from '../lib/webhook-receiver.mjs';

// The shop's developer connects their backend: a scoped API key and a signed webhook subscription.
export async function developerPlatform(state) {
  await step('create an API key with contacts:read and messages:send', async () => {
    const created = await post(api('/api-keys'), { name: 'Shop backend', scopes: ['contacts:read', 'messages:send'] }, state.owner, 201);
    check(typeof created.secret === 'string' && created.secret.length > 20, 'secret was not returned once', created);
    state.apiKey = session({ apiKey: created.secret });
    state.apiKeyId = created.apiKey?.id ?? created.id;
  });

  await step('list contacts with the API key', async () => {
    const page = await get(api('/contacts?pageSize=100'), state.apiKey);
    check(items(page).length >= 20, `API key sees ${items(page).length} contacts`, page);
    const denied = await request('GET', api('/campaigns'), { as: state.apiKey });
    check(denied.status === 403, `out of scope call returned ${denied.status}`, denied);
  });

  await step('send a message with an Idempotency-Key and a repeat returns the same message', async () => {
    const key = randomUUID();
    const body = { channelId: state.channelId, contactId: state.sanaConversation.contactId, type: 'TEXT', text: 'Your replacement parcel ships today.' };
    const first = await request('POST', api('/messages'), { as: state.apiKey, body, headers: { 'idempotency-key': key }, expect: [201, 202] });
    const again = await request('POST', api('/messages'), { as: state.apiKey, body, headers: { 'idempotency-key': key }, expect: [200, 201, 202] });
    const firstId = first.body.id ?? first.body.message?.id;
    check(firstId && (again.body.id ?? again.body.message?.id) === firstId, 'repeat created a different message', again);
    // Sana's thread was resolved earlier, so the message opens a new conversation; the 24 hour
    // window still counts from her messages in the resolved one.
    const list = items(await get(api(`/messages?contactId=${state.sanaConversation.contactId}&direction=OUTBOUND&limit=100`), state.owner));
    check(list.filter((m) => m.body === body.text).length === 1, 'the message was stored twice', list);
  });

  await step('subscribe a local receiver to contact.created webhooks', async () => {
    state.receiver = await startWebhookReceiver(Number(process.env.REHEARSAL_WEBHOOK_PORT ?? 3096));
    const created = await post(api('/webhooks/subscriptions'), {
      url: state.receiver.url,
      events: ['contact.created'],
      description: 'Shop backend sync',
    }, state.owner, 201);
    check(created.secret && created.subscription?.id, 'subscription secret was not returned', created);
    state.webhookSecret = created.secret;
    state.subscriptionId = created.subscription.id;
  });

  try {
    await step('a new contact produces a signed delivery that validates with the secret', async () => {
      const contact = await post(api('/contacts'), { phone: '+919820000099', firstName: 'Webhook', lastName: 'Probe' }, state.owner, 201);
      const delivery = await waitFor('the contact.created delivery', async () =>
        state.receiver.deliveries.find((d) => d.raw.includes(contact.id)),
      );
      check(delivery.headers['x-whatsapp-communication-engine-event'] === 'contact.created', 'wrong event header', delivery.headers);
      check(verifySignature(state.webhookSecret, delivery.raw, delivery.headers['x-whatsapp-communication-engine-signature']), 'signature does not validate', delivery);
      check(!verifySignature('wrong-secret', delivery.raw, delivery.headers['x-whatsapp-communication-engine-signature']), 'a wrong secret validated', delivery);
      const envelope = JSON.parse(delivery.raw);
      check(envelope.type === 'contact.created' && envelope.organizationId === state.orgId, 'envelope is off', envelope);
      const recorded = await waitFor('the delivery to be recorded as successful', async () => {
        const list = items(await get(api(`/webhooks/subscriptions/${state.subscriptionId}/deliveries`), state.owner));
        return list.find((d) => d.status === 'DELIVERED' && d.responseStatus === 200);
      });
      check(recorded, 'no successful delivery recorded', recorded);
    });
  } finally {
    await state.receiver?.close();
  }
}
