import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import type { Order } from '../shared/types.js';
import { createTestDatabase } from './database.js';

const staffToken: string = randomUUID();
let db: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  db = await createTestDatabase();
  app = createApp(db.pool, staffToken);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.pool.query(`
    TRUNCATE order_status_history, order_items, orders, products, abandoned_checkouts RESTART IDENTITY;
    INSERT INTO products
      (id, name, category, description, material, dimensions, image, price_cents, stock)
    VALUES
      (1, 'Tray', 'Objects', 'Desk tray', 'Oak', '20 cm', '/tray.webp', 1999, 5),
      (2, 'Lamp', 'Lighting', 'Desk lamp', 'Steel', '30 cm', '/lamp.webp', 5050, 1);
  `);
});

const tray = { productId: 1, quantity: 2 };
const lamp = { productId: 2, quantity: 1 };

function checkout(items: object[], key?: string) {
  const req = request(app).post('/api/orders');
  if (key) req.set('Idempotency-Key', key);
  return req.send({ items });
}

function getOrder(id: number, token = staffToken) {
  return request(app).get(`/api/orders/${id}`).auth(token, { type: 'bearer' });
}

function transition(id: number, status: string, token = staffToken) {
  return request(app).patch(`/api/orders/${id}/status`).auth(token, { type: 'bearer' }).send({ status });
}

function expectHistory(order: Order, ...statuses: Order['status'][]) {
  expect(order.status).toBe(statuses.at(-1));
  expect(order.history.map(event => event.status)).toEqual(statuses);
  const times = order.history.map(event => Date.parse(event.changedAt));
  expect(times.every(Number.isFinite)).toBe(true);
  expect(times).toEqual([...times].sort((a, b) => a - b));
}

async function expectState(stocks: number[], orders: number, lines: number) {
  const { rows } = await db.pool.query(`
    SELECT ARRAY(SELECT stock FROM products ORDER BY id) AS stocks,
           (SELECT count(*)::int FROM orders) AS orders,
           (SELECT count(*)::int FROM order_items) AS lines
  `);
  expect(rows[0]).toEqual({ stocks, orders, lines });
}

it('lists products with prices in cents and available quantities', async () => {
  const { body } = await request(app).get('/api/products').expect(200);
  expect(body.products).toMatchObject([
    { id: 1, name: 'Tray', priceCents: 1999, stock: 5 },
    { id: 2, name: 'Lamp', priceCents: 5050, stock: 1 },
  ]);
});

it('prices the order from the catalog and preserves historical item details', async () => {
  const { body: { order } } = await checkout([lamp, { ...tray, expectedPriceCents: 1999 }]).expect(201);
  expect(order).toMatchObject({
    id: expect.any(Number),
    status: 'pending',
    history: [{ status: 'pending', changedAt: expect.any(String) }],
    createdAt: expect.any(String),
    subtotalCents: 9048,
    totalCents: 9048,
    items: [
      { ...tray, name: 'Tray', unitPriceCents: 1999 },
      { ...lamp, name: 'Lamp', unitPriceCents: 5050 },
    ],
  });
  await expectState([3, 0], 1, 2);
  await db.pool.query("UPDATE products SET name = 'New tray', price_cents = 2500 WHERE id = 1");
  const { rows } = await db.pool.query(
    `SELECT o.total_cents::int, i.name, i.quantity, i.unit_price_cents
     FROM orders o JOIN order_items i ON i.order_id = o.id
     WHERE o.id = $1 AND i.product_id = 1`, [order.id],
  );
  expect(rows).toEqual([{ total_cents: 9048, name: 'Tray', quantity: 2, unit_price_cents: 1999 }]);
});

it('keeps large totals exact beyond the range of a 32-bit integer', async () => {
  await db.pool.query('UPDATE products SET price_cents = 50000001, stock = 99 WHERE id = 1');
  const { body } = await checkout([{ productId: 1, quantity: 99 }]).expect(201);
  expect(body.order.totalCents).toBe(4_950_000_099);
  await expectState([0, 1], 1, 1);
});

