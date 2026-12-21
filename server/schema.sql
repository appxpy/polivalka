CREATE TABLE IF NOT EXISTS controller(id integer PRIMARY KEY CHECK(id=1), seen bigint DEFAULT 0, snapshot jsonb, result jsonb);
INSERT INTO controller(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS commands(id text PRIMARY KEY, body jsonb, expires bigint NOT NULL, delivered boolean DEFAULT false, done boolean DEFAULT false);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON commands(done) WHERE NOT done;
CREATE TABLE IF NOT EXISTS events(body jsonb PRIMARY KEY);
CREATE INDEX IF NOT EXISTS latest ON events (((body->>'at')::bigint) DESC);

-- Only record gaps. Tracking starts with the first snapshot handled by the new API.
ALTER TABLE controller ADD COLUMN IF NOT EXISTS monitored_since bigint;
CREATE TABLE IF NOT EXISTS outages (
  started bigint PRIMARY KEY,
  ended bigint NOT NULL CHECK (ended > started)
);
CREATE INDEX IF NOT EXISTS outage_end ON outages(ended);
