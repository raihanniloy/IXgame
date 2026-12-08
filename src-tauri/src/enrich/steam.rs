//! Steam store API (unofficial, no key). Endpoints:
//!   search:  https://store.steampowered.com/api/storesearch/?term=..&cc=us&l=english
//!   details: https://store.steampowered.com/api/appdetails?appids=ID&cc=us&l=english
//! appdetails is rate limited (~200 requests / 5 min), hence the slower pace.

use std::collections::HashMap;
use std::sync::LazyLock;
use std::time::Duration;

use regex::Regex;
use serde::Deserialize;

use super::source::{Details, MetaApi, MetaError, Named, SearchHit};

pub const STORE_BASE: &str = "https://store.steampowered.com";
/// Pause between games (search + details = 2 requests).
pub const PACE: Duration = Duration::from_millis(1600);

pub fn store_url(app_id: i64) -> String {
    format!("{STORE_BASE}/app/{app_id}")
}

pub struct SteamClient {
    http: reqwest::Client,
    base: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SearchResp {
    items: Vec<SearchItem>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SearchItem {
    id: i64,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    tiny_image: Option<String>,
}

#[derive(Deserialize)]
struct AppEnvelope {
    success: bool,
    data: Option<AppData>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AppData {
    steam_appid: i64,
    name: String,
    short_description: String,
    about_the_game: String,
    header_image: Option<String>,
    background_raw: Option<String>,
    genres: Vec<Genre>,
    screenshots: Vec<Screenshot>,
    release_date: Option<ReleaseDate>,
    metacritic: Option<Metacritic>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Genre {
    description: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Screenshot {
    path_full: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ReleaseDate {
    date: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Metacritic {
    score: i64,
}

impl SteamClient {
    pub fn new() -> Result<Self, MetaError> {
        Self::with_base(STORE_BASE)
    }

    pub fn with_base(base: &str) -> Result<Self, MetaError> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(30))
            .user_agent(concat!("IXgame/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| MetaError::Other(e.to_string()))?;
        Ok(Self { http, base: base.trim_end_matches('/').to_string() })
    }

    async fn get_json<T: for<'de> Deserialize<'de>>(&self, path: &str, q: &[(&str, String)]) -> Result<T, MetaError> {
        let resp = self
            .http
            .get(format!("{}{path}", self.base))
            .query(q)
            .send()
            .await
            .map_err(|e| MetaError::Other(format!("network: {e}")))?;
        match resp.status().as_u16() {
            200 => {}
            429 | 403 => return Err(MetaError::RateLimited),
            404 => return Err(MetaError::NotFound),
            s => return Err(MetaError::Other(format!("Steam HTTP {s}"))),
        }
        let text = resp.text().await.map_err(|e| MetaError::Other(format!("read: {e}")))?;
        // Steam answers rate-limited appdetails calls with 200 + "null".
        if text.trim() == "null" || text.trim().is_empty() {
            return Err(MetaError::RateLimited);
        }
        serde_json::from_str(&text).map_err(|e| MetaError::Other(format!("bad Steam response: {e}")))
    }
}

fn parse_search(resp: SearchResp) -> Vec<SearchHit> {
    resp.items
        .into_iter()
        .filter(|i| i.kind == "app")
        .map(|i| SearchHit {
            id: i.id,
            slug: i.id.to_string(),
            name: i.name,
            background_image: i.tiny_image,
            ..Default::default()
        })
        .collect()
}

fn parse_details(id: i64, body: HashMap<String, AppEnvelope>) -> Result<Details, MetaError> {
    let env = body.into_values().next().ok_or(MetaError::NotFound)?;
    let d = match (env.success, env.data) {
        (true, Some(d)) => d,
        _ => return Err(MetaError::NotFound),
    };
    let about = html_to_text(&d.about_the_game);
    let description = if about.len() > d.short_description.len() { about } else { html_to_text(&d.short_description) };
    let metacritic = d.metacritic.map(|m| m.score).filter(|s| *s > 0);
    Ok(Details {
        id: if d.steam_appid > 0 { d.steam_appid } else { id },
        slug: id.to_string(),
        name: d.name,
        description_raw: Some(description).filter(|s| !s.is_empty()),
        released: d.release_date.map(|r| r.date).filter(|s| !s.is_empty()),
        // Steam has no star rating here; map Metacritic 0-100 onto 0-5.
        rating: metacritic.map(|m| (m as f64 / 20.0 * 10.0).round() / 10.0),
        metacritic,
        background_image: d.background_raw.or(d.header_image),
        genres: d.genres.into_iter().map(|g| Named { name: g.description }).collect(),
        screenshots: d.screenshots.into_iter().map(|s| s.path_full).filter(|s| !s.is_empty()).take(12).collect(),
    })
}

static RE_BREAK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<br\s*/?>|</p>|</h\d>|</ul>|<p[^>]*>").unwrap());
static RE_LI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<li[^>]*>").unwrap());
static RE_TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_BLANKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n[ \t]*\n(\s*\n)+").unwrap());

/// Steam descriptions are HTML; keep paragraphs, drop markup.
pub fn html_to_text(html: &str) -> String {
    let s = RE_BREAK.replace_all(html, "\n");
    let s = RE_LI.replace_all(&s, "\n• ");
    let s = RE_TAG.replace_all(&s, "");
    let s = s
        .replace("&nbsp;", " ")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&");
    let lines: Vec<&str> = s.lines().map(str::trim).collect();
    RE_BLANKS.replace_all(lines.join("\n").trim(), "\n\n").into_owned()
}

impl MetaApi for SteamClient {
    fn has_platform_filter(&self) -> bool {
        false
    }

    async fn search(&self, query: &str, _pc_only: bool) -> Result<Vec<SearchHit>, MetaError> {
        let resp: SearchResp = self
            .get_json("/api/storesearch/", &[("term", query.to_string()), ("cc", "us".into()), ("l", "english".into())])
            .await?;
        Ok(parse_search(resp))
    }

    async fn details(&self, id: i64) -> Result<Details, MetaError> {
        let body: HashMap<String, AppEnvelope> = self
            .get_json("/api/appdetails", &[("appids", id.to_string()), ("cc", "us".into()), ("l", "english".into())])
            .await?;
        parse_details(id, body)
    }

    async fn screenshots(&self, id: i64) -> Result<Vec<String>, MetaError> {
        Ok(self.details(id).await?.screenshots)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::enrich::source::best_match;

    #[test]
    fn parses_search_fixture() {
        let r: SearchResp = serde_json::from_str(include_str!("../../tests/fixtures/steam_search_elden.json")).unwrap();
        let hits = parse_search(r);
        assert_eq!(hits[0].name, "ELDEN RING");
        assert_eq!(best_match("Elden Ring", &hits).unwrap().id, 1245620);
        assert_eq!(best_match("Elden Ring: Nightreign", &hits).unwrap().id, 2622380);
        assert_eq!(best_match("Elden Ring: Shadow of the Erdtree", &hits).unwrap().id, 2778580);
    }

    #[test]
    fn parses_appdetails_fixture() {
        let body: HashMap<String, AppEnvelope> =
            serde_json::from_str(include_str!("../../tests/fixtures/steam_appdetails_1245620.json")).unwrap();
        let d = parse_details(1245620, body).unwrap();
        assert_eq!(d.name, "ELDEN RING");
        assert_eq!(d.genres.iter().map(|g| g.name.as_str()).collect::<Vec<_>>()[..2], ["Action", "RPG"]);
        assert_eq!(d.metacritic, Some(94));
        assert_eq!(d.rating, Some(4.7));
        assert_eq!(d.released.as_deref(), Some("Feb 24, 2022"));
        assert!(!d.screenshots.is_empty() && d.screenshots[0].contains("1920x1080"));
        let desc = d.description_raw.unwrap();
        assert!(desc.starts_with("THE CRITICALLY ACCLAIMED FANTASY ACTION RPG\n"), "{}", &desc[..80]);
        assert!(!desc.contains('<'));
    }

    #[test]
    fn missing_app_is_not_found() {
        let body: HashMap<String, AppEnvelope> = serde_json::from_str(r#"{"1":{"success":false}}"#).unwrap();
        assert!(matches!(parse_details(1, body), Err(MetaError::NotFound)));
    }

    #[test]
    fn html_cleanup() {
        assert_eq!(
            html_to_text("<strong>Hi</strong><br><ul><li>One &amp; two</li><li>Three</li></ul><p>End&nbsp;x</p>"),
            "Hi\n\n• One & two\n• Three\n\nEnd x"
        );
    }
}

