import { api, check, get, items, post } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';

export const SHOP_URL = 'https://shop.example.com/spring-sale';

// The business connects a WhatsApp number (the MOCK provider stands in for Meta) and gets its
// message templates approved.
export async function channelAndTemplates(state) {
  await step('create a MOCK WhatsApp channel', async () => {
    const channel = await post(
      api('/channels/mock'),
      { name: 'Main WhatsApp', displayPhoneNumber: '+15550104242', externalId: `mock-${state.runId}` },
      state.owner,
      201,
    );
    check(channel.status === 'CONNECTED', `channel status is ${channel.status}`);
    state.channelId = channel.id;
  });

  await step('create a TEXT body template with a {{1}} variable and a tracked URL button', async () => {
    const template = await post(
      api('/templates'),
      {
        channelId: state.channelId,
        name: 'spring_offer',
        language: 'en',
        category: 'MARKETING',
        components: [
          { type: 'BODY', text: 'Hi {{1}}, our spring sale is live. Tap below to shop.', example: { body_text: [['Asha']] } },
          { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Shop now', url: '{{1}}', example: [SHOP_URL] }] },
        ],
      },
      state.owner,
      201,
    );
    state.textTemplateId = template.id;
  });

  await step('create a template with quick reply buttons', async () => {
    const template = await post(
      api('/templates'),
      {
        channelId: state.channelId,
        name: 'delivery_feedback',
        language: 'en',
        category: 'UTILITY',
        components: [
          { type: 'BODY', text: 'Did your order arrive on time?' },
          { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Yes' }, { type: 'QUICK_REPLY', text: 'No' }] },
        ],
      },
      state.owner,
      201,
    );
    state.buttonTemplateId = template.id;
  });

  await step('both templates are APPROVED', async () => {
    const list = items(await get(api(`/templates?channelId=${state.channelId}`), state.owner));
    for (const id of [state.textTemplateId, state.buttonTemplateId]) {
      const t = list.find((x) => x.id === id) ?? (await get(api(`/templates/${id}`), state.owner));
      check(t.status === 'APPROVED', `template ${t.name} is ${t.status}`);
    }
  });
}
