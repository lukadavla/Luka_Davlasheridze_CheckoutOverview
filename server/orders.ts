import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { canTransition, paymentWindowMinutes } from '../shared/lifecycle.js';
import type { Order, OrderPage, OrderStatus } from '../shared/types.js';
import { ShopError } from './errors.js';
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
// An order belongs to its account once claimed. Until then its guest token opens it.
export type OrderAccess = { staff: true } | { staff: false; token?: string; userId?: number };
const everything: OrderAccess = { staff: true };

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
      throw new ShopError('PRODUCT_NOT_FOUND', 'This product is no longer available.', productId);
    }
    throw new ShopError('INSUFFICIENT_STOCK', 'There is not enough stock for this quantity.', productId);
  }

  // The displayed price can veto a purchase but can never set its price.
  if (expectedPriceCents !== undefined && expectedPriceCents !== product.price_cents) {
    throw new ShopError('PRICE_CHANGED', 'The price has changed. Review your bag and try again.', productId);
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

/** Newest first. Omit `userId` to list every customer's orders for staff. */
export async function listOrders(pool: Pool, { limit = 50, before, userId }: {
  limit?: number; before?: number; userId?: number;
} = {}): Promise<OrderPage> {
  const { rows } = await pool.query<OrderRow>(
    `${orderQuery}
     WHERE ($1::integer IS NULL OR o.id < $1) AND ($2::integer IS NULL OR o.user_id = $2)
     ORDER BY o.id DESC LIMIT $3`,
    [before, userId, limit + 1],
  );
  const orders = rows.slice(0, limit).map(formatOrder);
  return { orders, nextCursor: rows.length > limit ? orders.at(-1)?.id ?? null : null };
}

const orderScope = ` WHERE o.id = $1 AND ($2::boolean OR o.user_id = $3::integer
  OR (o.user_id IS NULL AND o.access_token::text = $4::text))`;

function scope(id: number, access: OrderAccess): unknown[] {
  return access.staff ? [id, true, null, null] : [id, false, access.userId, access.token];
}

export async function readOrder(db: Pool | PoolClient, id: number, access: OrderAccess) {
  const { rows: [row] } = await db.query<OrderRow>(orderQuery + orderScope, scope(id, access));
  if (!row) throw new ShopError('ORDER_NOT_FOUND', 'Order not found.');
  return formatOrder(row);
}

type Receipt = { id: number; access_token: string; user_id: number | null };

// Checkout and abandonment of the same key take turns, so exactly one wins.
async function lockCheckout(db: PoolClient, key: string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key.toLowerCase()]);
}

// The checkout key proves ownership, so a signed-in shopper who retries a guest
// checkout keeps the order. An owned order no longer needs a guest token.
async function openReceipt(db: PoolClient, receipt: Receipt, userId?: number) {
  let owner = receipt.user_id;
  if (owner === null && userId) {
    await db.query('UPDATE orders SET user_id = $2 WHERE id = $1 AND user_id IS NULL', [receipt.id, userId]);
    owner = userId;
  }
  const order = await readOrder(db, receipt.id, everything);
  return { order, accessToken: owner === null ? receipt.access_token : null };
}

