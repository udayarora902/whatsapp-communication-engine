import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerOwner } from './helpers';

const API = `${process.env.E2E_API_URL ?? 'http://localhost:3200'}/api/v1`;

interface Workspace {
  headers: Record<string, string>;
  channelId: string;
}

// Seeds through the real API with the signed in owner's own token: a mock WhatsApp number that
// honours the 24 hour window, so the inbox sees exactly what production would.
async function setup(page: Page, request: APIRequestContext): Promise<Workspace> {
  await registerOwner(page);
  const token = await page.evaluate(async () => {
    const res = await fetch('/session/refresh', { method: 'POST', credentials: 'same-origin' });
    return ((await res.json()) as { accessToken: string }).accessToken;
  });
  const orgId = await page.evaluate(() => window.localStorage.getItem('wce.organizationId'));
  const headers = { Authorization: `Bearer ${token}`, 'x-organization-id': orgId ?? '' };
  const channel = await request.post(`${API}/channels/mock`, {
    headers,
    data: { name: 'Support line', settings: { ignoreServiceWindow: false } },
  });
  expect(channel.ok()).toBeTruthy();
  return { headers, channelId: ((await channel.json()) as { id: string }).id };
}

async function customerWrites(request: APIRequestContext, ws: Workspace, from: string, profileName: string, text: string) {
  const res = await request.post(`${API}/webhooks/whatsapp/mock/${ws.channelId}`, { headers: ws.headers, data: { from, profileName, text } });
  expect(res.status()).toBe(202);
}

// The thread header names the open conversation; the profile panel repeats the name on desktop.
const threadTitle = (page: Page) => page.locator('#thread-title');
const row = (page: Page, name: string) => page.getByRole('list', { name: 'Conversations' }).getByRole('link', { name: new RegExp(name) });

test('an inbound message appears live, a reply gets delivery ticks, and notes stay notes', async ({ page, request }) => {
  const ws = await setup(page, request);
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { name: 'No open conversations' })).toBeVisible();

  await customerWrites(request, ws, '+919812345601', 'Priya Sharma', 'Is my order shipped yet?');
  // No reload: the socket delivers the new conversation into the open list.
  await expect(row(page, 'Priya Sharma')).toContainText('Is my order shipped yet?');

  await row(page, 'Priya Sharma').click();
  await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]{36}/);
  await expect(threadTitle(page)).toHaveText('Priya Sharma');
  const log = page.getByRole('log', { name: 'Messages' });
  await expect(log.locator('[data-direction="INBOUND"]')).toContainText('Is my order shipped yet?');

  const reply = page.getByRole('textbox', { name: 'Reply' });
  await reply.fill('Yes, it left our warehouse this morning.');
  await reply.press('Enter');
  await expect(reply).toHaveValue('');
  const sent = log.locator('[data-direction="OUTBOUND"]').filter({ hasText: 'left our warehouse' });
  await expect(sent).toHaveCount(1);
  // WhatsApp accepted it; the sent and delivered webhooks then upgrade the tick in place.
  await expect(sent.locator('[data-status="ACCEPTED"]')).toBeVisible();
  let providerMessageId: string | undefined;
  await expect(async () => {
    const list = await request.get(`${API}/messages?direction=OUTBOUND&limit=5`, { headers: ws.headers });
    const items = ((await list.json()) as { items: Array<{ providerMessageId: string | null; body: string }> }).items;
    providerMessageId = items.find((m) => m.body?.includes('warehouse'))?.providerMessageId ?? undefined;
    expect(providerMessageId).toBeTruthy();
  }).toPass();
  for (const status of ['sent', 'delivered'] as const) {
    const res = await request.post(`${API}/webhooks/whatsapp/mock/${ws.channelId}/status`, { headers: ws.headers, data: { providerMessageId, status } });
    expect(res.status()).toBe(202);
    await expect(sent.locator(`[data-status="${status.toUpperCase()}"]`)).toBeVisible();
  }

  await page.getByRole('tab', { name: 'Internal note' }).click();
  const note = page.getByRole('textbox', { name: 'Internal note' });
  await note.fill('Courier is Delhivery, AWB 4411');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(log.locator('[data-note-id]')).toContainText('Courier is Delhivery, AWB 4411');
  await expect(log.locator('[data-note-id]')).toContainText('Internal note');
  await expect(log.locator('[data-message-id]').filter({ hasText: 'Delhivery' })).toHaveCount(0);
});

test('assign to self, then resolving removes it from the open filter', async ({ page, request }) => {
  const ws = await setup(page, request);
  await customerWrites(request, ws, '+919812345602', 'Rahul Verma', 'Need help with a refund');
  await page.goto('/inbox');
  await row(page, 'Rahul Verma').click();
  await expect(threadTitle(page)).toHaveText('Rahul Verma');

  await page.getByRole('button', { name: 'Assign conversation' }).click();
  await page.getByRole('menuitem', { name: 'Assign to me' }).click();
  await expect(page.getByRole('button', { name: 'Assign conversation' })).toContainText('Asha Rao');
  await expect(row(page, 'Rahul Verma').getByTitle('Assigned to Asha Rao')).toBeVisible();

  await page.getByRole('button', { name: 'Resolve' }).click();
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();
  await expect(row(page, 'Rahul Verma')).toHaveCount(0);

  await page.getByLabel('Status').selectOption('RESOLVED');
  await expect(page).toHaveURL(/status=RESOLVED/);
  await expect(row(page, 'Rahul Verma')).toBeVisible();
});

