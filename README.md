# Forma · Mini e-commerce checkout

A storefront for furniture, lighting, decor and tableware. Browse 12 products, save favorites, adjust quantities, then register or sign in to place an order. Pay for the order and track it through delivery, or cancel before shipment. The staff view manages fulfillment and records each status change.

![Forma collection with a dome lamp, chrome stool and olive chair](src/public/interior.webp)

## Run with Docker

Docker Compose builds the app and starts it with PostgreSQL 17. Nothing else needs to be installed.

```sh
git clone https://github.com/lukadavla/Luka_Davlasheridze_CheckoutOverview.git
cd Luka_Davlasheridze_CheckoutOverview
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). Migrations and the catalog are applied on startup. The staff token appears in the output, or in `docker compose logs app`.

Stop with Ctrl+C. Orders stay in a Docker volume. `docker compose down --volumes` deletes them and gives you a fresh store.

## Run with Node.js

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
3. Choose **Place order**. If you are signed out, the panel asks you to create an account or sign in. No order exists yet.
4. Choose **Create account and place order**. The receipt shows the order number and the prices saved by the server. Choose **Continue to payment**.
5. Choose **Pay $69**. The status changes to **Paid** and the timeline shows the remaining steps.
6. To test limited stock on a fresh database, open two browser windows in separate profiles and add the single Halo Lamp in each. Register a different account in each. Place the first order, then try the second. The second bag stays editable and shows that the lamp is unavailable.

This is a demo store. Orders and accounts persist and inventory changes. Payment is simulated, so no card details are requested. There is no email verification, password reset, shipping address or delivery service. Prices are in USD. Shipping is free and there are no discounts or added taxes, so subtotal and total are equal.

## Order lifecycle

| Current status | Staff actions | Shopper actions |
| --- | --- | --- |
| Pending | Cancel | Pay or cancel |
| Paid | Confirm or cancel | Track or cancel |
| Confirmed | Ship or cancel | Track or cancel |
| Shipped | Mark as delivered | Track |
| Delivered | View history | View history |
| Cancelled | Refund, if it was paid | View history |
| Refunded | View history | View history |

1. Register or sign in and place an order. Only the account that owns an order can pay for it.
2. **My orders** lists the account's orders on any device. It asks you to sign in first. On mobile, use the package icon in the header.
3. To act as staff, open **Manage orders** in the footer. Paste the staff token printed at startup, or the private token you configured. Select the order.
4. Choose **Confirm order**, **Mark as shipped**, then **Mark as delivered**. The staff token stays in memory only while the drawer is open. An open order or order list checks for changes every five seconds while its tab is visible, so the shopper sees each step without reloading.
5. Try another order. From either view, choose **Cancel order** and confirm. All reserved quantities return to inventory once. Shipment closes the cancellation window. Staff can mark a cancelled order as refunded if it was paid.

Stock is deducted when an order becomes pending. An order that is not paid within 30 minutes is cancelled automatically and its stock is released. Each status update locks the order row, checks its history and writes a new entry in the same transaction as any inventory changes. Repeating the current status has no additional effect. If two updates compete, such as payment and expiry, only one can succeed.

Migrations run on startup and keep existing orders. Orders placed by guests in an earlier version have no account, so only staff can see them. Orders confirmed before payment existed can still be shipped. Orders still pending from an earlier version are cancelled once they are older than 30 minutes.

## Tests

```sh
npm test
npm run typecheck
npm run lint
```

Vitest runs cart unit tests and Supertest API tests against an isolated, temporary PostgreSQL database. Tests ignore the application's `DATABASE_URL`. The concurrency tests hold a product row lock until both checkout requests are waiting, then verify the orders, line items and stock left in the database.

For the optional end-to-end suite, install Chromium once. Playwright builds the app and starts a separate test server on port 4178.

```sh
npx playwright install chromium
npm run test:e2e
```

The desktop and mobile Chromium projects cover browsing, saved items, cart editing, stock conflicts, checkout, registration, payment, tracking, cancellation and staff fulfillment. Integration tests also exercise legacy database migration, access controls, order expiry, rate limits, duplicate cancellations and competing status updates. One test drops the first successful response and refreshes the page before retrying. It checks that the same order is returned without a second purchase. Resilience tests cover two open tabs, a lost database connection, a stuck row lock and a checkout that keeps failing.

GitHub Actions runs lint, type checks, both test suites and the Docker Compose stack on every pull request.

## Configuration and data

Copy `.env.example` to `.env` only if you need to override a default.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | 3000 | Local web and API port |
| `APP_DB_PORT` | 55432 | Bundled PostgreSQL port on the loopback interface |
| `DATABASE_URL` | unset | Connection string for your own dedicated PostgreSQL database |
| `STAFF_TOKEN` | Generated on startup | Optional private staff token of 24–128 letters, digits, underscores or hyphens |
| `HOST` | 127.0.0.1 | Address the server listens on. The Docker image uses 0.0.0.0. |
| `SECURE_COOKIES` | false | Set to `true` behind HTTPS |
| `TRUST_PROXY` | 0 | Number of reverse proxies in front of the app, so rate limits see the real client address |
| `RATE_LIMIT` | true | Set to `false` only for automated tests |
| `POSTGRES_PASSWORD` | forma-local | Docker Compose only. Password of its private database container, set before its first start. |

Docker Compose reads `PORT`, `STAFF_TOKEN` and `POSTGRES_PASSWORD` from `.env`. Its app container ignores the other settings.

The bundled database and its generated password live in the ignored `.data/` directory. Keep npm lifecycle scripts enabled so the platform-specific PostgreSQL package can finish installation. If the port is occupied, stop any other copy of the project or choose a free port. On platforms without a compatible bundled binary, configure an existing PostgreSQL database with table creation privileges.

- `npm run db:migrate` applies outstanding SQL files in filename order and records them in `schema_migrations`.
- `npm run db:seed` runs migrations and inserts missing demo products. Existing stock and prices stay unchanged.
- With bundled PostgreSQL, stop the app before running either standalone command. Normal startup already runs both steps.
- For a clean local demo, stop the app and move `.data/` to a backup location. Restart and clear the site's browser storage. This leaves the previous database available in the backup.

## API

`GET /api/products` returns the catalog. `POST /api/orders` accepts one to 50 distinct products. Quantities must be integers from 1 to 99. Placing an order needs the session cookie from registering or signing in. For example, with the seed catalog, this order contains two cups.

```http
POST /api/orders
Content-Type: application/json
Cookie: forma_session=<token>
Idempotency-Key: 3aeaf158-0aa6-43ef-8716-7819929a929b

