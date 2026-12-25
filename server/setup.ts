import { bootstrap } from './bootstrap.js';

const withCatalog = process.argv.includes('--seed');
const db = await bootstrap(withCatalog);
console.log(withCatalog ? 'Migrations and catalog ready.' : 'Migrations complete.');
await db.close();
