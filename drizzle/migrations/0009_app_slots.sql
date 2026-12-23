-- Slot rules for paid apps (functions/api/_slots.js). Apply before deploying the code that reads them.

-- A paid app taken out of its slot: the slot is free at once, the app stays locked until the cycle ends.
CREATE TABLE IF NOT EXISTS app_locks (
  user_id TEXT NOT NULL,
  app TEXT NOT NULL,
  locked_until INTEGER NOT NULL,   -- ms
  created_at INTEGER NOT NULL,     -- ms
  PRIMARY KEY (user_id, app),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- The Peek slot: one paid app at a time, 24 hours, then its data is wiped.
CREATE TABLE IF NOT EXISTS app_peeks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  app TEXT NOT NULL,
  started_at INTEGER NOT NULL,     -- ms
  ends_at INTEGER NOT NULL,        -- ms
  ended_at INTEGER,                -- ms; NULL while the app is in the Peek slot
  data_since INTEGER NOT NULL,     -- ms; only data created from here on may be wiped
  keep_data INTEGER NOT NULL DEFAULT 0, -- 1: moved to a paid slot, or had data before the peek
  wiped_at INTEGER,                -- ms; when the app confirmed the wipe
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_peeks_one_active ON app_peeks(user_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_app_peeks_user ON app_peeks(user_id, app);
CREATE INDEX IF NOT EXISTS idx_app_peeks_wipe ON app_peeks(app) WHERE wiped_at IS NULL AND keep_data = 0;
