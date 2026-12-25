import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import express from 'express';
import { createApp } from './app.js';
import { bootstrap } from './bootstrap.js';

const dev = process.argv.includes('--dev');
if (!dev && !existsSync('dist/index.html')) {
  throw new Error('Build the storefront first with npm run build, or run npm run dev.');
}

const db = await bootstrap(true, process.argv.includes('--test-db'));
let stopping = false;
db.pool.on('error', error => {
  if (!stopping) console.error('Idle database connection lost.', error.message);
});
const app = createApp(db.pool);
const server = createServer(app);
const port = Number(process.env.PORT ?? 3000);

if (dev) {
  const { createServer: viteServer } = await import('vite');
  const vite = await viteServer({ server: { middlewareMode: true, hmr: { server } } });
  app.use(vite.middlewares);
  server.once('close', () => void vite.close());
} else {
  app.use(express.static('dist'));
}

server.once('error', async error => {
  console.error(error.message);
  await db.close();
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Forma is ready at http://127.0.0.1:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  // embedded-postgres stops its own child on these signals. Only drain the
  // HTTP server and connection pool here so the child is never stopped twice.
  process.prependOnceListener(signal, () => {
    if (stopping) return;
    stopping = true;
    server.close(() => void db.pool.end());
  });
}
