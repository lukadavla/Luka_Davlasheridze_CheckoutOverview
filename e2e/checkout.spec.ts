import { expect, test, type Page } from '@playwright/test';
import { fillRegistration, password, signUp } from './account.js';

async function openBag(page: Page) {
  const bag = page.getByRole('dialog');
  if (!await bag.isVisible()) {
    await page.getByRole('banner').getByRole('button', { name: 'Open bag' }).click();
  }
  await expect(bag.getByRole('heading', { name: 'Shopping bag' })).toBeVisible();
  return bag;
}

// Both device projects share one server, so buy a product with plenty of stock.
test.beforeEach(async ({ page }) => {
  await signUp(page.request);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Sol Cup & Saucer to bag' }).click();
});

test('edits quantities, restores the bag after a refresh and places an order', async ({ page }) => {
  const bag = await openBag(page);
  await expect(bag).toContainText('$34.50');
  await bag.getByRole('button', { name: 'Increase Sol Cup & Saucer quantity' }).click();
  await expect(bag).toContainText('$69');
  await page.reload();
  await openBag(page);
  await expect(bag).toContainText('$69');
  await bag.getByRole('button', { name: 'Decrease Sol Cup & Saucer quantity' }).click();
  await expect(bag).not.toContainText('$69');
  await bag.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
});

test('removes the last item and prevents empty checkout', async ({ page }) => {
  const bag = await openBag(page);
  await bag.getByRole('button', { name: 'Remove Sol Cup & Saucer' }).click();
  await expect(bag.getByText('Sol Cup & Saucer')).toHaveCount(0);
  await expect(bag.getByRole('button', { name: 'Place order', disabled: false })).toHaveCount(0);
});

test('recovers the original order after a lost checkout response', async ({ page }) => {
  const attempts: { key: string | null; status: number }[] = [];
  await page.route('**/api/orders', async route => {
    const key = await route.request().headerValue('idempotency-key');
    const response = await route.fetch();
    attempts.push({ key, status: response.status() });
    // The first order committed. Only the response to the browser is lost.
    if (attempts.length === 1) await route.abort();
    else await route.fulfill({ response });
  });
  const bag = await openBag(page);
  await bag.getByRole('button', { name: 'Place order' }).click();
  await expect(bag.getByRole('button', { name: 'Retry checkout' })).toBeEnabled();
  await page.reload();
  await openBag(page);
  await bag.getByRole('button', { name: 'Retry checkout' }).click();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  const key = attempts[0]?.key;
  expect(key).toBeTruthy();
  expect(attempts).toEqual([{ key, status: 201 }, { key, status: 200 }]);
});

test('asks for an account when the session ended, then places the order once', async ({ page, context }) => {
  const statuses: number[] = [];
  page.on('response', response => {
    if (response.url().endsWith('/api/orders')) statuses.push(response.status());
  });
  const email = await signUp(page.request);
  await page.reload();
  const bag = await openBag(page);
  await expect(bag.getByRole('button', { name: 'Place order' })).toBeEnabled();
  await context.clearCookies();
  await bag.getByRole('button', { name: 'Place order' }).click();
  await expect(bag.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await bag.getByRole('button', { name: 'I already have an account' }).click();
  await bag.getByLabel('Email').fill(email);
  await bag.getByLabel('Password').fill(password);
  await bag.getByRole('button', { name: 'Sign in and place order' }).click();
  await expect(bag.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  expect(statuses).toEqual([401, 201]);
});

test('cancels an unconfirmed checkout after the session ended', async ({ page, context }) => {
  await page.route('**/api/orders', route => route.fulfill({ status: 500, json: {} }));
  const bag = await openBag(page);
  await bag.getByRole('button', { name: 'Place order' }).click();
  await expect(bag.getByRole('button', { name: 'Retry checkout' })).toBeEnabled();
  await context.clearCookies();
  await bag.getByRole('button', { name: 'Cancel checkout and edit bag' }).click();
  await fillRegistration(page, `cancel-${Date.now()}-${Math.random()}@example.com`);
  await bag.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(bag.getByRole('button', { name: 'Place order' })).toBeEnabled();
  await expect(bag.getByRole('button', { name: 'Remove Sol Cup & Saucer' })).toBeEnabled();
});
