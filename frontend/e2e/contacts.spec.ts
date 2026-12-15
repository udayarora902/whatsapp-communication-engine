import { expect, test, type APIRequestContext } from '@playwright/test';
import { PASSWORD, registerOwner } from './helpers';

const API = `${process.env.E2E_API_URL ?? 'http://localhost:3200'}/api/v1`;

// Seeds through the real API with a separate session, so the browser's refresh cookie is untouched.
async function apiAs(request: APIRequestContext, email: string) {
  const login = await request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
  expect(login.ok()).toBeTruthy();
  const body = await login.json();
  const token = (body.tokens ?? body).accessToken as string;
  const me = await (await request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const headers = { Authorization: `Bearer ${token}`, 'x-organization-id': me.organizations[0].id as string };
  return {
    post: async (path: string, data: unknown) => {
      const res = await request.post(`${API}${path}`, { headers, data });
      expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
      return res.json();
    },
  };
}

test('an empty workspace teaches the import, then a new contact appears in the list', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/contacts');
  await expect(page.getByRole('heading', { name: 'No contacts yet' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Import a CSV' })).toBeVisible();

  await page.getByRole('button', { name: 'New contact' }).click();
  await page.getByLabel('Phone').fill('98765 43210');
  await page.getByLabel('Name').fill('प्रिया शर्मा');
  await page.getByLabel('Email').fill('priya@example.com');
  await page.getByRole('button', { name: 'Add contact' }).click();

  const row = page.getByRole('row').filter({ hasText: 'प्रिया शर्मा' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('+919876543210');
  await row.getByRole('link', { name: 'प्रिया शर्मा' }).click();
  await expect(page.getByRole('heading', { name: 'प्रिया शर्मा' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();
});

test('a duplicate phone is reported next to the phone field', async ({ page, request }) => {
  const email = await registerOwner(page);
  const api = await apiAs(request, email);
  await api.post('/contacts', { phone: '+919876500001', fullName: 'Existing Person' });

  await page.goto('/contacts');
  await page.getByRole('button', { name: 'New contact' }).click();
  await page.getByLabel('Phone').fill('+91 98765 00001');
  await page.getByRole('button', { name: 'Add contact' }).click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await expect(dialog.getByRole('alert')).toContainText(/already exists/i);
  await expect(dialog.getByLabel('Phone')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('link', { name: 'Open the existing contact' })).toBeVisible();
});

test('importing a CSV of five rows completes and lists every contact', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/contacts/import');
  const csv = [
    'Phone,Name,Email,Plan',
    '+919811100001,Aarav Mehta,aarav@example.com,gold',
    '+919811100002,Diya Patel,diya@example.com,silver',
    '+919811100003,"Kabir Singh, Jr",kabir@example.com,gold',
    '+919811100004,अनन्या गुप्ता,ananya@example.com,silver',
    '+919811100005,Rohan Iyer,rohan@example.com,gold',
  ].join('\n');
  await page.getByLabel('CSV file').setInputFiles({ name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });

  await expect(page.getByLabel('Save column Phone as')).toHaveValue('phone');
  await expect(page.getByLabel('Save column Name as')).toHaveValue('fullName');
  await page.getByLabel('Save column Plan as').selectOption('custom');
  await expect(page.getByRole('cell', { name: 'Kabir Singh, Jr', exact: true })).toBeVisible();
  await page.getByLabel('Tag every imported contact').fill('csv-import');
  await page.getByLabel('Consent for imported contacts').selectOption('OPTED_IN');
  await page.getByRole('button', { name: 'Start import' }).click();

  await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  await page.getByRole('link', { name: 'View contacts' }).click();
  await expect(page.getByText('5 people in this workspace')).toBeVisible();
  await expect(page.getByRole('link', { name: 'अनन्या गुप्ता' })).toBeVisible();
});

test('a tag filter narrows the list and lives in the URL', async ({ page, request }) => {
  const email = await registerOwner(page);
  const api = await apiAs(request, email);
  const vip = await api.post('/contacts', { phone: '+919822200001', fullName: 'Meera VIP' });
  await api.post('/contacts', { phone: '+919822200002', fullName: 'Nikhil Regular' });
  await api.post('/contacts', { phone: '+919822200003', fullName: 'Sana Regular' });
  await api.post(`/contacts/${vip.id}/tags`, { tagNames: ['vip'] });

  await page.goto('/contacts');
  await expect(page.getByText('3 people in this workspace')).toBeVisible();
  await page.getByRole('button', { name: 'Filter by tag' }).click();
  await page.getByRole('menuitem', { name: 'vip' }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/tags=/);
  await expect(page.getByText('1 match these filters')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Meera VIP' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nikhil Regular' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('1 match these filters')).toBeVisible();
});

test('the segment builder previews how many contacts match', async ({ page, request }) => {
  const email = await registerOwner(page);
  const api = await apiAs(request, email);
  for (const [i, tagged] of [[1, true], [2, true], [3, false]] as const) {
    const c = await api.post('/contacts', { phone: `+91983330000${i}`, fullName: `Buyer ${i}` });
    if (tagged) await api.post(`/contacts/${c.id}/tags`, { tagNames: ['repeat-buyer'] });
  }

  await page.goto('/contacts/segments/new');
  await expect(page.getByTestId('segment-count')).toHaveText('3');
  await page.getByRole('button', { name: 'Condition' }).click();
  await page.getByLabel('Tag', { exact: true }).selectOption({ label: 'repeat-buyer' });
  await expect(page.getByTestId('segment-count')).toHaveText('2');
  await page.getByLabel('Operator').selectOption('not_has_tag');
  await expect(page.getByTestId('segment-count')).toHaveText('1');

  await page.getByLabel('Name', { exact: true }).fill('Not yet repeat');
  await page.getByRole('button', { name: 'Save segment' }).click();
  await expect(page.getByRole('heading', { name: 'Segments' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Not yet repeat' })).toContainText('1');
});

test('the contacts list fits a phone screen @mobile', async ({ page, request }) => {
  const email = await registerOwner(page);
  const api = await apiAs(request, email);
  await api.post('/contacts', { phone: '+919844400001', fullName: 'श्रीनिवास रामानुजन अय्यंगार वेंकटरमण' });
  await page.goto('/contacts');
  await expect(page.getByRole('link', { name: /श्रीनिवास/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New contact' })).toBeVisible();
  // The shell scrolls inside main, so overflow is measured there as well as on the document.
  const overflow = await page.evaluate(() => {
    const main = document.getElementById('main');
    const doc = document.documentElement;
    return Math.max(doc.scrollWidth - doc.clientWidth, main ? main.scrollWidth - main.clientWidth : 0);
  });
  expect(overflow).toBeLessThanOrEqual(0);
});

test('bulk delete removes the selected contacts in one request', async ({ page, request }) => {
  const email = await registerOwner(page);
  const api = await apiAs(request, email);
  for (const [phone, firstName] of [['+919876500011', 'Anil'], ['+919876500012', 'Bela'], ['+919876500013', 'Chitra']]) {
    await api.post('/contacts', { phone, firstName });
  }
  await page.goto('/contacts');
  await page.getByRole('checkbox', { name: 'Select Anil' }).check();
  await page.getByRole('checkbox', { name: 'Select Bela' }).check();
  const bar = page.getByRole('region', { name: 'Bulk actions' });
  await expect(bar).toContainText('2 selected');

  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/contacts/') && ['DELETE', 'POST'].includes(r.method())) calls.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  await bar.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete 2 contacts' }).click();
  await expect(page.getByText('Deleted 2 contacts')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Chitra' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Anil' })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'Bela' })).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  expect(calls).toEqual(['POST /api/v1/contacts/bulk-delete']);
});
