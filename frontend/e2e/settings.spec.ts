import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, registerOwner, uniqueEmail } from './helpers';

async function inviteTeammate(page: Page, email: string, roleName: string): Promise<string | undefined> {
  await page.goto('/settings/team');
  await page.getByRole('button', { name: 'Invite teammate' }).click();
  const sheet = page.getByRole('dialog', { name: 'Invite a teammate' });
  await sheet.getByLabel('Email').fill(email);
  await sheet.getByLabel('Role').selectOption({ label: roleName });
  const response = page.waitForResponse((r) => r.url().endsWith('/api/v1/members/invitations') && r.request().method() === 'POST');
  await sheet.getByRole('button', { name: 'Send invitation' }).click();
  const body = (await (await response).json()) as { token?: string };
  return body.token;
}

test('invite a member and see the pending invitation', async ({ page }) => {
  await registerOwner(page);
  const email = uniqueEmail('agent');
  await inviteTeammate(page, email, 'Support Agent');
  const pending = page.getByRole('region', { name: 'Pending invitations' });
  await expect(pending.getByRole('row').filter({ hasText: email })).toContainText('Support Agent');
  // The owner appears in the members table, marked as the signed in person.
  await expect(page.getByRole('table', { name: 'Members' })).toContainText('(you)');
});

test('invite validation stops a bad email before the server', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/team');
  await page.getByRole('button', { name: 'Invite teammate' }).click();
  const sheet = page.getByRole('dialog', { name: 'Invite a teammate' });
  await sheet.getByLabel('Email').fill('not-an-email');
  await sheet.getByRole('button', { name: 'Send invitation' }).click();
  await expect(sheet.getByText('Enter a valid email address')).toBeVisible();
});

test('create a custom role with a permission matrix', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/roles');
  await expect(page.getByRole('region', { name: 'Built in roles' })).toContainText('Support Agent');
  await page.getByRole('button', { name: 'New role' }).click();
  const sheet = page.getByRole('dialog', { name: 'New custom role' });
  await sheet.getByLabel('Role name').fill('Support lead');
  await expect(sheet.getByRole('textbox', { name: 'Key', exact: true })).toHaveValue('support_lead');
  await sheet.getByRole('checkbox', { name: 'inbox:read' }).check();
  await sheet.getByRole('checkbox', { name: 'contacts:export' }).check();
  await sheet.getByRole('button', { name: 'Create role' }).click();
  const custom = page.getByRole('region', { name: 'Custom roles' });
  await expect(custom.getByRole('row').filter({ hasText: 'Support lead' })).toContainText('3');
});

test('create an API key, see the secret once, then only the prefix', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/developers');
  await expect(page.getByRole('link', { name: 'API reference' })).toHaveAttribute('href', /\/docs$/);
  await page.getByRole('button', { name: 'New API key' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'New API key' });
  await sheet.getByLabel('Name').fill('Shopify sync');
  await sheet.getByLabel('Allowed IP addresses').fill('203.0.113.10\nnot-an-ip');
  await sheet.getByRole('button', { name: 'Create key' }).click();
  await expect(sheet.getByText('Each line must be an IP address or CIDR range')).toBeVisible();
  await sheet.getByLabel('Allowed IP addresses').fill('203.0.113.10\n10.0.0.0/8');
  await sheet.getByRole('button', { name: 'Create key' }).click();

  await expect(page.getByText('Copy now, it will not be shown again')).toBeVisible();
  const secret = (await page.getByTestId('secret-value').textContent())?.trim() ?? '';
  expect(secret).toMatch(/^wce_live_/);
  const row = page.getByRole('table', { name: 'API keys' }).getByRole('row').filter({ hasText: 'Shopify sync' });
  const prefix = (await row.getByTestId('key-prefix').textContent())?.replace(/\.+$/, '') ?? '';
  expect(secret.startsWith(prefix)).toBe(true);
  expect(prefix.length).toBeLessThan(secret.length);

  await page.getByRole('button', { name: 'I have stored it' }).click();
  await expect(page.getByTestId('secret-value')).toHaveCount(0);
  await page.reload();
  await expect(row.getByTestId('key-prefix')).toBeVisible();
  await expect(page.getByText(secret)).toHaveCount(0);
});

test('webhook to an unreachable https URL: test ping is listed as a delivery', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/developers/webhooks');
  await page.getByRole('button', { name: 'New webhook' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'New webhook' });
  await sheet.getByLabel('Endpoint URL').fill('https://203.0.113.10/whatsapp-communication-engine-hook');
  await sheet.getByRole('checkbox').first().check();
  await sheet.getByRole('button', { name: 'Create webhook' }).click();
  await expect(page.getByText('Copy now, it will not be shown again')).toBeVisible();
  await expect(page.getByTestId('secret-value')).toHaveText(/\S{20,}/);
  await page.getByRole('button', { name: 'I have stored it' }).click();

  await page.getByRole('button', { name: 'Send test' }).click();
  const deliveries = page.getByRole('dialog', { name: 'Deliveries' });
  await expect(deliveries.getByRole('list', { name: 'Delivery attempts' })).toContainText('webhook.test');
  await expect(deliveries.getByRole('list', { name: 'Delivery attempts' }).getByRole('listitem')).toHaveCount(1);
});

test('billing shows the trial, usage meters and plans', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/billing');
  await expect(page.getByTestId('current-plan')).toBeVisible();
  await expect(page.getByTestId('trial-days')).toContainText(/left in your trial|Trial ends today/);
  await expect(page.getByTestId('usage-meter').first()).toBeVisible();
  await expect(page.getByRole('meter', { name: 'Messages sent' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Plans' }).getByRole('row')).not.toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Invoices' })).toContainText('No invoices yet');
});

test('a support agent does not see team, developers or billing settings', async ({ page, browser }) => {
  await registerOwner(page, { org: 'Kesar Naturals' });
  const agentEmail = uniqueEmail('agent');
  const token = await inviteTeammate(page, agentEmail, 'Support Agent');
  expect(token, 'EXPOSE_DEV_TOKENS returns the invitation token in tests').toBeTruthy();

  const agent = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const invite = `/invite?token=${encodeURIComponent(token ?? '')}`;
  await agent.goto(`/register?next=${encodeURIComponent(invite)}`);
  await agent.getByLabel('Your name').fill('Ravi Agent');
  await agent.getByLabel('Company or brand').fill('Ravi Own');
  await agent.getByLabel('Work email').fill(agentEmail);
  await agent.getByLabel('Password').fill(PASSWORD);
  await agent.getByRole('button', { name: 'Create workspace' }).click();
  await agent.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(agent).toHaveURL(/\/$|\/\?/);
  await agent.reload();
  await agent.getByRole('button', { name: 'Switch workspace' }).click();
  await agent.getByRole('menuitem', { name: /Kesar Naturals/ }).click();
  await expect(agent.getByRole('button', { name: 'Switch workspace' })).toContainText('Kesar Naturals');

  await agent.goto('/settings/account');
  const nav = agent.getByRole('navigation', { name: 'Settings' });
  await expect(nav.getByRole('link', { name: 'Account' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Templates' })).toBeVisible();
  for (const hidden of ['Team', 'Roles', 'Billing', 'Developers', 'Single sign on', 'Audit log']) {
    await expect(nav.getByRole('link', { name: hidden, exact: true })).toHaveCount(0);
  }
  await agent.goto('/settings/billing');
  await expect(agent.getByText('You do not have access to this')).toBeVisible();
  await agent.context().close();
});
