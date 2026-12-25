import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { Order, OrderItem } from '../shared/types.js';

const line = z.strictObject({
  productId: z.int32().positive(),
  quantity: z.int().min(1).max(99),
  expectedPriceCents: z.int32().nonnegative().optional(),
});

export const checkout = z.object({
  key: z.uuid().optional(),
  body: z.strictObject({
    items: z.array(line).min(1).max(50).refine(
      items => new Set(items.map(item => item.productId)).size === items.length,
      'Include each product only once.',
    ),
  }),
});

type Checkout = z.infer<typeof checkout>;
type Line = z.infer<typeof line>;

export class CheckoutError extends Error {
  readonly code: string;
  readonly productId: number | undefined;

  constructor(code: string, message: string, productId?: number) {
    super(message);
    this.code = code;
    this.productId = productId;
  }
}

async function reserveItem(db: PoolClient, orderId: number, item: Line) {
  const { productId, quantity, expectedPriceCents } = item;
  // Check and decrement together. A competing checkout must satisfy this
  // condition against the stock left by the previous writer.
  const { rows: [product] } = await db.query<{ name: string; price_cents: number }>(
    `UPDATE products SET stock = stock - $2
     WHERE id = $1 AND stock >= $2
     RETURNING name, price_cents`,
    [productId, quantity],
  );
  if (!product) {
    const found = await db.query('SELECT 1 FROM products WHERE id = $1', [productId]);
    if (!found.rowCount) {
      throw new CheckoutError('PRODUCT_NOT_FOUND', 'This product is no longer available.', productId);
    }
    throw new CheckoutError('INSUFFICIENT_STOCK', 'There is not enough stock for this quantity.', productId);
  }

  // The displayed price can veto a purchase but can never set its price.
  if (expectedPriceCents !== undefined && expectedPriceCents !== product.price_cents) {
    throw new CheckoutError('PRICE_CHANGED', 'The price has changed. Review your bag and try again.', productId);
  }
  await db.query(
    `INSERT INTO order_items (order_id, product_id, name, unit_price_cents, quantity)
     VALUES ($1, $2, $3, $4, $5)`,
    [orderId, productId, product.name, product.price_cents, quantity],
  );
  return product.price_cents * quantity;
}

async function readOrder(db: PoolClient, id: number): Promise<Order> {
  const { rows: [row] } = await db.query<{
    status: Order['status'];
    created_at: Date;
    subtotal_cents: string;
    total_cents: string;
  }>('SELECT status, created_at, subtotal_cents, total_cents FROM orders WHERE id = $1', [id]);
  if (!row) throw new Error('Missing order inside checkout transaction');
  const { rows: items } = await db.query<OrderItem>(
    `SELECT product_id AS "productId", name, quantity, unit_price_cents AS "unitPriceCents"
     FROM order_items WHERE order_id = $1 ORDER BY product_id`,
    [id],
  );
  // pg returns bigint as text. At most 50 lines × 99 units × int32 cents
  // fits safely in a JavaScript integer.
  return {
    id,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    subtotalCents: Number(row.subtotal_cents),
    totalCents: Number(row.total_cents),
    items,
  };
}

async function placeOrder(db: PoolClient, { key, body }: Checkout) {
  // Acquire product locks in a consistent order and compare retries independent
  // of the order in which the frontend happened to list the same products.
  const items = [...body.items].sort((a, b) => a.productId - b.productId);
  const requestItems = key ? JSON.stringify(items) : null;
  // Claim the key before changing stock. Concurrent inserts for the same key
  // wait for this transaction to commit or roll back at the unique constraint.
  const { rows: [inserted] } = await db.query<{ id: number }>(
    `INSERT INTO orders (idempotency_key, request_items, subtotal_cents, total_cents)
     VALUES ($1, $2, 0, 0)
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [key, requestItems],
  );
  if (!inserted) {
    const { rows: [original] } = await db.query<{ id: number }>(
      'SELECT id FROM orders WHERE idempotency_key = $1 AND request_items = $2::jsonb',
      [key, requestItems],
    );
    if (!original) {
      throw new CheckoutError('IDEMPOTENCY_CONFLICT', 'This checkout key was used for a different order.');
    }
    return { order: await readOrder(db, original.id), replayed: true };
  }

  let subtotal = 0;
  for (const item of items) {
    subtotal += await reserveItem(db, inserted.id, item);
  }
  await db.query('UPDATE orders SET subtotal_cents = $1, total_cents = $1 WHERE id = $2', [
    subtotal, inserted.id,
  ]);
  return { order: await readOrder(db, inserted.id), replayed: false };
}

export async function createOrder(pool: Pool, request: Checkout) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await placeOrder(db, request);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
