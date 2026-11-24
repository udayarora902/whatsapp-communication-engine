import { api, check, get, items, post, request } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';

const FIRST_NAMES = ['Aarav', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Saanvi', 'Vihaan', 'Anika', 'Kabir', 'Myra',
  'Arjun', 'Tara', 'Dev', 'Zara', 'Nikhil', 'Ira', 'Yash', 'Riya', 'Aditya', 'Lina'];
export const SEGMENT_TAG = 'spring-sale';
const TAGGED_COUNT = 12;

export function importedPhone(index) {
  return `+919811${String(1000000 + index).slice(1)}`;
}

function csv() {
  const rows = ['phone,first_name,last_name,email,city'];
  FIRST_NAMES.forEach((name, i) => {
    rows.push(`${importedPhone(i)},${name},Customer,${name.toLowerCase()}@example.com,${i % 2 ? 'Pune' : 'Mumbai'}`);
  });
  return `${rows.join('\n')}\n`;
}

function tagRule() {
  return { combinator: 'and', conditions: [{ field: 'tag', operator: 'has_tag', value: SEGMENT_TAG }] };
}

// The CRM gets filled: hand entered contacts, a CSV import, tags, a segment and an opt out.
export async function contacts(state) {
  await step('create three contacts by hand', async () => {
    const people = [
      ['+919820000001', 'Priya', 'Sharma'],
      ['+919820000002', 'Karan', 'Mehta'],
      ['+919820000003', 'Neha', 'Verma'],
    ];
    state.manualContacts = [];
    for (const [phone, firstName, lastName] of people) {
      const c = await post(api('/contacts'), { phone, firstName, lastName, optInStatus: 'OPTED_IN', source: 'manual' }, state.owner, 201);
      check(c.phoneE164 === phone, `phone stored as ${c.phoneE164}`, c);
      state.manualContacts.push(c);
    }
  });

  await step('import a CSV of 20 contacts through the multipart endpoint', async () => {
    const form = new FormData();
    form.append('file', new Blob([csv()], { type: 'text/csv' }), 'spring-customers.csv');
    form.append('mapping', JSON.stringify({
      columns: { phone: 'phone', first_name: 'firstName', last_name: 'lastName', email: 'email', city: 'city' },
      defaultCountry: 'IN',
      optInStatus: 'OPTED_IN',
      tagNames: ['imported'],
    }));
    const res = await request('POST', api('/contacts/imports'), { form, as: state.owner, expect: 201 });
    state.importId = res.body.id;
  });

  await step('poll the import until COMPLETED with 20 imported rows', async () => {
    const done = await waitFor('contact import', async () => {
      const imp = await get(api(`/contacts/imports/${state.importId}`), state.owner);
      check(imp.status !== 'FAILED', 'import failed', imp);
      return imp.status === 'COMPLETED' ? imp : null;
    });
    check(done.importedRows === 20 && done.failedRows === 0, 'unexpected import counts', done);
    const page = await get(api('/contacts?pageSize=100&search=Customer'), state.owner);
    state.importedContacts = items(page).filter((c) => c.lastName === 'Customer');
    check(state.importedContacts.length === 20, `found ${state.importedContacts.length} imported contacts`, page);
    state.importedContacts.sort((a, b) => a.phoneE164.localeCompare(b.phoneE164));
    const tags = items(await get(api('/tags?pageSize=100'), state.owner));
    state.importedTagId = tags.find((t) => t.name === 'imported')?.id;
    check(state.importedTagId, 'the import did not create its tag', tags);
  });

  await step('create tags and apply the segment tag to twelve imported contacts', async () => {
    const vip = await post(api('/tags'), { name: 'vip', color: '#AA22FF' }, state.owner, 201);
    const spring = await post(api('/tags'), { name: SEGMENT_TAG, color: '#22AA55' }, state.owner, 201);
    state.tagIds = { vip: vip.id, spring: spring.id };
    state.taggedContacts = state.importedContacts.slice(0, TAGGED_COUNT);
    for (const c of state.taggedContacts) {
      await post(api(`/contacts/${c.id}/tags`), { tagIds: [spring.id] }, state.owner);
    }
    await post(api(`/contacts/${state.manualContacts[0].id}/tags`), { tagNames: ['vip'] }, state.owner);
    const tags = items(await get(api(`/contacts/${state.taggedContacts[0].id}/tags`), state.owner));
    check(tags.some((t) => t.name === SEGMENT_TAG), 'tag not visible on the contact', tags);
  });

  await step('segment preview by tag counts exactly the tagged contacts', async () => {
    const preview = await post(api('/segments/preview'), { rules: tagRule() }, state.owner);
    check(preview.count === TAGGED_COUNT, `preview counted ${preview.count}`, preview);
  });

  await step('create the segment and its stored count matches the preview', async () => {
    const segment = await post(api('/segments'), { name: 'Spring sale list', rules: tagRule(), isDynamic: true }, state.owner, 201);
    check(segment.cachedCount === TAGGED_COUNT, `segment cachedCount ${segment.cachedCount}`, segment);
    state.segmentId = segment.id;
    const members = await get(api(`/segments/${segment.id}/contacts?pageSize=50`), state.owner);
    check(members.total === TAGGED_COUNT, `segment lists ${members.total} contacts`, members);
  });

  await step('opt one tagged contact out and see it suppressed', async () => {
    const victim = state.taggedContacts[TAGGED_COUNT - 1];
    state.optedOutContact = victim;
    await post(api(`/contacts/${victim.id}/opt-out`), { source: 'agent', evidence: { note: 'asked by phone' } }, state.owner);
    const contact = await get(api(`/contacts/${victim.id}`), state.owner);
    check(contact.optInStatus === 'OPTED_OUT', `optInStatus is ${contact.optInStatus}`, contact);
    const suppressions = items(await get(api(`/contacts/suppressions?search=${encodeURIComponent(victim.phoneE164)}`), state.owner));
    check(suppressions.some((s) => s.phoneE164 === victim.phoneE164), 'phone is not on the suppression list', suppressions);
  });

  await step('a message to the opted out contact is refused', async () => {
    const res = await request('POST', api('/messages'), {
      as: state.owner,
      body: { channelId: state.channelId, contactId: state.optedOutContact.id, type: 'TEXT', text: 'Hello again' },
    });
    check(res.status >= 400 && res.status < 500, `send returned ${res.status}`, res);
    check(/OPTED_OUT|SUPPRESS/.test(res.body?.error?.code ?? ''), `unexpected error code ${res.body?.error?.code}`, res);
  });

  // Segment membership is rule based and still includes the opted out contact; the sendable
  // audience excludes it, which chapter 5 verifies through the campaign recipients.
  await step('the opt out is recorded in the consent history', async () => {
    const consents = items(await get(api(`/contacts/${state.optedOutContact.id}/consents`), state.owner));
    check(consents.some((c) => c.status === 'OPTED_OUT' && c.source === 'agent'), 'no opt out consent record', consents);
    state.segmentSize = TAGGED_COUNT - 1;
  });
}
