//! Download queue: one release at a time, up to N files of it in parallel.
//!
//! State lives in SQLite so the queue survives restarts. Pause/cancel set the DB
//! status first, then cancel the running task; partial `.part` files are kept so
//! resume continues where it stopped.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{stream, StreamExt};
use serde::Serialize;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

use super::store::{self, sanitize_component, DownloadInfo, FileJob};
use super::transfer::{fetch_file, part_path, TransferError};
use crate::db::DbPool;
use crate::error::{AppError, AppResult};
use crate::settings;

const MAX_RETRIES: u32 = 6;
const TICK: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Serialize)]
pub struct ProgressEvent {
    pub id: i64,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub speed_bps: f64,
    pub eta_secs: Option<u64>,
    pub files_done: usize,
    pub file_count: usize,
    pub current_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChangedEvent {
    pub id: i64,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Event {
    Progress(ProgressEvent),
    Changed(ChangedEvent),
    Completed { id: i64, title: String },
}

pub type Emit = Arc<dyn Fn(Event) + Send + Sync>;

#[derive(Debug, Clone, Serialize)]
pub struct Plan {
    pub dest_dir: String,
    pub free_bytes: Option<u64>,
    pub needed_bytes: u64,
}

pub struct Manager {
    pool: DbPool,
    client: reqwest::Client,
    default_download_dir: String,
    emit: Emit,
    wake: Notify,
    active: Mutex<Option<(i64, CancellationToken)>>,
}

/// Free space on the volume holding `path` (walks up to an existing ancestor).
pub fn free_space(path: &Path) -> Option<u64> {
    let mut p = Some(path);
    while let Some(cur) = p {
        if cur.exists() {
            return fs4::available_space(cur).ok();
        }
        p = cur.parent();
    }
    None
}

/// Bytes still missing on disk for these files in `dest`.
fn missing_bytes(dest: &Path, files: &[FileJob]) -> u64 {
    files
        .iter()
        .map(|f| {
            let size = f.size.max(0) as u64;
            let path = dest.join(sanitize_component(&f.name));
            if std::fs::metadata(&path).map(|m| m.len() == size).unwrap_or(false) {
                return 0;
            }
            let part = std::fs::metadata(part_path(&path)).map(|m| m.len()).unwrap_or(0);
            if part <= size { size - part } else { size }
        })
        .sum()
}

impl Manager {
    pub fn new(pool: DbPool, default_download_dir: String, emit: Emit) -> AppResult<Arc<Self>> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .user_agent(concat!("IXgame/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| AppError::Invalid(format!("http client: {e}")))?;
        let n = store::requeue_active(&*pool.get()?)?;
        if n > 0 {
            eprintln!("requeued {n} interrupted download(s)");
        }
        Ok(Arc::new(Self { pool, client, default_download_dir, emit, wake: Notify::new(), active: Mutex::new(None) }))
    }

    fn cfg(&self) -> AppResult<std::collections::BTreeMap<String, String>> {
        settings::get_all(&*self.pool.get()?, &self.default_download_dir)
    }

    fn changed(&self, id: i64) {
        let conn = match self.pool.get() {
            Ok(c) => c,
            Err(_) => return,
        };
        let (status, error) = conn
            .query_row("SELECT status, error FROM downloads WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap_or_else(|_| ("removed".to_string(), None));
        (self.emit)(Event::Changed(ChangedEvent { id, status, error }));
    }

    pub fn active_id(&self) -> Option<i64> {
        self.active.lock().unwrap().as_ref().map(|(id, _)| *id)
    }

    // ------------------------------------------------------------ commands

    pub fn list(&self) -> AppResult<Vec<DownloadInfo>> {
        let base = self.cfg()?[settings::SERVER_BASE_URL].clone();
        store::list(&*self.pool.get()?, &base, None)
    }

    pub fn plan(&self, release_id: i64, dest_dir: Option<String>) -> AppResult<Plan> {
        let conn = self.pool.get()?;
        let (folder, files) = store::release_files(&conn, release_id)?;
        let dest = match dest_dir.filter(|d| !d.trim().is_empty()) {
            Some(d) => PathBuf::from(d),
            None => PathBuf::from(&self.cfg()?[settings::DOWNLOAD_DIR]).join(sanitize_component(&folder)),
        };
        Ok(Plan {
            needed_bytes: missing_bytes(&dest, &files),
            free_bytes: free_space(&dest),
            dest_dir: dest.display().to_string(),
        })
    }

    pub fn start(&self, release_id: i64, dest_dir: Option<String>) -> AppResult<DownloadInfo> {
        let plan = self.plan(release_id, dest_dir)?;
        if let Some(free) = plan.free_bytes {
            if free < plan.needed_bytes {
                return Err(AppError::Invalid(format!(
                    "Not enough disk space: need {:.1} GB, {:.1} GB free",
                    plan.needed_bytes as f64 / 1e9,
                    free as f64 / 1e9
                )));
            }
        }
        let id = store::create(&mut *self.pool.get()?, release_id, &plan.dest_dir)?;
        self.changed(id);
        self.wake.notify_one();
        let base = self.cfg()?[settings::SERVER_BASE_URL].clone();
        store::get(&*self.pool.get()?, &base, id)
    }

    fn cancel_running(&self, id: i64) -> bool {
        if let Some((aid, token)) = self.active.lock().unwrap().as_ref() {
            if *aid == id {
                token.cancel();
                return true;
            }
        }
        false
    }

    async fn wait_stopped(&self, id: i64) {
        for _ in 0..300 {
            if self.active_id() != Some(id) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    pub fn pause(&self, id: i64) -> AppResult<()> {
        let conn = self.pool.get()?;
        match store::status(&conn, id)?.as_str() {
            "active" | "queued" => {
                store::set_status(&conn, id, "paused", None)?;
                self.cancel_running(id);
            }
            "paused" => {}
            s => return Err(AppError::Invalid(format!("cannot pause a {s} download"))),
        }
        drop(conn);
        self.changed(id);
        Ok(())
    }

    pub fn resume(&self, id: i64) -> AppResult<()> {
        let conn = self.pool.get()?;
        match store::status(&conn, id)?.as_str() {
            "paused" | "failed" | "cancelled" => store::set_status(&conn, id, "queued", None)?,
            "queued" | "active" => {}
            s => return Err(AppError::Invalid(format!("cannot resume a {s} download"))),
        }
        drop(conn);
        self.changed(id);
        self.wake.notify_one();
        Ok(())
    }

    pub async fn cancel(&self, id: i64, delete_files: bool) -> AppResult<()> {
        {
            let conn = self.pool.get()?;
            if store::status(&conn, id)? == "completed" && !delete_files {
                return Ok(());
            }
            store::set_status(&conn, id, "cancelled", None)?;
        }
        if self.cancel_running(id) {
            self.wait_stopped(id).await;
        }
        if delete_files {
            let (dest, jobs) = {
                let conn = self.pool.get()?;
                let dest: String = conn.query_row("SELECT dest_dir FROM downloads WHERE id = ?1", [id], |r| r.get(0))?;
                (PathBuf::from(dest), store::jobs(&conn, id)?)
            };
            for j in &jobs {
                let p = dest.join(sanitize_component(&j.name));
                let _ = tokio::fs::remove_file(part_path(&p)).await;
                let _ = tokio::fs::remove_file(&p).await;
            }
            let _ = tokio::fs::remove_dir(&dest).await; // only if now empty
            let conn = self.pool.get()?;
            conn.execute("UPDATE download_files SET bytes_done = 0, status = 'queued' WHERE download_id = ?1", [id])?;
            store::save_bytes(&conn, id, 0)?;
        }
        self.changed(id);
        Ok(())
    }

    pub fn remove(&self, id: i64) -> AppResult<()> {
        store::remove(&*self.pool.get()?, id)?;
        self.changed(id);
        Ok(())
    }

    pub fn folder(&self, id: i64) -> AppResult<PathBuf> {
        let dest: String =
            self.pool.get()?.query_row("SELECT dest_dir FROM downloads WHERE id = ?1", [id], |r| r.get(0))?;
        Ok(PathBuf::from(dest))
    }

    // ------------------------------------------------------------ worker

    /// Runs forever: picks the oldest queued download and transfers it.
    pub async fn run_worker(self: Arc<Self>) {
        loop {
            let next = self.pool.get().map_err(AppError::from).and_then(|c| store::next_queued(&c));
            match next {
                Ok(Some(id)) => self.run_one(id).await,
                Ok(None) => self.wake.notified().await,
                Err(e) => {
                    eprintln!("download worker: {e}");
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        }
    }

    async fn run_one(&self, id: i64) {
        // Claim it (it may have been paused in the meantime).
        let claimed = self
            .pool
            .get()
            .ok()
            .and_then(|c| c.execute("UPDATE downloads SET status = 'active', error = NULL WHERE id = ?1 AND status = 'queued'", [id]).ok())
            == Some(1);
        if !claimed {
            return;
        }
        let token = CancellationToken::new();
        *self.active.lock().unwrap() = Some((id, token.clone()));
        self.changed(id);

        let result = self.transfer_all(id, &token).await;
        *self.active.lock().unwrap() = None;
        if token.is_cancelled() {
            return; // paused / cancelled: status already set by the command
        }
        let Ok(conn) = self.pool.get() else { return };
        match result {
            Ok(()) => {
                let _ = store::set_status(&conn, id, "completed", None);
                if settings::get_all(&conn, &self.default_download_dir).map(|c| c[settings::AUTO_LIBRARY] == "true").unwrap_or(false) {
                    let _ = crate::library::auto_add_for_download(&conn, id);
                }
                let title = conn
                    .query_row(
                        "SELECT coalesce(g.display_title, r.folder_name) FROM downloads d JOIN releases r ON r.id = d.release_id
                         LEFT JOIN games g ON g.id = r.game_id WHERE d.id = ?1",
                        [id],
                        |r| r.get(0),
                    )
                    .unwrap_or_default();
                drop(conn);
                self.changed(id);
                (self.emit)(Event::Completed { id, title });
            }
            Err(e) => {
                let _ = store::set_status(&conn, id, "failed", Some(&e));
                drop(conn);
                self.changed(id);
            }
        }
    }

    async fn transfer_all(&self, id: i64, token: &CancellationToken) -> Result<(), String> {
        let (base, max_files, dest, jobs, total) = (|| -> AppResult<_> {
            let cfg = self.cfg()?;
            let conn = self.pool.get()?;
            let (dest, total): (String, i64) =
                conn.query_row("SELECT dest_dir, bytes_total FROM downloads WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            Ok((
                cfg[settings::SERVER_BASE_URL].trim_end_matches('/').to_string(),
                cfg[settings::MAX_CONCURRENT_FILES].parse::<usize>().unwrap_or(2).clamp(1, 8),
                PathBuf::from(dest),
                store::jobs(&conn, id)?,
                total,
            ))
        })()
        .map_err(|e| e.to_string())?;
        tokio::fs::create_dir_all(&dest).await.map_err(|e| format!("cannot create {}: {e}", dest.display()))?;

        let slots: Vec<Slot> = jobs
            .iter()
            .map(|j| Slot {
                done: Arc::new(AtomicU64::new(if j.completed { j.size as u64 } else { 0 })),
                running: Arc::new(AtomicBool::new(false)),
                finished: Arc::new(AtomicBool::new(j.completed)),
            })
            .collect();

        let stop = CancellationToken::new();
        let progress = tokio::spawn(progress_loop(
            self.pool.clone(),
            self.emit.clone(),
            id,
            total.max(0) as u64,
            jobs.clone(),
            slots.clone(),
            stop.clone(),
        ));

        let internal = token.child_token();
        let mut futs = Vec::new();
        for (job, slot) in jobs.iter().zip(slots.iter()) {
            if !job.completed {
                futs.push(self.fetch_with_retry(id, &base, &dest, job, slot, &internal));
            }
        }
        let results: Vec<Result<(), TransferError>> = stream::iter(futs).buffer_unordered(max_files).collect().await;

        stop.cancel();
        let _ = progress.await;

        if let Some(e) = results.into_iter().filter_map(Result::err).find(|e| !matches!(e, TransferError::Cancelled)) {
            return Err(e.to_string());
        }
        if token.is_cancelled() {
            return Err("cancelled".into());
        }
        Ok(())
    }

    fn save_file(&self, id: i64, file_id: i64, bytes: u64, status: &str, etag: &Option<String>) {
        if let Ok(c) = self.pool.get() {
            let _ = store::save_file(&c, id, file_id, bytes as i64, status, etag.as_deref());
        }
    }

    async fn fetch_with_retry(
        &self,
        id: i64,
        base: &str,
        dest: &Path,
        job: &FileJob,
        slot: &Slot,
        cancel: &CancellationToken,
    ) -> Result<(), TransferError> {
        let url = format!("{base}{}", job.href);
        let path = dest.join(sanitize_component(&job.name));
        let mut etag = job.etag.clone();
        let mut attempt = 0u32;
        slot.running.store(true, Ordering::Relaxed);
        self.save_file(id, job.file_id, 0, "active", &etag);
        let result = loop {
            let before = slot.done.load(Ordering::Relaxed);
            match fetch_file(&self.client, &url, &path, job.size.max(0) as u64, &mut etag, &slot.done, cancel).await {
                Ok(()) => {
                    slot.finished.store(true, Ordering::Relaxed);
                    self.save_file(id, job.file_id, slot.done.load(Ordering::Relaxed), "completed", &etag);
                    break Ok(());
                }
                Err(TransferError::Cancelled) => {
                    self.save_file(id, job.file_id, slot.done.load(Ordering::Relaxed), "paused", &etag);
                    break Err(TransferError::Cancelled);
                }
                Err(e) if e.is_retryable() => {
                    if slot.done.load(Ordering::Relaxed) > before {
                        attempt = 0; // made progress: keep going
                    }
                    attempt += 1;
                    if attempt > MAX_RETRIES {
                        self.save_file(id, job.file_id, slot.done.load(Ordering::Relaxed), "failed", &etag);
                        cancel.cancel();
                        break Err(TransferError::Fatal(format!("{}: {e} (gave up after {MAX_RETRIES} retries)", job.name)));
                    }
                    self.save_file(id, job.file_id, slot.done.load(Ordering::Relaxed), "active", &etag);
                    let wait = Duration::from_secs(2u64.pow(attempt.min(5)));
                    eprintln!("{}: {e}; retry {attempt}/{MAX_RETRIES} in {wait:?}", job.name);
                    tokio::select! {
                        _ = tokio::time::sleep(wait) => {}
                        _ = cancel.cancelled() => break Err(TransferError::Cancelled),
                    }
                }
                Err(e) => {
                    self.save_file(id, job.file_id, slot.done.load(Ordering::Relaxed), "failed", &etag);
                    cancel.cancel();
                    break Err(TransferError::Fatal(format!("{}: {e}", job.name)));
                }
            }
        };
        slot.running.store(false, Ordering::Relaxed);
        result
    }
}

#[derive(Clone)]
struct Slot {
    done: Arc<AtomicU64>,
    running: Arc<AtomicBool>,
    finished: Arc<AtomicBool>,
}

async fn progress_loop(
    pool: DbPool,
    emit: Emit,
    id: i64,
    total: u64,
    jobs: Vec<FileJob>,
    slots: Vec<Slot>,
    stop: CancellationToken,
) {
    let mut ticker = tokio::time::interval(TICK);
    let mut last = slots.iter().map(|s| s.done.load(Ordering::Relaxed)).sum::<u64>();
    let mut ema = 0.0f64;
    let mut tick = 0u64;
    loop {
        let stopping = tokio::select! {
            _ = ticker.tick() => false,
            _ = stop.cancelled() => true,
        };
        tick += 1;
        let done: u64 = slots.iter().map(|s| s.done.load(Ordering::Relaxed)).sum();
        let inst = done.saturating_sub(last) as f64 / TICK.as_secs_f64();
        last = done;
        ema = if ema == 0.0 { inst } else { 0.2 * inst + 0.8 * ema };
        let remaining = total.saturating_sub(done);
        let ev = ProgressEvent {
            id,
            bytes_done: done,
            bytes_total: total,
            speed_bps: ema,
            eta_secs: (ema > 1.0).then(|| (remaining as f64 / ema) as u64),
            files_done: slots.iter().filter(|s| s.finished.load(Ordering::Relaxed)).count(),
            file_count: slots.len(),
            current_files: jobs
                .iter()
                .zip(&slots)
                .filter(|(_, s)| s.running.load(Ordering::Relaxed))
                .map(|(j, _)| j.name.clone())
                .collect(),
        };
        emit(Event::Progress(ev));
        if stopping || tick % 4 == 0 {
            if let Ok(c) = pool.get() {
                let _ = store::save_bytes(&c, id, done as i64);
                for (j, s) in jobs.iter().zip(&slots) {
                    if s.running.load(Ordering::Relaxed) {
                        let _ = c.execute(
                            "UPDATE download_files SET bytes_done = ?3 WHERE download_id = ?1 AND file_id = ?2",
                            rusqlite::params![id, j.file_id, s.done.load(Ordering::Relaxed) as i64],
                        );
                    }
                }
            }
        }
        if stopping {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::download::transfer::test_server::{body, start, Opts};
    use r2d2_sqlite::SqliteConnectionManager;
    use std::sync::Mutex as StdMutex;

    fn pool() -> DbPool {
        let name = format!(
            "file:dl_test_{}?mode=memory&cache=shared",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        );
        let mgr = SqliteConnectionManager::file(name).with_flags(
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_CREATE | rusqlite::OpenFlags::SQLITE_OPEN_URI,
        );
        let pool = r2d2::Pool::builder().max_size(4).build(mgr).unwrap();
        crate::db::migrate(&mut pool.get().unwrap()).unwrap();
        pool
    }

    /// One release with `n` files served by the test server.
    fn seed(pool: &DbPool, base: &str, sizes: &[usize], missing: bool) -> i64 {
        let c = pool.get().unwrap();
        crate::settings::set(&c, "server_base_url", base).unwrap();
        c.execute_batch(
            "INSERT INTO buckets(href, source_id, name) VALUES ('/b/', 1, 'b');
             INSERT INTO games(id, norm_title, display_title) VALUES (1, 'game', 'Game');
             INSERT INTO releases(id, href, bucket_href, folder_name, game_id, total_size, file_count, first_seen_at, last_seen_at)
             VALUES (1, '/b/g/', '/b/', 'Game: Deluxe-DODI (PC)', 1, 0, 0, 0, 0);
             INSERT INTO files(release_id, href, name, size, kind) VALUES (1, '/b/g/a.jpg', 'a.jpg', 1, 'image');",
        )
        .unwrap();
        for (i, s) in sizes.iter().enumerate() {
            let href = if missing && i == 1 { "/missing".to_string() } else { format!("/b/g/p{i}") };
            c.execute(
                "INSERT INTO files(release_id, href, name, size, kind, part_no) VALUES (1, ?1, ?2, ?3, 'part', ?4)",
                rusqlite::params![href, format!("g.part{}.rar", i + 1), *s as i64, i as i64 + 1],
            )
            .unwrap();
        }
        1
    }

    fn manager(pool: &DbPool, events: Arc<StdMutex<Vec<Event>>>) -> Arc<Manager> {
        let dir = std::env::temp_dir().join(format!("ixg-mgr-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let emit: Emit = Arc::new(move |e| events.lock().unwrap().push(e));
        Manager::new(pool.clone(), dir.display().to_string(), emit).unwrap()
    }

    async fn wait_status(pool: &DbPool, id: i64, want: &str) {
        for _ in 0..400 {
            if store::status(&pool.get().unwrap(), id).unwrap() == want {
                return;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("download {id} never reached {want}; is {}", store::status(&pool.get().unwrap(), id).unwrap());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn downloads_all_parts_and_completes() {
        let data = body(70_000);
        let srv = start(data.clone(), Opts::default()).await;
        let pool = pool();
        let rel = seed(&pool, &srv.base, &[70_000, 70_000, 70_000], false);
        let events = Arc::new(StdMutex::new(Vec::new()));
        let m = manager(&pool, events.clone());
        tokio::spawn(m.clone().run_worker());

        let plan = m.plan(rel, None).unwrap();
        assert!(plan.dest_dir.ends_with("Game_ Deluxe-DODI (PC)"), "{}", plan.dest_dir);
        assert_eq!(plan.needed_bytes, 210_000);

        let info = m.start(rel, None).unwrap();
        assert_eq!((info.file_count, info.bytes_total), (3, 210_000), "image excluded");
        assert!(m.start(rel, None).unwrap_err().to_string().contains("already in downloads"));
        wait_status(&pool, info.id, "completed").await;

        let d = store::get(&pool.get().unwrap(), &srv.base, info.id).unwrap();
        assert_eq!((d.files_done, d.bytes_done), (3, 210_000));
        for i in 1..=3 {
            assert_eq!(std::fs::read(Path::new(&d.dest_dir).join(format!("g.part{i}.rar"))).unwrap(), data);
        }
        assert_eq!(m.plan(rel, None).unwrap().needed_bytes, 0);
        let ev = events.lock().unwrap();
        assert!(ev.iter().any(|e| matches!(e, Event::Completed { title, .. } if title == "Game")));
        assert!(ev.iter().any(|e| matches!(e, Event::Progress(p) if p.bytes_total == 210_000)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn pause_resume_and_cancel_delete() {
        let data = body(300_000);
        let srv = start(data.clone(), Opts { slow: Some(Duration::from_millis(2)), ..Default::default() }).await;
        let pool = pool();
        let rel = seed(&pool, &srv.base, &[300_000, 300_000], false);
        let m = manager(&pool, Arc::new(StdMutex::new(Vec::new())));
        tokio::spawn(m.clone().run_worker());

        let id = m.start(rel, None).unwrap().id;
        wait_status(&pool, id, "active").await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        m.pause(id).unwrap();
        m.wait_stopped(id).await;
        assert_eq!(store::status(&pool.get().unwrap(), id).unwrap(), "paused");
        let dest = m.folder(id).unwrap();
        let partial = std::fs::metadata(part_path(&dest.join("g.part1.rar"))).unwrap().len();
        assert!(partial > 0 && partial < 300_000);

        m.resume(id).unwrap();
        wait_status(&pool, id, "completed").await;
        assert_eq!(std::fs::read(dest.join("g.part1.rar")).unwrap(), data);

        m.cancel(id, true).await.unwrap();
        assert!(!dest.exists(), "files and empty folder deleted");
        m.remove(id).unwrap();
        assert!(m.list().unwrap().is_empty());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn missing_file_fails_and_retry_requeues() {
        let srv = start(body(10_000), Opts::default()).await;
        let pool = pool();
        let rel = seed(&pool, &srv.base, &[10_000, 10_000], true);
        let m = manager(&pool, Arc::new(StdMutex::new(Vec::new())));
        tokio::spawn(m.clone().run_worker());
        let id = m.start(rel, None).unwrap().id;
        wait_status(&pool, id, "failed").await;
        let d = store::get(&pool.get().unwrap(), &srv.base, id).unwrap();
        assert!(d.error.unwrap().contains("404"));
        m.resume(id).unwrap();
        wait_status(&pool, id, "failed").await;
    }

    #[test]
    fn requeues_interrupted_on_startup() {
        let pool = pool();
        seed(&pool, "http://x", &[1], false);
        let id = store::create(&mut pool.get().unwrap(), 1, "/tmp/x").unwrap();
        pool.get().unwrap().execute("UPDATE downloads SET status = 'active'", []).unwrap();
        let _m = manager(&pool, Arc::new(StdMutex::new(Vec::new())));
        assert_eq!(store::status(&pool.get().unwrap(), id).unwrap(), "queued");
    }
}

#[cfg(test)]
mod live {
    use super::*;

    /// Real server: `cargo test --lib live_download -- --ignored --nocapture`
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn live_download_interrupt_and_resume() {
        let href = "/DHAKA-FLIX-8/PC%20Games/PC%20Games%20%E2%99%A6%20%20E%20%20%E2%80%94%20%20K/Elden%20Ring-Deluxe%20Edition-ElAmigos%20%28PC%29/Update%20v1.12.3-ElAmigos.rar";
        let head = reqwest::Client::new().head(format!("http://172.16.50.8{href}")).send().await.unwrap();
        let size: u64 = head.headers()[reqwest::header::CONTENT_LENGTH].to_str().unwrap().parse().unwrap();
        println!("server size {size}");
        let path = std::env::temp_dir().join(format!("ixg-live-{}.db", std::process::id()));
        let dl = std::env::temp_dir().join(format!("ixg-live-dl-{}", std::process::id()));
        let db = crate::db::Db::open(&path).unwrap();
        {
            let c = db.conn().unwrap();
            crate::settings::set(&c, "download_dir", &dl.display().to_string()).unwrap();
            c.execute_batch("INSERT INTO buckets(href, source_id, name) VALUES ('/b/', 1, 'b');
                INSERT INTO releases(id, href, bucket_href, folder_name, total_size, file_count, first_seen_at, last_seen_at)
                VALUES (1, '/r/', '/b/', 'Elden Ring Update', 0, 1, 0, 0);").unwrap();
            c.execute("INSERT INTO files(release_id, href, name, size, kind) VALUES (1, ?1, 'Update v1.12.3-ElAmigos.rar', ?2, 'update')",
                rusqlite::params![href, size as i64]).unwrap();
        }
        let emit: Emit = Arc::new(|e| if let Event::Progress(p) = e { if p.bytes_done > 0 { print!("\r{} / {} @ {:.1} MB/s   ", p.bytes_done, p.bytes_total, p.speed_bps / 1e6) } });

        let m1 = Manager::new(db.pool.clone(), String::new(), emit.clone()).unwrap();
        let w1 = tokio::spawn(m1.clone().run_worker());
        let id = m1.start(1, None).unwrap().id;
        // Interrupt once >= 1 MB is on disk: kill the worker task outright (like an app crash).
        let dest0 = PathBuf::from(store::get(&db.conn().unwrap(), "", id).unwrap().dest_dir);
        let t0 = std::time::Instant::now();
        for _ in 0..1200 {
            let n = std::fs::metadata(part_path(&dest0.join("Update v1.12.3-ElAmigos.rar"))).map(|m| m.len()).unwrap_or(0);
            if n >= 1 << 20 { break }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        println!("\nfirst MB after {:?}", t0.elapsed());
        w1.abort();
        let _ = w1.await;
        let dest = PathBuf::from(store::get(&db.conn().unwrap(), "", id).unwrap().dest_dir);
        let part = std::fs::metadata(part_path(&dest.join("Update v1.12.3-ElAmigos.rar"))).map(|m| m.len()).unwrap_or(0);
        println!("\nafter crash: status={} part={part} of {size}", store::status(&db.conn().unwrap(), id).unwrap());
        assert!(part > 0 && part < size, "interrupt happened mid-file");

        // "Restart": new manager requeues the active download and resumes.
        let m2 = Manager::new(db.pool.clone(), String::new(), emit).unwrap();
        tokio::spawn(m2.clone().run_worker());
        for _ in 0..1200 {
            if store::status(&db.conn().unwrap(), id).unwrap() == "completed" { break }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let d = store::get(&db.conn().unwrap(), "", id).unwrap();
        let final_len = std::fs::metadata(dest.join("Update v1.12.3-ElAmigos.rar")).unwrap().len();
        println!("\nfinal: status={} file={final_len} server={size} error={:?}", d.status, d.error);
        assert_eq!(d.status, "completed");
        assert_eq!(final_len, size);
        let _ = std::fs::remove_dir_all(&dl);
        let _ = std::fs::remove_file(&path);
    }
}
