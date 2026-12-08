//! Metadata sources (Steam, RAWG): shared types, trait and title matching.

use std::collections::HashSet;
use std::future::Future;

use serde::{Deserialize, Serialize};

use crate::catalog::naming::normalize_title;

/// Minimum score to accept an automatic match.
pub const MATCH_THRESHOLD: f64 = 0.75;

#[derive(Debug, thiserror::Error)]
pub enum MetaError {
    #[error("API key is invalid or missing")]
    Unauthorized,
    #[error("rate limit hit")]
    RateLimited,
    #[error("not found")]
    NotFound,
    #[error("{0}")]
    Other(String),
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct Named {
    pub name: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct Shot {
    pub image: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default)]
pub struct SearchHit {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub released: Option<String>,
    pub background_image: Option<String>,
    pub rating: Option<f64>,
    pub metacritic: Option<i64>,
    pub genres: Vec<Named>,
    pub short_screenshots: Vec<Shot>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default)]
pub struct Details {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub description_raw: Option<String>,
    pub released: Option<String>,
    pub background_image: Option<String>,
    pub rating: Option<f64>,
    pub metacritic: Option<i64>,
    pub genres: Vec<Named>,
    /// Filled by sources whose details include screenshots (Steam).
    #[serde(skip)]
    pub screenshots: Vec<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Page<T> {
    pub results: Vec<T>,
}

/// What we store per game.
#[derive(Debug, Clone, PartialEq)]
pub struct Meta {
    pub rawg_id: i64,
    pub slug: String,
    pub description: Option<String>,
    pub genres: Vec<String>,
    pub released: Option<String>,
    pub rating: Option<f64>,
    pub metacritic: Option<i64>,
    pub background_url: Option<String>,
    pub screenshots: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Candidate {
    pub id: i64,
    pub name: String,
    pub released: Option<String>,
    pub background_image: Option<String>,
    pub rating: Option<f64>,
}

impl From<&SearchHit> for Candidate {
    fn from(h: &SearchHit) -> Self {
        Self {
            id: h.id,
            name: h.name.clone(),
            released: h.released.clone(),
            background_image: h.background_image.clone(),
            rating: h.rating.filter(|r| *r > 0.0),
        }
    }
}

/// A metadata source; also lets the worker be tested with a fake.
pub trait MetaApi: Send + Sync {
    /// Whether `search(_, pc_only = true)` filters differently from `false`
    /// (if not, the second fallback search is skipped).
    fn has_platform_filter(&self) -> bool {
        true
    }
    fn search(&self, query: &str, pc_only: bool) -> impl Future<Output = Result<Vec<SearchHit>, MetaError>> + Send;
    fn details(&self, id: i64) -> impl Future<Output = Result<Details, MetaError>> + Send;
    fn screenshots(&self, id: i64) -> impl Future<Output = Result<Vec<String>, MetaError>> + Send;
}

// ---------------------------------------------------------------- matching

fn tokens(s: &str) -> HashSet<String> {
    let n = normalize_title(s);
    let mut t: HashSet<String> = n.split_whitespace().map(str::to_string).collect();
    t.remove("the");
    t
}

/// Similarity of our title to a RAWG name, 0..=1. `rank` = position in RAWG results.
pub fn score(title: &str, candidate: &str, rank: usize) -> f64 {
    let (a, b) = (normalize_title(title), normalize_title(candidate));
    if a == b {
        return 1.0;
    }
    let (ta, tb) = (tokens(title), tokens(candidate));
    if ta.is_empty() || tb.is_empty() {
        return 0.0;
    }
    let inter = ta.intersection(&tb).count() as f64;
    let mut s = 2.0 * inter / (ta.len() + tb.len()) as f64;
    // "Fall Guys" vs "Fall Guys: Ultimate Knockout" — trust RAWG's top results.
    if rank <= 1 && ta.is_subset(&tb) {
        s = s.max(0.8);
    }
    s
}

pub fn best_match<'a>(title: &str, hits: &'a [SearchHit]) -> Option<&'a SearchHit> {
    let mut best: Option<(f64, &SearchHit)> = None;
    for (rank, h) in hits.iter().enumerate() {
        let s = score(title, &h.name, rank);
        if s >= MATCH_THRESHOLD && best.is_none_or(|(bs, _)| s > bs) {
            best = Some((s, h));
        }
    }
    best.map(|(_, h)| h)
}

fn meta_from(d: Details, screenshots: Vec<String>) -> Meta {
    let bg = d.background_image.clone();
    Meta {
        rawg_id: d.id,
        slug: d.slug,
        description: d.description_raw.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        genres: d.genres.into_iter().map(|g| g.name).collect(),
        released: d.released,
        rating: d.rating.filter(|r| *r > 0.0),
        metacritic: d.metacritic.filter(|m| *m > 0),
        screenshots: screenshots.into_iter().filter(|s| Some(s) != bg.as_ref()).collect(),
        background_url: bg,
    }
}

/// Find and fetch metadata for one title. `Ok(None)` = no confident match.
pub async fn lookup<A: MetaApi>(api: &A, title: &str) -> Result<Option<Meta>, MetaError> {
    let mut hits = api.search(title, true).await?;
    let mut hit = best_match(title, &hits).cloned();
    if hit.is_none() && api.has_platform_filter() {
        hits = api.search(title, false).await?;
        hit = best_match(title, &hits).cloned();
    }
    let Some(hit) = hit else { return Ok(None) };
    let mut details = api.details(hit.id).await?;
    let shots = if details.screenshots.is_empty() {
        hit.short_screenshots.into_iter().map(|s| s.image).collect()
    } else {
        std::mem::take(&mut details.screenshots)
    };
    Ok(Some(meta_from(details, shots)))
}

