import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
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
  const call = async (method: 'get' | 'post', path: string, data?: unknown) => {
    const res = await request[method](`${API}${path}`, { headers, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  return { get: (path: string) => call('get', path), post: (path: string, data: unknown) => call('post', path, data) };
}

type Api = Awaited<ReturnType<typeof apiAs>>;

// A MOCK number, approved templates (MOCK approves on create) and two opted in contacts tagged vip.
async function seed(api: Api) {
  const channel = await api.post('/channels/mock', { name: 'Kesar mock' });
  const offer = await api.post('/templates', {
    channelId: channel.id,
    name: 'diwali_offer',
    language: 'en',
    category: 'MARKETING',
    components: [{ type: 'BODY', text: 'Hi {{1}}, use code {{2}} today.' }],
  });
  const plain = await api.post('/templates', {
    channelId: channel.id,
    name: 'plain_sale',
    language: 'en',
    category: 'MARKETING',
    components: [{ type: 'BODY', text: 'Our sale starts today.' }],
  });
  for (const [i, first] of [[1, 'Asha'], [2, 'Ravi']] as const) {
    const c = await api.post('/contacts', { phone: `+91987650010${i}`, firstName: first, lastName: 'Kumar', optInStatus: 'OPTED_IN' });
    await api.post(`/contacts/${c.id}/tags`, { tagNames: ['vip'] });
  }
  const tags = (await api.get('/tags')) as Array<{ id: string; name: string }>;
  const tagIds = tags.filter((t) => t.name === 'vip').map((t) => t.id);
  return { channel, offer, plain, tagIds };
}

async function fillBasics(page: Page, name: string, template: string) {
  await page.getByLabel('Campaign name').fill(name);
  await page.getByLabel('Send from').selectOption({ label: 'Kesar mock' });
  await page.getByLabel('Contacts with tags').check();
  await page.getByRole('button', { name: /^vip/ }).click();
  await page.getByLabel('Template', { exact: true }).selectOption({ label: template });
}

test('create a campaign with template variables, preview it, start it and see it complete', async ({ page, request }) => {
  test.setTimeout(120_000);
  const email = await registerOwner(page);
  await seed(await apiAs(request, email));

  await page.goto('/campaigns');
  await expect(page.getByRole('heading', { name: 'No campaigns yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Create your first campaign' }).click();
  await fillBasics(page, 'Diwali early access', 'diwali_offer (en, marketing)');
  await page.getByLabel('Source for Body {{1}}').selectOption('{{customer.first_name}}');
  await page.getByLabel('Source for Body {{2}}').selectOption('__fixed');
  await page.getByLabel('Fixed text for Body {{2}}').fill('DIWALI10');
  await expect(page.getByText('Hi {{customer.first_name}}, use code DIWALI10 today.')).toBeVisible();

  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[\w-]+\/edit$/);
  await expect(page.getByTestId('preview-body')).toHaveText(/^Hi (Asha|Ravi), use code DIWALI10 today\.$/);
  await expect(page.getByText('2 recipients')).toBeVisible();

  await page.getByRole('button', { name: 'Start now' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[\w-]+$/);
  await expect(page.getByRole('heading', { name: 'Diwali early access' })).toBeVisible();
  await expect(page.getByTestId('campaign-status')).toHaveText('completed', { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Funnel' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Asha' })).toBeVisible();

  await page.goto('/campaigns');
  await expect(page.getByRole('row').filter({ hasText: 'Diwali early access' })).toContainText('completed');
});

test('the A/B section requires weights that add up to 100', async ({ page, request }) => {
  const email = await registerOwner(page);
  await seed(await apiAs(request, email));
  await page.goto('/campaigns/new');
  await fillBasics(page, 'Sale copy test', 'plain_sale (en, marketing)');

  await page.getByRole('switch', { name: 'Run an A/B test' }).click();
  const variants = page.getByRole('group', { name: 'Variants' });
  await variants.getByLabel('Template').nth(0).selectOption({ label: 'plain_sale (en)' });
  await variants.getByLabel('Template').nth(1).selectOption({ label: 'diwali_offer (en)' });
  await variants.getByLabel('Weight %').nth(0).fill('60');
  await variants.getByLabel('Weight %').nth(1).fill('30');
  await expect(page.getByText('Total 90% of 100%')).toBeVisible();

  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Weights must add up to 100. They add up to 90.')).toBeVisible();
  await expect(page).toHaveURL(/\/campaigns\/new$/);

  await variants.getByLabel('Weight %').nth(1).fill('40');
  await expect(page.getByText('Weights must add up to 100. They add up to 90.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[\w-]+\/edit$/);
});

test('a sent campaign creates a retarget draft for people who did not read it', async ({ page, request }) => {
  test.setTimeout(120_000);
  const email = await registerOwner(page);
  const api = await apiAs(request, email);
  const { channel, offer, tagIds } = await seed(api);
  const campaign = await api.post('/campaigns', {
    name: 'Weekend drop',
    channelId: channel.id,
    templateId: offer.id,
    audience: { tagIds },
    variableMapping: { '1': '{{customer.first_name}}', '2': 'WEEKEND' },
  });
  await api.post(`/campaigns/${campaign.id}/start`, {});
  await expect.poll(async () => (await api.get(`/campaigns/${campaign.id}`)).status, { timeout: 60_000 }).toBe('COMPLETED');

  await page.goto(`/campaigns/${campaign.id}`);
  await expect(page.getByRole('heading', { name: 'Retarget' })).toBeVisible();
  await page.getByLabel('Who').selectOption('not_read');
  await expect(page.getByTestId('retarget-count')).toHaveText('2');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[\w-]+\/edit$/);
  await expect(page.getByRole('heading', { name: 'Edit Weekend drop: follow up' })).toBeVisible();
});
