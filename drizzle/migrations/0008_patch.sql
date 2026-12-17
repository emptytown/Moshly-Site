-- Patch: match musicians and crew ("I do X, I'm looking for Y").
-- Two levels: "Might interest" (a private shortlist) and "Want it" (a match when both want it).
-- Profiles are opt-in. Contacts are only shown to the other person after a mutual like.
CREATE TABLE IF NOT EXISTS patch_profiles (
  user_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  city TEXT NOT NULL,
  does TEXT NOT NULL,             -- JSON array of role ids (1-3)
  seeks TEXT NOT NULL,            -- JSON array of role ids (1-3)
  bio TEXT DEFAULT '',
  contact_email TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  contact_instagram TEXT DEFAULT '',
  contact_link TEXT DEFAULT '',
  pass_for TEXT NOT NULL DEFAULT 'month', -- how long "Not interested" hides someone: week, month, year, forever
  show_contacts TEXT NOT NULL DEFAULT 'match', -- who sees my contacts: 'match' (both want it) or 'shortlist' (also whoever shortlists me)
  hidden INTEGER NOT NULL DEFAULT 0, -- set by an admin after a report
  consent_at TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_patch_profiles_city ON patch_profiles(city);

CREATE TABLE IF NOT EXISTS patch_swipes (
  user_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  decision TEXT NOT NULL,        -- 'want' (match when both want), 'maybe' (my private shortlist), 'pass'
  hide_until TEXT,               -- for 'pass': hidden from my feed until then (NULL = forever)
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, target_id),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(target_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_patch_swipes_target ON patch_swipes(target_id);

CREATE TABLE IF NOT EXISTS patch_blocks (
  user_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, target_id),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(target_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_patch_blocks_target ON patch_blocks(target_id);

CREATE TABLE IF NOT EXISTS patch_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  resolved_at TEXT,
  FOREIGN KEY(reporter_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(target_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_patch_reports_open ON patch_reports(resolved_at);
