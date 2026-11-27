import { expect, type Page } from '@playwright/test';

export function uniqueEmail(prefix = 'owner'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
}

export const PASSWORD = 'correct-horse-battery-9';

export async function registerOwner(page: Page, opts: { email?: string; org?: string } = {}) {
  const email = opts.email ?? uniqueEmail();
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Asha Rao');
  await page.getByLabel('Company or brand').fill(opts.org ?? 'Kesar Naturals');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  return email;
}

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