it.each([
  ['empty cart', { items: [] }],
  ['duplicate IDs', { items: [tray, tray] }],
  ['too many lines', { items: Array.from({ length: 51 }, (_, i) => ({ productId: i + 1, quantity: 1 })) }],
  ['forged total', { items: [tray], totalCents: 1 }],
  ['forged price', { items: [{ ...tray, priceCents: 1 }] }],
  ['zero quantity', { items: [{ ...tray, quantity: 0 }] }],
  ['negative quantity', { items: [{ ...tray, quantity: -1 }] }],
  ['fractional quantity', { items: [{ ...tray, quantity: 1.5 }] }],
  ['string quantity', { items: [{ ...tray, quantity: '1' }] }],
  ['excessive quantity', { items: [{ ...tray, quantity: 100 }] }],
] satisfies [string, object][])('rejects an invalid order with %s', async (_, payload) => {
  const { body } = await request(app).post('/api/orders').send(payload).expect(400);
  expect(body.error.code).toBe('INVALID_REQUEST');
  await expectState([5, 1], 0, 0);
});

it('rejects malformed JSON and invalid retry keys', async () => {
  await request(app).post('/api/orders').type('json').send('{').expect(400);
  await checkout([tray], 'invalid').expect(400);
  await expectState([5, 1], 0, 0);
});

it.each([
  ['PRODUCT_NOT_FOUND', 404, { productId: 3, quantity: 1 }],
  ['INSUFFICIENT_STOCK', 409, { ...lamp, quantity: 2 }],
  ['PRICE_CHANGED', 409, { ...lamp, expectedPriceCents: 5000 }],
] satisfies [string, number, object][])('rolls back every line on %s', async (code, status, secondItem) => {
  const { body } = await checkout([tray, secondItem]).expect(status);
  expect(body.error.code).toBe(code);
  await expectState([5, 1], 0, 0);
});

it('returns the original result on retry and rejects a changed payload under the same key', async () => {
  const key = randomUUID();
  const first = await checkout([lamp, tray], key).expect(201);
  await db.pool.query('UPDATE products SET price_cents = 7000 WHERE id = 2');
  const replay = await checkout([tray, lamp], key).expect(200);
  expect(replay.body).toEqual(first.body);
  const conflict = await checkout([tray], key).expect(409);
  expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  await expectState([3, 0], 1, 2);
});

// Hold the contested row until both requests are waiting in PostgreSQL. Simply
// starting two requests together could accidentally test sequential purchases.
async function race(lockSql: string, first: request.Test, second: request.Test) {
  const lock = await db.pool.connect();
  try {
    await lock.query('BEGIN');
    await lock.query(lockSql);
    const responses = Promise.all([first, second]);
    await vi.waitFor(async () => {
      const { rows } = await lock.query(
        'SELECT count(DISTINCT pid)::int AS waiting FROM pg_locks WHERE NOT granted',
      );
      expect(rows[0].waiting).toBeGreaterThanOrEqual(2);
    }, { interval: 20, timeout: 3000 });
    return responses;
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }
}

function raceForLamp(key?: string) {
  return race('SELECT id FROM products WHERE id = 2 FOR UPDATE', checkout([lamp], key), checkout([lamp], key));
}

it('sells the last unit exactly once when two buyers check out together', async () => {
  const responses = await raceForLamp();
  expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
  expect(responses.find(r => r.status === 409)?.body.error.code).toBe('INSUFFICIENT_STOCK');
  await expectState([5, 0], 1, 1);
});

it('collapses concurrent retries into the same order', async () => {
  const [a, b] = await raceForLamp(randomUUID());
  expect([a.status, b.status].sort()).toEqual([200, 201]);
  expect(a.body).toEqual(b.body);
  await expectState([5, 0], 1, 1);
});

