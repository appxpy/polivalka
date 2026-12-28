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

-- UTC acquisition slot, not time of delivery. One ESP32, five fixed inputs.
CREATE TABLE IF NOT EXISTS sensor_readings (
  at bigint PRIMARY KEY,
  soil smallint[] NOT NULL CHECK (cardinality(soil) = 5 AND 0 <= ALL(soil) AND 4095 >= ALL(soil)),
  temperature double precision CHECK (temperature BETWEEN -45 AND 130),
  humidity double precision CHECK (humidity BETWEEN 0 AND 100),
  received_at timestamptz NOT NULL DEFAULT now()
);
-- Also migrates the original minute-only table. Keep the old write default until
-- the device reports its new cadence. Sums and counts exist only on rolled rows.
ALTER TABLE sensor_readings DROP CONSTRAINT IF EXISTS sensor_readings_at_check,
  ADD COLUMN IF NOT EXISTS step_s smallint NOT NULL DEFAULT 60 CHECK (step_s IN (10,60,120)),
  ADD COLUMN IF NOT EXISTS totals double precision[] CHECK (cardinality(totals)=7),
  ADD COLUMN IF NOT EXISTS counts smallint[] CHECK (cardinality(counts)=7);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='sensor_readings'::regclass AND conname='sensor_slot') THEN
    ALTER TABLE sensor_readings ADD CONSTRAINT sensor_slot CHECK(at % 10000 = 0);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS sensor_by_step ON sensor_readings(step_s, at);
