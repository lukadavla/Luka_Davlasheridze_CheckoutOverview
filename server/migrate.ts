import { readdir, readFile } from 'node:fs/promises';
import type { Pool } from 'pg';

const directory = new URL('./migrations/', import.meta.url);

export async function migrate(pool: Pool) {
  const files = (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Serialize setup when more than one process starts against the same database.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('forma:migrations'))");
    await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await db.query<{ filename: string }>('SELECT filename FROM schema_migrations');
    const applied = new Set(rows.map(row => row.filename));
    for (const file of files) {
      if (applied.has(file)) continue;
      await db.query(await readFile(new URL(file, directory), 'utf8'));
      await db.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
