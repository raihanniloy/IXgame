//! User library, favourites and play tracking (one `user_games` row per game).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::catalog::query::{self, GameCard};
use crate::download::store::now_ms;
use crate::error::{AppError, AppResult};

pub const PLAY_STATUSES: &[&str] = &["playing", "completed", "on_hold", "dropped", "plan_to_play"];

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UserGame {
    pub game_id: i64,
    pub in_library: bool,
    pub favorite: bool,
    pub play_status: Option<String>,
    pub score: Option<i64>,
    pub hours: Option<f64>,
    pub notes: Option<String>,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub added_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PlayEntryInput {
    pub game_id: i64,
    pub play_status: String,
    pub score: Option<i64>,
    pub hours: Option<f64>,
    pub notes: Option<String>,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct UserGameItem {
    pub game: GameCard,
    pub entry: UserGame,
    pub downloaded: bool,
}

const COLS: &str = "game_id, in_library, favorite, play_status, score, hours, notes, started_at, finished_at, added_at, updated_at";

fn from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<UserGame> {
    Ok(UserGame {
        game_id: r.get(0)?,
        in_library: r.get::<_, i64>(1)? != 0,
        favorite: r.get::<_, i64>(2)? != 0,
        play_status: r.get(3)?,
        score: r.get(4)?,
        hours: r.get(5)?,
        notes: r.get(6)?,
        started_at: r.get(7)?,
        finished_at: r.get(8)?,
        added_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}

pub fn get(conn: &Connection, game_id: i64) -> AppResult<Option<UserGame>> {
    Ok(conn
        .query_row(&format!("SELECT {COLS} FROM user_games WHERE game_id = ?1"), [game_id], from_row)
        .optional()?)
}

fn ensure_game(conn: &Connection, game_id: i64) -> AppResult<()> {
    let exists: bool = conn.query_row("SELECT EXISTS (SELECT 1 FROM games WHERE id = ?1)", [game_id], |r| r.get(0))?;
    if exists {
        Ok(())
    } else {
        Err(AppError::Invalid(format!("game {game_id} not found")))
    }
}

fn is_empty(g: &UserGame) -> bool {
    !g.in_library && !g.favorite && g.play_status.is_none()
}

/// Load (or default), apply `f`, upsert; deletes the row when nothing is set any more.
fn mutate(conn: &Connection, game_id: i64, f: impl FnOnce(&mut UserGame)) -> AppResult<UserGame> {
    ensure_game(conn, game_id)?;
    let now = now_ms();
    let mut g = get(conn, game_id)?.unwrap_or(UserGame {
        game_id,
        in_library: false,
        favorite: false,
        play_status: None,
        score: None,
        hours: None,
        notes: None,
        started_at: None,
        finished_at: None,
        added_at: now,
        updated_at: now,
    });
    f(&mut g);
    g.updated_at = now;
    if is_empty(&g) {
        conn.execute("DELETE FROM user_games WHERE game_id = ?1", [game_id])?;
        return Ok(g);
    }
    conn.execute(
        "INSERT INTO user_games (game_id, in_library, favorite, play_status, score, hours, notes, started_at, finished_at, added_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(game_id) DO UPDATE SET
            in_library = excluded.in_library, favorite = excluded.favorite, play_status = excluded.play_status,
            score = excluded.score, hours = excluded.hours, notes = excluded.notes,
            started_at = excluded.started_at, finished_at = excluded.finished_at, updated_at = excluded.updated_at",
        params![
            g.game_id,
            g.in_library,
            g.favorite,
            g.play_status,
            g.score,
            g.hours,
            g.notes,
            g.started_at,
            g.finished_at,
            g.added_at,
            g.updated_at
        ],
    )?;
    Ok(g)
}

pub fn set_library(conn: &Connection, game_id: i64, value: bool) -> AppResult<UserGame> {
    mutate(conn, game_id, |g| {
        g.in_library = value;
        if !value {
            g.favorite = false;
        }
    })
}

pub fn set_favorite(conn: &Connection, game_id: i64, value: bool) -> AppResult<UserGame> {
    mutate(conn, game_id, |g| {
        g.favorite = value;
        if value {
            g.in_library = true;
        }
    })
}

fn clean(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

pub fn set_play_entry(conn: &Connection, e: &PlayEntryInput) -> AppResult<UserGame> {
    if !PLAY_STATUSES.contains(&e.play_status.as_str()) {
        return Err(AppError::Invalid(format!("invalid play status '{}'", e.play_status)));
    }
    if let Some(s) = e.score {
        if !(1..=10).contains(&s) {
            return Err(AppError::Invalid("score must be between 1 and 10".into()));
        }
    }
    if let Some(h) = e.hours {
        if !h.is_finite() || h < 0.0 {
            return Err(AppError::Invalid("hours must be a non-negative number".into()));
        }
    }
    mutate(conn, e.game_id, |g| {
        g.play_status = Some(e.play_status.clone());
        g.score = e.score;
        g.hours = e.hours;
        g.notes = clean(e.notes.clone());
        g.started_at = clean(e.started_at.clone());
        g.finished_at = clean(e.finished_at.clone());
    })
}

pub fn remove_play_entry(conn: &Connection, game_id: i64) -> AppResult<()> {
    mutate(conn, game_id, |g| {
        g.play_status = None;
        g.score = None;
        g.hours = None;
        g.notes = None;
        g.started_at = None;
        g.finished_at = None;
    })?;
    Ok(())
}

/// `filter`: "library" | "favorites" | "played". Games without live releases are skipped.
pub fn list(conn: &Connection, base_url: &str, filter: &str) -> AppResult<Vec<UserGameItem>> {
    let cond = match filter {
        "library" => "in_library = 1",
        "favorites" => "favorite = 1",
        "played" => "play_status IS NOT NULL",
        _ => return Err(AppError::Invalid(format!("unknown filter '{filter}'"))),
    };
    let entries = {
        let mut stmt = conn.prepare(&format!("SELECT {COLS} FROM user_games WHERE {cond} ORDER BY updated_at DESC, game_id"))?;
        let rows = stmt.query_map([], from_row)?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let mut out = Vec::with_capacity(entries.len());
    for entry in entries {
        let Some(game) = query::game_card(conn, base_url, entry.game_id)? else { continue };
        let downloaded: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM downloads d JOIN releases r ON r.id = d.release_id
                            WHERE r.game_id = ?1 AND d.status = 'completed')",
            [entry.game_id],
            |r| r.get(0),
        )?;
        out.push(UserGameItem { game, entry, downloaded });
    }
    Ok(out)
}

/// Add the game of a just-completed download to the library (no-op when unmatched).
/// Does not touch favorite / play data and keeps `updated_at` semantics of a normal edit.
pub fn auto_add_for_download(conn: &Connection, download_id: i64) -> AppResult<()> {
    let game_id: Option<i64> = conn
        .query_row(
            "SELECT r.game_id FROM downloads d JOIN releases r ON r.id = d.release_id WHERE d.id = ?1",
            [download_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    if let Some(id) = game_id {
        if !get(conn, id)?.is_some_and(|g| g.in_library) {
            mutate(conn, id, |g| g.in_library = true)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    fn seed(c: &Connection) -> (i64, i64) {
        c.execute("INSERT INTO buckets(href, source_id, name) VALUES ('/b/', 1, 'b')", []).unwrap();
        c.execute("INSERT INTO games(id, norm_title, display_title) VALUES (1, 'a', 'Alpha'), (2, 'b', 'Beta')", []).unwrap();
        c.execute(
            "INSERT INTO releases(id, href, bucket_href, folder_name, game_id, first_seen_at, last_seen_at)
             VALUES (1, '/b/a/', '/b/', 'Alpha', 1, 0, 0), (2, '/b/b/', '/b/', 'Beta', 2, 0, 0)",
            [],
        )
        .unwrap();
        (1, 2)
    }

    fn input(id: i64, status: &str, score: Option<i64>) -> PlayEntryInput {
        PlayEntryInput {
            game_id: id,
            play_status: status.into(),
            score,
            hours: Some(12.5),
            notes: Some("good".into()),
            started_at: Some("2026-01-01".into()),
            finished_at: None,
        }
    }

    #[test]
    fn library_and_favorite_rules() {
        let c = open_memory();
        let (a, _) = seed(&c);
        assert!(get(&c, a).unwrap().is_none());
        assert!(set_library(&c, a, true).unwrap().in_library);
        let g = set_favorite(&c, a, true).unwrap();
        assert!(g.favorite && g.in_library);
        let g = set_library(&c, a, false).unwrap();
        assert!(!g.favorite && !g.in_library);
        assert!(get(&c, a).unwrap().is_none(), "empty row deleted");
        let g = set_favorite(&c, a, true).unwrap();
        assert!(g.in_library && g.favorite);
        assert!(set_library(&c, 99, true).is_err());
    }

    #[test]
    fn play_entry_validation_and_upsert() {
        let c = open_memory();
        let (a, _) = seed(&c);
        assert!(set_play_entry(&c, &input(a, "nope", None)).is_err());
        assert!(set_play_entry(&c, &input(a, "playing", Some(11))).is_err());
        assert!(set_play_entry(&c, &input(a, "playing", Some(0))).is_err());
        assert!(set_play_entry(&c, &input(99, "playing", None)).is_err());
        let g = set_play_entry(&c, &input(a, "playing", Some(8))).unwrap();
        assert_eq!(g.play_status.as_deref(), Some("playing"));
        assert!(!g.in_library);
        let g2 = set_play_entry(&c, &input(a, "completed", Some(9))).unwrap();
        assert_eq!(g2.score, Some(9));
        assert_eq!(g2.added_at, g.added_at);
        assert_eq!(get(&c, a).unwrap().unwrap().play_status.as_deref(), Some("completed"));
    }

    #[test]
    fn remove_entry_keeps_library_flags() {
        let c = open_memory();
        let (a, b) = seed(&c);
        set_library(&c, a, true).unwrap();
        set_play_entry(&c, &input(a, "playing", Some(5))).unwrap();
        set_play_entry(&c, &input(b, "dropped", None)).unwrap();
        remove_play_entry(&c, a).unwrap();
        let g = get(&c, a).unwrap().unwrap();
        assert!(g.in_library && g.play_status.is_none() && g.score.is_none() && g.hours.is_none());
        remove_play_entry(&c, b).unwrap();
        assert!(get(&c, b).unwrap().is_none());
    }

    #[test]
    fn list_filters_and_downloaded() {
        let c = open_memory();
        let (a, b) = seed(&c);
        set_library(&c, a, true).unwrap();
        set_play_entry(&c, &input(b, "plan_to_play", None)).unwrap();
        set_favorite(&c, b, true).unwrap();
        c.execute(
            "INSERT INTO downloads(id, release_id, dest_dir, status, created_at) VALUES (1, 1, '/d', 'completed', 0)",
            [],
        )
        .unwrap();
        let lib = list(&c, "http://x", "library").unwrap();
        assert_eq!(lib.len(), 2);
        let by = |id| lib.iter().find(|i| i.game.id == id).unwrap();
        assert!(by(a).downloaded && !by(b).downloaded);
        assert_eq!(list(&c, "http://x", "favorites").unwrap().len(), 1);
        let played = list(&c, "http://x", "played").unwrap();
        assert_eq!(played.len(), 1);
        assert_eq!(played[0].game.id, b);
        assert!(list(&c, "http://x", "bogus").is_err());
    }

    #[test]
    fn auto_add_on_download() {
        let c = open_memory();
        let (a, _) = seed(&c);
        c.execute("INSERT INTO downloads(id, release_id, dest_dir, status, created_at) VALUES (1, 1, '/d', 'completed', 0)", [])
            .unwrap();
        auto_add_for_download(&c, 1).unwrap();
        assert!(get(&c, a).unwrap().unwrap().in_library);
        auto_add_for_download(&c, 42).unwrap();
    }
}
