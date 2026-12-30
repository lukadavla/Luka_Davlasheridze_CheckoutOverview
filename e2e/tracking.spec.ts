import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { Order } from '../shared/types.js';
import { signUp } from './account.js';

// Open orders check for changes every five seconds.
const soon = { timeout: 10_000 };

function staffHeaders(testInfo: TestInfo) {
  const token = testInfo.config.webServer?.env?.STAFF_TOKEN;
  if (!token) throw new Error('Missing test server staff token');
  return { Authorization: 'Bearer ' + token };
}

/** Buy a throw through the API and open it in My orders. */
async function openPaidOrder(page: Page) {
  await signUp(page.request);
  const placed = await page.request.post('/api/orders', { data: { items: [{ productId: 9, quantity: 1 }] } });
  expect(placed.status()).toBe(201);
  const { order } = await placed.json() as { order: Order };
  expect((await page.request.post(`/api/orders/${order.id}/payment`)).status()).toBe(200);
  await page.goto('/');
  await page.getByRole('button', { name: 'My orders' }).click();
  const drawer = page.getByRole('dialog');
  const row = drawer.getByRole('button', { name: 'Order #' + String(order.id).padStart(5, '0') });
  await row.click();
  await expect(drawer.getByLabel('Current status')).toHaveText('Paid');
  return { id: order.id, drawer, row };
}

test('an open order and the order list follow staff changes without a refresh', async ({ page }, testInfo) => {
  const { id, drawer, row } = await openPaidOrder(page);
  const advance = async (status: string) => {
    const response = await page.request.patch(`/api/orders/${id}/status`, { data: { status }, headers: staffHeaders(testInfo) });
    expect(response.status()).toBe(200);
  };
  await expect(drawer.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Cancel order' }).click();
  const confirm = drawer.getByRole('button', { name: 'Confirm cancellation' });

  // A background check leaves the open question alone while cancelling is possible.
  await advance('confirmed');
  await expect(drawer.getByLabel('Current status')).toHaveText('Confirmed', soon);
  await expect(confirm).toBeEnabled();
  await advance('shipped');
  await expect(drawer.getByLabel('Current status')).toHaveText('Shipped', soon);
  await expect(confirm).toHaveCount(0);

  await drawer.getByRole('button', { name: 'All orders' }).click();
  await expect(row).toContainText('Shipped');
  await advance('delivered');
  await expect(row).toContainText('Delivered', soon);
});

test('keeps the order on screen while offline and recovers', async ({ page }) => {
  const { drawer } = await openPaidOrder(page);
  await page.route('**/api/orders/*', route => route.abort());
  await expect(drawer.getByRole('alert')).toContainText('Connection interrupted', soon);
  await expect(drawer.getByLabel('Current status')).toHaveText('Paid');
  await page.unroute('**/api/orders/*');
  await drawer.getByRole('button', { name: 'Try again' }).click();
  await expect(drawer.getByRole('alert')).toHaveCount(0);
});

test('shows the current status when an action comes too late', async ({ page }, testInfo) => {
  const { id, drawer } = await openPaidOrder(page);
  await drawer.getByRole('button', { name: 'Cancel order' }).click();
  await page.route(`**/api/orders/${id}/status`, async route => {
    for (const status of ['confirmed', 'shipped']) {
      await page.request.patch(`/api/orders/${id}/status`, { data: { status }, headers: staffHeaders(testInfo) });
    }
    await route.continue();
  });
  await drawer.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(drawer.getByRole('alert')).toContainText('Cannot change a shipped order');
  await expect(drawer.getByLabel('Current status')).toHaveText('Shipped');
});

test('asks staff for the new token after the old one stops working', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Manage orders' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('Staff token').fill(staffHeaders(testInfo).Authorization.slice('Bearer '.length));
  await drawer.getByRole('button', { name: 'View orders' }).click();
  await expect(drawer.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  await page.route('**/api/orders?*', route => route.fulfill({ status: 401, json: {} }));
  await expect(drawer.getByRole('alert')).toContainText('no longer works', soon);
  await expect(drawer.getByLabel('Staff token')).toBeVisible();
});
