import { expect, test, type Page } from '@playwright/test';
import { fillRegistration, signUp } from './account.js';

const drawer = (page: Page) => page.getByRole('dialog');

async function add(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add ' + name + ' to bag' }).click();
}

async function openBag(page: Page) {
  await page.getByRole('button', { name: /^Open bag, / }).click();
}

const place = (page: Page) => drawer(page).getByRole('button', { name: 'Place order' }).click();
const placed = (page: Page) => expect(drawer(page).getByRole('heading', { name: 'Order placed' })).toBeVisible();

test.beforeEach(({ context }) => signUp(context.request).then(() => {}));

test('keeps the receipts of orders placed in two tabs', async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) await tab.goto('/');
  for (const tab of [page, other]) {
    await tab.bringToFront(); // Chromium throttles rendering in background tabs.
    await add(tab, 'Arc Dining Chair');
    await openBag(tab);
    await place(tab);
    await placed(tab);
  }
  await page.bringToFront();
  await page.reload();
  await page.getByRole('button', { name: 'My orders' }).click();
  await expect(drawer(page).getByRole('button', { name: /^Order #/ })).toHaveCount(2);
});

test('shares an unconfirmed checkout between tabs instead of ordering twice', async ({ page, context }) => {
  await page.goto('/');
  await add(page, 'Amber Pitcher');
  const other = await context.newPage();
  await other.goto('/');
  await openBag(other);
  await expect(drawer(other).getByRole('button', { name: 'Place order' })).toBeEnabled();

  const statuses: number[] = [];
  await context.route('**/api/orders', async route => {
    const response = await route.fetch();
    statuses.push(response.status());
    if (statuses.length === 1) await route.abort();
    else await route.fulfill({ response });
  });
  await page.bringToFront();
  await openBag(page);
  await place(page);
  await expect(drawer(page).getByRole('button', { name: 'Retry checkout' })).toBeEnabled();
  await other.bringToFront();
  await drawer(other).getByRole('button', { name: 'Retry checkout' }).click();
  await placed(other);
  expect(statuses).toEqual([201, 200]);
  await expect(drawer(page).getByRole('heading', { name: 'Your bag is empty' })).toBeVisible();
});

test('does not place the same bag again from a tab that waited for the first', async ({ page, context }) => {
  await page.goto('/');
  await add(page, 'Amber Pitcher');
  const other = await context.newPage();
  await other.goto('/');
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await context.route('**/api/orders', async route => {
    requests += 1;
    await held;
    await route.continue();
  });
  await openBag(other);
  await page.bringToFront();
  await openBag(page);
  await place(page);
  await other.bringToFront();
  await drawer(other).getByRole('button', { name: /Place order|Retry checkout/ }).click();
  release();
  await placed(page);
  await expect(drawer(other).getByRole('alert')).toContainText('changed in another tab');
  expect(requests).toBe(1);
});

test('drawers still open after Escape is pressed during checkout', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Pebble Stool');
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/orders', async route => { await held; await route.continue(); });
  await openBag(page);
  await place(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(drawer(page).getByRole('searchbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  release();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await placed(page);
});

test('unlocks the bag when checkout keeps failing', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Pebble Stool');
  await page.route('**/api/orders', route => route.fulfill({ status: 500, json: {} }));
  await openBag(page);
  await place(page);
  await drawer(page).getByRole('button', { name: 'Retry checkout' }).click();
  await drawer(page).getByRole('button', { name: 'Cancel checkout and edit bag' }).click();
  await page.unroute('**/api/orders');
  await drawer(page).getByRole('button', { name: 'Increase Pebble Stool quantity' }).click();
  await place(page);
  await placed(page);
  await expect(drawer(page)).toContainText('Pebble Stool × 2');
});

test('shows the receipt when a cancelled checkout had already gone through', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Flute Bowl');
  await page.route('**/api/orders', async route => { await route.fetch(); await route.abort(); });
  await openBag(page);
  await place(page);
  await drawer(page).getByRole('button', { name: 'Cancel checkout and edit bag' }).click();
  await placed(page);
});

test('signing in from one tab signs in the others', async ({ page, context }) => {
  await context.clearCookies();
  const other = await context.newPage();
  for (const tab of [other, page]) {
    await tab.bringToFront();
    await tab.goto('/');
    await tab.getByRole('button', { name: 'My orders' }).click();
  }
  await drawer(page).getByRole('button', { name: 'Create a new account' }).click();
  await fillRegistration(page, `tabs-${Date.now()}-${Math.random()}@example.com`);
  await drawer(page).getByRole('button', { name: 'Create account' }).click();
  await expect(drawer(page).getByRole('button', { name: 'Sign out' })).toBeVisible();
  await other.bringToFront();
  await expect(drawer(other).getByRole('button', { name: 'Sign out' })).toBeVisible();
});
