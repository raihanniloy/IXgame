//! Background enrichment: fills `games` metadata from RAWG for pending games.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::{params, Connection};
use serde::Serialize;
use tokio::sync::Notify;

use super::source::{self, Meta, MetaApi, MetaError};
use super::{rawg::RawgClient, steam::SteamClient, Source};
use crate::catalog::sync::rebuild_fts;
use crate::db::DbPool;
use crate::error::{AppError, AppResult};
use crate::settings;

const BATCH: usize = 10;
const MAX_CONSECUTIVE_ERRORS: usize = 5;

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
pub struct EnrichStatus {
    pub source: String,
    pub has_key: bool,
    pub running: bool,
    pub pending: i64,
    pub matched: i64,
    pub not_found: i64,
    pub manual: i64,
    pub error: i64,
    pub total: i64,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProgressEvent {
    pub done: usize,
    pub total: usize,
    pub current: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Event {
    Progress(ProgressEvent),
    Updated(Vec<i64>),
    Finished(EnrichStatus),
}

pub type Emit = Arc<dyn Fn(Event) + Send + Sync>;

fn now_ms() -> i64 {
    crate::download::store::now_ms()
}

// ---------------------------------------------------------------- DB

/// Pending games that still have live releases, newest uploads first.
pub fn pending(conn: &Connection) -> AppResult<Vec<(i64, String)>> {
    let mut stmt = conn.prepare(
        "SELECT g.id, g.display_title FROM games g
         JOIN releases r ON r.game_id = g.id AND r.removed = 0
         WHERE g.enrich_status = 'pending'
         GROUP BY g.id ORDER BY max(r.mtime) DESC",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn save_meta(conn: &Connection, game_id: i64, meta: Option<&Meta>, status: &str, source: &str) -> AppResult<()> {
    match meta {
        Some(m) => conn.execute(
            "UPDATE games SET rawg_id = ?2, rawg_slug = ?3, description = ?4, genres = ?5, released = ?6, rating = ?7,
                    metacritic = ?8, background_url = ?9, screenshots = ?10, enrich_status = ?11, enriched_at = ?12,
                    meta_source = ?13
             WHERE id = ?1",
            params![
                game_id,
                m.rawg_id,
                m.slug,
                m.description,
                serde_json::to_string(&m.genres).unwrap(),
                m.released,
                m.rating,
                m.metacritic,
                m.background_url,
                serde_json::to_string(&m.screenshots).unwrap(),
                status,
                now_ms(),
                source
            ],
        )?,
        None => conn.execute(
            "UPDATE games SET rawg_id = NULL, rawg_slug = NULL, description = NULL, genres = NULL, released = NULL,
                    rating = NULL, metacritic = NULL, background_url = NULL, screenshots = NULL, meta_source = NULL,
                    enrich_status = ?2, enriched_at = ?3
             WHERE id = ?1",
            params![game_id, status, now_ms()],
        )?,
    };
    Ok(())
}

fn mark_error(conn: &Connection, game_id: i64) -> AppResult<()> {
    conn.execute("UPDATE games SET enrich_status = 'error', enriched_at = ?2 WHERE id = ?1", params![game_id, now_ms()])?;
    Ok(())
}

pub fn retry(conn: &Connection, include_not_found: bool, all: bool) -> AppResult<usize> {
    let sql = if all {
        "UPDATE games SET enrich_status = 'pending' WHERE enrich_status != 'manual'"
    } else if include_not_found {
        "UPDATE games SET enrich_status = 'pending' WHERE enrich_status IN ('error','not_found')"
    } else {
        "UPDATE games SET enrich_status = 'pending' WHERE enrich_status = 'error'"
    };
    Ok(conn.execute(sql, [])?)
}

pub fn counts(conn: &Connection) -> AppResult<EnrichStatus> {
    let mut s = EnrichStatus::default();
    let mut stmt = conn.prepare(
        "SELECT g.enrich_status, count(*) FROM games g
         WHERE EXISTS (SELECT 1 FROM releases r WHERE r.game_id = g.id AND r.removed = 0)
         GROUP BY g.enrich_status",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    for row in rows {
        let (k, n) = row?;
        match k.as_str() {
            "pending" => s.pending = n,
            "matched" => s.matched = n,
            "not_found" => s.not_found = n,
            "manual" => s.manual = n,
            _ => s.error += n,
        }
        s.total += n;
    }
    Ok(s)
}

// ---------------------------------------------------------------- drain

/// Process every pending game. Stops early on a bad key or repeated failures.
pub async fn drain<A: MetaApi>(api: &A, source: &str, pace: Duration, pool: &DbPool, emit: &Emit) -> Result<(), MetaError> {
    let todo = pending(&*pool.get().map_err(|e| MetaError::Other(e.to_string()))?)
        .map_err(|e| MetaError::Other(e.to_string()))?;
    let total = todo.len();
    let mut batch = Vec::new();
    let mut consecutive_errors = 0;
    let mut result = Ok(());

    'games: for (i, (id, title)) in todo.into_iter().enumerate() {
        emit(Event::Progress(ProgressEvent { done: i, total, current: Some(title.clone()) }));
        let (mut rate_waits, mut net_retries) = (0, 0);
        let outcome = loop {
            match source::lookup(api, &title).await {
                Err(MetaError::RateLimited) if rate_waits < 3 => {
                    rate_waits += 1;
                    tokio::time::sleep(Duration::from_secs(30 * rate_waits)).await;
                }
                // Flaky network: try the same game again before counting it as failed.
                Err(MetaError::Other(_)) if net_retries < 2 && !pace.is_zero() => {
                    net_retries += 1;
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
                other => break other,
            }
        };
        let conn = pool.get().map_err(|e| MetaError::Other(e.to_string()))?;
        match outcome {
            Ok(meta) => {
                consecutive_errors = 0;
                let status = if meta.is_some() { "matched" } else { "not_found" };
                save_meta(&conn, id, meta.as_ref(), status, source).map_err(|e| MetaError::Other(e.to_string()))?;
                batch.push(id);
            }
            Err(e @ MetaError::Unauthorized) => {
                result = Err(e);
                break 'games;
            }
            Err(e) => {
                eprintln!("enrich '{title}': {e}");
                let _ = mark_error(&conn, id);
                batch.push(id);
                consecutive_errors += 1;
                if consecutive_errors >= MAX_CONSECUTIVE_ERRORS {
                    result = Err(MetaError::Other(format!("stopped after {MAX_CONSECUTIVE_ERRORS} failures in a row: {e}")));
                    break 'games;
                }
            }
        }
        if batch.len() >= BATCH {
            emit(Event::Updated(std::mem::take(&mut batch)));
        }
        tokio::time::sleep(pace).await;
    }
    if !batch.is_empty() {
        emit(Event::Updated(batch));
    }
    if let Ok(mut c) = pool.get() {
        if let Ok(tx) = c.transaction() {
            let _ = rebuild_fts(&tx).and_then(|_| Ok(tx.commit()?));
        }
    }
    emit(Event::Progress(ProgressEvent { done: total, total, current: None }));
    result
}

// ---------------------------------------------------------------- service

pub struct Enricher {
    pool: DbPool,
    default_download_dir: String,
    emit: Emit,
    wake: Notify,
    running: AtomicBool,
    last_error: Mutex<Option<String>>,
}

impl Enricher {
    pub fn new(pool: DbPool, default_download_dir: String, emit: Emit) -> Arc<Self> {
        Arc::new(Self {
            pool,
            default_download_dir,
            emit,
            wake: Notify::new(),
            running: AtomicBool::new(false),
            last_error: Mutex::new(None),
        })
    }

    pub fn wake(&self) {
        self.wake.notify_one();
    }

    /// (source name, rawg key)
    fn config(&self) -> AppResult<(String, String)> {
        let cfg = settings::get_all(&*self.pool.get()?, &self.default_download_dir)?;
        Ok((cfg[settings::METADATA_SOURCE].clone(), cfg[settings::RAWG_API_KEY].trim().to_string()))
    }

    pub fn client(&self) -> AppResult<Source> {
        let (source, key) = self.config()?;
        let err = |e: MetaError| AppError::Invalid(e.to_string());
        if source == "rawg" {
            if key.is_empty() {
                return Err(AppError::Invalid("RAWG API key not set".into()));
            }
            Ok(Source::Rawg(RawgClient::new(&key).map_err(err)?))
        } else {
            Ok(Source::Steam(SteamClient::new().map_err(err)?))
        }
    }

    pub fn status(&self) -> AppResult<EnrichStatus> {
        let mut s = counts(&*self.pool.get()?)?;
        let (source, key) = self.config()?;
        s.has_key = source != "rawg" || !key.is_empty();
        s.source = source;
        s.running = self.running.load(Ordering::Relaxed);
        s.last_error = self.last_error.lock().unwrap().clone();
        Ok(s)
    }

    pub async fn run_worker(self: Arc<Self>) {
        loop {
            self.wake.notified().await;
            let Ok(api) = self.client() else { continue };
            self.running.store(true, Ordering::Relaxed);
            let r = drain(&api, api.name(), api.pace(), &self.pool, &self.emit).await;
            *self.last_error.lock().unwrap() = r.err().map(|e| e.to_string());
            self.running.store(false, Ordering::Relaxed);
            if let Ok(s) = self.status() {
                (self.emit)(Event::Finished(s));
            }
        }
    }

    pub async fn search(&self, query: &str) -> AppResult<Vec<source::Candidate>> {
        let api = self.client()?;
        let hits = api.search(query, false).await.map_err(|e| AppError::Invalid(e.to_string()))?;
        Ok(hits.iter().map(source::Candidate::from).collect())
    }

    /// Manual match (`Some(id)`) or "no match" (`None`); never overwritten by auto runs.
    pub async fn set_match(&self, game_id: i64, source_id: Option<i64>) -> AppResult<()> {
        let api = self.client()?;
        let meta = match source_id {
            Some(id) => Some(source::fetch_by_id(&api, id).await.map_err(|e| AppError::Invalid(e.to_string()))?),
            None => None,
        };
        let mut conn = self.pool.get()?;
        save_meta(&conn, game_id, meta.as_ref(), "manual", api.name())?;
        let tx = conn.transaction()?;
        rebuild_fts(&tx)?;
        tx.commit()?;
        (self.emit)(Event::Updated(vec![game_id]));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::enrich::source::tests::{hit, Fake};
    use r2d2_sqlite::SqliteConnectionManager;

    fn pool() -> DbPool {
        let name = format!(
            "file:enrich_{}?mode=memory&cache=shared",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        );
        let mgr = SqliteConnectionManager::file(name).with_flags(
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_CREATE | rusqlite::OpenFlags::SQLITE_OPEN_URI,
        );
        let p = r2d2::Pool::builder().max_size(3).build(mgr).unwrap();
        crate::db::migrate(&mut p.get().unwrap()).unwrap();
        p.get()
            .unwrap()
            .execute_batch(
                "INSERT INTO buckets(href, source_id, name) VALUES ('/b/', 1, 'b');
                 INSERT INTO games(id, norm_title, display_title) VALUES (1,'elden ring','Elden Ring'), (2,'unknown','Unknown Thing'), (3,'gone','Gone');
                 INSERT INTO releases(href, bucket_href, folder_name, game_id, mtime, first_seen_at, last_seen_at, removed) VALUES
                   ('/b/1/','/b/','Elden Ring-DODI (PC)',1,20,0,0,0), ('/b/2/','/b/','Unknown Thing (PC)',2,10,0,0,0),
                   ('/b/3/','/b/','Gone (PC)',3,30,0,0,1);",
            )
            .unwrap();
        p
    }

    fn sink() -> (Emit, Arc<Mutex<Vec<Event>>>) {
        let ev = Arc::new(Mutex::new(Vec::new()));
        let e2 = ev.clone();
        (Arc::new(move |e| e2.lock().unwrap().push(e)), ev)
    }

    #[tokio::test]
    async fn drain_matches_and_marks_not_found() {
        let p = pool();
        let mut f = Fake::default();
        f.results.insert("elden ring".into(), vec![hit(9, "Elden Ring")]);
        let (emit, ev) = sink();
        drain(&f, "test", Duration::ZERO, &p, &emit).await.unwrap();

        let c = p.get().unwrap();
        let (st, rid, genres, shots): (String, Option<i64>, String, String) = c
            .query_row("SELECT enrich_status, rawg_id, genres, screenshots FROM games WHERE id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .unwrap();
        assert_eq!((st.as_str(), rid), ("matched", Some(9)));
        assert_eq!(genres, r#"["Action","RPG"]"#);
        assert!(shots.contains("screenshots/9/1.jpg"));
        let st2: String = c.query_row("SELECT enrich_status FROM games WHERE id = 2", [], |r| r.get(0)).unwrap();
        assert_eq!(st2, "not_found");
        let st3: String = c.query_row("SELECT enrich_status FROM games WHERE id = 3", [], |r| r.get(0)).unwrap();
        assert_eq!(st3, "pending", "games without live releases are skipped");
        let n: i64 = c.query_row("SELECT count(*) FROM games_fts WHERE games_fts MATCH 'rpg'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1, "genres searchable after drain");

        let s = counts(&c).unwrap();
        assert_eq!((s.matched, s.not_found, s.pending, s.total), (1, 1, 0, 2));
        assert!(ev.lock().unwrap().iter().any(|e| matches!(e, Event::Updated(ids) if ids.contains(&1))));

        // retry puts not_found back to pending
        assert_eq!(retry(&c, false, false).unwrap(), 0);
        assert_eq!(retry(&c, true, false).unwrap(), 1);
        let src: String = c.query_row("SELECT meta_source FROM games WHERE id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(src, "test");
        assert_eq!(retry(&c, false, true).unwrap(), 3, "all = every non-manual game (incl. ones without live releases)");
    }

    #[tokio::test]
    async fn bad_key_stops_immediately() {
        let p = pool();
        let f = Fake::default();
        f.fail.lock().unwrap().push(MetaError::Unauthorized);
        let (emit, _) = sink();
        assert!(matches!(drain(&f, "test", Duration::ZERO, &p, &emit).await, Err(MetaError::Unauthorized)));
        let s = counts(&*p.get().unwrap()).unwrap();
        assert_eq!(s.pending, 2, "nothing marked when key is bad");
    }

    #[test]
    fn manual_none_clears() {
        let p = pool();
        let c = p.get().unwrap();
        let m = Meta {
            rawg_id: 5,
            slug: "x".into(),
            description: Some("d".into()),
            genres: vec!["A".into()],
            released: None,
            rating: Some(3.0),
            metacritic: None,
            background_url: None,
            screenshots: vec![],
        };
        save_meta(&c, 1, Some(&m), "manual", "steam").unwrap();
        save_meta(&c, 1, None, "manual", "steam").unwrap();
        let (st, rid): (String, Option<i64>) =
            c.query_row("SELECT enrich_status, rawg_id FROM games WHERE id = 1", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((st.as_str(), rid), ("manual", None));
    }
}

#[cfg(test)]
mod live {
    /// `IXG_DB=<copy of app db> cargo test --lib live_steam -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn live_steam() {
        let path = std::env::var("IXG_DB").expect("IXG_DB");
        let db = crate::db::Db::open(std::path::Path::new(&path)).unwrap();
        db.conn().unwrap().execute_batch(
            "UPDATE games SET enrich_status = 'manual';
             UPDATE games SET enrich_status = 'pending' WHERE id IN (
               SELECT game_id FROM releases WHERE removed = 0 GROUP BY game_id ORDER BY max(mtime) DESC LIMIT 15);",
        ).unwrap();
        let api = crate::enrich::steam::SteamClient::new().unwrap();
        let emit: super::Emit = std::sync::Arc::new(|_| {});
        let t = std::time::Instant::now();
        let r = super::drain(&api, "steam", crate::enrich::steam::PACE, &db.pool, &emit).await;
        println!("drain: {r:?} in {:?}", t.elapsed());
        let c = db.conn().unwrap();
        let mut st = c.prepare("SELECT display_title, enrich_status, rawg_id, genres, rating, length(description), json_array_length(coalesce(screenshots,'[]'))
            FROM games WHERE id IN (SELECT game_id FROM releases WHERE removed = 0 GROUP BY game_id ORDER BY max(mtime) DESC LIMIT 15)").unwrap();
        let rows = st.query_map([], |r| Ok(format!("{:<45} {:<9} app={:?} {:?} ★{:?} desc={:?} shots={:?}",
            r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?, r.get::<_, Option<String>>(3)?,
            r.get::<_, Option<f64>>(4)?, r.get::<_, Option<i64>>(5)?, r.get::<_, Option<i64>>(6)?))).unwrap();
        for row in rows { println!("{}", row.unwrap()); }
    }
}
