import { randomUUID, timingSafeEqual } from 'node:crypto';
import compression from 'compression';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Pool } from 'pg';
import { z } from 'zod';
import { statuses } from '../shared/lifecycle.js';
import type { Product } from '../shared/types.js';
import { credentials, findSession, register, registration, sessionDays, signIn, signOut } from './accounts.js';
import { ShopError } from './errors.js';
import {
  abandonCheckout, changeStatus, checkout, checkoutKey, createOrder, listOrders, payOrder, readOrder, type OrderAccess,
} from './orders.js';

const positiveInt = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int32().positive());
const page = z.object({ before: positiveInt.optional(), limit: positiveInt.pipe(z.int().max(100)).optional() });
const statusUpdate = z.strictObject({ status: z.enum(statuses) });
const sessionCookie = 'forma_session';

interface AppOptions {
  staffToken?: string;
  /** Vite injects inline scripts in development, which the policy would block. */
  contentSecurityPolicy?: boolean;
  rateLimit?: boolean;
  secureCookies?: boolean;
  trustProxy?: number;
}

function parse<T>(schema: z.ZodType<T>, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ShopError('INVALID_REQUEST', message);
  return result.data;
}

const orderId = (req: Request) => parse(positiveInt, req.params.id, 'Invalid order number.');
const bearer = (req: Request) => /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];
const sessionToken = (req: Request) =>
  /(?:^|;\s*)forma_session=([A-Za-z0-9_-]+)/.exec(req.get('Cookie') ?? '')?.[1];

function matches(token: string, expected?: string) {
  return expected !== undefined && Buffer.byteLength(token) === Buffer.byteLength(expected)
    && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

// Temporary lock, timeout and connection failures. Clients can retry these.
const retryable = new Set(['55P03', '57014', '57P01', '57P02', '57P03', '53300', 'ECONNREFUSED', 'ECONNRESET']);
function isUnavailable(error: { code?: string; message?: string }) {
  // pg reports pool timeouts and dropped sockets without an error code.
  return retryable.has(error.code ?? '')
    || /^(timeout exceeded when trying to connect|Connection terminated)/.test(error.message ?? '');
}

type HttpError = Error & { status?: number; code?: string };

const apiErrors: ErrorRequestHandler = (error: HttpError, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof ShopError) {
    const { code, message, productId } = error;
    if (code === 'UNAUTHORIZED') res.set('WWW-Authenticate', 'Bearer');
    res.status(error.status).json({ error: { code, message, productId } });
    return;
  }
  if (error.status && error.status >= 400 && error.status < 500) {
    // Express JSON parser errors can include raw request data.
    res.status(error.status).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request body.' } });
    return;
  }
  // Skip pg's `detail`, which can quote customer data.
  console.error(JSON.stringify({
    time: new Date().toISOString(), requestId: res.get('X-Request-Id'), method: req.method, path: req.path,
    code: error.code, stack: error.stack,
  }));
  if (isUnavailable(error)) {
    res.set('Retry-After', '2').status(503)
      .json({ error: { code: 'UNAVAILABLE', message: 'The store is busy. Please try again.' } });
    return;
  }
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unable to process this request.' } });
};

