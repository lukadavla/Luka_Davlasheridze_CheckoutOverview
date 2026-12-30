import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import express from 'express';
import type { ViteDevServer } from 'vite';
import { createApp } from './app.js';
import { bootstrap } from './bootstrap.js';
import { loadConfig } from './config.js';
import { expireUnpaidOrders } from './orders.js';

const dev = process.argv.includes('--dev');
if (!dev && !existsSync('dist/index.html')) {
  throw new Error('Build the storefront first with npm run build, or run npm run dev.');
}

const config = loadConfig();
const db = await bootstrap(config, { temporary: process.argv.includes('--test-db') });
let stopping = false;
db.pool.on('error', error => {
  if (!stopping) console.error('Idle database connection lost.', error.message);
});
// The store listens only on loopback by default. A fresh local credential means
// reviewers can try fulfillment without a shared password in the repository.
const staffToken = config.STAFF_TOKEN ?? randomBytes(24).toString('base64url');
const app = createApp(db.pool, {
  staffToken,
  contentSecurityPolicy: !dev,
  rateLimit: config.RATE_LIMIT,
  secureCookies: config.SECURE_COOKIES,
  trustProxy: config.TRUST_PROXY,
});
const server = createServer(app);

let vite: ViteDevServer | undefined;
if (dev) {
  const { createServer: viteServer } = await import('vite');
  vite = await viteServer({ server: { middlewareMode: true, hmr: { server } } });
  app.use(vite.middlewares);
} else {
  // Vite puts a content hash in asset names, so browsers can keep them.
  app.use('/assets', express.static('dist/assets', { immutable: true, maxAge: '1y' }));
  app.use(express.static('dist'));
}

// Release the stock of orders nobody paid for.
const sweep = setInterval(() => {
  expireUnpaidOrders(db.pool).catch((error: unknown) => {
    if (!stopping) console.error('Could not expire unpaid orders.', error);
  });
}, 60_000);

server.once('error', error => {
  console.error(error.message);
  void db.close().finally(() => process.exit(1));
});

server.listen(config.PORT, config.HOST, () => {
  console.log(`Forma is ready at http://${config.HOST === '0.0.0.0' ? 'localhost' : config.HOST}:${config.PORT}`);
  if (!config.STAFF_TOKEN) console.log('Local staff token for Manage orders:', staffToken);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  // embedded-postgres stops its own child on these signals. Only drain the
  // HTTP server and connection pool here so the child is never stopped twice.
  process.prependOnceListener(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(sweep);
    server.close(() => void db.pool.end());
    // Open browser tabs hold a hot-reload socket that would block the close above.
    void vite?.close();
    setTimeout(() => { server.closeAllConnections(); }, 8000).unref();
  });
}