/// Metadata for an explicit RAWG id (manual match).
pub async fn fetch_by_id<A: MetaApi>(api: &A, id: i64) -> Result<Meta, MetaError> {
    let mut details = api.details(id).await?;
    let shots = if details.screenshots.is_empty() { api.screenshots(id).await? } else { std::mem::take(&mut details.screenshots) };
    Ok(meta_from(details, shots))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    pub fn hit(id: i64, name: &str) -> SearchHit {
        SearchHit {
            id,
            slug: name.to_lowercase().replace(' ', "-"),
            name: name.into(),
            background_image: Some(format!("https://media.rawg.io/media/games/{id}/bg.jpg")),
            short_screenshots: vec![
                Shot { image: format!("https://media.rawg.io/media/games/{id}/bg.jpg") },
                Shot { image: format!("https://media.rawg.io/media/screenshots/{id}/1.jpg") },
            ],
            ..Default::default()
        }
    }

    /// Fake API: search results keyed by lowercase query.
    #[derive(Default)]
    pub struct Fake {
        pub results: HashMap<String, Vec<SearchHit>>,
        pub fail: Mutex<Vec<MetaError>>,
        pub calls: AtomicUsize,
    }

    impl MetaApi for Fake {
        async fn search(&self, query: &str, _pc: bool) -> Result<Vec<SearchHit>, MetaError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if let Some(e) = self.fail.lock().unwrap().pop() {
                return Err(e);
            }
            Ok(self.results.get(&query.to_lowercase()).cloned().unwrap_or_default())
        }
        async fn details(&self, id: i64) -> Result<Details, MetaError> {
            Ok(Details {
                id,
                slug: format!("g{id}"),
                name: format!("Game {id}"),
                description_raw: Some(format!("About game {id}.")),
                rating: Some(4.2),
                metacritic: Some(0),
                genres: vec![Named { name: "Action".into() }, Named { name: "RPG".into() }],
                background_image: Some(format!("https://media.rawg.io/media/games/{id}/bg.jpg")),
                released: Some("2022-02-25".into()),
                screenshots: vec![],
            })
        }
        async fn screenshots(&self, id: i64) -> Result<Vec<String>, MetaError> {
            Ok(vec![format!("https://media.rawg.io/media/screenshots/{id}/9.jpg")])
        }
    }

    #[test]
    fn scoring() {
        assert_eq!(score("Assassin's Creed: Odyssey", "Assassin's Creed Odyssey", 3), 1.0);
        assert_eq!(score("Call of Duty: Black Ops - Cold War", "Call of Duty: Black Ops Cold War", 0), 1.0);
        assert!(score("Fall Guys", "Fall Guys: Ultimate Knockout", 0) >= MATCH_THRESHOLD);
        assert!(score("Fall Guys", "Fall Guys: Ultimate Knockout", 5) < MATCH_THRESHOLD, "subset bonus only for top hits");
        assert!(score("Elden Ring", "Elden Ring: Shadow of the Erdtree", 2) < MATCH_THRESHOLD);
        assert!(score("Need for Speed: Most Wanted 2012", "Need for Speed: Most Wanted", 0) >= MATCH_THRESHOLD);
        assert!(score("Evil West", "Wild West Dynasty", 0) < MATCH_THRESHOLD);
    }

    #[test]
    fn picks_exact_over_earlier_partial() {
        let hits = vec![hit(1, "Elden Ring: Shadow of the Erdtree"), hit(2, "Elden Ring"), hit(3, "Elden Ring Nightreign")];
        assert_eq!(best_match("Elden Ring", &hits).unwrap().id, 2);
        assert!(best_match("Totally Unknown Game", &hits).is_none());
    }

    #[tokio::test]
    async fn lookup_falls_back_and_builds_meta() {
        let mut f = Fake::default();
        f.results.insert("elden ring".into(), vec![hit(7, "Elden Ring")]);
        let m = lookup(&f, "Elden Ring").await.unwrap().unwrap();
        assert_eq!(m.rawg_id, 7);
        assert_eq!(m.genres, ["Action", "RPG"]);
        assert_eq!(m.metacritic, None, "0 means unknown");
        assert_eq!(m.screenshots, ["https://media.rawg.io/media/screenshots/7/1.jpg"], "background removed");
        assert!(lookup(&f, "Nothing Here").await.unwrap().is_none());
        assert_eq!(f.calls.load(Ordering::SeqCst), 3, "1 search for hit, 2 for miss (pc then all)");
    }

    #[test]
    fn parses_real_shapes() {
        let json = r#"{"count":1,"results":[{"id":326243,"slug":"elden-ring","name":"Elden Ring","released":"2022-02-25",
            "background_image":"https://media.rawg.io/media/games/b29/x.jpg","rating":4.39,"metacritic":94,
            "genres":[{"id":4,"name":"Action","slug":"action"}],"short_screenshots":[{"id":-1,"image":"https://a"}],
            "platforms":[{"platform":{"id":4,"name":"PC"}}],"tags":[]}]}"#;
        let p: Page<SearchHit> = serde_json::from_str(json).unwrap();
        assert_eq!(p.results[0].name, "Elden Ring");
        assert_eq!(p.results[0].genres[0].name, "Action");
        let d: Details = serde_json::from_str(r#"{"id":1,"slug":"x","name":"X","description_raw":"Hi","metacritic":null,"genres":[]}"#).unwrap();
        assert_eq!(d.description_raw.as_deref(), Some("Hi"));
    }
}
