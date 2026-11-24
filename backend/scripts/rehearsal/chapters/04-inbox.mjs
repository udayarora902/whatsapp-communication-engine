import { api, check, get, items, patch, post, put } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';
import {
  customerTaps,
  customerWrites,
  getConversation,
  listMessages,
  waitForConversation,
  waitForOutbound,
} from '../lib/whatsapp.mjs';

const ALL_DAY = [{ open: '00:00', close: '24:00' }];
const PRICE_REPLY = 'Our price list is at https://shop.example.com/prices';
export const SANA = '+919900000101';
const RAHUL = '+919900000102';

// The support team works the shared inbox: inbound chats, assignment, agent replies, a keyword
// auto reply, resolution and a CSAT survey answered by the customer.
export async function inbox(state) {
  await step('configure business hours open now, CSAT with no delay and a price auto reply', async () => {
    const weekly = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, ALL_DAY]));
    const settings = await put(api('/inbox/settings'), {
      businessHours: { timezone: 'UTC', weekly },
      csat: { enabled: true, sendOnResolve: true, delayMinutes: 0, scale: 'stars_5' },
    }, state.owner);
    check(settings.csat.enabled === true && settings.csat.delayMinutes === 0, 'CSAT settings not saved', settings);
    const hours = await get(api('/inbox/business-hours/status'), state.owner);
    check(hours.configured === true && hours.open === true, 'business hours are not open now', hours);
    const rule = await post(api('/inbox/auto-replies'), {
      name: 'Price questions',
      matchType: 'CONTAINS',
      keywords: ['price'],
      response: { type: 'TEXT', text: PRICE_REPLY },
      cooldownMinutes: 0,
    }, state.owner, 201);
    check(rule.isActive !== false, 'auto reply rule is inactive', rule);
  });

  await step('two customers write in through the mock webhook', async () => {
    await customerWrites(state, SANA, 'Hi, my parcel has not arrived yet', 'Sana');
    await customerWrites(state, RAHUL, 'Hello! What is the price of the blue kurta?', 'Rahul');
  });

  await step('both conversations appear in the inbox', async () => {
    state.sanaConversation = await waitForConversation(state, SANA);
    state.rahulConversation = await waitForConversation(state, RAHUL);
    check(state.sanaConversation.status === 'OPEN', 'conversation is not OPEN', state.sanaConversation);
  });

  await step('the owner assigns Sana to the support agent', async () => {
    const conv = await post(api(`/conversations/${state.sanaConversation.id}/assign`), { assigneeId: state.agentId, reason: 'delivery issue' }, state.owner);
    check(conv.assigneeId === state.agentId, 'conversation not assigned to the agent', conv);
    const mine = items(await get(api(`/conversations?assigneeId=${state.agentId}`), state.agent));
    check(mine.some((c) => c.id === state.sanaConversation.id), 'agent does not see the assigned conversation', mine);
  });

  await step('the agent replies and the message reaches ACCEPTED', async () => {
    const reply = await post(api(`/conversations/${state.sanaConversation.id}/messages`), {
      type: 'TEXT',
      text: 'Sorry about that, Sana. Your parcel is out for delivery today.',
    }, state.agent, 201);
    const id = reply.id ?? reply.message?.id;
    check(id, 'reply returned no message id', reply);
    const sent = await waitForOutbound(state, state.sanaConversation.id, 'the agent reply to be ACCEPTED', (m) => m.id === id);
    check(sent.senderUserId === state.agentId, 'reply not attributed to the agent', sent);
  });

  await step('the price question triggered the keyword auto reply', async () => {
    const auto = await waitForOutbound(state, state.rahulConversation.id, 'the price auto reply', (m) => m.body === PRICE_REPLY);
    check(auto.senderType === 'SYSTEM' && !auto.senderUserId, 'auto reply is not a system message', auto);
  });

  await step('the agent resolves the conversation', async () => {
    const conv = await patch(api(`/conversations/${state.sanaConversation.id}`), { status: 'RESOLVED' }, state.agent);
    check(conv.status === 'RESOLVED', `status is ${conv.status}`, conv);
  });

  await step('the CSAT survey is sent to the customer', async () => {
    state.csat = await waitFor('the CSAT survey', async () => {
      const list = items(await get(api(`/inbox/csat?conversationId=${state.sanaConversation.id}`), state.owner));
      return list.find((r) => r.status === 'SENT');
    });
    await waitForOutbound(state, state.sanaConversation.id, 'the survey message', (m) => m.type === 'INTERACTIVE');
  });

  await step('the customer answers 5 stars and the rating is stored', async () => {
    const id = `csat:${state.csat.id}:5`;
    await customerTaps(state, SANA, { type: 'list_reply', list_reply: { id, title: '***** Excellent' } });
    const rated = await waitFor('the CSAT rating', async () => {
      const list = items(await get(api(`/inbox/csat?conversationId=${state.sanaConversation.id}`), state.owner));
      return list.find((r) => r.id === state.csat.id && r.rating === 5);
    });
    check(rated.status === 'COMPLETED', `CSAT status is ${rated.status}`, rated);
  });

  await step('the conversation stays RESOLVED after the survey answer', async () => {
    // The thank you message is the last effect of the answer, so its arrival means processing ended.
    await waitForOutbound(state, state.sanaConversation.id, 'the CSAT thank you', (m) => m.type === 'TEXT' && /thank/i.test(m.body ?? ''));
    const conv = await getConversation(state, state.sanaConversation.id);
    check(conv.status === 'RESOLVED', `conversation reopened as ${conv.status}`, conv);
    const inbound = await listMessages(state, { conversationId: state.sanaConversation.id, direction: 'INBOUND' });
    check(inbound.length === 2, `expected two inbound messages, saw ${inbound.length}`, inbound);
  });

  await step('inbox metrics and the CSAT summary reflect the day', async () => {
    const metrics = await get(api('/inbox/metrics'), state.owner);
    check(metrics.csat.sent >= 1 && metrics.csat.responded >= 1, 'metrics miss the CSAT response', metrics);
    check(metrics.byStatus?.RESOLVED >= 1, 'metrics show no resolved conversation', metrics);
    check(metrics.medianFirstResponseSeconds !== null, 'no first response time recorded', metrics);
    const summary = await get(api('/inbox/csat/summary'), state.owner);
    check(summary.responded >= 1 && summary.averageRating === 5, 'CSAT summary is off', summary);
    check(summary.perAgent.some((a) => a.userId === state.agentId), 'CSAT is not attributed to the agent', summary);
  });
}
