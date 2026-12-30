-- One row per AI call (functions/api/_ai.js): what it cost Moshly and what the user was charged.
-- The code works without it (the write is skipped and logged), so it can be applied before or after deploying.
CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,          -- seconds
  user_id TEXT NOT NULL,
  app_id TEXT,                          -- the app server that asked, or 'client' / 'brain'
  feature TEXT NOT NULL,                -- <app>.<action>
  model TEXT,                           -- the model that answered; NULL when none did
  known_price INTEGER,                  -- 0: not in _ai_prices.js, priced at the dearest rate
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,     -- everything paid for the call, failed attempts included
  cost_eur REAL NOT NULL DEFAULT 0,
  billable_eur REAL NOT NULL DEFAULT 0, -- what the answer cost: the base of the credits charged
  credits_reserved INTEGER NOT NULL DEFAULT 0,
  credits_charged INTEGER NOT NULL DEFAULT 0,
  billing TEXT NOT NULL,                -- 'fixed' or 'real'
  fallback_used INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ai_usage_created_idx ON ai_usage (created_at);
CREATE INDEX IF NOT EXISTS ai_usage_user_idx ON ai_usage (user_id, created_at);