it('only exposes a receipt to its guest and staff, and restricts fulfillment to staff', async () => {
  const { body: { order, accessToken } } = await checkout([tray]).expect(201);
  const { body: other } = await checkout([lamp]).expect(201);
  expect(accessToken).toBeTruthy();
  expect(other.accessToken).not.toBe(accessToken);
  await request(app).get('/api/orders').expect(401);
  await request(app).get('/api/orders').auth(accessToken, { type: 'bearer' }).expect(401);
  await request(app).get(`/api/orders/${order.id}`).expect(401);
  await request(app).patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(401);
  await getOrder(order.id, other.accessToken).expect(404);
  await transition(order.id, 'cancelled', other.accessToken).expect(404);
  await transition(order.id, 'confirmed', accessToken).expect(403);
  await getOrder(999).expect(404);
  await transition(999, 'confirmed').expect(404);
  await getOrder(order.id, accessToken).expect(200, { order });
  const { body } = await request(app).get('/api/orders').auth(staffToken, { type: 'bearer' }).expect(200);
  expect(body.orders).toEqual([other.order, order]);
  expect(JSON.stringify(body)).not.toContain(accessToken);
  await expectState([3, 0], 2, 2);
});

it('rejects malformed input and skipped or reversed transitions without side effects', async () => {
  const { body: { order: { id } } } = await checkout([tray]).expect(201);
  await transition(id, 'refunded').expect(400);
  await request(app).patch(`/api/orders/${id}/status`).auth(staffToken, { type: 'bearer' })
    .send({ status: 'confirmed', totalCents: 1 }).expect(400);
  const skipped = await transition(id, 'shipped').expect(409);
  expect(skipped.body.error.code).toBe('INVALID_TRANSITION');
  await transition(id, 'confirmed').expect(200);
  await transition(id, 'pending').expect(409);
  await transition(id, 'delivered').expect(409);
  expectHistory((await getOrder(id).expect(200)).body.order, 'pending', 'confirmed');
  await expectState([3, 1], 1, 1);
});

it('records fulfillment once per step and prevents cancellation after shipping', async () => {
  const { body: { order: { id }, accessToken } } = await checkout([tray, lamp]).expect(201);
  const confirmed = await transition(id, 'confirmed').expect(200);
  await transition(id, 'confirmed').expect(200, confirmed.body);
  await transition(id, 'shipped').expect(200);
  await transition(id, 'cancelled', accessToken).expect(409);
  await transition(id, 'delivered').expect(200);
  await transition(id, 'cancelled').expect(409);
  await transition(id, 'shipped').expect(409);
  const receipt = await getOrder(id, accessToken).expect(200);
  expectHistory(receipt.body.order, 'pending', 'confirmed', 'shipped', 'delivered');
  await expectState([3, 0], 1, 2);
});

it('lets guests cancel pending orders and replays checkout without reserving stock again', async () => {
  const key = randomUUID();
  const { body: { order, accessToken } } = await checkout([tray, lamp], key).expect(201);
  const cancelled = await transition(order.id, 'cancelled', accessToken).expect(200);
  expectHistory(cancelled.body.order, 'pending', 'cancelled');
  await transition(order.id, 'confirmed').expect(409);
  const replay = await checkout([tray, lamp], key).expect(200);
  expect(replay.body).toEqual({ order: cancelled.body.order, accessToken });
  expect(replay.body.order.items).toEqual(order.items);
  await expectState([5, 1], 1, 2);
});

