import { expect, test, type Page } from '@playwright/test';
import type { Product } from '../shared/types.js';
import { fillRegistration, password, signUp } from './account.js';

async function lampStock(page: Page) {
  const response = await page.request.get('/api/products');
  expect(response.ok()).toBe(true);
  const { products } = await response.json() as { products: Product[] };
  const lamp = products.find(p => p.name === 'Dome Table Lamp');
  if (!lamp) throw new Error('Missing lamp in the seed catalog');
  return lamp.stock;
}

async function placeLampOrder(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Dome Table Lamp to bag' }).click();
  await page.getByRole('button', { name: 'Open bag' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: 'Place order' }).click();
  return drawer;
}

async function orderNumber(page: Page) {
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('heading', { name: 'Order placed' })).toBeFocused();
  const number = (await drawer.innerText()).match(/Order #\d+/)?.[0];
  if (!number) throw new Error('Missing order number on the receipt');
  return number;
}

test('a shopper can cancel an unpaid order and recover the reserved stock', async ({ page }) => {
  const initialStock = await lampStock(page);
  await signUp(page.request);
  const drawer = await placeLampOrder(page);
  const number = await orderNumber(page);
  expect(await lampStock(page)).toBe(initialStock - 1);
  await drawer.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'My orders' }).click();
  await drawer.getByRole('button', { name: number }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Pending');
  await drawer.getByRole('button', { name: 'Cancel order' }).click();
  await drawer.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Cancelled');
  await expect(drawer.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  expect(await lampStock(page)).toBe(initialStock);
});

test('a shopper must register to order, then pays and tracks the order to delivery', async ({ page, browser }, testInfo) => {
  const token = testInfo.config.webServer?.env?.STAFF_TOKEN;
  if (!token) throw new Error('Missing test server staff token');
  const email = `ada-${testInfo.project.name}-${Date.now()}@example.com`;
  const initialStock = await lampStock(page);
  const drawer = await placeLampOrder(page);
  const step = drawer.getByRole('heading', { name: 'Create your account' });
  await expect(step).toBeFocused();
  await drawer.getByRole('button', { name: 'Back to bag' }).click();
  await expect(drawer).toContainText('Dome Table Lamp');
  await drawer.getByRole('button', { name: 'Place order' }).click();
  await expect(step).toBeVisible();
  expect(await lampStock(page)).toBe(initialStock);

  await fillRegistration(page, email);
  await drawer.getByRole('button', { name: 'Create account and place order' }).click();
  const number = await orderNumber(page);
  expect(await lampStock(page)).toBe(initialStock - 1);
  await drawer.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Pending');
  await drawer.getByRole('button', { name: 'Pay $169' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Paid');
  const history = drawer.getByRole('list', { name: 'Order history' });
  await expect(history.getByRole('listitem')).toHaveText([/Pending/, /Paid/, /ConfirmedNot yet/, /ShippedNot yet/, /DeliveredNot yet/]);
  await expect(drawer.getByRole('button', { name: 'Confirm order' })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Manage orders' }).click();
  await drawer.getByLabel('Staff token').fill(token);
  await drawer.getByRole('button', { name: 'View orders' }).click();
  await drawer.getByRole('button', { name: number }).click();
  await drawer.getByRole('button', { name: 'Confirm order' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Confirmed');
  await expect(drawer.getByRole('button', { name: 'Cancel order' })).toBeEnabled();
  await drawer.getByRole('button', { name: 'Mark as shipped' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Shipped');
  await expect(drawer.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);

  // The account opens the order in a browser that has never seen it.
  const device = await browser.newContext(testInfo.project.use);
  const other = await device.newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'My orders' }).click();
  const tracking = other.getByRole('dialog');
  await tracking.getByLabel('Email').fill(email);
  await tracking.getByLabel('Password').fill('not the password');
  await tracking.getByRole('button', { name: 'Sign in' }).click();
  await expect(tracking.getByRole('alert')).toContainText('incorrect');
  await tracking.getByLabel('Password').fill(password);
  await tracking.getByRole('button', { name: 'Sign in' }).click();
  await tracking.getByRole('button', { name: number }).click();
  await expect(tracking.getByLabel('Current status')).toHaveText('Shipped');
  await expect(tracking.getByRole('button', { name: 'Mark as delivered' })).toHaveCount(0);

  await page.bringToFront();
  await drawer.getByRole('button', { name: 'Mark as delivered' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Delivered');
  await other.bringToFront();
  // The open order follows the change on its own.
  await expect(tracking.getByLabel('Current status')).toHaveText('Delivered', { timeout: 10_000 });
  await tracking.getByRole('button', { name: 'All orders' }).click();
  await tracking.getByRole('button', { name: 'Sign out' }).click();
  await expect(tracking.getByRole('button', { name: number })).toHaveCount(0);
  await expect(tracking.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await device.close();
});

test('a signed-in shopper goes straight from checkout to payment', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'My orders' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: 'Create a new account' }).click();
  await fillRegistration(page, `grace-${testInfo.project.name}-${Date.now()}@example.com`);
  await drawer.getByRole('button', { name: 'Create account' }).click();
  await expect(drawer.getByText('No orders yet')).toBeVisible();

  await drawer.getByRole('button', { name: 'Close' }).click();
  await placeLampOrder(page);
  const number = await orderNumber(page);
  await drawer.getByRole('button', { name: 'Continue to payment' }).click();
  await drawer.getByRole('button', { name: 'Pay $169' }).click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Paid');
  await drawer.getByRole('button', { name: 'Cancel order' }).click();
  await drawer.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(drawer).toContainText('Your refund is on its way.');
  await drawer.getByRole('button', { name: 'All orders' }).click();
  await expect(drawer.getByRole('button', { name: number })).toContainText('Cancelled');
});
