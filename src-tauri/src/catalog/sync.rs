//! Catalogue sync: server tree -> SQLite.
//!
//! The whole PC section is ~5 bucket folders; one `what:2` JSON request per bucket
//! returns every release folder and its files, so a full fetch takes a few seconds.
//! We always fetch every bucket (a bucket's mtime does not change when files inside
//! an existing release change) and diff at release level, so unchanged rows are untouched.

use std::collections::{HashMap, HashSet};
use std::time::Instant;

use futures_util::{stream, StreamExt};
use rusqlite::{params, OptionalExtension, Transaction};
use serde::Serialize;

use crate::catalog::naming::parse_folder_name;
use crate::db::{self, DbPool};
use crate::error::{AppError, AppResult};
use crate::h5ai::{self, Client, Item};

pub const META_LAST_SYNC: &str = "last_sync_at";
pub const META_LAST_ATTEMPT: &str = "last_sync_attempt_at";
pub const META_LAST_ERROR: &str = "last_sync_error";

#[derive(Debug, Clone, Serialize, Default)]
pub struct SyncReport {
    pub buckets: usize,
    pub releases_seen: usize,
    pub releases_added: usize,
    pub releases_updated: usize,
    pub releases_removed: usize,
    pub games_total: i64,
    pub duration_ms: u128,
    pub used_fallback: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub stage: String,
    pub done: usize,
    pub total: usize,
}

/// A release folder and its direct files.
pub struct ReleaseData {
    pub folder: Item,
    pub files: Vec<Item>,
}

pub struct BucketData {
    pub bucket: Item,
    pub releases: Vec<ReleaseData>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Part,
    Archive,
    Update,
    Image,
    Other,
}

impl FileKind {
    pub fn as_str(self) -> &'static str {
        match self {
            FileKind::Part => "part",
            FileKind::Archive => "archive",
            FileKind::Update => "update",
            FileKind::Image => "image",
            FileKind::Other => "other",
        }
    }
}

/// Classify a file name; returns kind and multi-part number if any.
pub fn classify_file(name: &str) -> (FileKind, Option<i64>) {
    let lower = name.to_lowercase();
    let ext = lower.rsplit('.').next().unwrap_or("");
    if matches!(ext, "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp") {
        return (FileKind::Image, None);
    }
    if lower.starts_with("update") || lower.contains(" update ") || lower.starts_with("patch") {
        return (FileKind::Update, None);
    }
    // name.part01.rar / name.7z.001 / name.r00
    let part_no = lower
        .strip_suffix(".rar")
        .and_then(|s| s.rsplit_once(".part"))
        .and_then(|(_, n)| n.parse::<i64>().ok())
        .or_else(|| {
            let (stem, n) = lower.rsplit_once('.')?;
            (n.len() == 3 && (stem.ends_with(".7z") || stem.ends_with(".zip"))).then(|| n.parse().ok()).flatten()
        })
        .or_else(|| ext.strip_prefix('r').filter(|n| n.len() == 2).and_then(|n| n.parse::<i64>().ok()).map(|n| n + 2));
    if let Some(n) = part_no {
        return (FileKind::Part, Some(n));
    }
    if matches!(ext, "rar" | "7z" | "zip" | "iso" | "bin" | "exe" | "tar" | "gz") {
        return (FileKind::Archive, None);
    }
    (FileKind::Other, None)
}

fn pick_cover(files: &[Item]) -> Option<String> {
    let images: Vec<&Item> = files.iter().filter(|f| classify_file(&f.name()).0 == FileKind::Image).collect();
    images
        .iter()
        .find(|f| f.name().to_lowercase().starts_with("a_vl_"))
        .or_else(|| images.first())
        .map(|f| f.href.clone())
}

// ---------------------------------------------------------------- fetching

/// Fetch the tree under `root` (buckets -> releases -> files).
pub async fn fetch_tree(
    client: &Client,
    root: &str,
    progress: &(dyn Fn(Progress) + Send + Sync),
) -> AppResult<(Vec<BucketData>, bool)> {
    progress(Progress { stage: "Listing catalogue".into(), done: 0, total: 1 });
    match fetch_json(client, root, progress).await {
        Ok(data) => Ok((data, false)),
        Err(e) => {
            eprintln!("h5ai JSON API failed ({e}); using HTML fallback");
            Ok((fetch_html(client, root, progress).await?, true))
        }
    }
}

