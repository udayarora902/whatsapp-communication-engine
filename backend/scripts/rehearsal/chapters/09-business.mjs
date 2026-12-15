import { api, check, get, items, post, request } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';

const EXPECTED_AUDIT_ACTIONS = [
  'auth.register',
  'member.invited',
  'contact.import_requested',
  'api_key.created',
  'webhook_subscription.created',
  'workflow.published',
  'workflow.template_installed',
  'campaign.ab_winner_chosen',
];

// Inbound messages of the day: Sana 2 (text and CSAT answer), Rahul 1, Asha 1 (realtime check),
// Meera 2, Vikram 3.
const INBOUND_TODAY = 9;

function meter(usage, name) {
  return usage.meters?.[name]?.total;
}

async function waitForPrivacyRequest(state, id) {
  return waitFor(`privacy request ${id}`, async () => {
    const req = await get(api(`/privacy/requests/${id}`), state.owner);
    check(req.status !== 'FAILED', 'privacy request failed', req);
    return req.status === 'COMPLETED' ? req : null;
  });
}

// The owner closes the day: plan usage, analytics, the audit trail and two privacy requests.
export async function business(state) {
  await step('billing shows the subscription and counts the messages sent today', async () => {
    const subscription = await get(api('/billing/subscription'), state.owner);
    check(subscription.status === 'TRIALING' && subscription.plan?.key, 'no trial subscription with a plan', subscription);
    // Campaign sends alone are 11 plus 19; agent, automation, AI and API sends come on top. The
    // worker meters a send when the provider accepts it, so the last few can still be in flight.
    const expected = state.segmentSize + 19 + 4;
    const usage = await waitFor('sent messages in the usage meter', async () => {
      const current = await get(api('/billing/usage'), state.owner);
      return meter(current, 'MESSAGES_SENT') >= expected ? current : null;
    });
    check(meter(usage, 'MESSAGES_SENT') >= expected, 'MESSAGES_SENT is too low', usage);
    check(meter(usage, 'MESSAGES_RECEIVED') === INBOUND_TODAY, 'MESSAGES_RECEIVED is off', usage);
    check(meter(usage, 'AI_RUNS') >= 1, 'AI_RUNS is not metered', usage);
  });

  await step('analytics overview reflects contacts, messages, campaigns, automations and AI', async () => {
    const o = await get(api('/analytics/overview'), state.owner);
    check(o.messages.inbound === INBOUND_TODAY && o.messages.outbound >= state.segmentSize + 19, 'message totals are off', o.messages);
    check(o.contacts.optedOut >= 1 && o.contacts.total >= 23, 'contact totals are off', o.contacts);
    check(o.campaigns.count >= 2 && o.campaigns.uniqueClicks >= 1 && o.campaigns.read >= 3, 'campaign totals are off', o.campaigns);
    check(o.automations.executions >= 2 && o.automations.failed === 0, 'automation totals are off', o.automations);
    check(o.ai.runs >= 2 && o.ai.escalated >= 1, 'AI totals are off', o.ai);
  });

  await step('the campaign funnel matches the campaign stats', async () => {
    const funnel = await get(api(`/analytics/funnel?campaignId=${state.campaignId}`), state.owner);
    check(funnel.campaignId === state.campaignId && funnel.sent === state.segmentSize, 'funnel sent is off', funnel);
    check(funnel.delivered === 6 && funnel.read === 3 && funnel.clicked >= 1, 'funnel stages are off', funnel);
  });

  await step('the campaigns CSV export lists the spring campaign', async () => {
    const res = await request('GET', api('/analytics/export?report=campaigns'), { as: state.owner, expect: 200 });
    check((res.headers['content-type'] ?? '').includes('text/csv'), `content type ${res.headers['content-type']}`, res);
    check(res.text.includes(`Spring sale ${state.runId}`), 'export does not list the campaign', res);
  });

  await step('the audit log holds the security and admin actions of the day', async () => {
    const logs = items(await get(api('/audit-logs?pageSize=100'), state.owner));
    const actions = new Set(logs.map((l) => l.action));
    const missing = EXPECTED_AUDIT_ACTIONS.filter((a) => !actions.has(a));
    check(missing.length === 0, `missing audit actions: ${missing.join(', ')}`, [...actions]);
    const apiKeyLog = logs.find((l) => l.action === 'api_key.created');
    check(apiKeyLog.actorUserId === state.ownerId && !JSON.stringify(apiKeyLog).includes('wce_live_'), 'api key audit entry is wrong or leaks the key', apiKeyLog);
  });

  await step('export everything stored about a contact and wait for COMPLETED', async () => {
    const contact = state.manualContacts[1];
    const req = await post(api(`/privacy/contacts/${contact.id}/export`), undefined, state.owner, 202);
    const done = await waitForPrivacyRequest(state, req.id);
    check(done.downloadUrl, 'finished export has no download url', done);
  });

  await step('erase another contact and confirm it is anonymized', async () => {
    const contact = state.manualContacts[2];
    const req = await post(api(`/privacy/contacts/${contact.id}/erase`), undefined, state.owner, 202);
    await waitForPrivacyRequest(state, req.id);
    // The detail route also serves deleted contacts (for the trash view), so it must show the
    // anonymized record rather than the person.
    const erased = await get(api(`/contacts/${contact.id}`), state.owner);
    check(erased.erasedAt && erased.deletedAt && /^erased:/.test(erased.phoneE164), 'contact is not marked erased', erased);
    check(!erased.firstName && !erased.lastName && !erased.fullName && !erased.email, 'personal fields survived', erased);
    const restore = await request('POST', api(`/contacts/${contact.id}/restore`), { as: state.owner });
    check(restore.status === 404, `restoring an erased contact returned ${restore.status}`, restore);
    const search = items(await get(api(`/contacts?search=${encodeURIComponent(contact.phoneE164)}`), state.owner));
    check(search.length === 0, 'erased phone number is still searchable', search);
    const byName = items(await get(api('/contacts?search=Verma'), state.owner));
    check(!byName.some((c) => c.id === contact.id), 'erased name is still searchable', byName);
    state.erasedContactId = contact.id;
  });
}
