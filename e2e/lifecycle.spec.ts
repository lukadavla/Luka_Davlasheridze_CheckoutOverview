import { expect, test, type Page } from '@playwright/test';
import type { Product } from '../shared/types.js';

async function lampStock(page: Page) {
  const response = await page.request.get('/api/products');
  expect(response.ok()).toBe(true);
  const { products }: { products: Product[] } = await response.json();
  const lamp = products.find(p => p.name === 'Dome Table Lamp');
  if (!lamp) throw new Error('Missing lamp in the seed catalog');
  return lamp.stock;
}

async function buyLamp(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Dome Table Lamp to bag' }).click();
  await page.getByRole('button', { name: 'Open bag' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: 'Place order' }).click();
  await expect(drawer.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  const number = (await drawer.innerText()).match(/Order #\d+/)?.[0];
  if (!number) throw new Error('Missing order number on the receipt');
  await drawer.getByRole('button', { name: 'Track order' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Pending');
  return { drawer, number };
}

test('a guest can cancel a pending order and recover the reserved stock', async ({ page }) => {
  const initialStock = await lampStock(page);
  const { drawer, number } = await buyLamp(page);
  expect(await lampStock(page)).toBe(initialStock - 1);
  await drawer.getByRole('button', { name: 'Cancel order' }).click();
  await drawer.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Cancelled');
  expect(await lampStock(page)).toBe(initialStock);

  await page.reload();
  await page.getByRole('button', { name: 'My orders' }).click();
  await drawer.getByRole('button', { name: number }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Cancelled');
  await expect(drawer.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
});

test('staff advance an order to delivery while the guest can only track it', async ({ page }, testInfo) => {
  const token = testInfo.config.webServer?.env?.STAFF_TOKEN;
  if (!token) throw new Error('Missing test server staff token');
  const { drawer, number } = await buyLamp(page);
  await expect(drawer.getByRole('button', { name: 'Confirm order' })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Manage orders' }).click();
  await drawer.getByLabel('Staff token').fill(token);
  await drawer.getByRole('button', { name: 'View orders' }).click();
  await drawer.getByRole('button', { name: number }).click();
  await drawer.getByRole('button', { name: 'Confirm order' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Confirmed');
  await expect(drawer.getByRole('button', { name: 'Cancel order' })).toBeEnabled();

  // A second tab shares the guest receipt, but must not inherit staff access.
  const guest = await page.context().newPage();
  await guest.goto('/');
  await guest.getByRole('button', { name: 'My orders' }).click();
  const tracking = guest.getByRole('dialog');
  await tracking.getByRole('button', { name: number }).click();
  await expect(tracking.getByLabel('Current status')).toHaveText('Confirmed');
  await expect(tracking.getByRole('button', { name: 'Mark as shipped' })).toHaveCount(0);
  await guest.close();

  await drawer.getByRole('button', { name: 'Mark as shipped' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Shipped');
  await expect(drawer.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Mark as delivered' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Delivered');
  await drawer.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'My orders' }).click();
  await drawer.getByRole('button', { name: number }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Delivered');
  await expect(drawer.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
});
