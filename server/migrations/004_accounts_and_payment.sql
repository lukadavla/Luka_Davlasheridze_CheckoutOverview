CREATE TABLE users (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email text NOT NULL UNIQUE CHECK (email = lower(email)),
    name text NOT NULL,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Only a hash of each session token is stored. A database leak exposes no logins.
CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

ALTER TABLE orders
    ADD COLUMN user_id integer REFERENCES users(id),
    DROP CONSTRAINT orders_status_check,
    ADD CONSTRAINT orders_status_check CHECK
        (status IN ('pending', 'paid', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refunded'));

ALTER TABLE order_status_history
    DROP CONSTRAINT order_status_history_status_check,
    ADD CONSTRAINT order_status_history_status_check CHECK
        (status IN ('pending', 'paid', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refunded'));

CREATE INDEX orders_user_idx ON orders (user_id, id DESC);
CREATE INDEX orders_unpaid_idx ON orders (created_at) WHERE status = 'pending';
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);
