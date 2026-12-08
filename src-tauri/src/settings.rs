//! Key/value app settings stored in SQLite with built-in defaults.

use std::collections::BTreeMap;

use rusqlite::{params, Connection};

use crate::error::{AppError, AppResult};

pub const SERVER_BASE_URL: &str = "server_base_url";
pub const CATALOG_ROOT: &str = "catalog_root";
pub const DOWNLOAD_DIR: &str = "download_dir";
pub const MAX_CONCURRENT_FILES: &str = "max_concurrent_files";
pub const RAWG_API_KEY: &str = "rawg_api_key";
pub const SYNC_INTERVAL_HOURS: &str = "sync_interval_hours";
pub const METADATA_SOURCE: &str = "metadata_source";
pub const AUTO_LIBRARY: &str = "auto_library";

pub const KEYS: &[&str] = &[
    SERVER_BASE_URL,
    CATALOG_ROOT,
    DOWNLOAD_DIR,
    MAX_CONCURRENT_FILES,
    RAWG_API_KEY,
    SYNC_INTERVAL_HOURS,
    METADATA_SOURCE,
    AUTO_LIBRARY,
];

/// Defaults; `download_dir` default depends on the OS and is passed in.
pub fn defaults(download_dir: &str) -> BTreeMap<String, String> {
    [
        (SERVER_BASE_URL, "http://172.16.50.8"),
        (CATALOG_ROOT, "/DHAKA-FLIX-8/PC%20Games/"),
        (DOWNLOAD_DIR, download_dir),
        (MAX_CONCURRENT_FILES, "2"),
        (RAWG_API_KEY, ""),
        (SYNC_INTERVAL_HOURS, "6"),
        (METADATA_SOURCE, "steam"),
        (AUTO_LIBRARY, "true"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect()
}

pub fn get_all(conn: &Connection, default_download_dir: &str) -> AppResult<BTreeMap<String, String>> {
    let mut out = defaults(default_download_dir);
    let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    for row in rows {
        let (k, v) = row?;
        out.insert(k, v);
    }
    Ok(out)
}

pub fn validate(key: &str, value: &str) -> AppResult<()> {
    let bad = |m: &str| Err(AppError::Invalid(format!("{key}: {m}")));
    match key {
        SERVER_BASE_URL => {
            if !(value.starts_with("http://") || value.starts_with("https://")) {
                return bad("must start with http:// or https://");
            }
        }
        CATALOG_ROOT => {
            if !value.starts_with('/') || !value.ends_with('/') {
                return bad("must start and end with '/'");
            }
        }
        DOWNLOAD_DIR => {
            if value.trim().is_empty() {
                return bad("must not be empty");
            }
        }
        MAX_CONCURRENT_FILES => match value.parse::<u32>() {
            Ok(1..=8) => {}
            _ => return bad("must be a number 1-8"),
        },
        SYNC_INTERVAL_HOURS => match value.parse::<u32>() {
            Ok(1..=720) => {}
            _ => return bad("must be a number 1-720"),
        },
        RAWG_API_KEY => {}
        METADATA_SOURCE => {
            if !matches!(value, "steam" | "rawg") {
                return bad("must be 'steam' or 'rawg'");
            }
        }
        AUTO_LIBRARY => {
            if !matches!(value, "true" | "false") {
                return bad("must be 'true' or 'false'");
            }
        }
        _ => return Err(AppError::Invalid(format!("unknown setting '{key}'"))),
    }
    Ok(())
}

pub fn set(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    let value = value.trim();
    validate(key, value)?;
    conn.execute(
        "INSERT INTO settings(key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    #[test]
    fn defaults_then_override() {
        let c = open_memory();
        let s = get_all(&c, "/tmp/dl").unwrap();
        assert_eq!(s[MAX_CONCURRENT_FILES], "2");
        assert_eq!(s[DOWNLOAD_DIR], "/tmp/dl");
        set(&c, MAX_CONCURRENT_FILES, "4").unwrap();
        assert_eq!(get_all(&c, "/tmp/dl").unwrap()[MAX_CONCURRENT_FILES], "4");
    }

    #[test]
    fn rejects_bad_values() {
        let c = open_memory();
        assert!(set(&c, MAX_CONCURRENT_FILES, "0").is_err());
        assert!(set(&c, SERVER_BASE_URL, "ftp://x").is_err());
        assert!(set(&c, CATALOG_ROOT, "no-slash").is_err());
        assert!(set(&c, "nope", "x").is_err());
        assert!(set(&c, METADATA_SOURCE, "igdb").is_err());
        assert_eq!(get_all(&c, "/d").unwrap()[METADATA_SOURCE], "steam");
    }
}