async fn fetch_json(
    client: &Client,
    root: &str,
    progress: &(dyn Fn(Progress) + Send + Sync),
) -> AppResult<Vec<BucketData>> {
    let top = client.get_tree(root, 1).await?;
    let buckets: Vec<Item> = h5ai::children(&top, root).filter(|i| i.is_dir()).cloned().collect();
    if buckets.is_empty() {
        return Err(AppError::Invalid(format!("no folders found under {root}")));
    }
    let total = buckets.len();
    let mut out = Vec::with_capacity(total);
    for (i, bucket) in buckets.into_iter().enumerate() {
        progress(Progress { stage: format!("Fetching {}", bucket.name()), done: i, total });
        let items = client.get_tree(&bucket.href, 2).await?;
        let releases = h5ai::children(&items, &bucket.href)
            .filter(|i| i.is_dir())
            .map(|folder| ReleaseData {
                files: h5ai::children(&items, &folder.href).filter(|f| !f.is_dir()).cloned().collect(),
                folder: folder.clone(),
            })
            .collect();
        out.push(BucketData { bucket, releases });
    }
    Ok(out)
}

async fn fetch_html(
    client: &Client,
    root: &str,
    progress: &(dyn Fn(Progress) + Send + Sync),
) -> AppResult<Vec<BucketData>> {
    let buckets: Vec<Item> = client.list_html(root).await?.into_iter().filter(|i| i.is_dir()).collect();
    let total = buckets.len();
    let mut out = Vec::with_capacity(total);
    for (i, bucket) in buckets.into_iter().enumerate() {
        progress(Progress { stage: format!("Fetching {} (slow mode)", bucket.name()), done: i, total });
        let folders: Vec<Item> = client.list_html(&bucket.href).await?.into_iter().filter(|i| i.is_dir()).collect();
        let releases = stream::iter(folders)
            .map(|folder| async move {
                let files = client.list_html(&folder.href).await?.into_iter().filter(|f| !f.is_dir()).collect();
                Ok::<_, AppError>(ReleaseData { folder, files })
            })
            .buffer_unordered(8)
            .collect::<Vec<_>>()
            .await
            .into_iter()
            .collect::<AppResult<Vec<_>>>()?;
        out.push(BucketData { bucket, releases });
    }
    Ok(out)
}

// ---------------------------------------------------------------- applying

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn ensure_source(tx: &Transaction, base_url: &str, root: &str) -> AppResult<i64> {
    tx.execute(
        "INSERT INTO sources(base_url, root_href, kind) VALUES (?1, ?2, 'pc') ON CONFLICT(base_url, root_href) DO NOTHING",
        params![base_url, root],
    )?;
    Ok(tx.query_row("SELECT id FROM sources WHERE base_url = ?1 AND root_href = ?2", params![base_url, root], |r| r.get(0))?)
}

fn upsert_game(tx: &Transaction, norm: &str, display: &str) -> AppResult<i64> {
    tx.execute(
        "INSERT INTO games(norm_title, display_title) VALUES (?1, ?2) ON CONFLICT(norm_title) DO NOTHING",
        params![norm, display],
    )?;
    Ok(tx.query_row("SELECT id FROM games WHERE norm_title = ?1", [norm], |r| r.get(0))?)
}

