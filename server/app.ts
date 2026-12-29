import { timingSafeEqual } from 'node:crypto';
import express, { type ErrorRequestHandler, type Request } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { statuses } from '../shared/lifecycle.js';
import type { Product } from '../shared/types.js';
import { abandonCheckout, changeStatus, checkout, checkoutKey, createOrder, listOrders, OrderError, readOrder, type OrderAccess } from './orders.js';

const orderId = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int32().positive());
const statusUpdate = z.strictObject({ status: z.enum(statuses) });

function authorize(req: Request, staffToken?: string): OrderAccess {
  const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];
  if (!token) throw new OrderError('UNAUTHORIZED', 'A bearer token is required.');
  if (staffToken && Buffer.byteLength(token) === Buffer.byteLength(staffToken)
    && timingSafeEqual(Buffer.from(token), Buffer.from(staffToken))) {
    return { staff: true };
  }
  return { staff: false, token };
}

const httpStatus: Record<string, number> = {
  INVALID_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  PRODUCT_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  CHECKOUT_ABANDONED: 409,
  INSUFFICIENT_STOCK: 409,
  PRICE_CHANGED: 409,
  INVALID_TRANSITION: 409,
};

// Temporary lock, timeout and connection failures. Clients can retry these.
const retryable = new Set(['55P03', '57014', '57P01', '57P02', '57P03', '53300', 'ECONNREFUSED', 'ECONNRESET']);
function isUnavailable(error: { code?: string; message?: string }) {
  // pg reports pool timeouts and dropped sockets without an error code.
  return retryable.has(error.code ?? '')
    || /^(timeout exceeded when trying to connect|Connection terminated)/.test(error.message ?? '');
}

const apiErrors: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof OrderError) {
    const { code, message, productId } = error;
    if (code === 'UNAUTHORIZED') res.set('WWW-Authenticate', 'Bearer');
    res.status(httpStatus[code]).json({ error: { code, message, productId } });
    return;
  }
  if (error.status >= 400 && error.status < 500) {
    // Express JSON parser errors can include raw request data.
    res.status(error.status).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request body.' } });
    return;
  }
  console.error('API request failed', error.code ?? error.name);
  if (isUnavailable(error)) {
    res.set('Retry-After', '2').status(503)
      .json({ error: { code: 'UNAVAILABLE', message: 'The store is busy. Please try again.' } });
    return;
  }
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unable to process this request.' } });
};

export function createApp(pool: Pool, staffToken?: string) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '16kb' }));

  app.get('/api/products', async (_req, res) => {
    const { rows: products } = await pool.query<Product>(
      `SELECT id, name, category, description, material, dimensions, image,
              price_cents AS "priceCents", stock
       FROM products ORDER BY id`,
    );
    res.json({ products });
  });

  app.post('/api/orders', async (req, res) => {
    const request = checkout.safeParse({ key: req.get('Idempotency-Key'), body: req.body });
    if (!request.success) {
      throw new OrderError('INVALID_REQUEST',
        'Use 1–50 distinct products with quantities from 1 to 99 and a valid checkout key if provided.');
    }
    const { order, accessToken, replayed } = await createOrder(pool, request.data);
    res.status(replayed ? 200 : 201).json({ order, accessToken });
  });

  app.delete('/api/checkout', async (req, res) => {
    const key = checkoutKey.safeParse(req.get('Idempotency-Key'));
    if (!key.success) throw new OrderError('INVALID_REQUEST', 'A valid checkout key is required.');
    res.json(await abandonCheckout(pool, key.data));
  });

  app.get('/api/orders', async (req, res) => {
    if (!authorize(req, staffToken).staff) {
      throw new OrderError('UNAUTHORIZED', 'A valid staff token is required.');
    }
    res.json({ orders: await listOrders(pool) });
  });

  app.get('/api/orders/:id', async (req, res) => {
    const access = authorize(req, staffToken);
    const id = orderId.safeParse(req.params.id);
    if (!id.success) throw new OrderError('INVALID_REQUEST', 'Invalid order number.');
    res.json({ order: await readOrder(pool, id.data, access) });
  });

  app.patch('/api/orders/:id/status', async (req, res) => {
    const access = authorize(req, staffToken);
    const id = orderId.safeParse(req.params.id);
    const update = statusUpdate.safeParse(req.body);
    if (!id.success || !update.success) {
      throw new OrderError('INVALID_REQUEST', 'Invalid order number or status.');
    }
    res.json({ order: await changeStatus(pool, id.data, update.data.status, access) });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
  });
  app.use('/api', apiErrors);
  return app;
}
