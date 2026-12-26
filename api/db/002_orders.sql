CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  buyer text NOT NULL,
  product text NOT NULL,
  version_id text NOT NULL REFERENCES versions(id),
  price integer NOT NULL CHECK(price>0),
  license text NOT NULL,
  platform text NOT NULL CHECK(platform IN ('android','ios')),
  state text NOT NULL CHECK(state IN ('pending','closing','closed','paid','refunding','refunded')),
  trade text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS needs_review boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS active_order ON orders(buyer,product)
  WHERE state IN ('pending','closing','paid','refunding');
CREATE TABLE IF NOT EXISTS order_events (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  data jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION close_pending_orders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE orders SET state='closing' WHERE version_id=NEW.id AND state='pending';
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER close_pending AFTER UPDATE OF state ON versions
  FOR EACH ROW WHEN (OLD.state='preview' AND NEW.state<>'preview')
  EXECUTE FUNCTION close_pending_orders();