export function createApp(pool: Pool, options: AppOptions = {}) {
  const { staffToken } = options;
  const app = express();
  app.set('trust proxy', options.trustProxy ?? 0);
  app.use(helmet({
    // The TLS proxy decides on HTTPS. Upgrading here would break plain localhost.
    strictTransportSecurity: false,
    contentSecurityPolicy: options.contentSecurityPolicy === false ? false : {
      directives: { 'upgrade-insecure-requests': null },
    },
  }));
  app.use(compression());
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Request-Id', randomUUID());
    next();
  });

  // Counts are per client address and kept in memory, which suits one server.
  const limit = (max: number, minutes: number, onlyFailures = false) => rateLimit({
    windowMs: minutes * 60_000,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: onlyFailures,
    skip: () => options.rateLimit === false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a few minutes.' } },
  });
  const checkoutLimit = limit(20, 10);
  const registerLimit = limit(10, 60);
  const signInLimit = limit(10, 15, true);
  const staffLimit = limit(20, 15, true);

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  app.use('/api', express.json({ limit: '32kb' }));

  async function currentUser(req: Request) {
    const token = sessionToken(req);
    return token ? findSession(pool, token) : undefined;
  }

  async function authorize(req: Request): Promise<OrderAccess> {
    const token = bearer(req);
    if (token && matches(token, staffToken)) return { staff: true };
    const user = await currentUser(req);
    if (!token && !user) throw new ShopError('UNAUTHORIZED', 'Sign in or provide a bearer token.');
    return { staff: false, token, userId: user?.id };
  }

  async function requireUser(req: Request) {
    const user = await currentUser(req);
    if (!user) throw new ShopError('UNAUTHORIZED', 'Create an account or sign in to continue.');
    return user;
  }

  // The cookie is unreadable to scripts and never sent on cross-site requests.
  const cookie = {
    httpOnly: true, sameSite: 'strict', secure: options.secureCookies ?? false, path: '/api',
  } as const;
  function openSession(res: Response, token: string) {
    res.cookie(sessionCookie, token, { ...cookie, maxAge: sessionDays * 86_400_000 });
  }

  app.post('/api/account', registerLimit, async (req, res) => {
    const input = parse(registration, req.body, 'Enter your name, a valid email and a password of 8 to 128 characters.');
    const { user, token } = await register(pool, input);
    openSession(res, token);
    res.status(201).json({ user });
  });

  app.get('/api/account/orders', async (req, res) => {
    const user = await requireUser(req);
    res.json(await listOrders(pool, { ...parse(page, req.query, 'Invalid page.'), userId: user.id }));
  });

  app.get('/api/session', async (req, res) => {
    const user = await currentUser(req);
    res.json({ user: user ? { name: user.name, email: user.email } : null });
  });

  app.post('/api/session', signInLimit, async (req, res) => {
    const input = parse(credentials, req.body, 'Enter your email and password.');
    const { user, token } = await signIn(pool, input);
    openSession(res, token);
    res.json({ user });
  });

  app.delete('/api/session', async (req, res) => {
    const token = sessionToken(req);
    if (token) await signOut(pool, token);
    res.clearCookie(sessionCookie, cookie).status(204).end();
  });

  app.get('/api/products', async (_req, res) => {
    const { rows: products } = await pool.query<Product>(
      `SELECT id, name, category, description, material, dimensions, image,
              price_cents AS "priceCents", stock
       FROM products ORDER BY id`,
    );
    res.json({ products });
  });

  app.post('/api/orders', checkoutLimit, async (req, res) => {
    const request = parse(checkout, { key: req.get('Idempotency-Key'), body: req.body as unknown },
      'Use 1–50 distinct products with quantities from 1 to 99 and a valid checkout key if provided.');
    const user = await currentUser(req);
    const { order, accessToken, replayed } = await createOrder(pool, request, user?.id);
    res.status(replayed ? 200 : 201).json({ order, accessToken });
  });

  app.delete('/api/checkout', checkoutLimit, async (req, res) => {
    const key = parse(checkoutKey, req.get('Idempotency-Key'), 'A valid checkout key is required.');
    const user = await currentUser(req);
    res.json(await abandonCheckout(pool, key, user?.id));
  });

  app.get('/api/orders', staffLimit, async (req, res) => {
    if (!matches(bearer(req) ?? '', staffToken)) {
      throw new ShopError('UNAUTHORIZED', 'A valid staff token is required.');
    }
    res.json(await listOrders(pool, parse(page, req.query, 'Invalid page.')));
  });

  app.get('/api/orders/:id', async (req, res) => {
    const access = await authorize(req);
    res.json({ order: await readOrder(pool, orderId(req), access) });
  });

  app.post('/api/orders/:id/payment', async (req, res) => {
    const user = await requireUser(req);
    res.json({ order: await payOrder(pool, orderId(req), user.id) });
  });

  app.patch('/api/orders/:id/status', async (req, res) => {
    const access = await authorize(req);
    const { status } = parse(statusUpdate, req.body, 'Invalid order status.');
    res.json({ order: await changeStatus(pool, orderId(req), status, access) });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
  });
  app.use('/api', apiErrors);
  return app;
}
