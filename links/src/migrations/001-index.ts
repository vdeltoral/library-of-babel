// SQLite migration for the single index that owns the room bucket.
export const initialSchema = `
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    bytes INTEGER NOT NULL,
    used INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending', 'ready', 'deleting'))
  );
  CREATE INDEX IF NOT EXISTS recency ON rooms (state, used);
  CREATE TABLE IF NOT EXISTS budget (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0),
    sequence INTEGER NOT NULL DEFAULT 0,
    trimming INTEGER NOT NULL DEFAULT 0,
    day INTEGER NOT NULL DEFAULT 0,
    writes INTEGER NOT NULL DEFAULT 0,
    added INTEGER NOT NULL DEFAULT 0,
    reads INTEGER NOT NULL DEFAULT 0
  );
  INSERT OR IGNORE INTO budget (singleton) VALUES (1);
`;
