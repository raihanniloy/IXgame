//! RAWG.io client. Docs: https://api.rawg.io/docs/ — free key, attribution required.

use std::time::Duration;

use serde::Deserialize;

use super::source::{Details, MetaApi, MetaError, Page, SearchHit, Shot};

pub const API_BASE: &str = "https://api.rawg.io/api";
/// RAWG platform id for PC.
pub const PLATFORM_PC: u32 = 4;

pub struct RawgClient {
    http: reqwest::Client,
    base: String,
    key: String,
}

impl RawgClient {
    pub fn new(key: &str) -> Result<Self, MetaError> {
        Self::with_base(API_BASE, key)
    }

    pub fn with_base(base: &str, key: &str) -> Result<Self, MetaError> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(30))
            .user_agent(concat!("IXgame/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| MetaError::Other(e.to_string()))?;
        Ok(Self { http, base: base.trim_end_matches('/').to_string(), key: key.trim().to_string() })
    }

    async fn get<T: for<'de> Deserialize<'de>>(&self, path: &str, query: &[(&str, String)]) -> Result<T, MetaError> {
        let mut q: Vec<(&str, String)> = vec![("key", self.key.clone())];
        q.extend_from_slice(query);
        let resp = self
            .http
            .get(format!("{}{path}", self.base))
            .query(&q)
            .send()
            .await
            .map_err(|e| MetaError::Other(format!("network: {e}")))?;
        match resp.status().as_u16() {
            200 => resp.json::<T>().await.map_err(|e| MetaError::Other(format!("bad response: {e}"))),
            401 | 403 => Err(MetaError::Unauthorized),
            404 => Err(MetaError::NotFound),
            429 => Err(MetaError::RateLimited),
            s => Err(MetaError::Other(format!("HTTP {s}"))),
        }
    }
}

impl MetaApi for RawgClient {
    async fn search(&self, query: &str, pc_only: bool) -> Result<Vec<SearchHit>, MetaError> {
        let mut q = vec![("search", query.to_string()), ("page_size", "10".to_string())];
        if pc_only {
            q.push(("platforms", PLATFORM_PC.to_string()));
            q.push(("search_precise", "true".to_string()));
        }
        Ok(self.get::<Page<SearchHit>>("/games", &q).await?.results)
    }

    async fn details(&self, id: i64) -> Result<Details, MetaError> {
        self.get(&format!("/games/{id}"), &[]).await
    }

    async fn screenshots(&self, id: i64) -> Result<Vec<String>, MetaError> {
        let p: Page<Shot> = self.get(&format!("/games/{id}/screenshots"), &[("page_size", "12".to_string())]).await?;
        Ok(p.results.into_iter().map(|s| s.image).collect())
    }
}

