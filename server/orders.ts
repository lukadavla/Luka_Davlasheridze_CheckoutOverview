import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { canTransition } from '../shared/lifecycle.js';
import type { Order, OrderStatus } from '../shared/types.js';
import { transaction } from './transaction.js';

const line = z.strictObject({
  productId: z.int32().positive(),
  quantity: z.int().min(1).max(99),
  expectedPriceCents: z.int32().nonnegative().optional(),
});

export const checkoutKey = z.uuid();

export const checkout = z.object({
  key: checkoutKey.optional(),
  body: z.strictObject({
    items: z.array(line).min(1).max(50).refine(
      items => new Set(items.map(item => item.productId)).size === items.length,
      'Include each product only once.',
    ),
  }),
});

type Checkout = z.infer<typeof checkout>;
type Line = z.infer<typeof line>;
export type OrderAccess = { staff: true } | { staff: false; token: string };

export class OrderError extends Error {
  readonly code: string;
  readonly productId?: number;

  constructor(code: string, message: string, productId?: number) {
    super(message);
    this.code = code;
    this.productId = productId;
  }
}

// A stuck row lock must not hold a pooled connection until the pool runs dry.
// One statement can wait for several locks in turn, so cap its total time too.
const limits = "SET LOCAL lock_timeout = '2s'; SET LOCAL statement_timeout = '3s'";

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
      throw new OrderError('PRODUCT_NOT_FOUND', 'This product is no longer available.', productId);
    }
    throw new OrderError('INSUFFICIENT_STOCK', 'There is not enough stock for this quantity.', productId);
  }

  // The displayed price can veto a purchase but can never set its price.
  if (expectedPriceCents !== undefined && expectedPriceCents !== product.price_cents) {
    throw new OrderError('PRICE_CHANGED', 'The price has changed. Review your bag and try again.', productId);
  }
  await db.query(
    `INSERT INTO order_items (order_id, product_id, name, unit_price_cents, quantity)
     VALUES ($1, $2, $3, $4, $5)`,
    [orderId, productId, product.name, product.price_cents, quantity],
  );
  return product.price_cents * quantity;
}

// One snapshot for the status, items and history. Separate aggregates avoid a
// cross product of line items and events. Neither query exposes bearer tokens.
const orderQuery = `
  SELECT o.id, o.status, o.created_at, o.subtotal_cents, o.total_cents,
    (SELECT json_agg(json_build_object(
       'productId', product_id, 'name', name,
       'quantity', quantity, 'unitPriceCents', unit_price_cents
     ) ORDER BY product_id) FROM order_items WHERE order_id = o.id) AS items,
    (SELECT json_agg(json_build_object(
       'status', status, 'changedAt', changed_at
     ) ORDER BY id) FROM order_status_history WHERE order_id = o.id) AS history
  FROM orders o`;

type OrderRow = Pick<Order, 'id' | 'status' | 'items' | 'history'> & {
  created_at: Date;
  subtotal_cents: string;
  total_cents: string;
};

function formatOrder(row: OrderRow): Order {
  // pg returns bigint as text. 50 lines × 99 units × int32 cents fits safely.
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    subtotalCents: Number(row.subtotal_cents),
    totalCents: Number(row.total_cents),
    items: row.items ?? [],
    history: row.history.map(event => ({
      status: event.status, changedAt: new Date(event.changedAt).toISOString(),
    })),
  };
}

export async function listOrders(pool: Pool) {
  const { rows } = await pool.query<OrderRow>(orderQuery + ' ORDER BY o.created_at DESC, o.id DESC');
  return rows.map(formatOrder);
}

const orderScope = ' WHERE o.id = $1 AND ($2::text IS NULL OR o.access_token::text = $2)';

export async function readOrder(db: Pool | PoolClient, id: number, access: OrderAccess) {
  const { rows: [row] } = await db.query<OrderRow>(orderQuery + orderScope, [id, access.staff ? null : access.token]);
  if (!row) throw new OrderError('ORDER_NOT_FOUND', 'Order not found.');
  return formatOrder(row);
}

type Receipt = { id: number; access_token: string };

// Checkout and abandonment of the same key take turns, so exactly one wins.
async function lockCheckout(db: PoolClient, key: string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key.toLowerCase()]);
}