test('a closed service window explains itself and switches to templates', async ({ page, request }) => {
  const ws = await setup(page, request);
  await customerWrites(request, ws, '+919812345603', 'Meera Iyer', 'Hello?');
  await page.goto('/inbox');
  await row(page, 'Meera Iyer').click();

  // Only this one reply is faked; everything else talks to the real API.
  await page.route('**/api/v1/conversations/*/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SERVICE_WINDOW_CLOSED', message: 'The 24 hour customer service window is closed' } }),
    });
  });
  const reply = page.getByRole('textbox', { name: 'Reply' });
  await reply.fill('Sorry for the delay');
  await reply.press('Enter');

  const composer = page.getByTestId('template-composer');
  await expect(composer).toContainText('The 24 hour reply window is closed');
  await expect(composer).toContainText('No approved templates for this number yet');
  // The optimistic bubble rolled back.
  await expect(page.getByRole('log', { name: 'Messages' }).locator('[data-direction="OUTBOUND"]')).toHaveCount(0);
});

test('keyboard moves through the list and opens a conversation', async ({ page, request }) => {
  const ws = await setup(page, request);
  await customerWrites(request, ws, '+919812345604', 'Anita Das', 'First question');
  await customerWrites(request, ws, '+919812345605', 'Vikram Rao', 'Second question');
  await page.goto('/inbox');
  await expect(row(page, 'Anita Das')).toBeVisible();
  await expect(row(page, 'Vikram Rao')).toBeVisible();

  const rows = page.getByRole('list', { name: 'Conversations' }).getByRole('link');
  await page.locator('body').click();
  await page.keyboard.press('j');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(rows.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  const name = (await rows.nth(1).locator('.run-in').textContent()) ?? '';
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]{36}/);
  await expect(threadTitle(page)).toHaveText(name);
});

test('phone layout moves from list to thread to profile and back @mobile', async ({ page, request }) => {
  const ws = await setup(page, request);
  await customerWrites(request, ws, '+919812345606', 'प्रिया शर्मा', 'मेरा ऑर्डर कहाँ है?');
  await page.goto('/inbox');
  await row(page, 'प्रिया शर्मा').click();

  await expect(threadTitle(page)).toHaveText('प्रिया शर्मा');
  await expect(page.getByRole('list', { name: 'Conversations' })).toBeHidden();
  await page.getByRole('link', { name: 'Customer profile' }).click();
  await expect(page.getByRole('complementary', { name: 'Customer profile' })).toContainText('+919812345606');
  await expect(page.getByRole('log', { name: 'Messages' })).toBeHidden();

  await page.getByRole('link', { name: 'Back to conversation' }).click();
  await expect(page.getByRole('log', { name: 'Messages' })).toContainText('मेरा ऑर्डर कहाँ है?');
  await page.getByRole('link', { name: 'Back to conversations' }).click();
  await expect(page.getByRole('list', { name: 'Conversations' })).toBeVisible();
});

test('a failed reply shows the reason WhatsApp gave, live', async ({ page, request }) => {
  const ws = await setup(page, request);
  await customerWrites(request, ws, '+919812345609', 'Ravi Menon', 'Where is my refund?');
  await page.goto('/inbox');
  await row(page, 'Ravi Menon').click();
  const log = page.getByRole('log', { name: 'Messages' });
  const reply = page.getByRole('textbox', { name: 'Reply' });
  await reply.fill('Refund was issued yesterday.');
  await reply.press('Enter');
  const sent = log.locator('[data-direction="OUTBOUND"]').filter({ hasText: 'Refund was issued' });
  await expect(sent.locator('[data-status="ACCEPTED"]')).toBeVisible();
  let providerMessageId: string | undefined;
  await expect(async () => {
    const list = await request.get(`${API}/messages?direction=OUTBOUND&limit=5`, { headers: ws.headers });
    const items = ((await list.json()) as { items: Array<{ providerMessageId: string | null; body: string }> }).items;
    providerMessageId = items.find((m) => m.body?.includes('Refund was issued'))?.providerMessageId ?? undefined;
    expect(providerMessageId).toBeTruthy();
  }).toPass();
  const reason = 'Recipient phone number not in allowed list';
  const res = await request.post(`${API}/webhooks/whatsapp/mock/${ws.channelId}/status`, {
    headers: ws.headers,
    data: { providerMessageId, status: 'failed', errorCode: 131030, errorMessage: reason },
  });
  expect(res.status()).toBe(202);
  // No reload: the status event carries the provider text into the open thread.
  await expect(sent.getByRole('note')).toContainText(`WhatsApp says: ${reason}`);
  await page.reload();
  await expect(log.locator('[data-direction="OUTBOUND"]').filter({ hasText: 'Refund was issued' }).getByRole('note')).toContainText(reason);
});
