//! Download rows in SQLite (`downloads`, `download_files`).

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::error::{AppError, AppResult};

pub const LIVE: &str = "('queued','active','paused')";

#[derive(Debug, Clone, Serialize)]
pub struct DownloadInfo {
    pub id: i64,
    pub release_id: i64,
    pub game_id: Option<i64>,
    pub title: String,
    pub folder_name: String,
    pub cover_url: Option<String>,
    pub dest_dir: String,
    pub status: String,
    pub bytes_total: i64,
    pub bytes_done: i64,
    pub file_count: i64,
    pub files_done: i64,
    pub created_at: i64,
    pub finished_at: Option<i64>,
    pub error: Option<String>,
}

/// One file to fetch for a download.
#[derive(Debug, Clone)]
pub struct FileJob {
    pub file_id: i64,
    pub href: String,
    pub name: String,
    pub size: i64,
    pub etag: Option<String>,
    pub completed: bool,
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Make a string safe as a single path component on Windows and Linux.
pub fn sanitize_component(s: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '_' } else { c })
        .collect();
    while out.ends_with(['.', ' ']) {
        out.pop();
    }
    let out = out.trim_start().to_string();
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3"];
    if out.is_empty() || reserved.iter().any(|r| r.eq_ignore_ascii_case(&out)) {
        format!("_{out}")
    } else {
        out
    }
}