async function placeOrder(db: PoolClient, { key, body }: Checkout) {
  // Acquire product locks in a consistent order and compare retries independent
  // of the order in which the frontend happened to list the same products.
  const items = [...body.items].sort((a, b) => a.productId - b.productId);
  const requestItems = key ? JSON.stringify(items) : null;
  if (key) {
    await lockCheckout(db, key);
    const abandoned = await db.query('SELECT 1 FROM abandoned_checkouts WHERE idempotency_key = $1', [key]);
    if (abandoned.rowCount) {
      throw new OrderError('CHECKOUT_ABANDONED', 'This checkout was cancelled. Review your bag and try again.');
    }
  }
  // Claim the key before changing stock. Concurrent inserts for the same key
  // wait for this transaction to commit or roll back at the unique constraint.
  const { rows: [inserted] } = await db.query<Receipt>(
    `INSERT INTO orders (idempotency_key, request_items, subtotal_cents, total_cents)
     VALUES ($1, $2, 0, 0)
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING id, access_token`,
    [key, requestItems],
  );
  if (!inserted) {
    const { rows: [original] } = await db.query<Receipt>(
      'SELECT id, access_token FROM orders WHERE idempotency_key = $1 AND request_items = $2::jsonb',
      [key, requestItems],
    );
    if (!original) {
      throw new OrderError('IDEMPOTENCY_CONFLICT', 'This checkout key was used for a different order.');
    }
    return { ...original, replayed: true };
  }

  let subtotal = 0;
  for (const item of items) {
    subtotal += await reserveItem(db, inserted.id, item);
  }
  await db.query('UPDATE orders SET subtotal_cents = $1, total_cents = $1 WHERE id = $2', [
    subtotal, inserted.id,
  ]);
  await db.query(
    `INSERT INTO order_status_history (order_id, status, changed_at)
     SELECT id, status, created_at FROM orders WHERE id = $1`,
    [inserted.id],
  );
  return { ...inserted, replayed: false };
}

export async function createOrder(pool: Pool, request: Checkout) {
  return transaction(pool, async db => {
    const { id, access_token, replayed } = await placeOrder(db, request);
    const order = await readOrder(db, id, { staff: false, token: access_token });
    return { order, accessToken: access_token, replayed };
  }, limits);
}

/** Return the order placed with this key, or guarantee that none ever will be. */
export async function abandonCheckout(pool: Pool, key: string) {
  return transaction(pool, async db => {
    await lockCheckout(db, key);
    const { rows: [placed] } = await db.query<Receipt>(
      'SELECT id, access_token FROM orders WHERE idempotency_key = $1', [key],
    );
    if (placed) {
      const order = await readOrder(db, placed.id, { staff: false, token: placed.access_token });
      return { order, accessToken: placed.access_token };
    }
    await db.query('INSERT INTO abandoned_checkouts (idempotency_key) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
    return { order: null };
  }, limits);
}

export async function changeStatus(pool: Pool, id: number, status: OrderStatus, access: OrderAccess) {
  return transaction(pool, async db => {
    // Serialize changes to this order before checking whether it can still
    // be cancelled. A second cancellation sees the terminal state.
    const { rows: [row] } = await db.query<{ status: OrderStatus }>(
      'SELECT o.status FROM orders o' + orderScope + ' FOR UPDATE',
      [id, access.staff ? null : access.token],
    );
    if (!row) throw new OrderError('ORDER_NOT_FOUND', 'Order not found.');
    if (!access.staff && status !== 'cancelled') {
      throw new OrderError('FORBIDDEN', 'Only staff can advance an order.');
    }
    if (row.status === status) return readOrder(db, id, access);
    if (!canTransition(row.status, status)) {
      throw new OrderError('INVALID_TRANSITION', `Cannot change a ${row.status} order to ${status}.`);
    }

    if (status === 'cancelled') {
      // Lock products in the same order as checkout. Stock, order state and
      // the history entry are committed together or rolled back together.
      const { rows } = await db.query<{ product_id: number; quantity: number }>(
        'SELECT product_id, quantity FROM order_items WHERE order_id = $1 ORDER BY product_id',
        [id],
      );
      for (const item of rows) {
        await db.query('UPDATE products SET stock = stock + $2 WHERE id = $1', [item.product_id, item.quantity]);
      }
    }
    await db.query('UPDATE orders SET status = $2 WHERE id = $1', [id, status]);
    await db.query('INSERT INTO order_status_history (order_id, status) VALUES ($1, $2)', [id, status]);
    return readOrder(db, id, access);
  }, limits);
}
