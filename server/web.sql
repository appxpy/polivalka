BEGIN;
CREATE SCHEMA IF NOT EXISTS panel;
CREATE TABLE IF NOT EXISTS panel.sessions (
  id uuid PRIMARY KEY,
  expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS panel_session_expiry ON panel.sessions(expires);
CREATE TABLE IF NOT EXISTS panel.owner (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  key_hash bytea NOT NULL CHECK(octet_length(key_hash)=32)
);
GRANT USAGE ON SCHEMA panel TO polivalka_web;
GRANT SELECT ON panel.owner TO polivalka_web;
GRANT SELECT, INSERT, DELETE ON panel.sessions TO polivalka_web;
COMMIT;
