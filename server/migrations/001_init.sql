CREATE TABLE products (
    id integer PRIMARY KEY CHECK (id > 0),
    name text NOT NULL,
    category text NOT NULL,
    description text NOT NULL,
    material text NOT NULL,
    dimensions text NOT NULL,
    image text NOT NULL,
    price_cents integer NOT NULL CHECK (price_cents >= 0),
    stock integer NOT NULL CHECK (stock >= 0)
);

CREATE TABLE orders (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'confirmed' CHECK (status = 'confirmed'),
    subtotal_cents bigint NOT NULL CHECK (subtotal_cents >= 0),
    total_cents bigint NOT NULL CHECK (total_cents >= 0),
    idempotency_key uuid UNIQUE,
    request_items jsonb,
    CHECK ((idempotency_key IS NULL) = (request_items IS NULL))
);

CREATE TABLE order_items (
    order_id integer NOT NULL REFERENCES orders(id),
    product_id integer NOT NULL REFERENCES products(id),
    name text NOT NULL,
    unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
    PRIMARY KEY (order_id, product_id)
);
