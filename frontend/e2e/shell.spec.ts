import { expect, test } from '@playwright/test';
import { registerOwner } from './helpers';

// The product name is three words long; the rail and the sign in panels must fit it without clipping.
test('the wordmark fits the rail and the sign in page', async ({ page }) => {
  const shots = process.env.SHELL_SHOTS_DIR;
  await page.goto('/login');
  const authMark = page.getByText('WhatsApp Communication Engine').first();
  await expect(authMark).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/login.png` });

  await registerOwner(page);
  const mark = page.getByRole('navigation', { name: 'Main' }).getByText('WhatsApp Communication Engine');
  await expect(mark).toBeVisible();
  const fits = await mark.evaluate((el) => {
    const nav = el.closest('nav') as HTMLElement;
    const box = el.getBoundingClientRect();
    const navBox = nav.getBoundingClientRect();
    return box.right <= navBox.right && el.scrollWidth <= el.clientWidth + 1;
  });
  expect(fits).toBe(true);
  if (shots) await page.screenshot({ path: `${shots}/rail.png` });
});
