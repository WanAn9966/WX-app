CREATE TABLE IF NOT EXISTS downloads (
  id text PRIMARY KEY,
  browser text NOT NULL,
  code text NOT NULL,
  expires bigint NOT NULL,
  version_id text REFERENCES versions(id),
  order_id text REFERENCES orders(id),
  state text NOT NULL CHECK(state IN ('waiting','ready','cancelled','sending','finished','interrupted')),
  requested timestamptz
);
ALTER TABLE downloads ADD COLUMN IF NOT EXISTS started boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS downloads_browser ON downloads(browser);
CREATE OR REPLACE FUNCTION invalidate_downloads() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE downloads SET state='cancelled' WHERE version_id=NEW.id AND state='ready';
  UPDATE downloads SET state='interrupted' WHERE version_id=NEW.id AND state='sending' AND NOT started;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER stop_downloads AFTER UPDATE OF state ON versions
  FOR EACH ROW WHEN (NEW.state='blocked') EXECUTE FUNCTION invalidate_downloads();
