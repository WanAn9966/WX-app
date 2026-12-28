CREATE TABLE IF NOT EXISTS versions (
  id text PRIMARY KEY,
  product text NOT NULL,
  meta jsonb NOT NULL,
  file jsonb,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','preview','offline','blocked')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  shown_at timestamptz
);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS pending boolean NOT NULL DEFAULT false;
ALTER TABLE versions ADD COLUMN IF NOT EXISTS created_revision text;
CREATE UNIQUE INDEX IF NOT EXISTS single_preview ON versions(product) WHERE state='preview';
CREATE UNIQUE INDEX IF NOT EXISTS published_version ON versions(product,(meta->>'version')) WHERE state<>'draft';
