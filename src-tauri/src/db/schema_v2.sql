-- v2: internal key/value state (last sync time etc.), separate from user settings.
CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
