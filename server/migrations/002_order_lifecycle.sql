-- Keep previous orders confirmed. New checkouts await staff confirmation.
ALTER TABLE orders
    DROP CONSTRAINT orders_status_check,
    ALTER COLUMN status SET DEFAULT 'pending',
    ADD CONSTRAINT orders_status_check
        CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled')),
    ADD COLUMN access_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid();

CREATE TABLE order_status_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id integer NOT NULL REFERENCES orders(id),
    status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled')),
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (order_id, status)
);

-- The original schema stored one status reached at checkout.
INSERT INTO order_status_history (order_id, status, changed_at)
SELECT id, status, created_at FROM orders;
