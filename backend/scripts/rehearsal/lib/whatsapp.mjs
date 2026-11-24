import { api, check, get, items, post } from './http.mjs';
import { waitFor } from './wait.mjs';

// Customer side of WhatsApp. The mock webhook routes accept a simplified payload that the API
// expands into a Meta shaped body, so the worker runs the real inbound parser and pipeline.

export function customerWrites(state, from, text, profileName) {
  return post(api(`/webhooks/whatsapp/mock/${state.channelId}`), { from, text, profileName }, state.owner, 202);
}

export function customerTaps(state, from, interactive) {
  return post(api(`/webhooks/whatsapp/mock/${state.channelId}`), { from, type: 'interactive', interactive }, state.owner, 202);
}

export function providerReports(state, providerMessageId, status) {
  return post(api(`/webhooks/whatsapp/mock/${state.channelId}/status`), { providerMessageId, status }, state.owner, 202);
}

export async function waitForConversation(state, phone, as = state.owner) {
  return waitFor(`a conversation with ${phone}`, async () => {
    const page = await get(api('/conversations?limit=100'), as);
    return items(page).find((c) => c.contact?.phoneE164 === phone);
  });
}

export async function getConversation(state, id) {
  return get(api(`/conversations/${id}`), state.owner);
}

export async function listMessages(state, query) {
  const params = new URLSearchParams({ limit: '100', ...query });
  return items(await get(api(`/messages?${params}`), state.owner));
}

const DONE_STATUSES = new Set(['ACCEPTED', 'SENT', 'DELIVERED', 'READ']);

// Waits until an outbound message matching the predicate left through the provider. ACCEPTED is
// what the mock provider reports on a successful send; later statuses only arrive via webhooks.
export async function waitForOutbound(state, conversationId, label, predicate = () => true) {
  return waitFor(label, async () => {
    const list = await listMessages(state, { conversationId, direction: 'OUTBOUND' });
    const match = list.find(predicate);
    if (match?.status === 'FAILED') {
      check(false, `message ${match.id} failed with ${match.errorCode}`, match);
    }
    return match && DONE_STATUSES.has(match.status) ? match : null;
  });
}

export async function waitForMessageStatus(state, messageId, status) {
  return waitFor(`message ${messageId} to reach ${status}`, async () => {
    const message = await get(api(`/messages/${messageId}`), state.owner);
    return message.status === status ? message : null;
  });
}
