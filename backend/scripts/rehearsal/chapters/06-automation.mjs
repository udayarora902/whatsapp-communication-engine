import { api, check, get, items, post } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';
import { customerWrites, waitForConversation, waitForOutbound } from '../lib/whatsapp.mjs';

const MEERA = '+919900000103';
const TRIGGER_PHRASE = 'track my order';
const REPLY = 'Hi {{contact.fullName}}, you can track every order at https://shop.example.com/track';

function definition(channelId) {
  return {
    entryNodeId: 'trigger',
    nodes: [
      { id: 'trigger', type: 'trigger', config: { type: 'message.received' } },
      {
        id: 'asks-tracking',
        type: 'condition',
        config: { condition: { combinator: 'and', rules: [{ left: 'event.payload.text', operator: 'contains', right: TRIGGER_PHRASE }] } },
      },
      { id: 'reply', type: 'send_message', config: { channelId, type: 'TEXT', text: REPLY } },
      { id: 'done', type: 'end', config: {} },
    ],
    edges: [
      { id: 'e1', from: 'trigger', to: 'asks-tracking' },
      { id: 'e2', from: 'asks-tracking', to: 'reply', when: 'true' },
      { id: 'e3', from: 'asks-tracking', to: 'done', when: 'false' },
      { id: 'e4', from: 'reply', to: 'done' },
    ],
  };
}

// Operations automates a common question with a workflow and prepares an order notification
// from the template library.
export async function automation(state) {
  await step('create a message.received workflow with a text condition and a send_message action', async () => {
    const { workflow } = await post(api('/automations'), {
      name: 'Order tracking answer',
      triggerType: 'message.received',
      definition: definition(state.channelId),
    }, state.owner, 201);
    const version = workflow.versions?.[0];
    check(workflow.status === 'DRAFT' && version?.id, 'workflow was not created as a draft with a version', workflow);
    state.workflowId = workflow.id;
    state.workflowVersionId = version.id;
  });

  await step('publish the workflow', async () => {
    const published = await post(api(`/automations/${state.workflowId}/versions/${state.workflowVersionId}/publish`), undefined, state.owner);
    check(published.status === 'ACTIVE' && published.activeVersionId === state.workflowVersionId, 'workflow is not active', published);
  });

  await step('a customer asks to track an order and the execution COMPLETES', async () => {
    await customerWrites(state, MEERA, `Hello, can you help me ${TRIGGER_PHRASE}?`, 'Meera Iyer');
    state.meeraConversation = await waitForConversation(state, MEERA);
    const execution = await waitFor('the workflow execution', async () => {
      const list = items(await get(api(`/automations/executions?workflowId=${state.workflowId}&contactId=${state.meeraConversation.contactId}`), state.owner));
      const found = list[0];
      check(!found || found.status !== 'FAILED', 'execution failed', found);
      return found?.status === 'COMPLETED' ? found : null;
    });
    const detail = await get(api(`/automations/executions/${execution.id}`), state.owner);
    const nodes = (detail.steps ?? []).map((s) => s.nodeId);
    check(nodes.includes('reply'), `the reply node did not run, steps: ${nodes.join(',')}`, detail);
  });

  await step('the workflow reply reaches ACCEPTED with the contact name rendered', async () => {
    const reply = await waitForOutbound(state, state.meeraConversation.id, 'the workflow reply', (m) => m.body?.includes('track every order'));
    check(reply.body.startsWith('Hi Meera Iyer,'), `reply rendered as: ${reply.body}`, reply);
  });

  await step('a message without the phrase completes on the false branch without replying', async () => {
    await customerWrites(state, MEERA, 'Thanks a lot!', 'Meera Iyer');
    await waitFor('the second execution', async () => {
      const list = items(await get(api(`/automations/executions?workflowId=${state.workflowId}&contactId=${state.meeraConversation.contactId}`), state.owner));
      return list.length >= 2 && list.every((e) => e.status === 'COMPLETED') ? list : null;
    });
    const outbound = items(await get(api(`/messages?conversationId=${state.meeraConversation.id}&direction=OUTBOUND`), state.owner));
    check(outbound.filter((m) => m.body?.includes('track every order')).length === 1, 'the workflow replied twice', outbound);
  });

  await step('install the order_confirmation template from the library as a draft', async () => {
    const library = items(await get(api('/automations/templates'), state.owner));
    const template = library.find((t) => t.key === 'order_confirmation');
    check(template, 'order_confirmation is not in the library', library.map((t) => t.key));
    const keys = (template.inputs ?? []).map((i) => i.key);
    check(['channelId', 'templateName', 'templateLanguage'].every((k) => keys.includes(k)), `unexpected inputs ${keys}`, template);
    const workflow = await post(api('/automations/templates/order_confirmation/install'), {
      inputs: { channelId: state.channelId, templateName: 'spring_offer', templateLanguage: 'en' },
    }, state.owner, 201);
    check(workflow.status === 'DRAFT' && workflow.triggerType === 'order.created', 'installed workflow is not an order.created draft', workflow);
    state.installedWorkflow = workflow;
  });

  await step('the installed definition validates', async () => {
    const version = state.installedWorkflow.versions?.[0];
    check(version?.definition, 'installed workflow has no version', state.installedWorkflow);
    const result = await post(api('/automations/validate'), { definition: version.definition }, state.owner, 200);
    check(result.valid === true && (result.errors ?? []).length === 0, 'definition does not validate', result);
  });
}
