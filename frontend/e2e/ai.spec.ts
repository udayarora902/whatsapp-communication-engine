import { expect, test } from '@playwright/test';
import { registerOwner } from './helpers';

// The stack runs with AI_DEFAULT_PROVIDER=mock and EMBEDDINGS_PROVIDER=mock, so indexing and
// replies are deterministic: the mock model names the sources it was given.
test('knowledge source indexes, and an agent cites it in the playground', async ({ page }) => {
  await registerOwner(page);

  await page.goto('/ai-agents/knowledge');
  await expect(page.getByText('No knowledge yet')).toBeVisible();
  await page.getByRole('button', { name: 'Add knowledge' }).first().click();
  const dialog = page.getByRole('dialog');
  // Validation runs before anything is sent.
  await dialog.getByRole('button', { name: 'Add source' }).click();
  await expect(dialog.getByText('Name the source')).toBeVisible();
  await expect(dialog.getByText('Paste the text to learn from')).toBeVisible();
  await dialog.getByLabel('Name').fill('Shipping policy');
  await dialog.getByLabel('Content').fill(
    'We deliver across India within 3 to 5 business days. Shipping is free on orders above Rs 499. Cash on delivery is available in most pincodes.',
  );
  await dialog.getByRole('button', { name: 'Add source' }).click();
  const row = page.getByTestId('source-Shipping policy');
  await expect(row).toBeVisible();
  // The list polls while the worker indexes the source.
  await expect(row).toContainText('ready', { timeout: 30_000 });

  await page.getByLabel('Search question').fill('How long does delivery take?');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.locator('section[aria-labelledby="search-test"] ol')).toContainText('Shipping policy');

  await page.goto('/ai-agents');
  await page.getByRole('link', { name: 'New agent' }).first().click();
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByText('Name the agent')).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Order help');
  await page.getByRole('textbox', { name: 'Instructions' }).fill('Answer delivery and payment questions from the knowledge base. Be brief.');
  await page.getByLabel('Provider').selectOption('mock');
  await page.getByRole('checkbox', { name: 'Shipping policy' }).check();
  await page.getByRole('button', { name: 'Create agent' }).click();

  await expect(page).toHaveURL(/\/ai-agents\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: /Order help/ })).toBeVisible();
  await expect(page.getByText('mock mock-v1')).toBeVisible();

  const playground = page.getByRole('region', { name: 'Playground' }).first();
  await playground.getByLabel('Message to the agent').fill('How long does delivery take?');
  await playground.getByRole('button', { name: 'Send' }).click();
  const reply = playground.getByTestId('agent-reply').last();
  await expect(reply).toContainText('Sources: Shipping policy', { timeout: 20_000 });
  await expect(playground.getByLabel('Cited sources')).toContainText('Shipping policy');

  await playground.getByRole('button', { name: 'Good reply' }).click();
  await expect(playground.getByRole('button', { name: 'Good reply' })).toBeDisabled();

  await page.getByRole('tab', { name: 'Runs and results' }).click();
  await expect(page.getByRole('table', { name: 'AI runs' })).toContainText('Playground');

  await page.getByRole('tab', { name: 'Configure' }).click();
  await page.getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByRole('heading', { name: /Order help/ })).toContainText('active');
});
