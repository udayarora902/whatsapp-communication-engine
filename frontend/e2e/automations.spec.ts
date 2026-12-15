import { expect, test, type Locator, type Page } from '@playwright/test';
import { registerOwner } from './helpers';

const API = process.env.E2E_API_URL ?? 'http://localhost:3200';

// Calls the API as the signed in owner, for setup the UI does not own (channels, inbound messages).
async function apiAs(page: Page) {
  const token = await page.evaluate(async () => {
    const res = await fetch('/session/refresh', { method: 'POST', credentials: 'same-origin' });
    return ((await res.json()) as { accessToken: string }).accessToken;
  });
  const orgId = await page.evaluate(() => window.localStorage.getItem('wce.organizationId'));
  return async <T>(method: string, path: string, data?: unknown): Promise<T> => {
    const res = await page.request.fetch(`${API}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-organization-id': orgId ?? '' },
      data,
    });
    expect(res.ok(), `${method} ${path} -> ${res.status()} ${await res.text()}`).toBeTruthy();
    return (await res.json()) as T;
  };
}

async function center(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('element has no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// Drags from a source handle to a node's incoming handle, the way a person wires two steps.
async function connect(page: Page, from: Locator, toNode: Locator) {
  const a = await center(from);
  const b = await center(toNode.locator('.react-flow__handle.target'));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

// Fit view animates; dragging while the canvas moves would grab a node instead of a handle.
async function waitForStillViewport(page: Page) {
  const viewport = page.locator('.react-flow__viewport');
  let last = '';
  for (let i = 0; i < 20; i += 1) {
    const now = (await viewport.getAttribute('style')) ?? '';
    if (now === last) return;
    last = now;
    await page.waitForTimeout(150);
  }
}

const node = (page: Page, type: string) => page.locator(`[data-node-type="${type}"]`);
const handle = (page: Page, type: string, name: string) => node(page, type).locator(`[data-testid$="-${name}"]`);

test('install the order confirmation template and see its graph', async ({ page }) => {
  await registerOwner(page);
  const api = await apiAs(page);
  await api('POST', '/channels/mock', { name: 'Kesar main number' });

  await page.goto('/automations');
  await expect(page.getByRole('heading', { name: 'Ready-made flows' })).toBeVisible();
  await page.getByRole('button', { name: 'Use Order confirmation' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('WhatsApp number').selectOption({ label: 'Kesar main number' });
  await dialog.getByLabel('Template name', { exact: true }).fill('order_confirmed_v2');
  await dialog.getByRole('button', { name: 'Create draft' }).click();

  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Order confirmation' })).toBeVisible();
  await expect(node(page, 'trigger')).toContainText('order.created');
  await expect(node(page, 'send_message')).toContainText('Template order_confirmed_v2');
  await expect(node(page, 'end')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);

  // The list view describes the same graph without the canvas.
  await page.getByRole('tab', { name: 'Steps list' }).click();
  await expect(page.getByRole('list', { name: 'Workflow steps' }).getByRole('listitem').first()).toContainText('Trigger');
});

test('build, validate, publish and run a flow end to end', async ({ page }) => {
  await registerOwner(page);
  const api = await apiAs(page);
  const channel = await api<{ id: string }>('POST', '/channels/mock', { name: 'Support number' });

  await page.goto('/automations');
  await page.getByRole('button', { name: 'New automation' }).first().click();
  await page.getByLabel('Name').fill('Price replies');
  await page.getByRole('button', { name: 'Create and open' }).click();
  await expect(page.getByRole('heading', { name: 'Price replies' })).toBeVisible();
  await expect(node(page, 'trigger')).toBeVisible();

  // Add a condition and set its rule through the side panel.
  await page.getByRole('button', { name: 'Add Condition' }).click();
  const panel = page.getByRole('complementary', { name: 'Condition settings' });
  await panel.getByLabel('Rule 1 value').fill('price');
  await panel.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Add Send message' }).click();
  await page.getByRole('complementary', { name: 'Send message settings' }).getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Tidy layout' }).click();
  await page.locator('.react-flow__controls-fitview').click();
  await waitForStillViewport(page);

  await connect(page, handle(page, 'trigger', 'next'), node(page, 'condition'));
  await connect(page, handle(page, 'condition', 'true'), node(page, 'send_message'));
  await connect(page, handle(page, 'condition', 'false'), node(page, 'end'));
  await connect(page, handle(page, 'send_message', 'next'), node(page, 'end'));
  await expect(page.locator('.react-flow__edge')).toHaveCount(4);

  // The unconfigured message step is reported on the node itself, boxed because it needs a person.
  await page.getByRole('button', { name: 'Validate' }).click();
  await expect(node(page, 'send_message')).toContainText('Needs fixing');
  await expect(node(page, 'send_message').getByTestId('node-errors')).toContainText('channelId must be a UUID');

  await node(page, 'send_message').click();
  const send = page.getByRole('complementary', { name: 'Send message settings' });
  await send.getByLabel('Send from').selectOption({ label: 'Support number' });
  await send.getByLabel('Text').fill('Our prices start at Rs 499. Reply with a product name for details.');
  await send.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Validate' }).click();
  await expect(page.getByText('Everything checks out')).toBeVisible();
  await expect(node(page, 'send_message')).not.toContainText('Needs fixing');

  // Reload keeps the unsaved work from the session draft.
  await page.reload();
  await expect(page.getByText('Restored your unsaved changes from this tab')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(4);

  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save and publish' }).click();
  await expect(page.getByText('Published. New runs use this version now.')).toBeVisible();
  await expect(page.locator('header').getByText('active', { exact: true })).toBeVisible();

  await api('POST', `/webhooks/whatsapp/mock/${channel.id}`, { from: '+919812345678', text: 'What is the price of the face oil?' });

  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  const run = page.getByRole('link', { name: 'Price replies' }).first();
  await expect(run).toBeVisible({ timeout: 20_000 });
  await run.click();
  await expect(page.getByRole('heading', { name: /Run/ })).toContainText('completed', { timeout: 20_000 });
  const steps = page.getByRole('region', { name: 'Steps' });
  await expect(steps).toContainText('Condition');
  await expect(steps).toContainText('Send message');

  // The list reads the last run from the API and links it to that flow's runs.
  await page.goto('/automations');
  const row = page.getByRole('row').filter({ hasText: 'Price replies' });
  await expect(row.getByRole('link', { name: /ago|just now/i })).toHaveAttribute('href', /\/automations\/executions\?workflowId=/);
  await expect(row).not.toContainText('Never run');
});

test('automations list and templates fit a phone @mobile', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/automations');
  await expect(page.getByRole('heading', { name: 'Automations', exact: true })).toBeVisible();
  await expect(page.getByText('No automations yet')).toBeVisible();
  await expect(page.getByTestId('template-order_confirmation')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
