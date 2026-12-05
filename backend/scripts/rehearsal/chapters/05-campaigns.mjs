import { api, check, get, items, post, request } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';
import { providerReports } from '../lib/whatsapp.mjs';
import { SHOP_URL } from './02-channel-templates.mjs';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const DELIVERED = 6;
const READ = 3;

export async function waitForCampaign(state, id, status = 'COMPLETED') {
  return waitFor(`campaign ${id} to be ${status}`, async () => {
    const campaign = await get(api(`/campaigns/${id}`), state.owner);
    check(!['FAILED', 'CANCELLED'].includes(campaign.status), `campaign is ${campaign.status}`, campaign);
    return campaign.status === status ? campaign : null;
  });
}

export async function recipients(state, id) {
  return items(await get(api(`/campaigns/${id}/recipients?pageSize=100`), state.owner));
}

async function stats(state, id) {
  return (await get(api(`/campaigns/${id}/stats`), state.owner)).stats;
}

// Marketing sends the spring offer to the segment, customers receive and read it, and one taps
// the tracked link.
export async function campaigns(state) {
  await step('create a campaign on the segment with the text template and variables', async () => {
    const campaign = await post(api('/campaigns'), {
      name: `Spring sale ${state.runId}`,
      channelId: state.channelId,
      templateId: state.textTemplateId,
      audience: { segmentId: state.segmentId },
      variableMapping: { 1: '{{customer.first_name}}', 'button.0.1': SHOP_URL },
      trackLinks: true,
    }, state.owner, 201);
    check(campaign.status === 'DRAFT', `campaign is ${campaign.status}`, campaign);
    state.campaignId = campaign.id;
  });

  await step('preview renders the first name and counts the sendable audience', async () => {
    const preview = await post(api(`/campaigns/${state.campaignId}/preview`), { sampleSize: 1 }, state.owner);
    check(preview.estimatedRecipients === state.segmentSize, `estimate ${preview.estimatedRecipients}`, preview);
    const sample = preview.samples[0];
    const contact = state.taggedContacts.find((c) => c.id === sample.contactId);
    check(contact && sample.body.includes(`Hi ${contact.firstName},`), 'body is not personalised', preview);
  });

  await step('start the campaign and wait for COMPLETED', async () => {
    await post(api(`/campaigns/${state.campaignId}/start`), undefined, state.owner);
    const done = await waitForCampaign(state, state.campaignId);
    check(done.totalRecipients === state.segmentSize, `totalRecipients ${done.totalRecipients}`, done);
  });

  await step('every recipient got a message and the opted out contact was left out', async () => {
    const list = await recipients(state, state.campaignId);
    check(list.length === state.segmentSize, `${list.length} recipients`, list);
    check(!list.some((r) => r.contactId === state.optedOutContact.id), 'opted out contact was targeted', list);
    check(!list.some((r) => r.status === 'FAILED' || r.status === 'SKIPPED'), 'some recipients failed', list);
    state.campaignRecipients = await waitFor('all campaign messages to be ACCEPTED', async () => {
      const current = await recipients(state, state.campaignId);
      const withMessages = [];
      for (const r of current) {
        if (!r.messageId) return null;
        const message = await get(api(`/messages/${r.messageId}`), state.owner);
        if (message.status !== 'ACCEPTED') return null;
        withMessages.push({ ...r, message });
      }
      return withMessages;
    });
  });

  await step('the URL button carries a tracked short link instead of the shop URL', async () => {
    const links = items(await get(api(`/links?campaignId=${state.campaignId}&pageSize=100`), state.owner));
    check(links.length === state.segmentSize, `${links.length} tracked links`, links);
    const first = state.campaignRecipients[0];
    const link = links.find((l) => l.contactId === first.contactId);
    check(link && link.targetUrl.startsWith(SHOP_URL), 'no tracked link for the first recipient', links);
    check(JSON.stringify(first.message.payload ?? {}).includes(link.code), 'message does not carry the short link', first.message);
    state.trackedLink = link;
  });

  await step(`push delivered for ${DELIVERED} recipients and read for ${READ} through the status webhook`, async () => {
    const chosen = state.campaignRecipients.slice(0, DELIVERED);
    for (const r of chosen) {
      await providerReports(state, r.message.providerMessageId, 'delivered');
    }
    for (const r of chosen.slice(0, READ)) {
      await providerReports(state, r.message.providerMessageId, 'read');
    }
    await waitFor('delivered and read counts in the campaign stats', async () => {
      const s = await stats(state, state.campaignId);
      return s.delivered === DELIVERED && s.read === READ ? s : null;
    });
  });

  await step('a customer opens the tracked short link in a browser', async () => {
    const res = await request('GET', `/l/${state.trackedLink.code}`, { headers: { 'user-agent': BROWSER_UA } });
    check(res.status === 302, `redirect returned ${res.status}`, res);
    check(res.headers.location?.startsWith(SHOP_URL), `redirected to ${res.headers.location}`, res);
  });

  await step('the click is recorded and campaign stats show delivered, read and clicked', async () => {
    const s = await waitFor('the click in the campaign stats', async () => {
      const current = await stats(state, state.campaignId);
      // clicked counts link_clicks rows and uniqueClicks counts recipients; the parallel reads can
      // briefly disagree, so wait until both show the click.
      return current.uniqueClicks >= 1 && current.clicked >= 1 ? current : null;
    });
    check(s.delivered === DELIVERED && s.read === READ && s.clicked >= 1, 'stats are off', s);
    check(s.sent === state.segmentSize, `sent ${s.sent}`, s);
    const link = await get(api(`/links/${state.trackedLink.id}`), state.owner);
    check(link.clickCount === 1 && link.firstClickedAt, 'link shows no click', link);
  });
}
