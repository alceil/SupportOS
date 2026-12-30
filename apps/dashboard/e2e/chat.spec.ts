import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test';
import { signUp } from './support';

const messages = (page: Page) => page.getByRole('log', { name: 'Messages' });
const say = async (page: Page, label: string, text: string) => {
  await page.getByLabel(label, { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
};
/** The messages on screen, in order, each as the text of its first paragraph of content. */
const bodies = (log: Locator) =>
  log.locator('li p.whitespace-pre-wrap').evaluateAll((all) => all.map((p) => p.textContent));

test.describe('chat', () => {
  let agent: Page;
  let customer: Page;
  let customerContext: BrowserContext;

  test.beforeEach(async ({ page, browser }) => {
    agent = page;
    await signUp(agent, 'Ada Agent', 'Lamp Shop');
    await agent.getByRole('link', { name: 'Chat' }).click();
    await agent.getByRole('button', { name: 'Turn chat on' }).click();
    const address = await agent
      .getByRole('link', { name: 'Open the chat page' })
      .getAttribute('href');
    await agent.getByRole('link', { name: 'Inbox' }).click();
    await expect(agent.getByText('Live')).toBeVisible();

    customerContext = await browser.newContext();
    customer = await customerContext.newPage();
    await customer.goto(address ?? '');
    await expect(customer.getByText('Someone is here to help.')).toBeVisible();
    await customer.getByLabel('Your name').fill('Cleo Customer');
    await customer.getByRole('button', { name: 'Start chat' }).click();
    await say(customer, 'Message', 'My lamp is broken');
    await agent.getByRole('button', { name: /Cleo Customer/ }).click();
    await expect(messages(agent).getByText('My lamp is broken')).toBeVisible();
  });
  test.afterEach(() => customerContext.close());

  test('a customer and an agent talk, without reloading anything', async () => {
    // The agent has it open, so the customer sees that it was read.
    await expect(messages(customer).getByText('Seen')).toBeVisible();

    await agent.getByLabel('Reply', { exact: true }).pressSequentially('Which one?');
    await expect(customer.getByText('Ada Agent is typing…')).toBeVisible();
    await agent.keyboard.press('Enter');
    await expect(messages(customer).getByText('Which one?')).toBeVisible();
    await expect(customer.getByText('Ada Agent is typing…')).toBeHidden({ timeout: 1_000 });
    await expect(messages(agent).getByText(/Seen/)).toBeVisible();
    // Answering took the conversation.
    await expect(agent.getByLabel('Assigned to')).toHaveValue(/.+/);

    await customer.getByLabel('Attach').setInputFiles({
      name: 'lamp.png',
      mimeType: 'image/png',
      buffer: await customer.screenshot(),
    });
    await expect(customer.getByText('Ready')).toBeVisible();
    await say(customer, 'Message', 'This one');
    for (const page of [agent, customer]) {
      const image = messages(page).getByRole('img', { name: 'lamp.png' });
      await expect(image).toBeVisible();
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      // The view follows when the image makes the conversation taller.
      await expect(
        messages(page)
          .getByText(/Seen|:\d\d/)
          .last(),
      ).toBeInViewport();
    }
    await agent.screenshot({ path: 'test-results/inbox.png', fullPage: true });
    await customer.screenshot({ path: 'test-results/widget.png' });

    // The customer comes back later and finds the same conversation.
    await customer.reload();
    await expect(messages(customer).getByText('Which one?')).toBeVisible();
    await agent.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(agent.getByRole('button', { name: 'Reopen' })).toBeVisible();
    await expect(agent.getByText('No conversations here.')).toBeVisible();
    await say(customer, 'Message', 'One more thing');
    await expect(agent.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    await expect(messages(agent).getByText('One more thing')).toBeVisible();
  });

  test('nothing is lost or repeated when the customer’s connection drops', async () => {
    await customerContext.setOffline(true);
    for (const text of ['Offline one', 'Offline two']) await say(customer, 'Message', text);
    await expect(messages(customer).getByText('Sending…')).toHaveCount(2);
    for (const text of ['Reply one', 'Reply two']) {
      await say(agent, 'Reply', text);
      await expect(messages(agent).getByText(text)).toBeVisible();
    }
    // Saved, and so numbered before what the customer sends on returning.
    await expect(messages(agent).getByText('Sending…')).toHaveCount(0);
    await customerContext.setOffline(false);

    const expected = ['My lamp is broken', 'Reply one', 'Reply two', 'Offline one', 'Offline two'];
    await expect.poll(() => bodies(messages(customer)), { timeout: 20_000 }).toEqual(expected);
    await expect.poll(() => bodies(messages(agent))).toEqual(expected);
    await expect(messages(customer).getByText('Sending…')).toHaveCount(0);
    await customer.reload();
    await expect.poll(() => bodies(messages(customer))).toEqual(expected);
  });

  test('a customer who ends the chat leaves nothing behind on the device', async () => {
    await customer.getByRole('button', { name: 'End chat' }).click();
    await customer.getByRole('button', { name: 'Leave this chat' }).click();
    await expect(customer.getByLabel('Your name')).toBeVisible();
    expect(await customer.evaluate(() => localStorage.length)).toBe(0);
    await customer.reload();
    await expect(customer.getByLabel('Your name')).toBeVisible();
  });
});
