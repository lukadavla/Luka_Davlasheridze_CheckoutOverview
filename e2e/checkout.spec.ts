import { expect, test, type Page } from '@playwright/test';

async function openBag(page: Page) {
  const bag = page.getByRole('dialog');
  if (!await bag.isVisible()) {
    await page.getByRole('banner').getByRole('button', { name: 'Open bag' }).click();
  }
  await expect(bag.getByRole('heading', { name: 'Shopping bag' })).toBeVisible();
  return bag;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Moss Lounge Chair to bag' }).click();
});

test('edits quantities, restores the bag after a refresh and places an order', async ({ page }) => {
  const bag = await openBag(page);
  await expect(bag).toContainText('$649');
  await bag.getByRole('button', { name: 'Increase Moss Lounge Chair quantity' }).click();
  await expect(bag).toContainText(/\$1,?298/);
  await page.reload();
  await openBag(page);
  await expect(bag).toContainText(/\$1,?298/);
  await bag.getByRole('button', { name: 'Decrease Moss Lounge Chair quantity' }).click();
  await expect(bag).not.toContainText(/\$1,?298/);
  await bag.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByRole('heading', { name: 'Order confirmed' })).toBeVisible();
});

test('removes the last item and prevents empty checkout', async ({ page }) => {
  const bag = await openBag(page);
  await bag.getByRole('button', { name: 'Remove Moss Lounge Chair' }).click();
  await expect(bag.getByText('Moss Lounge Chair')).toHaveCount(0);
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
  await expect(page.getByRole('heading', { name: 'Order confirmed' })).toBeVisible();
  const key = attempts[0].key;
  expect(key).toBeTruthy();
  expect(attempts).toEqual([{ key, status: 201 }, { key, status: 200 }]);
});
