CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

CREATE TABLE users (
 id serial PRIMARY KEY,
 email text NOT NULL UNIQUE CHECK (email = lower(email)),
 password_hash text NOT NULL,
 role text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin'))
);
CREATE TABLE products (
 id serial PRIMARY KEY,
 name text NOT NULL,
 category text NOT NULL,
 price integer NOT NULL CHECK (price > 0)
);
CREATE INDEX products_by_category ON products(category,id);
CREATE TABLE inventory (
 product_id integer PRIMARY KEY REFERENCES products,
 total integer NOT NULL CHECK (total >= 0),
 available integer NOT NULL CHECK (available BETWEEN 0 AND total),
 revision bigint NOT NULL DEFAULT 0
);
CREATE TABLE cart_items (
 user_id integer REFERENCES users,
 product_id integer REFERENCES products,
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
 PRIMARY KEY(user_id,product_id)
);
CREATE TABLE orders (
 id serial PRIMARY KEY,
 user_id integer NOT NULL REFERENCES users,
 product_id integer NOT NULL REFERENCES products,
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
 unit_price integer NOT NULL CHECK (unit_price>0),
 idempotency_key varchar(128) NOT NULL,
 request_id text NOT NULL,
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','CONFIRMED','FAILED','CANCELLED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz,
 UNIQUE (user_id,idempotency_key),
 CHECK ((status IN ('CONFIRMED','FAILED','CANCELLED')) = (completed_at IS NOT NULL))
);
CREATE INDEX orders_by_user ON orders(user_id,id DESC);
CREATE INDEX orders_active ON orders(updated_at) WHERE status IN ('PROCESSING','PENDING');
CREATE INDEX orders_by_product ON orders(product_id);
CREATE FUNCTION guard_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status <> NEW.status AND NOT (
  (OLD.status='PENDING' AND NEW.status IN ('PROCESSING','CANCELLED')) OR
  (OLD.status='PROCESSING' AND NEW.status IN ('CONFIRMED','FAILED'))
 ) THEN
  RAISE EXCEPTION 'invalid order transition % to %',OLD.status,NEW.status;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER enforce_order_state BEFORE UPDATE OF status ON orders
FOR EACH ROW EXECUTE FUNCTION guard_state();
CREATE TABLE inventory_reservations (
 id uuid PRIMARY KEY,
 order_id integer UNIQUE NOT NULL REFERENCES orders,
 status text NOT NULL DEFAULT 'HELD' CHECK(status IN ('HELD','CONSUMED','RELEASED')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payment_attempts (
 order_id integer PRIMARY KEY REFERENCES orders,
 outcome text NOT NULL CHECK(outcome IN ('CONFIRMED','FAILED')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE outbox_events (
 id serial PRIMARY KEY,
 order_id integer UNIQUE NOT NULL REFERENCES orders,
 created_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz,
 attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 last_error text
);
CREATE INDEX pending_events ON outbox_events(next_attempt_at,id) WHERE published_at IS NULL;
CREATE TABLE processed_events (
 order_id integer PRIMARY KEY REFERENCES orders,
 processed_at timestamptz NOT NULL DEFAULT now()
);
