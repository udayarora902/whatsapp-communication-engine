import { api, check, post, request, session } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';

// Another business signs up on the same platform and must not see anything of the first one.
export async function tenancy(state) {
  await step('a second organization signs up', async () => {
    const body = await post(api('/auth/register'), {
      email: `rival.${state.runId}@rehearsal.example.com`,
      password: 'Rehearsal-password-2026',
      fullName: 'Rita Rival',
      organizationName: `Rival Store ${state.runId}`,
    }, undefined, 201);
    state.rival = session({ token: body.tokens.accessToken, organizationId: body.organization.id });
    state.rivalContact = await post(api('/contacts'), { phone: '+919830000001', firstName: 'Rival', lastName: 'Customer' }, state.rival, 201);
  });

  const probes = [
    ['contact', () => api(`/contacts/${state.manualContacts[0].id}`)],
    ['conversation', () => api(`/conversations/${state.sanaConversation.id}`)],
    ['campaign', () => api(`/campaigns/${state.campaignId}`)],
  ];
  for (const [name, path] of probes) {
    await step(`the rival cannot read the first organization's ${name}`, async () => {
      const res = await request('GET', path(), { as: state.rival });
      check(res.status === 404 || res.status === 403, `rival got ${res.status}`, res);
      check(!res.text.includes(state.orgId), 'response leaks the other organization id', res);
    });
  }

  await step("the rival cannot switch into the first organization with its header", async () => {
    const res = await request('GET', api(`/contacts/${state.manualContacts[0].id}`), {
      as: session({ token: state.rival.token, organizationId: state.orgId }),
    });
    check(res.status === 403 || res.status === 404, `header switch returned ${res.status}`, res);
  });

  await step("the first organization's API key cannot read the rival's data", async () => {
    const res = await request('GET', api('/contacts?pageSize=100'), {
      as: { apiKey: state.apiKey.apiKey, organizationId: state.rival.organizationId },
    });
    check(res.status === 200 || res.status === 403, `API key with a foreign header returned ${res.status}`, res);
    check(!res.text.includes(state.rivalContact.id), 'the API key read a rival contact', res);
  });
}
