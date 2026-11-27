import { expect, test } from '@playwright/test';
import { PASSWORD, registerOwner, signIn, uniqueEmail } from './helpers';

test('signed out visitors are sent to sign in with the page they wanted', async ({ page }) => {
  await page.goto('/campaigns');
  await expect(page).toHaveURL(/\/login\?next=%2Fcampaigns/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('register, reload keeps the session, sign out, sign back in', async ({ page, context }) => {
  const email = await registerOwner(page);
  await expect(page.getByRole('button', { name: 'Switch workspace' })).toContainText('Kesar Naturals');

  // The refresh token lives in an httpOnly cookie that page scripts cannot read.
  const cookies = await context.cookies();
  const refresh = cookies.find((c) => c.name === 'wce_rt');
  expect(refresh?.httpOnly).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain('wce_rt');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();

  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
});

test('wrong password shows a clear error and keeps the form', async ({ page }) => {
  const email = await registerOwner(page);
  await page.context().clearCookies();
  await signIn(page, email, 'not-the-password-1');
  await expect(page.getByRole('alert').filter({ hasText: /invalid email or password/i })).toBeVisible();
  await expect(page.getByLabel('Work email')).toHaveValue(email);
});

test('form validation blocks bad input before calling the server', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Work email').fill('not-an-email');
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('Enter a valid work email')).toBeVisible();
  await expect(page.getByText('Use at least 10 characters')).toBeVisible();
});

test('duplicate registration explains the conflict', async ({ page }) => {
  const email = uniqueEmail();
  await registerOwner(page, { email });
  await page.context().clearCookies();
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Second');
  await page.getByLabel('Company or brand').fill('Other brand');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /already exists/i })).toBeVisible();
});

test('mobile navigation opens from the menu button @mobile', async ({ page }) => {
  await registerOwner(page);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Inbox' })).toBeVisible();
});
