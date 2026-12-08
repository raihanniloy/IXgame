//! Single-file HTTP transfer with resume (Range + If-Range) into `<name>.part`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::header::{CONTENT_RANGE, ETAG, IF_RANGE, RANGE};
use reqwest::StatusCode;
use tokio::fs::{self, OpenOptions};
use tokio::io::{AsyncWriteExt, BufWriter};
use tokio_util::sync::CancellationToken;

/// No bytes for this long => treat the connection as dead and retry.
pub const READ_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, thiserror::Error)]
pub enum TransferError {
    #[error("cancelled")]
    Cancelled,
    /// Worth retrying (network hiccup, 5xx, short read).
    #[error("{0}")]
    Transient(String),
    /// Retrying won't help (404, disk full, permission denied).
    #[error("{0}")]
    Fatal(String),
}

impl TransferError {
    pub fn is_retryable(&self) -> bool {
        matches!(self, TransferError::Transient(_))
    }
}

fn io_fatal(ctx: &str, e: std::io::Error) -> TransferError {
    TransferError::Fatal(format!("{ctx}: {e}"))
}

pub fn part_path(final_path: &Path) -> PathBuf {
    let mut s = final_path.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

/// Total size from `Content-Range: bytes 100-199/12345`.
fn content_range_total(v: &str) -> Option<u64> {
    v.rsplit('/').next()?.trim().parse().ok()
}

fn content_range_start(v: &str) -> Option<u64> {
    v.trim().strip_prefix("bytes")?.trim().split('-').next()?.trim().parse().ok()
}

/// Download `url` to `final_path`, resuming from an existing `.part` file.
///
/// `expected` is the size from the catalogue (0 = unknown); the server's own
/// length wins when they disagree. `done` is updated live with bytes on disk.
/// `etag` is read for If-Range and updated from the response.
pub async fn fetch_file(
    client: &reqwest::Client,
    url: &str,
    final_path: &Path,
    expected: u64,
    etag: &mut Option<String>,
    done: &AtomicU64,
    cancel: &CancellationToken,
) -> Result<(), TransferError> {
    if let Ok(m) = fs::metadata(final_path).await {
        if expected > 0 && m.len() == expected {
            done.store(expected, Ordering::Relaxed);
            return Ok(());
        }
    }
    let part = part_path(final_path);
    let mut have = fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
    if expected > 0 && have > expected {
        have = 0;
    }
    if expected > 0 && have == expected {
        fs::rename(&part, final_path).await.map_err(|e| io_fatal("rename", e))?;
        done.store(expected, Ordering::Relaxed);
        return Ok(());
    }
    done.store(have, Ordering::Relaxed);

    let mut req = client.get(url);
    if have > 0 {
        req = req.header(RANGE, format!("bytes={have}-"));
        if let Some(e) = etag.as_deref() {
            req = req.header(IF_RANGE, e);
        }
    }
    let resp = tokio::select! {
        r = req.send() => r.map_err(|e| TransferError::Transient(format!("connect: {e}")))?,
        _ = cancel.cancelled() => return Err(TransferError::Cancelled),
    };
    if let Some(e) = resp.headers().get(ETAG).and_then(|v| v.to_str().ok()) {
        *etag = Some(e.to_string());
    }

    let status = resp.status();
    let (append, server_total) = match status {
        StatusCode::PARTIAL_CONTENT => {
            let cr = resp.headers().get(CONTENT_RANGE).and_then(|v| v.to_str().ok()).unwrap_or("");
            if content_range_start(cr) != Some(have) {
                return Err(TransferError::Transient(format!("unexpected Content-Range '{cr}'")));
            }
            (true, content_range_total(cr))
        }
        StatusCode::OK => {
            // Fresh start, or server ignored Range / file changed (If-Range mismatch).
            have = 0;
            done.store(0, Ordering::Relaxed);
            (false, resp.content_length())
        }
        StatusCode::RANGE_NOT_SATISFIABLE => {
            let _ = fs::remove_file(&part).await;
            return Err(TransferError::Transient("range not satisfiable; restarting file".into()));
        }
        s if matches!(s.as_u16(), 401 | 403 | 404 | 410) => {
            return Err(TransferError::Fatal(format!("server returned {s} for {url}")));
        }
        s => return Err(TransferError::Transient(format!("server returned {s}"))),
    };

    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .append(append)
        .truncate(!append)
        .open(&part)
        .await
        .map_err(|e| io_fatal("open file", e))?;
    let mut writer = BufWriter::with_capacity(1 << 20, file);
    let mut stream = resp.bytes_stream();

    loop {
        let next = tokio::select! {
            n = tokio::time::timeout(READ_TIMEOUT, stream.next()) => n,
            _ = cancel.cancelled() => {
                let _ = writer.flush().await;
                return Err(TransferError::Cancelled);
            }
        };
        match next {
            Err(_) => {
                writer.flush().await.map_err(|e| io_fatal("write", e))?;
                return Err(TransferError::Transient("read timed out".into()));
            }
            Ok(None) => break,
            Ok(Some(Err(e))) => {
                writer.flush().await.map_err(|e| io_fatal("write", e))?;
                return Err(TransferError::Transient(format!("read: {e}")));
            }
            Ok(Some(Ok(chunk))) => {
                writer.write_all(&chunk).await.map_err(|e| io_fatal("write", e))?;
                have += chunk.len() as u64;
                done.store(have, Ordering::Relaxed);
            }
        }
    }
    writer.flush().await.map_err(|e| io_fatal("write", e))?;
    drop(writer);

    let len = fs::metadata(&part).await.map_err(|e| io_fatal("stat", e))?.len();
    let want = server_total.or((expected > 0).then_some(expected));
    if let Some(want) = want {
        if len != want {
            if len > want {
                let _ = fs::remove_file(&part).await;
                done.store(0, Ordering::Relaxed);
            }
            return Err(TransferError::Transient(format!("size mismatch: got {len}, expected {want}")));
        }
    }
    fs::rename(&part, final_path).await.map_err(|e| io_fatal("rename", e))?;
    done.store(len, Ordering::Relaxed);
    Ok(())
}

#[cfg(test)]
pub mod test_server {
    //! Tiny HTTP/1.1 file server with Range support for tests.
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Clone, Default)]
    pub struct Opts {
        /// Ignore Range headers (always 200 full body).
        pub ignore_range: bool,
        /// Close the connection after sending this many body bytes (first request only).
        pub cut_after: Option<usize>,
        /// Sleep between 1 KiB chunks.
        pub slow: Option<Duration>,
    }

    pub struct Server {
        pub base: String,
        pub requests: Arc<AtomicUsize>,
    }

    /// Serves `body` at any path except `/missing` (404).
    pub async fn start(body: Vec<u8>, opts: Opts) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let requests = Arc::new(AtomicUsize::new(0));
        let reqs = requests.clone();
        let body = Arc::new(body);
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { break };
                let n = reqs.fetch_add(1, Ordering::SeqCst);
                let body = body.clone();
                let opts = opts.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    let mut req = Vec::new();
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        let Ok(k) = sock.read(&mut buf).await else { return };
                        if k == 0 {
                            return;
                        }
                        req.extend_from_slice(&buf[..k]);
                    }
                    let req = String::from_utf8_lossy(&req).to_string();
                    let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                    if path == "/missing" {
                        let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                        return;
                    }
                    let range_start = req
                        .lines()
                        .find(|l| l.to_ascii_lowercase().starts_with("range:"))
                        .and_then(|l| l.split('=').nth(1))
                        .and_then(|r| r.trim().trim_end_matches('-').parse::<usize>().ok());
                    let total = body.len();
                    let (start, head) = match range_start {
                        Some(s) if !opts.ignore_range && s < total => (
                            s,
                            format!(
                                "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nETag: \"t1\"\r\nConnection: close\r\n\r\n",
                                total - s, s, total - 1, total
                            ),
                        ),
                        Some(s) if !opts.ignore_range && s >= total => {
                            let _ = sock.write_all(format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{total}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
                            return;
                        }
                        _ => (0, format!("HTTP/1.1 200 OK\r\nContent-Length: {total}\r\nETag: \"t1\"\r\nConnection: close\r\n\r\n")),
                    };
                    if sock.write_all(head.as_bytes()).await.is_err() {
                        return;
                    }
                    let mut sent = 0;
                    for chunk in body[start..].chunks(1024) {
                        if n == 0 {
                            if let Some(cut) = opts.cut_after {
                                if sent >= cut {
                                    return; // drop connection mid-body
                                }
                            }
                        }
                        if sock.write_all(chunk).await.is_err() {
                            return;
                        }
                        sent += chunk.len();
                        if let Some(d) = opts.slow {
                            tokio::time::sleep(d).await;
                        }
                    }
                });
            }
        });
        Server { base: format!("http://{addr}"), requests }
    }

    pub fn body(n: usize) -> Vec<u8> {
        (0..n).map(|i| (i % 251) as u8).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::test_server::{body, start, Opts};
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ixg-xfer-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d.join("file.bin")
    }

    async fn get(base: &str, path: &Path, expected: u64) -> (Result<(), TransferError>, u64) {
        let client = reqwest::Client::new();
        let done = AtomicU64::new(0);
        let mut etag = None;
        let r = fetch_file(&client, &format!("{base}/f"), path, expected, &mut etag, &done, &CancellationToken::new()).await;
        (r, done.load(Ordering::Relaxed))
    }

    #[tokio::test]
    async fn full_download() {
        let data = body(50_000);
        let srv = start(data.clone(), Opts::default()).await;
        let p = tmp("full");
        let (r, done) = get(&srv.base, &p, data.len() as u64).await;
        r.unwrap();
        assert_eq!(done, 50_000);
        assert_eq!(std::fs::read(&p).unwrap(), data);
        assert!(!part_path(&p).exists());
        // Second call: already complete, no request.
        let before = srv.requests.load(Ordering::SeqCst);
        get(&srv.base, &p, data.len() as u64).await.0.unwrap();
        assert_eq!(srv.requests.load(Ordering::SeqCst), before);
    }

    #[tokio::test]
    async fn resumes_from_part_file() {
        let data = body(40_000);
        let srv = start(data.clone(), Opts::default()).await;
        let p = tmp("resume");
        std::fs::write(part_path(&p), &data[..12_345]).unwrap();
        get(&srv.base, &p, data.len() as u64).await.0.unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), data);
    }

    #[tokio::test]
    async fn cut_connection_is_transient_then_resumes() {
        let data = body(60_000);
        let srv = start(data.clone(), Opts { cut_after: Some(20_480), ..Default::default() }).await;
        let p = tmp("cut");
        let (r, done) = get(&srv.base, &p, data.len() as u64).await;
        assert!(r.unwrap_err().is_retryable());
        assert!(done >= 20_480 && done < 60_000);
        get(&srv.base, &p, data.len() as u64).await.0.unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), data);
    }

    #[tokio::test]
    async fn server_ignoring_range_restarts_cleanly() {
        let data = body(30_000);
        let srv = start(data.clone(), Opts { ignore_range: true, ..Default::default() }).await;
        let p = tmp("norange");
        std::fs::write(part_path(&p), vec![9u8; 5_000]).unwrap(); // garbage partial
        get(&srv.base, &p, data.len() as u64).await.0.unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), data);
    }

    #[tokio::test]
    async fn not_found_is_fatal() {
        let srv = start(body(10), Opts::default()).await;
        let p = tmp("404");
        let client = reqwest::Client::new();
        let mut etag = None;
        let r = fetch_file(&client, &format!("{}/missing", srv.base), &p, 10, &mut etag, &AtomicU64::new(0), &CancellationToken::new()).await;
        assert!(matches!(r, Err(TransferError::Fatal(_))));
    }

    #[tokio::test]
    async fn cancel_keeps_part_file() {
        let data = body(200_000);
        let srv = start(data.clone(), Opts { slow: Some(Duration::from_millis(5)), ..Default::default() }).await;
        let p = tmp("cancel");
        let client = reqwest::Client::new();
        let token = CancellationToken::new();
        let t2 = token.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            t2.cancel();
        });
        let mut etag = None;
        let r = fetch_file(&client, &format!("{}/f", srv.base), &p, data.len() as u64, &mut etag, &AtomicU64::new(0), &token).await;
        assert!(matches!(r, Err(TransferError::Cancelled)));
        let partial = std::fs::metadata(part_path(&p)).unwrap().len();
        assert!(partial > 0 && partial < data.len() as u64);
        assert_eq!(etag.as_deref(), Some("\"t1\""));
    }

    #[test]
    fn content_range_parsing() {
        assert_eq!(content_range_total("bytes 100-199/12345"), Some(12345));
        assert_eq!(content_range_start("bytes 100-199/12345"), Some(100));
    }
}