async function placeOrder(db: PoolClient, { key, body }: Checkout, userId?: number) {
  // Acquire product locks in a consistent order and compare retries independent
  // of the order in which the frontend happened to list the same products.
  const items = [...body.items].sort((a, b) => a.productId - b.productId);
  const requestItems = key ? JSON.stringify(items) : null;
  if (key) {
    await lockCheckout(db, key);
    const abandoned = await db.query('SELECT 1 FROM abandoned_checkouts WHERE idempotency_key = $1', [key]);
    if (abandoned.rowCount) {
      throw new ShopError('CHECKOUT_ABANDONED', 'This checkout was cancelled. Review your bag and try again.');
    }
  }
  // Claim the key before changing stock. Concurrent inserts for the same key
  // wait for this transaction to commit or roll back at the unique constraint.
  const { rows: [inserted] } = await db.query<Receipt>(
    `INSERT INTO orders (idempotency_key, request_items, user_id, subtotal_cents, total_cents)
     VALUES ($1, $2, $3, 0, 0)
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING id, access_token, user_id`,
    [key, requestItems, userId],
  );
  if (!inserted) {
    const { rows: [original] } = await db.query<Receipt>(
      'SELECT id, access_token, user_id FROM orders WHERE idempotency_key = $1 AND request_items = $2::jsonb',
      [key, requestItems],
    );
    if (!original) {
      throw new ShopError('IDEMPOTENCY_CONFLICT', 'This checkout key was used for a different order.');
    }
    return { receipt: original, replayed: true };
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
  return { receipt: inserted, replayed: false };
}

export async function createOrder(pool: Pool, request: Checkout, userId?: number) {
  return transaction(pool, async db => {
    const { receipt, replayed } = await placeOrder(db, request, userId);
    return { ...await openReceipt(db, receipt, userId), replayed };
  }, limits);
}

/** Return the order placed with this key, or guarantee that none ever will be. */
export async function abandonCheckout(pool: Pool, key: string, userId?: number) {
  return transaction(pool, async db => {
    await lockCheckout(db, key);
    const { rows: [placed] } = await db.query<Receipt>(
      'SELECT id, access_token, user_id FROM orders WHERE idempotency_key = $1', [key],
    );
    if (placed) return openReceipt(db, placed, userId);
    await db.query('INSERT INTO abandoned_checkouts (idempotency_key) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
    return { order: null };
  }, limits);
}

/** Lock the order, then return the statuses it has reached. The last is current. */
async function lockOrder(db: PoolClient, id: number, access: OrderAccess) {
  const { rowCount } = await db.query('SELECT 1 FROM orders o' + orderScope + ' FOR UPDATE', scope(id, access));
  if (!rowCount) throw new ShopError('ORDER_NOT_FOUND', 'Order not found.');
  const { rows } = await db.query<{ status: OrderStatus }>(
    'SELECT status FROM order_status_history WHERE order_id = $1 ORDER BY id', [id],
  );
  return rows.map(row => row.status);
}

// The caller must hold the order lock.
async function advance(db: PoolClient, id: number, past: OrderStatus[], status: OrderStatus) {
  if (!canTransition(past, status)) {
    throw new ShopError('INVALID_TRANSITION', `Cannot change a ${past.at(-1)} order to ${status}.`);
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
}

export async function changeStatus(pool: Pool, id: number, status: OrderStatus, access: OrderAccess) {
  return transaction(pool, async db => {
    // Serialize changes to this order before checking whether it can still
    // be cancelled. A second cancellation sees the terminal state.
    const past = await lockOrder(db, id, access);
    if (!access.staff && status !== 'cancelled') {
      throw new ShopError('FORBIDDEN', 'Only staff can advance an order.');
    }
    if (past.at(-1) !== status) {
      if (status === 'paid') throw new ShopError('FORBIDDEN', 'Only the customer can pay for an order.');
      await advance(db, id, past, status);
    }
    return readOrder(db, id, access);
  }, limits);
}

/** Demo payment. A real store would record the provider's confirmation here. */
export async function payOrder(pool: Pool, id: number, userId: number) {
  const access: OrderAccess = { staff: false, userId };
  return transaction(pool, async db => {
    const past = await lockOrder(db, id, access);
    // A repeated payment for a live order returns it unchanged.
    if (!past.includes('paid') || past.includes('cancelled')) await advance(db, id, past, 'paid');
    return readOrder(db, id, access);
  }, limits);
}

/** Cancel orders that were never paid, so abandoned checkouts release their stock. */
export async function expireUnpaidOrders(pool: Pool) {
  const { rows } = await pool.query<{ id: number }>(
    `SELECT id FROM orders WHERE status = 'pending' AND created_at < now() - make_interval(mins => $1)
     ORDER BY created_at LIMIT 100`,
    [paymentWindowMinutes],
  );
  let expired = 0;
  for (const { id } of rows) {
    // One transaction per order keeps product locks short and in a safe order.
    await transaction(pool, async db => {
      // Payment may have won since the query above. Never cancel a paid order.
      const past = await lockOrder(db, id, everything);
      if (past.at(-1) !== 'pending') return;
      await advance(db, id, past, 'cancelled');
      expired += 1;
    }, limits);
  }
  return expired;
}
