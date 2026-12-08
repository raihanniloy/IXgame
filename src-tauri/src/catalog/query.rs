//! Read-side catalogue queries for the Store page.

use rusqlite::{params_from_iter, types::Value, Connection};
use serde::Serialize;

use crate::catalog::naming::normalize_title;
use crate::catalog::sync::META_LAST_SYNC;
use crate::db;
use crate::error::AppResult;

#[derive(Debug, Serialize)]
pub struct GameCard {
    pub id: i64,
    pub title: String,
    pub cover_url: Option<String>,
    pub release_count: i64,
    pub max_size: i64,
    pub latest_mtime: Option<i64>,
    pub repackers: Vec<String>,
    pub rating: Option<f64>,
    pub genres: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct GamePage {
    pub total: i64,
    pub items: Vec<GameCard>,
}

#[derive(Debug, Serialize)]
pub struct CatalogStatus {
    pub last_sync_at: Option<i64>,
    pub last_sync_attempt_at: Option<i64>,
    pub last_sync_error: Option<String>,
    pub games: i64,
    pub releases: i64,
    pub syncing: bool,
}

/// FTS5 prefix query from free text: `elden rin` -> `"elden"* "rin"*`.
pub fn fts_query(input: &str) -> Option<String> {
    let toks: Vec<String> = normalize_title(input).split_whitespace().map(|t| format!("\"{t}\"*")).collect();
    (!toks.is_empty()).then(|| toks.join(" "))
}

pub fn status(conn: &Connection, syncing: bool) -> AppResult<CatalogStatus> {
    let last_sync_at = db::meta_get(conn, META_LAST_SYNC)?.and_then(|v| v.parse().ok());
    let (games, releases) = conn.query_row(
        "SELECT count(DISTINCT game_id), count(*) FROM releases WHERE removed = 0",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(CatalogStatus {
        last_sync_at,
        last_sync_attempt_at: db::meta_get(conn, crate::catalog::sync::META_LAST_ATTEMPT)?.and_then(|v| v.parse().ok()),
        last_sync_error: db::meta_get(conn, crate::catalog::sync::META_LAST_ERROR)?.filter(|e| !e.is_empty()),
        games,
        releases,
        syncing,
    })
}

const CARD_COLUMNS: &str = "g.id, g.display_title, count(r.id), max(r.total_size) AS max_size, max(r.mtime) AS latest_mtime,
                group_concat(DISTINCT r.repacker),
                (SELECT r2.cover_href FROM releases r2 WHERE r2.game_id = g.id AND r2.removed = 0 AND r2.cover_href IS NOT NULL
                 ORDER BY r2.mtime DESC LIMIT 1),
                g.rating, g.genres";

fn card_from_row(r: &rusqlite::Row<'_>, base_url: &str) -> rusqlite::Result<GameCard> {
    let repackers: Option<String> = r.get(5)?;
    let cover: Option<String> = r.get(6)?;
    Ok(GameCard {
        id: r.get(0)?,
        title: r.get(1)?,
        release_count: r.get(2)?,
        max_size: r.get::<_, Option<i64>>(3)?.unwrap_or(0),
        latest_mtime: r.get(4)?,
        repackers: repackers.map(|s| s.split(',').map(str::to_string).collect()).unwrap_or_default(),
        cover_url: cover.map(|h| format!("{}{}", base_url.trim_end_matches('/'), h)),
        rating: r.get(7)?,
        genres: json_list(r.get(8)?),
    })
}

/// Card for one game (None when it has no live releases).
pub fn game_card(conn: &Connection, base_url: &str, id: i64) -> AppResult<Option<GameCard>> {
    use rusqlite::OptionalExtension;
    let sql = format!(
        "SELECT {CARD_COLUMNS} FROM games g JOIN releases r ON r.game_id = g.id AND r.removed = 0 WHERE g.id = ?1 GROUP BY g.id"
    );
    Ok(conn.query_row(&sql, [id], |r| card_from_row(r, base_url)).optional()?)
}

pub fn list_games(
    conn: &Connection,
    base_url: &str,
    query: Option<&str>,
    sort: &str,
    limit: i64,
    offset: i64,
    genre: Option<&str>,
) -> AppResult<GamePage> {
    let mut args: Vec<Value> = Vec::new();
    let mut conds: Vec<&str> = Vec::new();
    if let Some(q) = query.and_then(fts_query) {
        args.push(Value::Text(q));
        conds.push("g.id IN (SELECT rowid FROM games_fts WHERE games_fts MATCH ?)");
    }
    if let Some(gn) = genre.filter(|g| !g.is_empty()) {
        args.push(Value::Text(gn.to_string()));
        conds.push("EXISTS (SELECT 1 FROM json_each(coalesce(g.genres, '[]')) WHERE value = ?)");
    }
    let filter = if conds.is_empty() { String::new() } else { format!("WHERE {}", conds.join(" AND ")) };
    let order = match sort {
        "newest" => "latest_mtime DESC, g.display_title COLLATE NOCASE",
        "size" => "max_size DESC, g.display_title COLLATE NOCASE",
        "rating" => "g.rating IS NULL, g.rating DESC, g.display_title COLLATE NOCASE",
        _ => "g.display_title COLLATE NOCASE",
    };

    let total: i64 = conn.query_row(
        &format!(
            "SELECT count(*) FROM games g {filter} {} EXISTS (SELECT 1 FROM releases r WHERE r.game_id = g.id AND r.removed = 0)",
            if filter.is_empty() { "WHERE" } else { "AND" }
        ),
        params_from_iter(args.iter()),
        |r| r.get(0),
    )?;

    let sql = format!(
        "SELECT {CARD_COLUMNS}
         FROM games g JOIN releases r ON r.game_id = g.id AND r.removed = 0
         {filter}
         GROUP BY g.id
         ORDER BY {order}
         LIMIT ? OFFSET ?"
    );
    args.push(Value::Integer(limit.clamp(1, 500)));
    args.push(Value::Integer(offset.max(0)));
    let mut stmt = conn.prepare(&sql)?;
    let items = stmt
        .query_map(params_from_iter(args.iter()), |r| card_from_row(r, base_url))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(GamePage { total, items })
}

#[derive(Debug, Serialize)]
pub struct FileEntry {
    pub id: i64,
    pub name: String,
    pub size: i64,
    pub kind: String,
    pub part_no: Option<i64>,
    pub url: String,
}

#[derive(Debug, Serialize)]
pub struct Release {
    pub id: i64,
    pub folder_name: String,
    pub edition: Option<String>,
    pub repacker: Option<String>,
    pub source_tag: Option<String>,
    pub total_size: i64,
    pub file_count: i64,
    pub mtime: Option<i64>,
    pub cover_url: Option<String>,
    pub folder_url: String,
    pub files: Vec<FileEntry>,
}

#[derive(Debug, Serialize)]
pub struct GameDetail {
    pub id: i64,
    pub title: String,
    pub cover_url: Option<String>,
    pub background_url: Option<String>,
    pub description: Option<String>,
    pub genres: Vec<String>,
    pub released: Option<String>,
    pub rating: Option<f64>,
    pub metacritic: Option<i64>,
    pub screenshots: Vec<String>,
    pub enrich_status: String,
    /// "steam" | "rawg" when matched.
    pub meta_source: Option<String>,
    /// Store/info page of the matched game.
    pub meta_url: Option<String>,
    pub releases: Vec<Release>,
}

fn json_list(s: Option<String>) -> Vec<String> {
    s.and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default()
}

/// Genres present among live games, sorted.
pub fn list_genres(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT j.value FROM games g, json_each(coalesce(g.genres, '[]')) j
         WHERE EXISTS (SELECT 1 FROM releases r WHERE r.game_id = g.id AND r.removed = 0)
         ORDER BY j.value COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Full game page: metadata + live releases (newest first) + their files.
pub fn get_game(conn: &Connection, base_url: &str, id: i64) -> AppResult<GameDetail> {
    use rusqlite::OptionalExtension;
    let base = base_url.trim_end_matches('/');
    let url = |h: &str| format!("{base}{h}");
    let mut game = conn
        .query_row(
            "SELECT id, display_title, background_url, description, genres, released, rating, metacritic, screenshots, enrich_status,
                    rawg_id, rawg_slug, meta_source
             FROM games WHERE id = ?1",
            [id],
            |r| {
                Ok(GameDetail {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    cover_url: None,
                    background_url: r.get(2)?,
                    description: r.get(3)?,
                    genres: json_list(r.get(4)?),
                    released: r.get(5)?,
                    rating: r.get(6)?,
                    metacritic: r.get(7)?,
                    screenshots: json_list(r.get(8)?),
                    enrich_status: r.get(9)?,
                    meta_url: match (r.get::<_, Option<String>>(12)?, r.get::<_, Option<i64>>(10)?) {
                        (Some(src), Some(id)) => {
                            crate::enrich::Source::page_url(&src, id, r.get::<_, Option<String>>(11)?.as_deref())
                        }
                        _ => None,
                    },
                    meta_source: r.get(12)?,
                    releases: Vec::new(),
                })
            },
        )
        .optional()?
        .ok_or_else(|| crate::error::AppError::Invalid("game not found".into()))?;

    let mut rel_stmt = conn.prepare(
        "SELECT id, href, folder_name, edition, repacker, source_tag, total_size, file_count, mtime, cover_href
         FROM releases WHERE game_id = ?1 AND removed = 0 ORDER BY mtime DESC, id DESC",
    )?;
    let mut file_stmt = conn.prepare(
        "SELECT id, href, name, size, kind, part_no FROM files WHERE release_id = ?1
         ORDER BY CASE kind WHEN 'part' THEN 0 WHEN 'archive' THEN 0 WHEN 'update' THEN 1 WHEN 'other' THEN 2 ELSE 3 END,
                  coalesce(part_no, 0), name COLLATE NOCASE",
    )?;
    let rows: Vec<(i64, String, Release)> = rel_stmt
        .query_map([id], |r| {
            let href: String = r.get(1)?;
            let cover: Option<String> = r.get(9)?;
            Ok((
                r.get(0)?,
                href.clone(),
                Release {
                    id: r.get(0)?,
                    folder_name: r.get(2)?,
                    edition: r.get(3)?,
                    repacker: r.get(4)?,
                    source_tag: r.get(5)?,
                    total_size: r.get(6)?,
                    file_count: r.get(7)?,
                    mtime: r.get(8)?,
                    cover_url: cover.map(|h| url(&h)),
                    folder_url: url(&href),
                    files: Vec::new(),
                },
            ))
        })?
        .collect::<Result<_, _>>()?;
    for (rid, _, mut rel) in rows {
        rel.files = file_stmt
            .query_map([rid], |r| {
                let href: String = r.get(1)?;
                Ok(FileEntry {
                    id: r.get(0)?,
                    name: r.get(2)?,
                    size: r.get(3)?,
                    kind: r.get(4)?,
                    part_no: r.get(5)?,
                    url: url(&href),
                })
            })?
            .collect::<Result<_, _>>()?;
        game.releases.push(rel);
    }
    game.cover_url = game.releases.iter().find_map(|r| r.cover_url.clone());
    Ok(game)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fts_query_building() {
        assert_eq!(fts_query("Elden rin").as_deref(), Some("\"elden\"* \"rin\"*"));
        assert_eq!(fts_query("Assassin's \"Creed\"").as_deref(), Some("\"assassins\"* \"creed\"*"));
        assert_eq!(fts_query("  -- "), None);
    }

    #[test]
    fn list_and_search() {
        let c = db::open_memory();
        c.execute_batch(
            "INSERT INTO buckets(href, source_id, name) VALUES ('/b/', 1, 'b');
             INSERT INTO games(id, norm_title, display_title) VALUES (1, 'elden ring', 'Elden Ring'), (2, 'assassins creed', 'Assassin''s Creed'), (3, 'gone', 'Gone');
             INSERT INTO releases(href, bucket_href, folder_name, game_id, repacker, mtime, total_size, cover_href, first_seen_at, last_seen_at, removed) VALUES
               ('/b/1/', '/b/', 'Elden Ring-DODI (PC)', 1, 'DODI', 10, 500, '/b/1/a.jpg', 0, 0, 0),
               ('/b/2/', '/b/', 'Elden Ring-ElAmigos (PC)', 1, 'ElAmigos', 20, 900, NULL, 0, 0, 0),
               ('/b/3/', '/b/', 'Assassin''s Creed-GOG (PC)', 2, 'GOG', 30, 100, NULL, 0, 0, 0),
               ('/b/4/', '/b/', 'Gone (PC)', 3, NULL, 40, 1, NULL, 0, 0, 1);",
        )
        .unwrap();
        let tx = c.unchecked_transaction().unwrap();
        crate::catalog::sync::rebuild_fts(&tx).unwrap();
        tx.commit().unwrap();

        let p = list_games(&c, "http://h/", None, "name", 50, 0, None).unwrap();
        assert_eq!(p.total, 2);
        assert_eq!(p.items[0].title, "Assassin's Creed");
        let er = &p.items[1];
        assert_eq!((er.release_count, er.max_size), (2, 900));
        assert_eq!(er.cover_url.as_deref(), Some("http://h/b/1/a.jpg"));

        let p = list_games(&c, "http://h", Some("assassins"), "name", 50, 0, None).unwrap();
        assert_eq!((p.total, p.items.len()), (1, 1));
        let p = list_games(&c, "http://h", Some("elamigos"), "name", 50, 0, None).unwrap();
        assert_eq!(p.items[0].id, 1, "folder names are searchable");
        let p = list_games(&c, "http://h", None, "newest", 1, 0, None).unwrap();
        assert_eq!((p.total, p.items[0].id), (2, 2));

        c.execute_batch(
            "INSERT INTO files(release_id, href, name, size, kind, part_no) VALUES
               (1, '/b/1/a.jpg', 'a.jpg', 5, 'image', NULL),
               (1, '/b/1/x.part2.rar', 'x.part2.rar', 10, 'part', 2),
               (1, '/b/1/Update.rar', 'Update.rar', 3, 'update', NULL),
               (1, '/b/1/x.part1.rar', 'x.part1.rar', 10, 'part', 1);",
        )
        .unwrap();
        let g = get_game(&c, "http://h/", 1).unwrap();
        assert_eq!(g.releases.len(), 2);
        assert_eq!(g.releases[0].folder_name, "Elden Ring-ElAmigos (PC)", "newest first");
        assert_eq!(g.cover_url.as_deref(), Some("http://h/b/1/a.jpg"));
        let names: Vec<_> = g.releases[1].files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["x.part1.rar", "x.part2.rar", "Update.rar", "a.jpg"]);
        assert_eq!(g.releases[1].folder_url, "http://h/b/1/");
        assert!(g.genres.is_empty());
        assert!(get_game(&c, "http://h", 3).unwrap().releases.is_empty(), "removed releases hidden");
        assert!(get_game(&c, "http://h", 99).is_err());

        c.execute("UPDATE games SET genres = '[\"RPG\",\"Action\"]', rating = 4.5 WHERE id = 1", []).unwrap();
        let p = list_games(&c, "http://h", None, "name", 50, 0, Some("RPG")).unwrap();
        assert_eq!((p.total, p.items[0].id), (1, 1));
        assert_eq!(p.items[0].genres, ["RPG", "Action"]);
        let p = list_games(&c, "http://h", None, "rating", 50, 0, None).unwrap();
        assert_eq!(p.items[0].rating, Some(4.5));
        assert_eq!(list_genres(&c).unwrap(), ["Action", "RPG"]);

        let s = status(&c, false).unwrap();
        assert_eq!((s.games, s.releases, s.last_sync_at), (2, 3, None));
    }
}

