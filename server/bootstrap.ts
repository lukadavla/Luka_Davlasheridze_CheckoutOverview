import { existsSync } from 'node:fs';
import { openDatabase, openTemporaryDatabase } from './database.js';
import { migrate } from './migrate.js';
import { seed } from './catalog.js';

export async function bootstrap(withCatalog: boolean, temporary = false) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const db = await (temporary ? openTemporaryDatabase() : openDatabase());
  try {
    await migrate(db.pool);
    if (withCatalog) await seed(db.pool);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
