-- IXgame schema v1

CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE sources (
    id        INTEGER PRIMARY KEY,
    base_url  TEXT NOT NULL,
    root_href TEXT NOT NULL,
    kind      TEXT NOT NULL,              -- 'pc' | 'console' | 'android' | 'software'
    enabled   INTEGER NOT NULL DEFAULT 1,
    UNIQUE (base_url, root_href)
);

CREATE TABLE buckets (
    href           TEXT PRIMARY KEY,
    source_id      INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    name           TEXT NOT NULL,
    mtime          INTEGER,               -- ms epoch from h5ai
    last_synced_at INTEGER
);

CREATE TABLE games (
    id             INTEGER PRIMARY KEY,
    norm_title     TEXT NOT NULL UNIQUE,
    display_title  TEXT NOT NULL,
    rawg_id        INTEGER,
    rawg_slug      TEXT,
    description    TEXT,
    genres         TEXT,                  -- JSON array
    released       TEXT,
    rating         REAL,
    metacritic     INTEGER,
    background_url TEXT,
    screenshots    TEXT,                  -- JSON array
    enrich_status  TEXT NOT NULL DEFAULT 'pending'
                   CHECK (enrich_status IN ('pending','matched','not_found','manual','error')),
    enriched_at    INTEGER
);

CREATE TABLE releases (
    id            INTEGER PRIMARY KEY,
    href          TEXT NOT NULL UNIQUE,
    bucket_href   TEXT NOT NULL REFERENCES buckets(href) ON DELETE CASCADE,
    folder_name   TEXT NOT NULL,
    game_id       INTEGER REFERENCES games(id) ON DELETE SET NULL,
    edition       TEXT,
    repacker      TEXT,
    source_tag    TEXT,
    platform      TEXT,
    mtime         INTEGER,
    total_size    INTEGER NOT NULL DEFAULT 0,
    file_count    INTEGER NOT NULL DEFAULT 0,
    cover_href    TEXT,
    first_seen_at INTEGER NOT NULL,
    last_seen_at  INTEGER NOT NULL,
    removed       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_releases_game   ON releases(game_id);
CREATE INDEX idx_releases_bucket ON releases(bucket_href);

CREATE TABLE files (
    id         INTEGER PRIMARY KEY,
    release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
    href       TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    size       INTEGER NOT NULL DEFAULT 0,
    mtime      INTEGER,
    kind       TEXT NOT NULL DEFAULT 'other'
               CHECK (kind IN ('part','archive','update','image','other')),
    part_no    INTEGER
);
CREATE INDEX idx_files_release ON files(release_id);

-- Search index (rebuilt/maintained by catalog sync).
CREATE VIRTUAL TABLE games_fts USING fts5(
    display_title, folder_names, genres,
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE downloads (
    id          INTEGER PRIMARY KEY,
    release_id  INTEGER NOT NULL REFERENCES releases(id),
    dest_dir    TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','active','paused','completed','failed','cancelled')),
    bytes_total INTEGER NOT NULL DEFAULT 0,
    bytes_done  INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    finished_at INTEGER,
    error       TEXT
);

CREATE TABLE download_files (
    download_id INTEGER NOT NULL REFERENCES downloads(id) ON DELETE CASCADE,
    file_id     INTEGER NOT NULL REFERENCES files(id),
    bytes_done  INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','active','paused','completed','failed','skipped')),
    etag        TEXT,
    PRIMARY KEY (download_id, file_id)
);

INSERT INTO sources (base_url, root_href, kind)
VALUES ('http://172.16.50.8', '/DHAKA-FLIX-8/PC%20Games/', 'pc');
