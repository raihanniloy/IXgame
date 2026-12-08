//! Game metadata enrichment from an online source (Steam by default, or RAWG).

pub mod rawg;
pub mod source;
pub mod steam;
pub mod worker;

use std::time::Duration;

use source::{Details, MetaApi, MetaError, SearchHit};

/// The configured metadata source.
pub enum Source {
    Steam(steam::SteamClient),
    Rawg(rawg::RawgClient),
}

impl Source {
    pub fn name(&self) -> &'static str {
        match self {
            Source::Steam(_) => "steam",
            Source::Rawg(_) => "rawg",
        }
    }

    /// Delay between games.
    pub fn pace(&self) -> Duration {
        match self {
            Source::Steam(_) => steam::PACE,
            Source::Rawg(_) => Duration::from_millis(250),
        }
    }

    /// Public page for a matched game.
    pub fn page_url(source: &str, id: i64, slug: Option<&str>) -> Option<String> {
        match source {
            "steam" => Some(steam::store_url(id)),
            "rawg" => slug.map(|s| format!("https://rawg.io/games/{s}")),
            _ => None,
        }
    }
}

impl MetaApi for Source {
    fn has_platform_filter(&self) -> bool {
        match self {
            Source::Steam(c) => c.has_platform_filter(),
            Source::Rawg(c) => c.has_platform_filter(),
        }
    }
    async fn search(&self, q: &str, pc_only: bool) -> Result<Vec<SearchHit>, MetaError> {
        match self {
            Source::Steam(c) => c.search(q, pc_only).await,
            Source::Rawg(c) => c.search(q, pc_only).await,
        }
    }
    async fn details(&self, id: i64) -> Result<Details, MetaError> {
        match self {
            Source::Steam(c) => c.details(id).await,
            Source::Rawg(c) => c.details(id).await,
        }
    }
    async fn screenshots(&self, id: i64) -> Result<Vec<String>, MetaError> {
        match self {
            Source::Steam(c) => c.screenshots(id).await,
            Source::Rawg(c) => c.screenshots(id).await,
        }
    }
}