{"items":[{"productId":7,"quantity":2,"expectedPriceCents":3450}]}
```

| HTTP status | Meaning |
| --- | --- |
| 201 | Pending order created. The response contains `order`. |
| 200 | Same checkout key and request. The original order is returned with its current status. |
| 400 | Invalid payload, duplicate products, invalid key or unexpected fields |
| 401 | No account is signed in. Nothing is created and the checkout key stays unused. |
| 404 | Product no longer exists |
| 409 | Stock unavailable, displayed price changed, checkout key reused for different items or by another account, or checkout cancelled |
| 429 | Too many attempts from this address. Wait for the time in `Retry-After`. |
| 503 | The database is busy or unreachable. Retry with the same checkout key. |

The optional `expectedPriceCents` lets the shopper reject a changed price. It never sets the sale price. The server rejects client-supplied totals. The browser sends a new UUID for each checkout and saves it with the exact request until the result is known. A retry reuses the same key, including after a refresh. API clients that omit this header create independent orders.

If the result stays unknown, send `DELETE /api/checkout` with the same `Idempotency-Key`. The response is either the order that was placed or `{"order":null}`. After `null`, that key can never create an order, so a delayed request cannot surprise the shopper. The bag uses this for **Cancel checkout and edit bag**.

### Accounts

| Request | Response |
| --- | --- |
| `POST /api/account` | Creates an account from `name`, `email` and `password`, and signs in |
| `POST /api/session` | Signs in with `email` and `password` |
| `GET /api/session` | The signed-in `user`, or `null` |
| `DELETE /api/session` | Signs out |

### Tracking and fulfillment

Accounts use the session cookie. Staff send `Authorization: Bearer <token>` with the staff token.

| Request | Access | Response |
| --- | --- | --- |
| `GET /api/account/orders` | Account | The account's orders, newest first |
| `GET /api/orders` | Staff | All orders, newest first |
| `GET /api/orders/:id` | Order owner or staff | Order, original items, totals and status history |
| `POST /api/orders/:id/payment` | Account that owns the order | Paid order with history |
| `PATCH /api/orders/:id/status` | Staff, or owner cancelling | Updated order with history |
| `GET /api/health` | Anyone | 200 when the database responds |

Lists return 50 orders and a `nextCursor`. Pass it as `?before=` for the next page, and set `?limit=` up to 100.

For a status change, send JSON such as `{"status":"confirmed"}`, subject to the transition table. Invalid input returns 400, missing credentials 401, shopper attempts to advance fulfillment 403, inaccessible orders 404 and invalid transitions 409.

Staff share one credential in this demo. A public deployment would need individual staff accounts.

## Design decisions

- **Frontend.** React and TypeScript handle a small cart that needs no account. The app derives totals from product quantities and prices, and keeps the cart and favorites in local storage. Adding a product does not reserve stock.
- **API.** Express routes validate request bodies with Zod. The checkout service uses parameterized SQL through `pg` so inventory updates and transaction boundaries remain visible.
- **Order integrity.** A single transaction claims the unique checkout key, deducts inventory in ascending product ID order, inserts the line items and records totals. Any failed line rolls back the full purchase.
- **Concurrency.** The stock update includes `WHERE stock >= requested_quantity`. Competing buyers cannot both take the last unit. Sorting product IDs also gives overlapping orders a consistent lock order.
- **Shared bag.** Tabs share one bag through local storage. Each tab reads the stored bag before changing it, and a Web Lock lets one tab check out at a time.
- **Database limits.** Order transactions stop after waiting 2 seconds for a lock or 3 seconds on a statement. Requests wait at most 5 seconds for a free connection.
- **Accounts required to order.** Anyone can browse and fill a bag. The server rejects a checkout without a session, so the rule holds outside the browser too. After registration the same checkout continues, and the bag is kept throughout.
- **Accounts.** Passwords are hashed with scrypt. Sessions use a random token in an HttpOnly, SameSite=Strict cookie, and the database stores only its hash. Sign-in answers the same way for a wrong password and an unknown email.
- **Limits.** Checkout, registration, sign-in and staff access are rate limited per client address. Counts are kept in memory, which suits a single server.
- **Money.** All calculations use integer cents. Each order item stores its original name and unit price, preserving the receipt if the catalog changes.

## Project layout

| Path | Contents |
| --- | --- |
| `src/` | React storefront, cart state, styles and local WebP artwork |
| `shared/types.ts` | Product and order response types |
| `shared/lifecycle.ts` | Status transitions shared by the API and UI |
| `src/Orders.tsx` | Tracking, payment, cancellation and staff controls |
| `src/useLive.ts` | Loading and automatic updates for orders |
| `src/search.ts` | Search by product name and category |
| `src/AccountForm.tsx` and `src/useAccount.ts` | Registration, sign-in and session state |
| `server/app.ts` | HTTP routes and error handling |
| `server/accounts.ts` | Registration, passwords and sessions |
| `server/orders.ts` | Validation, inventory, payment, expiry and retries |
| `server/config.ts` | Environment settings and their validation |
| `server/transaction.ts` | Transaction wrapper that survives lost connections |
| `server/migrations/` | Versioned SQL schema |
| `server/catalog.ts` | Demo product seed data |
| `tests/` and `e2e/` | Unit, integration and browser tests |
| `Dockerfile` and `compose.yaml` | Production image and local stack |

## Use of AI tools

Claude Code was used to review the code and to implement the checkout resilience fixes, accounts, payment, order expiry, Docker setup and CI, along with their tests.

The collection and product photography are AI-generated illustrations of fictional products. Fonts are bundled through Fontsource. Icons come from Lucide.
