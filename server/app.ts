import express, { type ErrorRequestHandler } from 'express';
import type { Pool } from 'pg';
import type { Product } from '../shared/types.js';
import { checkout, CheckoutError, createOrder } from './orders.js';

const apiErrors: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof CheckoutError) {
    const { code, message, productId } = error;
    res.status(code === 'PRODUCT_NOT_FOUND' ? 404 : 409).json({ error: { code, message, productId } });
    return;
  }
  if (error.status >= 400 && error.status < 500) {
    // Express JSON parser errors can include raw request data.
    res.status(error.status).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request body.' } });
    return;
  }
  console.error(error);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unable to process this request.' } });
};

export function createApp(pool: Pool) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', express.json({ limit: '16kb' }));

  app.get('/api/products', async (_req, res) => {
    const { rows: products } = await pool.query<Product>(
      `SELECT id, name, category, description, material, dimensions, image,
              price_cents AS "priceCents", stock
       FROM products ORDER BY id`,
    );
    res.set('Cache-Control', 'no-store').json({ products });
  });

  app.post('/api/orders', async (req, res) => {
    const request = checkout.safeParse({ key: req.get('Idempotency-Key'), body: req.body });
    if (!request.success) {
      res.status(400).json({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Use 1–50 distinct products with quantities from 1 to 99 and a valid checkout key if provided.',
        },
      });
      return;
    }
    const { order, replayed } = await createOrder(pool, request.data);
    res.status(replayed ? 200 : 201).json({ order });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
  });
  app.use('/api', apiErrors);
  return app;
}
