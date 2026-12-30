import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'correct horse battery staple';
const MAILPIT = `http://localhost:${process.env.MAILPIT_UI_PORT ?? 8035}`;
export const uniqueEmail = () => `${randomUUID()}@test.example`;

/** The link in the newest email to this address whose path matches. */
export async function emailedLink(to: string, path: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(async () => {
      const query = encodeURIComponent(`to:${to}`);
      const search = (await (await fetch(`${MAILPIT}/api/v1/search?query=${query}`)).json()) as {
        messages: { ID: string }[];
      };
      for (const { ID } of search.messages) {
        const { Text } = (await (await fetch(`${MAILPIT}/api/v1/message/${ID}`)).json()) as {
          Text: string;
        };
        link = Text.match(/https?:\/\/\S+/)?.[0];
        if (link?.includes(path)) return true;
      }
      return false;
    })
    .toBe(true);
  return link ?? '';
}

export async function signUp(page: Page, name: string, organization: string) {
  const email = uniqueEmail();
  await page.goto('/register');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  await page.goto(await emailedLink(email, '/verify-email'));
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await page.getByLabel('Organization name').fill(organization);
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  return email;
}
