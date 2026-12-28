-- People who may sign in. The owner's row is created at their first sign-in.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1, -- 0: removed by the owner, data kept
  rev INTEGER NOT NULL DEFAULT 0,    -- goes up with every accepted sync
  created INTEGER NOT NULL
);

-- At most one live code per address.
CREATE TABLE codes (
  email TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  expires INTEGER NOT NULL
);

-- Recent code requests, for rate limits. Cleared after a day.
CREATE TABLE code_requests (
  email TEXT NOT NULL,
  network TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0, -- 1 if an email really went out
  at INTEGER NOT NULL
);
CREATE INDEX code_requests_at ON code_requests (at);

CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

-- Synced records: project (content), pos (row counts), stitch.
-- Deleted records stay as empty markers so other devices learn about them.
CREATE TABLE items (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT, -- JSON, or NULL once deleted
  rev INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, id)
);
CREATE INDEX items_rev ON items (user_id, rev);
