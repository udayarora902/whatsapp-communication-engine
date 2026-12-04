import { expect, test, type Page } from '@playwright/test';
import { registerOwner } from './helpers';

async function createMockChannel(page: Page, name = 'Test number') {
  await page.goto('/settings/channels/connect');
  await page.getByText('Development', { exact: true }).click();
  await page.getByLabel('Mock channel name').fill(name);
  await page.getByLabel('Mock phone number').fill('+91 98765 43210');
  await page.getByRole('button', { name: 'Create mock channel' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

test('connect a mock channel through the UI and see it connected', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/channels');
  await expect(page.getByRole('heading', { name: 'No WhatsApp number connected' })).toBeVisible();
  await createMockChannel(page, 'Store line');
  await expect(page.getByText('connected', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Run health check' }).click();
  await expect(page.getByText('Health check finished')).toBeVisible();

  await page.getByRole('link', { name: 'All channels' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Store line' });
  await expect(row).toContainText('connected');
  await expect(row).toContainText('+91 98765 43210');
});

test('the manual Meta form validates ids before calling the API', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/channels/connect');
  await page.getByLabel('Channel name', { exact: true }).fill('Main');
  await page.getByLabel('WhatsApp Business Account id').fill('abc');
  await page.getByRole('button', { name: 'Connect number' }).click();
  await expect(page.getByText('WhatsApp Business Account id is 5 to 32 digits')).toBeVisible();
  await expect(page.getByText('Paste the full access token')).toBeVisible();
});

test('create a template with a variable and a quick reply; over long button text is refused', async ({ page }) => {
  await registerOwner(page);
  await createMockChannel(page);
  await page.goto('/settings/templates/new');
  await page.getByLabel('WhatsApp number').selectOption({ label: 'Test number' });
  await page.getByLabel('Template name').fill('order_ready');
  await page.getByLabel('Message', { exact: true }).fill('Hi {{1}}, your order is ready for pickup.');
  await page.getByLabel('Example for {{1}}').fill('Asha');
  await page.getByRole('button', { name: 'Quick reply' }).click();
  await page.getByLabel('Button text').fill('This button title is far too long');

  // The preview renders the sample in place of the variable.
  await expect(page.getByRole('figure', { name: 'Message preview' })).toContainText('Hi Asha, your order is ready');

  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByText('Button text is at most 25 characters')).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/templates\/new/);

  await page.getByLabel('Button text').fill('Track order');
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page).toHaveURL(/\/settings\/templates$/);
  const row = page.getByRole('row').filter({ hasText: 'order_ready' });
  await expect(row).toContainText('approved');
  await expect(row).toContainText('en_US');

  await page.getByLabel('Status').selectOption('REJECTED');
  await expect(page).toHaveURL(/status=REJECTED/);
  await expect(page.getByRole('heading', { name: 'No templates match' })).toBeVisible();
});

test('channels and the template editor fit a phone screen @mobile', async ({ page }) => {
  await registerOwner(page);
  await createMockChannel(page);
  await page.goto('/settings/channels');
  await expect(page.getByRole('row').filter({ hasText: 'Test number' })).toBeVisible();
  await page.goto('/settings/templates/new');
  await expect(page.getByLabel('Message', { exact: true })).toBeVisible();
  // The shell scrolls inside main, so overflow is measured there as well as on the document.
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main');
    return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, main ? main.scrollWidth - main.clientWidth : 0);
  });
  expect(overflow).toBeLessThanOrEqual(1);
});
