import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { registerOwner, signIn } from './helpers';

// RFC 6238 TOTP (SHA-1, 30 second step, 6 digits), acting as the authenticator app.
function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of input.replace(/[\s=]+/g, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totp(secret: string, stepOffset = 0): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + stepOffset));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24) | (digest[offset + 1]! << 16) | (digest[offset + 2]! << 8) | digest[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, '0');
}

test('enable MFA with a QR and key, keep recovery codes, then sign in through the challenge', async ({ page }) => {
  const email = await registerOwner(page);
  await page.goto('/settings/security');
  await expect(page.getByRole('region', { name: 'Where you are signed in' })).toContainText('this device');

  await page.getByRole('button', { name: 'Set up two step verification' }).click();
  await expect(page.getByTestId('mfa-qr')).toBeVisible();
  const secret = ((await page.getByTestId('mfa-secret').textContent()) ?? '').replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);

  await page.getByLabel('Authentication code').fill('12');
  await page.getByRole('button', { name: 'Turn on two step verification' }).click();
  await expect(page.getByText('Enter the 6 digit code from your authenticator app')).toBeVisible();

  await page.getByLabel('Authentication code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on two step verification' }).click();
  await expect(page.getByText('Copy now, it will not be shown again')).toBeVisible();
  await expect(page.getByTestId('recovery-codes').getByRole('listitem')).not.toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .txt' }).click();
  expect((await download).suggestedFilename()).toBe('whatsapp-communication-engine-recovery-codes.txt');
  await page.getByRole('button', { name: 'I have saved them' }).click();
  await expect(page.getByTestId('recovery-codes')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Two step verification', exact: true })).toContainText('Recovery codes left');

  // Now that the owner has MFA, the workspace requirement can be switched on.
  await page.getByRole('switch', { name: 'Require two step verification for everyone' }).click();
  await expect(page.getByText('Required for everyone in this workspace')).toBeVisible();

  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'Two step verification' })).toBeVisible();
  // The step used to enable is spent, so the next step's code is used (the server allows one step of drift).
  await page.getByLabel('Authentication code').fill(totp(secret, 1));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
});

test('requiring MFA without your own MFA explains the setup requirement', async ({ page }) => {
  await registerOwner(page);
  await page.goto('/settings/security');
  await expect(page.getByText('Your own account comes first')).toBeVisible();
  await page.getByRole('switch', { name: 'Require two step verification for everyone' }).click();
  await expect(page.getByText('Turn it on for yourself first')).toBeVisible();
  await expect(page.getByText('Optional', { exact: true })).toBeVisible();
});

test('changing the password signs this browser out', async ({ page }) => {
  const email = await registerOwner(page);
  await page.goto('/settings/account');
  await page.getByLabel('Current password').fill('correct-horse-battery-9');
  await page.getByLabel('New password', { exact: true }).fill('another-horse-battery-7');
  await page.getByLabel('Confirm new password').fill('another-horse-battery-7');
  await page.getByRole('button', { name: 'Change password and sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, email, 'another-horse-battery-7');
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
});
