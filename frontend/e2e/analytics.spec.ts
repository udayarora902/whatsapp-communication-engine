import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { registerOwner } from './helpers';

test('analytics overview renders and a date range change updates the URL', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/analytics');
  await expect(page.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Messages and revenue' })).toContainText('Revenue attributed to campaigns');
  await expect(page.getByRole('img', { name: /Messages per day/ })).toBeVisible();

  await page.getByLabel('Period').selectOption('7');
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}/);
  const from = new URL(page.url()).searchParams.get('from') ?? '';

  await page.getByLabel('From date').fill('2026-11-01');
  await expect(page).toHaveURL(/from=2026-11-01/);
  expect(from).not.toBe('2026-11-01');
  await expect(page.getByLabel('Period')).toHaveValue('custom');

  // The data table view carries the same numbers as the chart.
  await page.getByRole('button', { name: 'Show data table' }).click();
  await expect(page.getByRole('columnheader', { name: 'Sent' })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('From date')).toHaveValue('2026-11-01');
});

test('the CSV export downloads with the bearer token', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/analytics');
  await expect(page.getByRole('region', { name: 'Messages and revenue' })).toBeVisible();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Campaigns' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const path = await download.path();
  const text = await readFile(path, 'utf8');
  expect(text.split('\n')[0]?.length ?? 0).toBeGreaterThan(5);
});

test('analytics reads on a phone @mobile', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/analytics');
  await expect(page.getByRole('region', { name: 'Messages and revenue' })).toBeVisible();
  // The shell scrolls inside main, so overflow is measured there as well as on the document.
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main');
    return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, main ? main.scrollWidth - main.clientWidth : 0);
  });
  expect(overflow).toBeLessThanOrEqual(1);
});
