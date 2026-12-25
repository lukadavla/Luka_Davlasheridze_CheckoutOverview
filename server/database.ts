import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const host = '127.0.0.1';

async function startLocal(databaseDir: string, port: number, password: string, persistent: boolean) {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const config = { port, user: 'postgres', password };
  const postgres = new EmbeddedPostgres({
    ...config,
    databaseDir,
    persistent,
    authMethod: 'scram-sha-256',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-h', host, '-c', 'unix_socket_directories='],
    onLog: message => {
      if (message.includes('FATAL:') && !message.includes('terminating connection due to administrator command')) {
        console.error(message.trim());
      }
    },
  });
  if (!existsSync(join(databaseDir, 'PG_VERSION'))) await postgres.initialise();
  try {
    await postgres.start();
  } catch (cause) {
    throw new Error(`Could not start PostgreSQL. Check the data directory and port ${port}.`, { cause });
  }

  const pool = new Pool({ ...config, host, database: 'postgres' });
  return { pool, close: () => pool.end().finally(() => postgres.stop()) };
}

export async function openDatabase() {
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    return { pool, close: () => pool.end() };
  }

  const port = Number(process.env.APP_DB_PORT ?? 55432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid APP_DB_PORT');
  const root = fileURLToPath(new URL('../.data/', import.meta.url));
  const databaseDir = join(root, 'postgres');
  const passwordFile = join(root, 'password');
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!existsSync(passwordFile) && !existsSync(join(databaseDir, 'PG_VERSION'))) {
    await writeFile(passwordFile, randomUUID(), { flag: 'wx', mode: 0o600 });
  }
  return startLocal(databaseDir, port, await readFile(passwordFile, 'utf8'), true);
}

// Always isolate test data, even if DATABASE_URL points to a real database.
export async function openTemporaryDatabase() {
  const probe = createServer().listen(0, host);
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>(resolve => probe.close(() => resolve()));

  const dir = await mkdtemp(join(tmpdir(), 'forma-test-'));
  try {
    return await startLocal(dir, port, randomUUID(), false);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
