import { test, expect } from '@playwright/test';
import { signUp } from './account.js';

test('browses categories, sorts, saves a favorite and opens a search result', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) await page.getByLabel('Category', { exact: true }).selectOption('Tableware');
  else await page.getByRole('button', { name: 'Tableware' }).click();
  await expect(page.getByRole('article')).toHaveCount(3);
  await page.getByLabel('Sort products').selectOption('Price high to low');
  await expect(page.getByRole('article').first()).toContainText('Flute Bowl');
  await page.getByRole('button', { name: 'Save Flute Bowl' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Saved items' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('Flute Bowl');
  await drawer.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Search' }).click();
  const search = page.getByRole('searchbox');
  await search.fill('walnut');
  await expect(drawer).toContainText('No matches found');
  await search.fill('lighting');
  await expect(drawer.getByRole('button', { name: /Lamp|Lantern/ })).toHaveCount(3);
  await search.fill('side table');
  await drawer.getByText('Stack Side Table').click();
  await expect(drawer).toContainText('Solid walnut');
  await drawer.getByRole('button', { name: 'Add to bag' }).click();
  await expect(drawer).toContainText('Shopping bag');
  await expect(drawer).toContainText('$319');
});

test('a stock conflict keeps the bag editable and refreshes availability', async ({ page, request, isMobile }) => {
  // Use a different SKU in each device run. Another shopper buys the last units.
  const name = isMobile ? 'Loop Vase' : 'Halo Lamp';
  const productId = isMobile ? 3 : 11;
  const quantity = isMobile ? 2 : 1;
  await signUp(page.request);
  await signUp(request);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add ' + name + ' to bag' }).click();
  await page.getByRole('button', { name: 'Add Sol Cup & Saucer to bag' }).click();
  const res = await request.post('/api/orders', { data: { items: [{ productId, quantity }] } });
  expect(res.status()).toBe(201);
  await page.getByRole('button', { name: 'Open bag' }).click();
  const bag = page.getByRole('dialog');
  const place = bag.getByRole('button', { name: 'Place order' });
  await place.click();
  await expect(bag).toContainText('Unavailable');
  await expect(place).toBeDisabled();
  await bag.getByRole('button', { name: 'Remove ' + name }).click();
  await expect(bag).toContainText('$34.50');
  await expect(place).toBeEnabled();
});

test('keeps keyboard focus on the control that replaces the one just used', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Arc Dining Chair to bag' }).press('Enter');
  const decrease = page.getByRole('button', { name: 'Decrease Arc Dining Chair quantity' });
  await expect(decrease).toBeFocused();
  await decrease.press('Enter');
  await expect(page.getByRole('button', { name: 'Add Arc Dining Chair to bag' })).toBeFocused();
});
