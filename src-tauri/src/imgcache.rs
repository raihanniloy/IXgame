//! Disk cache for cover images, served to the webview via the `ixgimg://` protocol.
//!
//! Covers on the server are full-size JPEGs (often 0.5–1 MB). We fetch each once,
//! shrink it to `THUMB_WIDTH`, store it in the app cache dir and serve it from disk
//! afterwards — faster grids, far less traffic, and covers still show when the
//! game server is unreachable. Only URLs on the configured game server are allowed.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::Duration;

use percent_encoding::percent_decode_str;
use serde::Serialize;
use tauri::http::{header, Response, StatusCode};
use tokio::sync::Semaphore;

pub const SCHEME: &str = "ixgimg";
pub const THUMB_WIDTH: u32 = 480;
const JPEG_QUALITY: u8 = 82;

pub struct ImageCache {
    dir: PathBuf,
    client: reqwest::Client,
    fetch_slots: Semaphore,
}

#[derive(Debug, Serialize)]
pub struct CacheInfo {
    pub bytes: u64,
    pub files: u64,
}

/// FNV-1a 64-bit: stable across Rust versions (unlike `DefaultHasher`).
pub fn cache_key(url: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in url.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

pub fn sniff_content_type(bytes: &[u8]) -> &'static str {
    match bytes {
        [0xFF, 0xD8, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'G', b'I', b'F', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ => "application/octet-stream",
    }
}

/// Decode, shrink to `max_width` if wider, re-encode as JPEG.
/// Returns the input unchanged if it can't be decoded or is already small.
pub fn shrink(bytes: Vec<u8>, max_width: u32) -> Vec<u8> {
    let Ok(img) = image::load_from_memory(&bytes) else { return bytes };
    if img.width() <= max_width && sniff_content_type(&bytes) == "image/jpeg" {
        return bytes;
    }
    let img = if img.width() > max_width {
        let h = ((img.height() as f64) * max_width as f64 / img.width() as f64).round().max(1.0) as u32;
        img.resize_exact(max_width, h, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    let mut out = Cursor::new(Vec::new());
    let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY);
    match img.to_rgb8().write_with_encoder(enc) {
        Ok(()) => out.into_inner(),
        Err(_) => bytes,
    }
}

/// Original URL from the protocol request path (`/<percent-encoded url>`).
pub fn url_from_path(path: &str) -> String {
    percent_decode_str(path.trim_start_matches('/')).decode_utf8_lossy().into_owned()
}

pub fn allowed(url: &str, server_base: &str) -> bool {
    let base = server_base.trim_end_matches('/');
    (url.starts_with("http://") || url.starts_with("https://")) && url.starts_with(&format!("{base}/"))
}

impl ImageCache {
    pub fn new(dir: PathBuf) -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(60))
            .build()
            .expect("http client");
        Self { dir, client, fetch_slots: Semaphore::new(8) }
    }

    fn path_for(&self, url: &str) -> PathBuf {
        self.dir.join(format!("{}.img", cache_key(url)))
    }

    /// Cached bytes, fetching + shrinking on a miss.
    pub async fn get(&self, url: &str) -> Result<Vec<u8>, String> {
        let path = self.path_for(url);
        if let Ok(b) = tokio::fs::read(&path).await {
            return Ok(b);
        }
        let _slot = self.fetch_slots.acquire().await.map_err(|e| e.to_string())?;
        if let Ok(b) = tokio::fs::read(&path).await {
            return Ok(b); // fetched by a concurrent request meanwhile
        }
        let resp = self.client.get(url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }
        let raw = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
        let small = tokio::task::spawn_blocking(move || shrink(raw, THUMB_WIDTH)).await.map_err(|e| e.to_string())?;
        write_atomic(&path, &small).await.map_err(|e| e.to_string())?;
        Ok(small)
    }

    pub fn info(&self) -> CacheInfo {
        let mut info = CacheInfo { bytes: 0, files: 0 };
        if let Ok(rd) = std::fs::read_dir(&self.dir) {
            for e in rd.flatten() {
                if let Ok(m) = e.metadata() {
                    if m.is_file() {
                        info.bytes += m.len();
                        info.files += 1;
                    }
                }
            }
        }
        info
    }

    pub fn clear(&self) -> std::io::Result<()> {
        if let Ok(rd) = std::fs::read_dir(&self.dir) {
            for e in rd.flatten() {
                if e.path().extension().is_some_and(|x| x == "img" || x == "tmp") {
                    std::fs::remove_file(e.path())?;
                }
            }
        }
        Ok(())
    }

    /// Protocol handler body.
    pub async fn respond(&self, request_path: &str, server_base: &str) -> Response<Vec<u8>> {
        let url = url_from_path(request_path);
        let reply = |status: StatusCode, ctype: &str, body: Vec<u8>| {
            Response::builder()
                .status(status)
                .header(header::CONTENT_TYPE, ctype)
                .header(header::CACHE_CONTROL, "max-age=604800")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(body)
                .unwrap()
        };
        if !allowed(&url, server_base) {
            return reply(StatusCode::FORBIDDEN, "text/plain", b"not an allowed image url".to_vec());
        }
        match self.get(&url).await {
            Ok(bytes) => reply(StatusCode::OK, sniff_content_type(&bytes), bytes),
            Err(e) => reply(StatusCode::BAD_GATEWAY, "text/plain", e.into_bytes()),
        }
    }
}

async fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    let tmp = path.with_extension("tmp");
    tokio::fs::write(&tmp, bytes).await?;
    tokio::fs::rename(&tmp, path).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jpeg(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 255) as u8, (y % 255) as u8, 90]));
        let mut out = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img)
            .write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 95))
            .unwrap();
        out.into_inner()
    }

    #[test]
    fn shrinks_large_keeps_small() {
        let big = jpeg(1200, 1600);
        let small = shrink(big.clone(), 480);
        let img = image::load_from_memory(&small).unwrap();
        assert_eq!((img.width(), img.height()), (480, 640));
        assert!(small.len() < big.len());
        let tiny = jpeg(200, 300);
        assert_eq!(shrink(tiny.clone(), 480), tiny);
        assert_eq!(shrink(b"not an image".to_vec(), 480), b"not an image");
    }

    #[test]
    fn keys_urls_and_types() {
        assert_eq!(cache_key("a"), "af63dc4c8601ec8c");
        assert_ne!(cache_key("a"), cache_key("b"));
        assert_eq!(url_from_path("/http%3A%2F%2F172.16.50.8%2Fx%2Fa_VL_.jpg"), "http://172.16.50.8/x/a_VL_.jpg");
        assert!(allowed("http://172.16.50.8/DHAKA/a.jpg", "http://172.16.50.8"));
        assert!(!allowed("http://172.16.50.80/a.jpg", "http://172.16.50.8"));
        assert!(!allowed("file:///etc/passwd", "http://172.16.50.8"));
        assert_eq!(sniff_content_type(&jpeg(2, 2)), "image/jpeg");
        assert_eq!(sniff_content_type(b"\x89PNG...."), "image/png");
    }

    #[tokio::test]
    async fn fetches_once_then_serves_from_disk() {
        let srv = crate::download::transfer::test_server::start(jpeg(1000, 1000), Default::default()).await;
        let dir = std::env::temp_dir().join(format!("ixg-img-{}", std::process::id()));
        let cache = ImageCache::new(dir.clone());
        let url = format!("{}/cover.jpg", srv.base);
        let path = format!("/{}", percent_encoding::utf8_percent_encode(&url, percent_encoding::NON_ALPHANUMERIC));
        let r = cache.respond(&path, &srv.base).await;
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(image::load_from_memory(r.body()).unwrap().width(), 480);
        let r2 = cache.respond(&path, &srv.base).await;
        assert_eq!(r2.body(), r.body());
        assert_eq!(srv.requests.load(std::sync::atomic::Ordering::SeqCst), 1, "second hit served from disk");
        assert_eq!(cache.info().files, 1);
        assert_eq!(cache.respond(&path, "http://other").await.status(), StatusCode::FORBIDDEN);
        cache.clear().unwrap();
        assert_eq!(cache.info().files, 0);
        let _ = std::fs::remove_dir_all(dir);
    }
}