/// Release folder name + payload (non-image) files.
pub fn release_files(conn: &Connection, release_id: i64) -> AppResult<(String, Vec<FileJob>)> {
    let folder: String = conn
        .query_row("SELECT folder_name FROM releases WHERE id = ?1", [release_id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| AppError::Invalid("release not found".into()))?;
    let mut stmt = conn.prepare(
        "SELECT id, href, name, size FROM files WHERE release_id = ?1 AND kind != 'image'
         ORDER BY coalesce(part_no, 0), name COLLATE NOCASE",
    )?;
    let files = stmt
        .query_map([release_id], |r| {
            Ok(FileJob { file_id: r.get(0)?, href: r.get(1)?, name: r.get(2)?, size: r.get(3)?, etag: None, completed: false })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    if files.is_empty() {
        return Err(AppError::Invalid("this release has no downloadable files".into()));
    }
    Ok((folder, files))
}

/// Create a queued download. Replaces older finished/failed entries for the same release.
pub fn create(conn: &mut Connection, release_id: i64, dest_dir: &str) -> AppResult<i64> {
    let tx = conn.transaction()?;
    let live: Option<i64> = tx
        .query_row(&format!("SELECT id FROM downloads WHERE release_id = ?1 AND status IN {LIVE}"), [release_id], |r| r.get(0))
        .optional()?;
    if live.is_some() {
        return Err(AppError::Invalid("already in downloads".into()));
    }
    tx.execute("DELETE FROM downloads WHERE release_id = ?1 AND status IN ('failed','cancelled')", [release_id])?;
    let (_, files) = release_files(&tx, release_id)?;
    let total: i64 = files.iter().map(|f| f.size).sum();
    tx.execute(
        "INSERT INTO downloads(release_id, dest_dir, status, bytes_total, bytes_done, created_at) VALUES (?1, ?2, 'queued', ?3, 0, ?4)",
        params![release_id, dest_dir, total, now_ms()],
    )?;
    let id = tx.last_insert_rowid();
    for f in &files {
        tx.execute("INSERT INTO download_files(download_id, file_id) VALUES (?1, ?2)", params![id, f.file_id])?;
    }
    tx.commit()?;
    Ok(id)
}

pub fn list(conn: &Connection, base_url: &str, only: Option<i64>) -> AppResult<Vec<DownloadInfo>> {
    let base = base_url.trim_end_matches('/');
    let mut stmt = conn.prepare(
        "SELECT d.id, d.release_id, r.game_id, coalesce(g.display_title, r.folder_name), r.folder_name, r.cover_href,
                d.dest_dir, d.status, d.bytes_total, d.bytes_done,
                (SELECT count(*) FROM download_files df WHERE df.download_id = d.id),
                (SELECT count(*) FROM download_files df WHERE df.download_id = d.id AND df.status = 'completed'),
                d.created_at, d.finished_at, d.error
         FROM downloads d JOIN releases r ON r.id = d.release_id LEFT JOIN games g ON g.id = r.game_id
         WHERE ?1 IS NULL OR d.id = ?1
         ORDER BY d.created_at DESC, d.id DESC",
    )?;
    let rows = stmt.query_map([only], |r| {
        let cover: Option<String> = r.get(5)?;
        Ok(DownloadInfo {
            id: r.get(0)?,
            release_id: r.get(1)?,
            game_id: r.get(2)?,
            title: r.get(3)?,
            folder_name: r.get(4)?,
            cover_url: cover.map(|h| format!("{base}{h}")),
            dest_dir: r.get(6)?,
            status: r.get(7)?,
            bytes_total: r.get(8)?,
            bytes_done: r.get(9)?,
            file_count: r.get(10)?,
            files_done: r.get(11)?,
            created_at: r.get(12)?,
            finished_at: r.get(13)?,
            error: r.get(14)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, base_url: &str, id: i64) -> AppResult<DownloadInfo> {
    list(conn, base_url, Some(id))?.pop().ok_or_else(|| AppError::Invalid("download not found".into()))
}

pub fn status(conn: &Connection, id: i64) -> AppResult<String> {
    conn.query_row("SELECT status FROM downloads WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| AppError::Invalid("download not found".into()))
}

pub fn set_status(conn: &Connection, id: i64, status: &str, error: Option<&str>) -> AppResult<()> {
    let finished = matches!(status, "completed").then(now_ms);
    conn.execute(
        "UPDATE downloads SET status = ?2, error = ?3, finished_at = coalesce(?4, CASE WHEN ?2 = 'completed' THEN finished_at ELSE NULL END) WHERE id = ?1",
        params![id, status, error, finished],
    )?;
    Ok(())
}

pub fn jobs(conn: &Connection, id: i64) -> AppResult<Vec<FileJob>> {
    let mut stmt = conn.prepare(
        "SELECT f.id, f.href, f.name, f.size, df.etag, df.status = 'completed'
         FROM download_files df JOIN files f ON f.id = df.file_id
         WHERE df.download_id = ?1 ORDER BY coalesce(f.part_no, 0), f.name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([id], |r| {
        Ok(FileJob { file_id: r.get(0)?, href: r.get(1)?, name: r.get(2)?, size: r.get(3)?, etag: r.get(4)?, completed: r.get(5)? })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn save_file(conn: &Connection, id: i64, file_id: i64, bytes_done: i64, status: &str, etag: Option<&str>) -> AppResult<()> {
    conn.execute(
        "UPDATE download_files SET bytes_done = ?3, status = ?4, etag = coalesce(?5, etag) WHERE download_id = ?1 AND file_id = ?2",
        params![id, file_id, bytes_done, status, etag],
    )?;
    Ok(())
}

pub fn save_bytes(conn: &Connection, id: i64, bytes_done: i64) -> AppResult<()> {
    conn.execute("UPDATE downloads SET bytes_done = ?2 WHERE id = ?1", params![id, bytes_done])?;
    Ok(())
}

/// Oldest queued download.
pub fn next_queued(conn: &Connection) -> AppResult<Option<i64>> {
    Ok(conn
        .query_row("SELECT id FROM downloads WHERE status = 'queued' ORDER BY created_at, id LIMIT 1", [], |r| r.get(0))
        .optional()?)
}

/// After a crash/restart nothing is really active: requeue.
pub fn requeue_active(conn: &Connection) -> AppResult<usize> {
    Ok(conn.execute("UPDATE downloads SET status = 'queued' WHERE status = 'active'", [])?)
}

pub fn remove(conn: &Connection, id: i64) -> AppResult<()> {
    let st = status(conn, id)?;
    if matches!(st.as_str(), "queued" | "active" | "paused") {
        return Err(AppError::Invalid("cancel the download before removing it".into()));
    }
    conn.execute("DELETE FROM downloads WHERE id = ?1", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize() {
        assert_eq!(sanitize_component("Evil West: Wild? (PC)."), "Evil West_ Wild_ (PC)");
        assert_eq!(sanitize_component("a/b\\c"), "a_b_c");
        assert_eq!(sanitize_component("CON"), "_CON");
        assert_eq!(sanitize_component("..."), "_");
    }
}
