import { api, check, get, post } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';
import { SHOP_URL } from './02-channel-templates.mjs';
import { recipients, waitForCampaign } from './05-campaigns.mjs';

const NOT_READ = 'not_read';

// The marketer tests two creatives on the imported list, picks a winner by hand because the
// automatic decision cannot run sooner than 15 minutes, and retargets the people who did not read.
export async function abAndRetarget(state) {
  await step('create an A/B campaign with two variants on the imported list', async () => {
    const campaign = await post(api('/campaigns'), {
      name: `Spring creative test ${state.runId}`,
      channelId: state.channelId,
      templateId: state.textTemplateId,
      audience: { tagIds: [state.importedTagId] },
      variableMapping: { 1: '{{customer.first_name}}', 'button.0.1': SHOP_URL },
      abTest: {
        enabled: true,
        variants: [
          { key: 'A', name: 'Offer with link', templateId: state.textTemplateId, weight: 50 },
          { key: 'B', name: 'Feedback buttons', templateId: state.buttonTemplateId, weight: 50 },
        ],
        testAudiencePercent: 50,
        winnerMetric: 'read_rate',
        decideAfterMinutes: 15,
        autoSendWinner: true,
      },
    }, state.owner, 201);
    state.abCampaignId = campaign.id;
  });

  await step('start it and wait until the test cohort went out to both variants', async () => {
    await post(api(`/campaigns/${state.abCampaignId}/start`), undefined, state.owner);
    const cohort = await waitFor('the A/B test cohort', async () => {
      const list = await recipients(state, state.abCampaignId);
      const sent = list.filter((r) => r.variantKey && r.messageId);
      const keys = new Set(sent.map((r) => r.variantKey));
      return keys.has('A') && keys.has('B') && list.some((r) => !r.variantKey && r.status === 'PENDING') ? { list, sent } : null;
    });
    state.abTotal = cohort.list.length;
    check(state.abTotal === 19, `A/B audience is ${state.abTotal}, expected 19 imported contacts minus the opt out`, cohort.list);
    const campaign = await get(api(`/campaigns/${state.abCampaignId}`), state.owner);
    check(campaign.status === 'RUNNING', `A/B campaign is ${campaign.status} while the holdout waits`, campaign);
  });

  await step('choose variant A manually and the holdout is released with it', async () => {
    const result = await post(api(`/campaigns/${state.abCampaignId}/ab/winner`), { variantKey: 'A' }, state.owner);
    check(result.winnerKey === 'A' && result.holdoutBatches >= 1, 'winner selection did not release the holdout', result);
    await waitForCampaign(state, state.abCampaignId);
    const list = await recipients(state, state.abCampaignId);
    check(list.every((r) => r.messageId && r.status !== 'FAILED'), 'some recipients failed or never got a message', list);
    check(list.filter((r) => r.variantKey === 'B').length >= 1, 'variant B reached nobody', list);
    const report = await get(api(`/campaigns/${state.abCampaignId}/ab`), state.owner);
    const winner = (report.variants ?? []).find((v) => v.isWinner);
    check(winner?.key === 'A', 'A/B report does not show A as the winner', report);
  });

  await step('retarget preview for not_read counts recipients who did not read', async () => {
    const expected = state.segmentSize - 3;
    const preview = await get(api(`/campaigns/${state.campaignId}/retarget/preview?audience=${NOT_READ}`), state.owner);
    check(preview.count === expected, `not_read preview is ${preview.count}, expected ${expected}`, preview);
    const retarget = await post(api(`/campaigns/${state.campaignId}/retarget`), { audience: NOT_READ, name: `Spring reminder ${state.runId}` }, state.owner, 201);
    check(retarget.status === 'DRAFT', `retarget campaign is ${retarget.status}`, retarget);
    const estimate = await post(api(`/campaigns/${retarget.id}/preview`), { sampleSize: 1 }, state.owner);
    check(estimate.estimatedRecipients === expected, `retarget estimate ${estimate.estimatedRecipients}`, estimate);
  });
}
