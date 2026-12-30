-- Only accounts can place orders now, so guest access tokens are retired.
-- Orders that guests placed earlier have no owner and stay available to staff.
ALTER TABLE orders DROP COLUMN access_token;
