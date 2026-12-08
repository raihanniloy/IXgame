-- User library / favorites / play tracking, one row per game.
CREATE TABLE user_games (
  game_id     INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  in_library  INTEGER NOT NULL DEFAULT 0,
  favorite    INTEGER NOT NULL DEFAULT 0,
  play_status TEXT CHECK (play_status IN ('playing','completed','on_hold','dropped','plan_to_play')),
  score       INTEGER CHECK (score BETWEEN 1 AND 10),
  hours       REAL,
  notes       TEXT,
  started_at  TEXT,
  finished_at TEXT,
  added_at    INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
