CREATE TABLE IF NOT EXISTS shop_binding(
  id integer PRIMARY KEY CHECK(id=1),
  appid text NOT NULL,
  mode text CHECK(mode IN ('0','1'))
);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS published boolean;
CREATE OR REPLACE FUNCTION reset_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state<>'preview' OR NEW.meta->>'priceFen' IS DISTINCT FROM OLD.meta->>'priceFen' THEN
    NEW.published=false;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER unpublish BEFORE UPDATE ON versions
  FOR EACH ROW EXECUTE FUNCTION reset_publication();
CREATE INDEX IF NOT EXISTS events_by_order ON order_events(order_id,recorded_at);
CREATE INDEX IF NOT EXISTS downloads_by_order ON downloads(order_id,requested);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_pending boolean;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS goods_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS file_pending boolean;

CREATE TABLE IF NOT EXISTS owner_session(
  id integer PRIMARY KEY CHECK(id=1),
  token_hash text NOT NULL,
  expires_at bigint NOT NULL
);
