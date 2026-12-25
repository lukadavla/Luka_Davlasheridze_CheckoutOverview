# Forma · Mini e-commerce checkout

A guest storefront for furniture, lighting, decor and tableware. Browse 12 products, inspect materials and dimensions, save favorites, adjust quantities and place an order. The server validates the purchase and returns an order number and an itemized receipt.

![Forma collection with a dome lamp, chrome stool and olive chair](src/public/interior.webp)

## Run locally

Use **Node.js 24** and npm as a regular user. The default setup includes a local PostgreSQL 17 server. Docker, a separate database installation and an environment file are optional.

```sh
git clone https://github.com/lukadavla/Luka_Davlasheridze_CheckoutOverview.git
cd Luka_Davlasheridze_CheckoutOverview
npm ci
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). One command starts Express, Vite and PostgreSQL. Startup applies migrations and inserts missing catalog records. Stop with Ctrl+C.

To try the built storefront, stop the dev server and run the following commands.

```sh
npm run build
npm start
```

### Try the checkout

1. Add the Sol Cup & Saucer twice and the Loop Vase once. Open **Bag** and check the $148 total.
2. Remove the vase. Reload the page. The two cups should still be in the bag, totaling $69.
3. Choose **Place order**. The receipt shows the order number and the prices saved by the server.
4. To test limited stock on a fresh database, open two browser windows in separate profiles and add the single Halo Lamp in each. Place the first order, then try the second. The second bag stays editable and shows that the lamp is unavailable.

This is a demo store. Orders persist and inventory changes, but there is no payment, account, shipping address or fulfillment service. Prices are in USD. Shipping is free and there are no discounts or added taxes, so subtotal and total are equal. Orders enter the single state `confirmed`.

## Tests

```sh
npm test
npm run typecheck
```

Vitest runs cart unit tests and Supertest API tests against an isolated, temporary PostgreSQL database. Tests ignore the application's `DATABASE_URL`. The concurrency tests hold a product row lock until both checkout requests are waiting, then verify the orders, line items and stock left in the database.

For the optional end-to-end suite, install Chromium once. Playwright builds the app and starts a separate test server on port 4178.

```sh
npx playwright install chromium
npm run test:e2e
```

The desktop and mobile Chromium projects cover browsing, saved items, cart editing, stock conflicts and checkout. One test drops the first successful response and refreshes the page before retrying. It checks that the same order is returned without a second purchase.

## Configuration and data

Copy `.env.example` to `.env` only if you need to override a default.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | 3000 | Local web and API port |
| `APP_DB_PORT` | 55432 | Bundled PostgreSQL port on the loopback interface |
| `DATABASE_URL` | unset | Connection string for your own dedicated PostgreSQL database |

The bundled database and its generated password live in the ignored `.data/` directory. Keep npm lifecycle scripts enabled so the platform-specific PostgreSQL package can finish installation. If the port is occupied, stop any other copy of the project or choose a free port. On platforms without a compatible bundled binary, configure an existing PostgreSQL database with table creation privileges.

- `npm run db:migrate` applies outstanding SQL files in filename order and records them in `schema_migrations`.
- `npm run db:seed` runs migrations and inserts missing demo products. Existing stock and prices stay unchanged.
- With bundled PostgreSQL, stop the app before running either standalone command. Normal startup already runs both steps.
- For a clean local demo, stop the app and move `.data/` to a backup location. Restart and clear the site's browser storage. This leaves the previous database available in the backup.

## API

`GET /api/products` returns the catalog. `POST /api/orders` accepts one to 50 distinct products. Quantities must be integers from 1 to 99. For example, with the seed catalog, this order contains two cups.

```http
POST /api/orders
Content-Type: application/json
Idempotency-Key: 3aeaf158-0aa6-43ef-8716-7819929a929b

{"items":[{"productId":7,"quantity":2,"expectedPriceCents":3450}]}
```

| HTTP status | Meaning |
| --- | --- |
| 201 | Order created. The response includes the confirmed order, items and totals. |
| 200 | Same checkout key and request. The original receipt is returned. |
| 400 | Invalid payload, duplicate products, invalid key or unexpected fields |
| 404 | Product no longer exists |
| 409 | Stock unavailable, displayed price changed or checkout key reused for different items |

The optional `expectedPriceCents` lets the shopper reject a changed price. It never sets the sale price. The server rejects client-supplied totals. The browser sends a new UUID for each checkout and saves it with the exact request until the result is known. A retry reuses the same key, including after a refresh. API clients that omit this header create independent orders.

## Design decisions

- **Frontend.** React and TypeScript handle a small guest cart. The app derives totals from product quantities and prices, and keeps the cart and favorites in local storage. Adding a product does not reserve stock.
- **API.** Express routes validate request bodies with Zod. The checkout service uses parameterized SQL through `pg` so inventory updates and transaction boundaries remain visible.
- **Order integrity.** A single transaction claims the unique checkout key, deducts inventory in ascending product ID order, inserts the line items and records totals. Any failed line rolls back the full purchase.
- **Concurrency.** The stock update includes `WHERE stock >= requested_quantity`. Competing buyers cannot both take the last unit. Sorting product IDs also gives overlapping orders a consistent lock order.
- **Money.** All calculations use integer cents. Each order item stores its original name and unit price, preserving the receipt if the catalog changes.

## Project layout

| Path | Contents |
| --- | --- |
| `src/` | React storefront, cart state, styles and local WebP artwork |
| `shared/types.ts` | Product and order response types |
| `server/app.ts` | HTTP routes and error handling |
| `server/orders.ts` | Validation, inventory, transactions and retries |
| `server/migrations/` | Versioned SQL schema |
| `server/catalog.ts` | Demo product seed data |
| `tests/` and `e2e/` | Unit, integration and browser tests |

The collection and product photography are AI-generated illustrations of fictional products. Fonts are bundled through Fontsource. Icons come from Lucide.
