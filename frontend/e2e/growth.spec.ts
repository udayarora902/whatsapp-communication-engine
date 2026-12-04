import { expect, test, type Page } from '@playwright/test';
import { registerOwner } from './helpers';

const API = process.env.E2E_API_URL ?? 'http://localhost:3200';

async function createMockChannel(page: Page) {
  await page.goto('/settings/channels/connect');
  await page.getByText('Development', { exact: true }).click();
  await page.getByLabel('Mock channel name').fill('Growth number');
  await page.getByLabel('Mock phone number').fill('+91 98765 43210');
  await page.getByRole('button', { name: 'Create mock channel' }).click();
  await expect(page.getByRole('heading', { name: 'Growth number', level: 1 })).toBeVisible();
}

test('create an entry link, see its QR code and follow the short link to WhatsApp', async ({ page, request }) => {
  await registerOwner(page);
  await createMockChannel(page);
  await page.goto('/growth?tab=links');
  await page.getByRole('button', { name: 'New entry link' }).first().click();
  await page.getByLabel('Name').fill('Instagram bio');
  await page.getByLabel('WhatsApp number').selectOption({ label: 'Growth number' });
  await page.getByLabel('Message typed for the customer').fill('Hi, I saw your Diwali post');
  await page.getByLabel('Source', { exact: true }).fill('instagram');
  await page.getByRole('button', { name: 'Create link' }).click();

  const dialog = page.getByRole('dialog', { name: 'Instagram bio' });
  const qr = dialog.getByTestId('entry-link-qr');
  await expect(qr).toBeVisible();
  await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
  const shortUrl = (await dialog.locator('p').first().textContent())?.trim() ?? '';
  expect(shortUrl).toMatch(/\/w\/[\w-]+$/);

  const slug = shortUrl.split('/w/')[1];
  const res = await request.get(`${API}/w/${slug}`, { maxRedirects: 0 });
  expect([301, 302, 307]).toContain(res.status());
  const location = res.headers().location ?? '';
  expect(location).toContain('wa.me/919876543210');
  expect(decodeURIComponent(location)).toContain('Diwali');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('row').filter({ hasText: 'Instagram bio' })).toBeVisible();
});

test('create a website widget and copy its embed snippet', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await registerOwner(page);
  await createMockChannel(page);
  await page.goto('/growth?tab=widgets');
  await page.getByRole('button', { name: 'New widget' }).first().click();
  await page.getByLabel('Name').fill('Store website');
  await page.getByLabel('WhatsApp number').selectOption({ label: 'Growth number' });
  await page.getByLabel('Allowed sites').fill('http://insecure.example.com');
  await page.getByRole('button', { name: 'Create widget' }).click();
  await expect(page.getByText(/is not an https origin/)).toBeVisible();

  await page.getByLabel('Allowed sites').fill('https://kesarnaturals.in');
  await page.getByRole('button', { name: 'Create widget' }).click();
  const embed = page.getByRole('dialog', { name: 'Embed Store website' });
  await expect(embed.getByLabel('Embed snippet')).toContainText('/widget/v1.js?key=');
  await embed.getByRole('button', { name: 'Copy snippet' }).click();
  await expect(page.getByText('Snippet copied')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^<script src=".+\/widget\/v1\.js\?key=[^"]+" async defer><\/script>$/);
});

test('growth summary renders and the period lives in the URL', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/growth');
  await expect(page.getByRole('region', { name: 'Totals' })).toContainText('Link clicks');
  await page.getByLabel('Period').selectOption('7');
  await expect(page).toHaveURL(/days=7/);
});
