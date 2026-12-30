import { seed } from './catalog.js';
import type { Config } from './config.js';
import { openDatabase, openTemporaryDatabase } from './database.js';
import { migrate } from './migrate.js';

export async function bootstrap(config: Config, { withCatalog = true, temporary = false } = {}) {
  const db = await (temporary ? openTemporaryDatabase() : openDatabase(config));
  try {
    await migrate(db.pool);
    if (withCatalog) await seed(db.pool);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
