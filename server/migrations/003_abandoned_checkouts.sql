-- A shopper can give up on an unconfirmed checkout. Recording its key stops a
-- delayed copy of the original request from creating the order afterwards.
CREATE TABLE abandoned_checkouts (
    idempotency_key uuid PRIMARY KEY,
    abandoned_at timestamptz NOT NULL DEFAULT now()
);
