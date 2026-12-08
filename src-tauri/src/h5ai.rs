//! Client for the h5ai directory index used by the ISP file server.
//!
//! Primary: the h5ai JSON API (`POST {"action":"get","items":{"href":..,"what":N}}`),
//! which returns a folder's subtree with exact byte sizes and ms timestamps.
//! Fallback: the `<div id="fallback">` HTML table each listing contains.

use std::time::Duration;

use percent_encoding::percent_decode_str;
use scraper::{Html, Selector};
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, thiserror::Error)]
pub enum H5aiError {
    #[error("network: {0}")]
    Http(#[from] reqwest::Error),
    #[error("unexpected response: {0}")]
    Format(String),
}

pub type H5aiResult<T> = Result<T, H5aiError>;

/// One entry: folders have `size == None` and an href ending in '/'.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Item {
    pub href: String,
    /// ms since epoch
    pub time: Option<i64>,
    pub size: Option<i64>,
}

impl Item {
    pub fn is_dir(&self) -> bool {
        self.href.ends_with('/')
    }
    /// Decoded last path segment.
    pub fn name(&self) -> String {
        name_of(&self.href)
    }
}

pub fn name_of(href: &str) -> String {
    let seg = href.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    percent_decode_str(seg).decode_utf8_lossy().into_owned()
}

/// Href of the parent folder (with trailing '/').
pub fn parent_of(href: &str) -> &str {
    let t = href.trim_end_matches('/');
    match t.rfind('/') {
        Some(i) => &t[..=i],
        None => "/",
    }
}

#[derive(Deserialize)]
struct GetResponse {
    items: Vec<Item>,
}

#[derive(Clone)]
pub struct Client {
    http: reqwest::Client,
    base_url: String,
}

impl Client {
    pub fn new(base_url: &str) -> H5aiResult<Self> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(180))
            .user_agent(concat!("IXgame/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Self { http, base_url: base_url.trim_end_matches('/').to_string() })
    }

    pub fn url(&self, href: &str) -> String {
        format!("{}{}", self.base_url, href)
    }

    /// JSON API. `what = 1`: the folder's children; `what = 2`: children plus grandchildren.
    /// The response also contains ancestor folders; callers filter by href prefix.
    pub async fn get_tree(&self, href: &str, what: u8) -> H5aiResult<Vec<Item>> {
        let body = json!({ "action": "get", "items": { "href": href, "what": what } });
        let resp = self.http.post(self.url(href)).json(&body).send().await?.error_for_status()?;
        let text = resp.text().await?;
        let parsed: GetResponse = serde_json::from_str(&text)
            .map_err(|e| H5aiError::Format(format!("h5ai json: {e}")))?;
        Ok(parsed.items)
    }

    /// HTML fallback: direct children of `href`.
    pub async fn list_html(&self, href: &str) -> H5aiResult<Vec<Item>> {
        let resp = self.http.get(self.url(href)).send().await?.error_for_status()?;
        let html = resp.text().await?;
        parse_fallback_html(&html)
    }
}

/// Direct children of `parent` among `items`.
pub fn children<'a>(items: &'a [Item], parent: &str) -> impl Iterator<Item = &'a Item> + 'a {
    let parent = parent.to_string();
    items.iter().filter(move |i| i.href != parent && i.href.starts_with(&parent) && parent_of(&i.href) == parent)
}

/// Parse h5ai's `<div id="fallback"><table>` listing.
pub fn parse_fallback_html(html: &str) -> H5aiResult<Vec<Item>> {
    let doc = Html::parse_document(html);
    let row_sel = Selector::parse("#fallback table tr").unwrap();
    let link_sel = Selector::parse("td.fb-n a").unwrap();
    let date_sel = Selector::parse("td.fb-d").unwrap();
    let size_sel = Selector::parse("td.fb-s").unwrap();
    let mut out = Vec::new();
    let mut saw_table = false;
    for row in doc.select(&row_sel) {
        saw_table = true;
        let Some(a) = row.select(&link_sel).next() else { continue };
        let Some(href) = a.value().attr("href") else { continue };
        if href == ".." || !href.starts_with('/') {
            continue;
        }
        let text = |sel: &Selector| row.select(sel).next().map(|e| e.text().collect::<String>()).unwrap_or_default();
        let time = parse_listing_date(text(&date_sel).trim());
        let size = text(&size_sel).trim().strip_suffix(" KB").and_then(|n| n.trim().parse::<i64>().ok()).map(|kb| kb * 1024);
        out.push(Item { href: href.to_string(), time, size: if href.ends_with('/') { None } else { size.or(Some(0)) } });
    }
    if !saw_table {
        return Err(H5aiError::Format("no h5ai fallback table".into()));
    }
    Ok(out)
}

/// "2024-07-11 01:55" (server local time, treated as UTC) -> ms epoch.
fn parse_listing_date(s: &str) -> Option<i64> {
    let (d, t) = s.split_once(' ')?;
    let mut dp = d.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, day) = (dp.next()??, dp.next()??, dp.next()??);
    let (hh, mm) = t.split_once(':')?;
    let (hh, mm) = (hh.parse::<i64>().ok()?, mm.parse::<i64>().ok()?);
    Some((days_from_civil(y, m, day) * 86_400 + hh * 3600 + mm * 60) * 1000)
}

/// Howard Hinnant's days-from-civil.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_parents() {
        let h = "/DHAKA-FLIX-8/PC%20Games/Evil%20West-FitGirl%20%28PC%29/";
        assert_eq!(name_of(h), "Evil West-FitGirl (PC)");
        assert_eq!(parent_of(h), "/DHAKA-FLIX-8/PC%20Games/");
        assert_eq!(parent_of("/a/b.rar"), "/a/");
    }

    #[test]
    fn children_filters_ancestors_and_grandchildren() {
        let mk = |h: &str| Item { href: h.into(), time: None, size: None };
        let items = vec![mk("/"), mk("/r/"), mk("/r/b/"), mk("/r/b/g/"), mk("/r/b/g/f.rar"), mk("/r/c/")];
        let c: Vec<_> = children(&items, "/r/b/").map(|i| i.href.as_str()).collect();
        assert_eq!(c, vec!["/r/b/g/"]);
    }

    #[test]
    fn parses_fallback_table() {
        let html = r#"<div id="fallback"><table><tr><th class="fb-n">Name</th></tr>
<tr><td class="fb-i"><img alt="folder-parent"/></td><td class="fb-n"><a href="..">Parent Directory</a></td><td class="fb-d"></td><td class="fb-s"></td></tr>
<tr><td class="fb-i"><img alt="folder"/></td><td class="fb-n"><a href="/x/Game%20A/">Game A</a></td><td class="fb-d">2024-07-11 01:55</td><td class="fb-s"></td></tr>
<tr><td class="fb-i"><img alt="file"/></td><td class="fb-n"><a href="/x/a.rar">a.rar</a></td><td class="fb-d">1970-01-02 00:00</td><td class="fb-s">769 KB</td></tr>
</table></div>"#;
        let items = parse_fallback_html(html).unwrap();
        assert_eq!(items.len(), 2);
        assert!(items[0].is_dir() && items[0].size.is_none());
        assert_eq!(items[1].size, Some(769 * 1024));
        assert_eq!(items[1].time, Some(86_400_000));
        assert!(parse_fallback_html("<html></html>").is_err());
    }
}
