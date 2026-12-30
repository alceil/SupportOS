import { expect, test } from '@playwright/test';
import { emailedLink, PASSWORD, signUp, uniqueEmail } from './support';

test('a founder signs up, invites a colleague and changes their role', async ({
  page,
  browser,
}) => {
  await signUp(page, 'Olivia Owner', 'Acme Support');
  await expect(page.getByText('PostgreSQL')).toBeVisible();

  const colleague = uniqueEmail();
  await page.getByRole('link', { name: 'Members' }).click();
  await page.getByLabel('Email').fill(colleague);
  await page.getByLabel('Role', { exact: true }).selectOption('ADMIN');
  await page.getByRole('button', { name: 'Invite' }).click();
  await expect(page.getByText(`Invitation sent to ${colleague}.`)).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto(await emailedLink(colleague, '/invite'));
  await expect(other.getByRole('heading', { name: 'Join Acme Support' })).toBeVisible();
  await other.getByLabel('Your name').fill('Carl Colleague');
  await other.getByLabel('Password').fill(PASSWORD);
  await other.getByRole('button', { name: 'Create account and join' }).click();
  await other.getByRole('link', { name: 'Members' }).click();
  await expect(other.getByRole('button', { name: 'Invite' })).toBeVisible();

  await page.reload();
  const role = page.getByLabel('Role of Carl Colleague');
  await role.selectOption('VIEWER');
  await expect(role).toBeEnabled();
  await expect(role).toHaveValue('VIEWER');
  await page.screenshot({ path: 'test-results/members.png' });

  await other.reload();
  await expect(other.getByText('Carl Colleague (you)')).toBeVisible();
  await expect(other.getByRole('button', { name: 'Invite' })).toHaveCount(0);
  await context.close();
});

test('a session survives an expired access token and ends on sign-out', async ({
  page,
  context,
}) => {
  await signUp(page, 'Sam Session', 'Session Co');
  const cookies = await context.cookies();
  expect(cookies.filter((c) => c.httpOnly).map((c) => c.name)).toEqual(
    expect.arrayContaining(['supportos_access', 'supportos_refresh']),
  );

  await context.clearCookies({ name: 'supportos_access' });
  await page.goto('/settings/security');
  await expect(page.getByText('This device')).toBeVisible();
  // The API sees the visitor's address, not the dashboard server's.
  await expect(page.getByText(/from 10\./)).toBeVisible();

  // A request from the browser is covered as well as a page load.
  await context.clearCookies({ name: 'supportos_access' });
  expect(await page.evaluate(async () => (await fetch('/api/auth/me')).status)).toBe(200);
  expect((await context.cookies()).some((c) => c.name === 'supportos_access')).toBe(true);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});

test('someone who forgot their password can choose a new one', async ({ page }) => {
  const email = await signUp(page, 'Fay Forgetful', 'Reset Co');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  await page.goto(await emailedLink(email, '/reset-password'));
  await page.getByLabel('New password').fill('a brand new password');
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByRole('link', { name: 'Sign in' }).click();

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('The email or password is incorrect.')).toBeVisible();
  await page.screenshot({ path: 'test-results/login.png' });
  await page.getByLabel('Password').fill('a brand new password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});