/// Upsert one release + its files. Returns (is_new, changed).
fn apply_release(tx: &Transaction, bucket_href: &str, rel: &ReleaseData, now: i64) -> AppResult<(bool, bool)> {
    let folder_name = rel.folder.name();
    let parsed = parse_folder_name(&folder_name);
    let game_id = upsert_game(tx, &parsed.norm_title, &parsed.display_title)?;
    let payload: Vec<&Item> = rel.files.iter().filter(|f| classify_file(&f.name()).0 != FileKind::Image).collect();
    let total_size: i64 = payload.iter().filter_map(|f| f.size).sum();
    let cover = pick_cover(&rel.files);

    let existing: Option<(i64, Option<i64>, i64, i64, i64)> = tx
        .query_row(
            "SELECT id, mtime, total_size, file_count, removed FROM releases WHERE href = ?1",
            [&rel.folder.href],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;

    let (release_id, is_new, changed) = match existing {
        None => {
            tx.execute(
                "INSERT INTO releases(href, bucket_href, folder_name, game_id, edition, repacker, source_tag, platform,
                                      mtime, total_size, file_count, cover_href, first_seen_at, last_seen_at, removed)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, 0)",
                params![
                    rel.folder.href, bucket_href, folder_name, game_id, parsed.edition, parsed.repacker,
                    parsed.source_tag, parsed.platform, rel.folder.time, total_size, payload.len() as i64, cover, now
                ],
            )?;
            (tx.last_insert_rowid(), true, true)
        }
        Some((id, mtime, size, count, removed)) => {
            let changed = mtime != rel.folder.time || size != total_size || count != payload.len() as i64 || removed != 0;
            tx.execute(
                "UPDATE releases SET bucket_href = ?2, folder_name = ?3, game_id = ?4, edition = ?5, repacker = ?6,
                        source_tag = ?7, platform = ?8, mtime = ?9, total_size = ?10, file_count = ?11,
                        cover_href = ?12, last_seen_at = ?13, removed = 0
                 WHERE id = ?1",
                params![
                    id, bucket_href, folder_name, game_id, parsed.edition, parsed.repacker, parsed.source_tag,
                    parsed.platform, rel.folder.time, total_size, payload.len() as i64, cover, now
                ],
            )?;
            (id, false, changed)
        }
    };

    if changed {
        sync_files(tx, release_id, &rel.files)?;
    }
    Ok((is_new, changed))
}

