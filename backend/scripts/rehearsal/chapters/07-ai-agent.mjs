import { api, check, get, items, post } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';
import { customerWrites, getConversation, waitForConversation, waitForOutbound } from '../lib/whatsapp.mjs';

const VIKRAM = '+919900000104';
const SOURCE_NAME = 'Shipping policy';
const POLICY = [
  'Orders ship within 24 hours from our Pune warehouse.',
  'Standard delivery takes 3 to 5 business days anywhere in India.',
  'Express delivery takes 1 to 2 business days in metro cities and costs 99 rupees.',
  'Returns are accepted within 15 days of delivery for unused items with tags.',
].join('\n');

// Support adds an AI agent that answers from the shipping policy and hands over to a human when
// the customer asks for one.
export async function aiAgent(state) {
  await step('create a TEXT knowledge source and wait until it is READY', async () => {
    const source = await post(api('/knowledge/sources'), { name: SOURCE_NAME, type: 'TEXT', content: POLICY }, state.owner, 201);
    state.knowledgeSourceId = source.id;
    const ready = await waitFor('the knowledge source to be indexed', async () => {
      const current = await get(api(`/knowledge/sources/${source.id}`), state.owner);
      check(current.status !== 'FAILED', 'indexing failed', current);
      return current.status === 'READY' ? current : null;
    });
    check(ready.chunkCount >= 1 && ready.chunkPreview?.length >= 1, 'no chunks were indexed', ready);
  });

  await step('create an agent on the mock provider with that source and activate it', async () => {
    const agent = await post(api('/ai-agents'), {
      name: 'Shipping helper',
      instructions: 'Answer shipping and returns questions using the knowledge base. Be brief.',
      provider: 'mock',
      knowledgeSourceIds: [state.knowledgeSourceId],
      escalationRules: { keywords: ['agent please'], onLowConfidence: false },
    }, state.owner, 201);
    state.aiAgentId = agent.id;
    const active = await post(api(`/ai-agents/${agent.id}/activate`), undefined, state.owner);
    check(active.status === 'ACTIVE', `agent is ${active.status}`, active);
  });

  await step('the playground answers from the knowledge base without sending anything', async () => {
    const result = await post(api(`/ai-agents/${state.aiAgentId}/test`), {
      messages: [{ role: 'user', content: 'How long does standard delivery take?' }],
    }, state.owner, 200);
    check(result.reply?.includes(SOURCE_NAME), 'playground did not cite the source', result);
    check(result.escalated === false && result.retrievedChunks?.length >= 1, 'playground did not use the knowledge base', result);
  });

  await step('enable AI on a new customer conversation', async () => {
    await customerWrites(state, VIKRAM, 'Hi there', 'Vikram Rao');
    state.aiConversation = await waitForConversation(state, VIKRAM);
    const conv = await post(api(`/conversations/${state.aiConversation.id}/ai`), { enabled: true, aiAgentId: state.aiAgentId }, state.owner);
    check(conv.aiHandling === true && conv.aiAgentId === state.aiAgentId, 'AI handling not enabled', conv);
  });

  await step('an inbound question gets an AI reply that reaches ACCEPTED', async () => {
    await customerWrites(state, VIKRAM, 'How long does express delivery take?', 'Vikram Rao');
    const reply = await waitForOutbound(state, state.aiConversation.id, 'the AI reply', (m) => m.body?.includes(SOURCE_NAME));
    check(reply.senderType === 'AI_AGENT', `reply sender is ${reply.senderType}`, reply);
    state.aiReply = reply;
  });

  await step('the AiRun is recorded through the runs endpoint', async () => {
    const run = await waitFor('the AI run', async () => {
      const runs = items(await get(api(`/ai-agents/${state.aiAgentId}/runs`), state.owner));
      return runs.find((r) => r.conversationId === state.aiConversation.id && r.status === 'COMPLETED');
    });
    check(run.provider === 'mock' && run.inputTokens > 0 && run.outputTokens > 0, 'run has no usage recorded', run);
    check((run.retrievedChunkIds ?? []).length >= 1, 'run retrieved no knowledge chunks', run);
    const detail = await get(api(`/ai-agents/${state.aiAgentId}/runs/${run.id}`), state.owner);
    check(detail.id === run.id, 'run detail does not match', detail);
  });

  await step('the customer asks for a human and the conversation is handed over', async () => {
    await customerWrites(state, VIKRAM, 'I want to talk to a human please', 'Vikram Rao');
    const conv = await waitFor('the human handover', async () => {
      const current = await getConversation(state, state.aiConversation.id);
      return current.aiHandling === false ? current : null;
    });
    check(conv.status === 'OPEN' && conv.priority === 'HIGH', 'handover did not reopen with high priority', conv);
    check(conv.metadata?.handoverReason, 'handover reason missing', conv);
    const runs = items(await get(api(`/ai-agents/${state.aiAgentId}/runs`), state.owner));
    check(runs.some((r) => r.conversationId === state.aiConversation.id && r.status === 'ESCALATED'), 'no escalated run recorded', runs);
  });
}
