import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { openTemporaryDatabase } from '../server/database.js';
import { migrate } from '../server/migrate.js';
import { changeStatus, listOrders } from '../server/orders.js';

it('upgrades a confirmed receipt without altering the purchase or replenishing stock', async () => {
  const db = await openTemporaryDatabase();
  try {
    const schema = await readFile(new URL('../server/migrations/001_init.sql', import.meta.url), 'utf8');
    await db.pool.query(schema);
    await db.pool.query(`
      CREATE TABLE schema_migrations (filename text PRIMARY KEY, applied_at timestamptz DEFAULT now());
      INSERT INTO schema_migrations (filename) VALUES ('001_init.sql');
      INSERT INTO products VALUES (1, 'New name', 'Decor', '', '', '', '', 2500, 0);
      INSERT INTO orders (created_at, subtotal_cents, total_cents)
        VALUES ('2026-01-01 08:00:00+00', 3998, 3998);
      INSERT INTO order_items VALUES (1, 1, 'Vase', 1999, 2);
    `);

    await migrate(db.pool);
    await migrate(db.pool);
    const createdAt = '2026-01-01T08:00:00.000Z';
    const { orders: [order] } = await listOrders(db.pool);
    if (!order) throw new Error('The legacy order is missing.');
    expect(order).toMatchObject({
      status: 'confirmed', createdAt, totalCents: 3998,
      items: [{ name: 'Vase', quantity: 2, unitPriceCents: 1999 }],
      history: [{ status: 'confirmed', changedAt: createdAt }],
    });
    const stock = async () => (await db.pool.query('SELECT stock FROM products')).rows[0]?.stock;
    expect(await stock()).toBe(0);
    await changeStatus(db.pool, order.id, 'cancelled', { staff: true });
    expect(await stock()).toBe(2);
  } finally {
    await db.close();
  }
}, 60_000);