fn sync_files(tx: &Transaction, release_id: i64, files: &[Item]) -> AppResult<()> {
    let mut seen = HashSet::new();
    {
        let mut up = tx.prepare_cached(
            "INSERT INTO files(release_id, href, name, size, mtime, kind, part_no) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(href) DO UPDATE SET release_id = excluded.release_id, name = excluded.name, size = excluded.size,
                 mtime = excluded.mtime, kind = excluded.kind, part_no = excluded.part_no",
        )?;
        for f in files {
            let name = f.name();
            let (kind, part_no) = classify_file(&name);
            up.execute(params![release_id, f.href, name, f.size.unwrap_or(0), f.time, kind.as_str(), part_no])?;
            seen.insert(f.href.clone());
        }
    }
    // Drop files that vanished, unless a download still references them.
    let mut stmt = tx.prepare_cached("SELECT id, href FROM files WHERE release_id = ?1")?;
    let stale: Vec<i64> = stmt
        .query_map([release_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
        .filter_map(Result::ok)
        .filter(|(_, href)| !seen.contains(href))
        .map(|(id, _)| id)
        .collect();
    for id in stale {
        tx.execute("DELETE FROM files WHERE id = ?1 AND id NOT IN (SELECT file_id FROM download_files)", [id])?;
    }
    Ok(())
}

/// Write fetched data to the DB. One transaction per bucket.
pub fn apply(pool: &DbPool, base_url: &str, root: &str, data: &[BucketData], report: &mut SyncReport) -> AppResult<()> {
    let mut conn = pool.get()?;
    let now = now_ms();
    let mut live_buckets = Vec::new();
    let source_id = {
        let tx = conn.transaction()?;
        let id = ensure_source(&tx, base_url, root)?;
        tx.commit()?;
        id
    };

    for b in data {
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO buckets(href, source_id, name, mtime, last_synced_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(href) DO UPDATE SET name = excluded.name, mtime = excluded.mtime, last_synced_at = excluded.last_synced_at",
            params![b.bucket.href, source_id, b.bucket.name(), b.bucket.time, now],
        )?;
        let mut seen = HashSet::new();
        for rel in &b.releases {
            let (is_new, changed) = apply_release(&tx, &b.bucket.href, rel, now)?;
            report.releases_seen += 1;
            if is_new {
                report.releases_added += 1;
            } else if changed {
                report.releases_updated += 1;
            }
            seen.insert(rel.folder.href.clone());
        }
        // Releases gone from this bucket.
        let existing: HashMap<String, i64> = {
            let mut stmt = tx.prepare("SELECT href, id FROM releases WHERE bucket_href = ?1 AND removed = 0")?;
            let rows = stmt.query_map([&b.bucket.href], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<Result<_, _>>()?
        };
        for (href, id) in existing {
            if !seen.contains(&href) {
                tx.execute("UPDATE releases SET removed = 1 WHERE id = ?1", [id])?;
                report.releases_removed += 1;
            }
        }
        tx.commit()?;
        live_buckets.push(b.bucket.href.clone());
    }

    // Buckets that disappeared from this source.
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare("SELECT href FROM buckets WHERE source_id = ?1")?;
        let all: Vec<String> = stmt.query_map([source_id], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for href in all.into_iter().filter(|h| !live_buckets.contains(h)) {
            report.releases_removed +=
                tx.execute("UPDATE releases SET removed = 1 WHERE bucket_href = ?1 AND removed = 0", [&href])?;
            tx.execute("DELETE FROM buckets WHERE href = ?1 AND NOT EXISTS (SELECT 1 FROM releases WHERE bucket_href = ?1)", [&href])?;
        }
    }
    rebuild_fts(&tx)?;
    db::meta_set(&tx, META_LAST_SYNC, &now.to_string())?;
    report.games_total = tx.query_row(
        "SELECT count(DISTINCT game_id) FROM releases WHERE removed = 0 AND game_id IS NOT NULL",
        [],
        |r| r.get(0),
    )?;
    tx.commit()?;
    report.buckets = data.len();
    Ok(())
}

pub fn rebuild_fts(tx: &Transaction) -> AppResult<()> {
    tx.execute_batch(
        "DELETE FROM games_fts;
         INSERT INTO games_fts(rowid, display_title, folder_names, genres)
         SELECT g.id, g.display_title || ' ' || g.norm_title, group_concat(r.folder_name, ' '), coalesce(g.genres, '')
         FROM games g JOIN releases r ON r.game_id = g.id AND r.removed = 0
         GROUP BY g.id;",
    )?;
    Ok(())
}

/// Full sync: fetch from server, then write to DB on a blocking thread.
pub async fn run(
    pool: DbPool,
    base_url: String,
    root: String,
    progress: &(dyn Fn(Progress) + Send + Sync),
) -> AppResult<SyncReport> {
    let started = Instant::now();
    let client = Client::new(&base_url)?;
    let (data, used_fallback) = fetch_tree(&client, &root, progress).await?;
    let total = data.len();
    progress(Progress { stage: "Saving catalogue".into(), done: total, total });
    let mut report = SyncReport { used_fallback, ..Default::default() };
    let report = tauri::async_runtime::spawn_blocking(move || {
        apply(&pool, &base_url, &root, &data, &mut report).map(|_| report)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("sync task failed: {e}")))??;
    Ok(SyncReport { duration_ms: started.elapsed().as_millis(), ..report })
}

#[cfg(test)]
mod tests {
    use super::*;
    use r2d2_sqlite::SqliteConnectionManager;

    fn item(href: &str, size: Option<i64>, time: i64) -> Item {
        Item { href: href.into(), size, time: Some(time) }
    }

    fn pool() -> DbPool {
        // Shared in-memory DB across pooled connections.
        let name = format!("file:sync_test_{}?mode=memory&cache=shared", rand_id());
        let mgr = SqliteConnectionManager::file(name).with_flags(
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_CREATE | rusqlite::OpenFlags::SQLITE_OPEN_URI,
        );
        let pool = r2d2::Pool::builder().max_size(2).build(mgr).unwrap();
        db::migrate(&mut pool.get().unwrap()).unwrap();
        pool
    }

    fn rand_id() -> u128 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    }

    fn bucket(files_b: bool) -> Vec<BucketData> {
        let mut rel_b_files = vec![item("/r/A/Game B-DODI (PC)/b.part1.rar", Some(100), 1)];
        if files_b {
            rel_b_files.push(item("/r/A/Game B-DODI (PC)/b.part2.rar", Some(50), 1));
        }
        vec![BucketData {
            bucket: item("/r/A/", None, 1),
            releases: vec![
                ReleaseData {
                    folder: item("/r/A/Elden%20Ring-ElAmigos%20%28PC%29/", None, 1),
                    files: vec![
                        item("/r/A/Elden%20Ring-ElAmigos%20%28PC%29/a_VL_.jpg", Some(5), 1),
                        item("/r/A/Elden%20Ring-ElAmigos%20%28PC%29/x.part01.rar", Some(1000), 1),
                    ],
                },
                ReleaseData {
                    folder: item("/r/A/Elden%20Ring-Deluxe%20Edition-DODI%20%28PC%29/", None, 1),
                    files: vec![item("/r/A/Elden%20Ring-Deluxe%20Edition-DODI%20%28PC%29/y.rar", Some(7), 1)],
                },
                ReleaseData { folder: item("/r/A/Game B-DODI (PC)/", None, if files_b { 2 } else { 1 }), files: rel_b_files },
            ],
        }]
    }

    #[test]
    fn classify() {
        assert_eq!(classify_file("Elden.Ring.part01.rar"), (FileKind::Part, Some(1)));
        assert_eq!(classify_file("x.7z.003"), (FileKind::Part, Some(3)));
        assert_eq!(classify_file("Update v1.12.3-ElAmigos.rar"), (FileKind::Update, None));
        assert_eq!(classify_file("a_VL_.jpg"), (FileKind::Image, None));
        assert_eq!(classify_file("Fall Guys.rar"), (FileKind::Archive, None));
        assert_eq!(classify_file("setup.txt"), (FileKind::Other, None));
    }

    #[test]
    fn apply_insert_update_remove() {
        let pool = pool();
        let mut r = SyncReport::default();
        apply(&pool, "http://h", "/r/", &bucket(false), &mut r).unwrap();
        assert_eq!((r.releases_added, r.releases_updated, r.releases_removed), (3, 0, 0));
        assert_eq!(r.games_total, 2, "two Elden Ring releases group into one game");

        let c = pool.get().unwrap();
        let (size, count, cover): (i64, i64, Option<String>) = c
            .query_row("SELECT total_size, file_count, cover_href FROM releases WHERE folder_name = 'Elden Ring-ElAmigos (PC)'", [], |x| {
                Ok((x.get(0)?, x.get(1)?, x.get(2)?))
            })
            .unwrap();
        assert_eq!((size, count), (1000, 1));
        assert!(cover.unwrap().ends_with("a_VL_.jpg"));
        let hits: i64 = c.query_row("SELECT count(*) FROM games_fts WHERE games_fts MATCH 'elden*'", [], |x| x.get(0)).unwrap();
        assert_eq!(hits, 1);
        drop(c);

        // Re-run unchanged: nothing added/updated.
        let mut r = SyncReport::default();
        apply(&pool, "http://h", "/r/", &bucket(false), &mut r).unwrap();
        assert_eq!((r.releases_added, r.releases_updated, r.releases_removed), (0, 0, 0));

        // Game B gains a file.
        let mut r = SyncReport::default();
        apply(&pool, "http://h", "/r/", &bucket(true), &mut r).unwrap();
        assert_eq!((r.releases_added, r.releases_updated), (0, 1));
        let n: i64 = pool.get().unwrap().query_row("SELECT count(*) FROM files f JOIN releases r ON r.id=f.release_id WHERE r.folder_name='Game B-DODI (PC)'", [], |x| x.get(0)).unwrap();
        assert_eq!(n, 2);

        // A release disappears.
        let mut data = bucket(true);
        data[0].releases.pop();
        let mut r = SyncReport::default();
        apply(&pool, "http://h", "/r/", &data, &mut r).unwrap();
        assert_eq!(r.releases_removed, 1);
        assert_eq!(r.games_total, 1);
    }
}

#[cfg(test)]
mod live {
    /// Hits the real server: `cargo test --lib live_sync -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_sync() {
        let path = std::env::temp_dir().join(format!("ixgame-live-{}.db", std::process::id()));
        let db = crate::db::Db::open(&path).unwrap();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let progress = |p: super::Progress| println!("progress: {} {}/{}", p.stage, p.done, p.total);
        for round in 0..2 {
            let r = rt
                .block_on(super::run(db.pool.clone(), "http://172.16.50.8".into(), "/DHAKA-FLIX-8/PC%20Games/".into(), &progress))
                .unwrap();
            println!("round {round}: {r:?}");
            assert!(r.releases_seen > 1000);
            if round == 1 {
                assert_eq!(r.releases_added + r.releases_updated, 0);
            }
        }
        let c = db.conn().unwrap();
        let p = crate::catalog::query::list_games(&c, "http://172.16.50.8", Some("elden ring"), "name", 10, 0, None).unwrap();
        for g in &p.items {
            println!("{} | {} rel | {} | {:?} | {:?}", g.title, g.release_count, g.max_size, g.repackers, g.cover_url);
        }
        let _ = std::fs::remove_file(&path);
    }
}
