import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { createTestDatabase } from './database.js';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  db = await createTestDatabase();
  app = createApp(db.pool);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.pool.query(`
    TRUNCATE order_items, orders, products RESTART IDENTITY;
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
    status: 'confirmed',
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

// Hold the last unit until both requests are waiting in PostgreSQL. Simply
// starting two requests together could accidentally test sequential purchases.
async function raceForLamp(key?: string) {
  const lock = await db.pool.connect();
  try {
    await lock.query('BEGIN');
    await lock.query('SELECT id FROM products WHERE id = 2 FOR UPDATE');
    const responses = Promise.all([checkout([lamp], key), checkout([lamp], key)]);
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
