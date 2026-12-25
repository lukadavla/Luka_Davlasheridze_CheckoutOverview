import { openTemporaryDatabase } from '../server/database.js';
import { migrate } from '../server/migrate.js';

export async function createTestDatabase() {
  const db = await openTemporaryDatabase();
  try {
    await migrate(db.pool);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
