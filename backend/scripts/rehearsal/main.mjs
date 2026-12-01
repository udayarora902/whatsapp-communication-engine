// Entry point of the business day rehearsal. It drives the running API and worker over HTTP the way
// a customer business would, one chapter at a time, and exits non zero unless every step passed.
// Run it through run.sh, which prepares the database and starts both processes.
import { randomBytes } from 'node:crypto';
import { BASE_URL } from './lib/http.mjs';
import { chapter, summary } from './lib/report.mjs';
import { databaseSummary } from './lib/db-summary.mjs';
import { onboarding } from './chapters/01-onboarding.mjs';
import { channelAndTemplates } from './chapters/02-channel-templates.mjs';
import { contacts } from './chapters/03-contacts.mjs';
import { inbox } from './chapters/04-inbox.mjs';
import { realtime } from './chapters/04b-realtime.mjs';
import { campaigns } from './chapters/05-campaigns.mjs';
import { abAndRetarget } from './chapters/05b-ab-retarget.mjs';
import { automation } from './chapters/06-automation.mjs';
import { aiAgent } from './chapters/07-ai-agent.mjs';
import { growth } from './chapters/08-growth.mjs';
import { developerPlatform } from './chapters/08b-developer.mjs';
import { business } from './chapters/09-business.mjs';
import { tenancy } from './chapters/10-tenancy.mjs';

const CHAPTERS = [
  [1, 'Onboarding', onboarding],
  [2, 'Channel and templates', channelAndTemplates],
  [3, 'Contacts', contacts],
  [4, 'Inbox, the support day', async (state) => {
    await inbox(state);
    await realtime(state);
  }],
  [5, 'Campaign', async (state) => {
    await campaigns(state);
    await abAndRetarget(state);
  }],
  [6, 'Automation', automation],
  [7, 'AI agent', aiAgent],
  [8, 'Growth and developer platform', async (state) => {
    await growth(state);
    await developerPlatform(state);
  }],
  [9, 'Business', business],
  [10, 'Tenancy', tenancy],
];

async function main() {
  const started = Date.now();
  // A fresh suffix keeps emails and names unique when the database is reused between runs.
  const state = { runId: `${Date.now().toString(36)}${randomBytes(2).toString('hex')}` };
  console.log(`WhatsApp Communication Engine business day rehearsal against ${BASE_URL} (run ${state.runId})`);
  const only = process.env.REHEARSAL_ONLY ? new Set(process.env.REHEARSAL_ONLY.split(',').map(Number)) : null;
  for (const [number, name, run] of CHAPTERS) {
    // REHEARSAL_ONLY=4,5 runs the setup chapters plus the listed ones, which helps while debugging.
    if (only && !only.has(number) && number > 3) {
      continue;
    }
    chapter(number, name);
    await run(state);
  }
  const ok = summary(Date.now() - started);
  await databaseSummary(state);
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  console.error('rehearsal crashed:', error);
  process.exitCode = 2;
});
