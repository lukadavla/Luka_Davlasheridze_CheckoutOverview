import { bootstrap } from './bootstrap.js';
import { loadConfig } from './config.js';

const withCatalog = process.argv.includes('--seed');
const db = await bootstrap(loadConfig(), { withCatalog });
console.log(withCatalog ? 'Migrations and catalog ready.' : 'Migrations complete.');
await db.close();
