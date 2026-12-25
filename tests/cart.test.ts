import { expect, it } from 'vitest';
import { money, quantityOf, restoreCart, setQuantity, summarize } from '../src/cart.js';

const products = [
  { id: 1, name: 'Cup', priceCents: 1495, stock: 4 },
  { id: 2, name: 'Bowl', priceCents: 2500, stock: 3 },
].map(product => ({ ...product, image: '', dimensions: '', material: '', category: '', description: '' }));

it('merges repeated adds into a single line without mutating earlier carts', () => {
  const previous = setQuantity([], 1, 1);
  const next = setQuantity(previous, 1, quantityOf(previous, 1) + 1);
  expect(previous).toEqual([{ productId: 1, quantity: 1 }]);
  expect(next).toEqual([{ productId: 1, quantity: 2 }]);
});

it('updates subtotal and item count after quantity changes and removal', () => {
  const items = setQuantity(setQuantity([], 1, 3), 2, 1);
  expect(summarize({ items }, products)).toMatchObject({ count: 4, subtotal: 6985, valid: true });
  expect(summarize({ items: setQuantity(items, 1, 0) }, products)).toMatchObject({ count: 1, subtotal: 2500 });
  expect(money(6985)).toBe('$69.85');
});

it('blocks checkout for an empty bag, insufficient stock or a missing product', () => {
  for (const items of [[], setQuantity([], 1, 5), setQuantity([], 3, 1)]) {
    expect(summarize({ items }, products).valid).toBe(false);
  }
});

it('keeps the original price on an uncertain retry even if the catalog changed', () => {
  const attempt = { key: crypto.randomUUID(), prices: [1200] };
  const cart = { items: setQuantity([], 1, 2), attempt };
  const restored = restoreCart(JSON.stringify(cart));
  expect(restored).toEqual(cart);
  expect(summarize(restored, products).subtotal).toBe(2400);
});

it('discards malformed stored carts', () => {
  for (const raw of [null, '{', '{"items":[{"productId":1,"quantity":-2}]}']) {
    expect(restoreCart(raw)).toEqual({ items: [] });
  }
});