it('restores every quantity exactly once when staff and guest both cancel', async () => {
  const { body: { order: { id }, accessToken } } = await checkout([tray, lamp]).expect(201);
  await transition(id, 'confirmed').expect(200);
  const [staff, guest] = await race('SELECT id FROM orders FOR UPDATE',
    transition(id, 'cancelled'), transition(id, 'cancelled', accessToken));
  expect([staff.status, guest.status]).toEqual([200, 200]);
  expect(staff.body).toEqual(guest.body);
  expectHistory(staff.body.order, 'pending', 'confirmed', 'cancelled');
  await transition(id, 'cancelled', accessToken).expect(200, guest.body);
  await expectState([5, 1], 1, 2);
});

it('allows exactly one winner when a confirmed order is shipped and cancelled concurrently', async () => {
  const { body: { order: { id }, accessToken } } = await checkout([tray, lamp]).expect(201);
  await transition(id, 'confirmed').expect(200);
  const [ship, cancel] = await race('SELECT id FROM orders FOR UPDATE',
    transition(id, 'shipped'), transition(id, 'cancelled', accessToken));
  expect([ship.status, cancel.status].sort()).toEqual([200, 409]);
  const cancelled = cancel.status === 200;
  const { body } = await getOrder(id).expect(200);
  expectHistory(body.order, 'pending', 'confirmed', cancelled ? 'cancelled' : 'shipped');
  await expectState(cancelled ? [5, 1] : [3, 0], 1, 2);
});

function abandon(key: string) {
  return request(app).delete('/api/checkout').set('Idempotency-Key', key);
}

it('blocks a late checkout once its key is abandoned', async () => {
  const key = randomUUID();
  await abandon(key).expect(200, { order: null });
  await abandon(key).expect(200, { order: null });
  const late = await checkout([tray], key).expect(409);
  expect(late.body.error.code).toBe('CHECKOUT_ABANDONED');
  await abandon('invalid').expect(400);
  await expectState([5, 1], 0, 0);
});

it('returns the placed order instead of abandoning it, even while checkout is in flight', async () => {
  const key = randomUUID();
  const lock = await db.pool.connect();
  let responses;
  try {
    await lock.query('BEGIN');
    await lock.query('SELECT id FROM products WHERE id = 2 FOR UPDATE');
    const waiting = (count: number) => vi.waitFor(async () => {
      const { rows } = await lock.query('SELECT count(DISTINCT pid)::int AS n FROM pg_locks WHERE NOT granted');
      expect(rows[0].n).toBe(count);
    }, { interval: 20, timeout: 1500 });
    const placing = checkout([lamp], key).then(res => res);
    await waiting(1);
    const abandoning = abandon(key).then(res => res);
    await waiting(2);
    responses = Promise.all([placing, abandoning]);
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }
  const [placed, abandoned] = await responses;
  expect([placed.status, abandoned.status]).toEqual([201, 200]);
  expect(abandoned.body).toEqual(placed.body);
  await expectState([5, 0], 1, 1);
});

it('fails a checkout stuck behind a lock without exhausting the pool', async () => {
  const lock = await db.pool.connect();
  try {
    await lock.query('BEGIN');
    await lock.query('SELECT id FROM products WHERE id = 1 FOR UPDATE');
    const stuck = Promise.all(Array.from({ length: 12 }, () => checkout([tray]).then(res => res)));
    await request(app).get('/api/products').expect(200);
    for (const res of await stuck) {
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('UNAVAILABLE');
    }
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }
  await expectState([5, 1], 0, 0);
}, 15_000);

it('survives losing the database connection during a checkout', async () => {
  const lock = await db.pool.connect();
  try {
    await lock.query('BEGIN');
    await lock.query('SELECT id FROM products WHERE id = 1 FOR UPDATE');
    const lost = checkout([tray]).then(res => res);
    await vi.waitFor(async () => {
      const { rowCount } = await lock.query('SELECT pg_terminate_backend(pid) FROM pg_locks WHERE NOT granted');
      expect(rowCount).toBe(1);
    }, { interval: 20, timeout: 1500 });
    expect((await lost).status).toBe(503);
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }
  await checkout([tray]).expect(201);
  await expectState([3, 1], 1, 1);
});
