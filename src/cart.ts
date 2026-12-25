import { z } from 'zod';
import type { Product } from '../shared/types.js';

const line = z.object({ productId: z.int32().positive(), quantity: z.int().min(1).max(99) });
const lines = z.array(line).max(50).refine(items =>
  new Set(items.map(item => item.productId)).size === items.length,
);
const cart = z.object({
  items: lines,
  attempt: z.object({
    key: z.uuid(),
    prices: z.array(z.int32().nonnegative()),
  }).optional(),
}).refine(({ items, attempt }) => !attempt || (items.length > 0 && attempt.prices.length === items.length));

export type Cart = z.infer<typeof cart>;
export type Line = Cart['items'][number];

export function restoreCart(raw: string | null): Cart {
  try {
    return cart.parse(JSON.parse(raw ?? 'null'));
  } catch {
    return { items: [] };
  }
}

export function quantityOf(items: Line[], id: number) {
  return items.find(item => item.productId === id)?.quantity ?? 0;
}

export function setQuantity(items: Line[], productId: number, quantity: number): Line[] {
  if (quantity <= 0) return items.filter(item => item.productId !== productId);
  if (quantityOf(items, productId)) {
    return items.map(item => item.productId === productId ? { productId, quantity } : item);
  }
  return [...items, { productId, quantity }];
}

export function summarize({ items, attempt }: Cart, products: Product[]) {
  const entries = items.map(({ productId, quantity }, index) => {
    const product = products.find(product => product.id === productId);
    const price = attempt?.prices[index] ?? product?.priceCents ?? 0;
    const available = Math.min(product?.stock ?? 0, 99);
    return { productId, product, quantity, price, available };
  });
  const subtotal = entries.reduce((sum, entry) => sum + entry.price * entry.quantity, 0);
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const valid = count > 0 && entries.every(item => item.quantity <= item.available);
  return { entries, count, subtotal, valid };
}

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export function money(cents: number) {
  return currency.format(cents / 100).replace(/\.00$/, '');
}
