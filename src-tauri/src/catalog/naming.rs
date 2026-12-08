//! Parse release folder names from the server into title / edition / repacker.
//!
//! Folder names are hand-made and inconsistent, e.g.
//!   `Elden Ring-Shadow of the Erdtree - Deluxe Edition-DODI (PC)`
//!   `Fall Guys [Epic Games Launcher Backup] (PC) [No Crack]`
//!   `Nioh 2 - Complete Edition (v1.25+3 DLC's+Multiplayer) [FitGirl Repack]`
//!   `Project.AETHER.First.Contact-CODEX`
//! The parser is heuristic; `norm_title` groups releases of the same game.

use std::sync::LazyLock;

use regex::Regex;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ParsedName {
    /// Human title, e.g. "Elden Ring: Shadow of the Erdtree".
    pub display_title: String,
    /// Grouping / search key, e.g. "elden ring shadow of the erdtree".
    pub norm_title: String,
    pub edition: Option<String>,
    pub repacker: Option<String>,
    /// Bracket tags such as "Epic Games Launcher Backup, No Crack".
    pub source_tag: Option<String>,
    pub platform: Option<String>,
}

/// Release groups / repackers seen on the server (matched case-insensitively).
const REPACKERS: &[&str] = &[
    "DODI", "DODl", "FitGirl", "ElAmigos", "GOG", "CODEX", "FLT", "P2P", "PROPHET", "RELOADED",
    "GoldBerg", "TENOKE", "SKIDROW", "CPY", "Razor1911", "EMPRESS", "RUNE", "PLAZA", "0xdeadc0de",
    "0xdeadcode", "TiNYiSO", "STEAMPUNKS", "KaOs", "Canek77", "R.G.M", "Gnarly", "Zy10ded", "xatab",
    "SteamRIP", "seleZen", "nosTEAM", "IGG", "EMPRESS+Goldberg", "DOGE", "DEViANCE", "DELUSIONAL",
    "DARKSiDERS", "ALI213", "3DM", "Chronos", "HOODLUM", "SiMPLEX", "DINOByTES", "ANOMALY", "ACTiVATED",
    "POSTMORTEM", "HI2U", "VACE", "R.G. Mechanics", "SKIDROW-GOG",
];

const PLATFORMS: &[&str] = &["PC", "PC DVD", "PC-DVD"];

/// Words that, before "Edition", mark a trailing in-title edition ("Ryse Son of Rome Legendary Edition").
const EDITION_ADJ: &str = r"(?:Digital Deluxe|Game of the Year|Deluxe|Gold|GOLD|Legendary|Complete|Ultimate|Definitive|Premium|Enhanced|Special|Collector's|GOTY|Remastered|Anniversary|Standard|Director's|Super Deluxe|Platinum|Royal|Gotham|Zen|Full Clip)";

/// Hyphenated words that are part of a title, not a separator (lowercased).
const COMPOUNDS: &[&str] = &[
    "counter-strike", "half-life", "spider-man", "x-men", "pre-sequel", "sci-fi", "co-op", "pac-man",
    "re-volt", "hi-fi", "all-star", "all-stars", "t-rex", "ultra-violence", "re-elected",
    "ex-machina", "wolfenstein-the", "rock-n", "n-roll",
];

static RE_TRAIL_GROUP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s*(\[[^\[\]]*[\])]|\([^()]*\))\s*$").unwrap());
static RE_REPACK_TAG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(.+?)\s+repack$").unwrap());
static RE_NOTE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(v\d|build\b|inc\b|incl\b)|dlc|emu\b|multiplayer|update").unwrap()
});
static RE_SCENE_NOISE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(\s+incl\b.*$|\s+v\d+(\.\d+)+\S*.*$|[\s.]+(proper|repack|multi\d+)\b)").unwrap()
});
static RE_EDITION_SEG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)^(?:(?:\S+\s+){0,4}(?:edition|cut|pack)|complete|goty|remastered|definitive|early access|ultimate|deluxe|gold|premium|enhanced|anniversary|dlc|(?:\S+\s+){0,3}dlc)$",
    )
    .unwrap()
});
static RE_EDITION_IN_TITLE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!(r"^(.+?)\s+({EDITION_ADJ}\s+Edition)$")).unwrap());
static RE_SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static RE_NON_ALNUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^\p{L}\p{N}]+").unwrap());

fn known_repacker(tok: &str) -> Option<&'static str> {
    let t = tok.trim();
    REPACKERS.iter().copied().find(|r| r.eq_ignore_ascii_case(t))
}

fn collapse(s: &str) -> String {
    RE_SPACE.replace_all(s.trim(), " ").into_owned()
}

/// Lowercase alnum-only key used for grouping and search.
pub fn normalize_title(s: &str) -> String {
    let s = s.to_lowercase().replace('&', " and ").replace(['\'', '’'], "");
    collapse(&RE_NON_ALNUM.replace_all(&s, " "))
}

/// Byte offsets of '-' that act as title separators.
fn separator_hyphens(s: &str) -> Vec<usize> {
    let bytes = s.as_bytes();
    let mut out = Vec::new();
    for (i, _) in s.match_indices('-') {
        // " - " is always a separator.
        let spaced_before = i > 0 && bytes[i - 1] == b' ';
        let next = s[i + 1..].chars().next();
        let prev_word: String = s[..i].chars().rev().take_while(|c| !c.is_whitespace()).collect::<Vec<_>>().into_iter().rev().collect();
        let next_word: String = s[i + 1..].chars().take_while(|c| !c.is_whitespace()).collect();
        if spaced_before {
            out.push(i);
            continue;
        }
        let Some(next) = next else { continue };
        if next.is_lowercase() {
            continue; // turn-based, beat-em
        }
        if prev_word.chars().count() == 1 && prev_word.chars().all(|c| c.is_alphabetic()) {
            continue; // X-Men, R-Type
        }
        let compound = format!("{}-{}", prev_word.to_lowercase(), next_word.to_lowercase());
        if COMPOUNDS.iter().any(|c| compound.starts_with(c) || compound.ends_with(c)) {
            continue;
        }
        out.push(i);
    }
    out
}

fn split_segments(s: &str) -> Vec<String> {
    let mut segs = Vec::new();
    let mut last = 0;
    for i in separator_hyphens(s) {
        segs.push(s[last..i].to_string());
        last = i + 1;
    }
    segs.push(s[last..].to_string());
    segs.into_iter().map(|x| collapse(&x)).filter(|x| !x.is_empty()).collect()
}

pub fn parse_folder_name(raw: &str) -> ParsedName {
    let mut out = ParsedName::default();
    let mut tags: Vec<String> = Vec::new();
    let mut s = collapse(raw);

    // 1. Peel trailing [..] / (..) groups (also malformed "[PC)").
    loop {
        let Some(m) = RE_TRAIL_GROUP.captures(&s) else { break };
        let whole = m.get(0).unwrap();
        let g = m.get(1).unwrap().as_str();
        let inner = g[1..g.len() - 1].trim();
        if PLATFORMS.iter().any(|p| p.eq_ignore_ascii_case(inner)) {
            out.platform.get_or_insert_with(|| "PC".to_string());
        } else if let Some(c) = RE_REPACK_TAG.captures(inner) {
            out.repacker.get_or_insert_with(|| c[1].trim().to_string());
        } else if let Some(r) = known_repacker(inner) {
            out.repacker.get_or_insert_with(|| r.to_string());
        } else if RE_NOTE.is_match(inner) {
            // version / DLC notes: drop
        } else if !inner.is_empty() {
            tags.insert(0, inner.to_string());
        }
        s = s[..whole.start()].trim_end().to_string();
    }
    s = s.trim_end_matches(['-', ' ']).to_string();

    // 2. Trailing "-REPACKER" / " - REPACKER".
    if let Some(pos) = s.rfind('-') {
        if let Some(r) = known_repacker(&s[pos + 1..]) {
            if out.repacker.is_none() {
                out.repacker = Some(r.to_string());
            }
            s = s[..pos].trim_end_matches(['-', ' ']).to_string();
        }
    }

    // 3. Dotted / underscored / all-hyphen scene names.
    if !s.contains(' ') {
        if s.matches('.').count() >= 2 || s.contains('_') {
            s = s.replace(['.', '_'], " ");
        } else if s.matches('-').count() >= 2 {
            s = s.replace('-', " ");
        }
    }
    s = collapse(&RE_SCENE_NOISE.replace(&s, ""));

    // 4. Title / subtitle / edition segments.
    let segs = split_segments(&s);
    let mut iter = segs.into_iter();
    let mut title = iter.next().unwrap_or_default();
    let mut subs = Vec::new();
    let mut editions = Vec::new();
    for seg in iter {
        if RE_EDITION_SEG.is_match(&seg) {
            editions.push(seg);
        } else if editions.is_empty() {
            subs.push(seg);
        } else {
            editions.push(seg);
        }
    }
    // Edition glued to the end of the last title part.
    let target = subs.last_mut().unwrap_or(&mut title);
    if editions.is_empty() {
        if let Some(c) = RE_EDITION_IN_TITLE.captures(target) {
            editions.push(c[2].to_string());
            *target = c[1].to_string();
        }
    }
    // "Euro Truck Simulator 2+BD Map": extras after '+' are an edition.
    if let Some((base, extra)) = title.split_once('+') {
        if !base.trim().is_empty() && !extra.trim().is_empty() {
            editions.insert(0, extra.trim().to_string());
            title = base.trim().to_string();
        }
    }

    let mut display = title;
    for (i, sub) in subs.into_iter().enumerate() {
        display.push_str(if i == 0 { ": " } else { " - " });
        display.push_str(&sub);
    }
    if display.is_empty() {
        display = collapse(raw);
    }
    out.norm_title = normalize_title(&display);
    out.display_title = display;
    if !editions.is_empty() {
        out.edition = Some(editions.join(" - "));
    }
    if !tags.is_empty() {
        out.source_tag = Some(tags.join(", "));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str) -> (String, Option<String>, Option<String>) {
        let r = parse_folder_name(s);
        (r.display_title, r.edition, r.repacker)
    }
    fn t(title: &str, ed: Option<&str>, rp: Option<&str>) -> (String, Option<String>, Option<String>) {
        (title.into(), ed.map(Into::into), rp.map(Into::into))
    }

    #[test]
    fn common_patterns() {
        let cases = [
            ("Elden Ring-Deluxe Edition-ElAmigos (PC)", t("Elden Ring", Some("Deluxe Edition"), Some("ElAmigos"))),
            ("Elden Ring-Shadow of the Erdtree - Deluxe Edition-DODI (PC)", t("Elden Ring: Shadow of the Erdtree", Some("Deluxe Edition"), Some("DODI"))),
            ("ELEX-GOG (PC)", t("ELEX", None, Some("GOG"))),
            ("Evil Dead-The Game-0xdeadc0de (PC)", t("Evil Dead: The Game", None, Some("0xdeadc0de"))),
            ("F.E.A.R. 2-Project Origin - Complete Pack-DODl (PC)", t("F.E.A.R. 2: Project Origin", Some("Complete Pack"), Some("DODl"))),
            ("Euro Truck Simulator 2+BD Map (PC)", t("Euro Truck Simulator 2", Some("BD Map"), None)),
            ("Empire-Total War Collection-ElAmigos (PC)", t("Empire: Total War Collection", None, Some("ElAmigos"))),
            ("Borderlands-The Pre-Sequel Remastered-PLAZA (PC)", t("Borderlands: The Pre-Sequel Remastered", None, Some("PLAZA"))),
            ("Counter-Strike - Global Offensive [Steam Backup] (PC) [No Crack]", t("Counter-Strike: Global Offensive", None, None)),
            ("Total War-Shogun 2 - Complete-PROPHET (PC)", t("Total War: Shogun 2", Some("Complete"), Some("PROPHET"))),
            ("Serious Sam 3-BFE Gold Edition-PROPHET (PC)", t("Serious Sam 3", Some("BFE Gold Edition"), Some("PROPHET"))),
            ("Frostpunk-Game of the Year Edition-seleZen (PC)", t("Frostpunk", Some("Game of the Year Edition"), Some("seleZen"))),
            ("Don Bradman Cricket 17 PROPER-CODEX (PC)", t("Don Bradman Cricket 17", None, Some("CODEX"))),
            ("Psychonauts 2 (PC)", t("Psychonauts 2", None, None)),
            ("Among Us-0xdeadcode (PC)", t("Among Us", None, Some("0xdeadcode"))),
        ];
        for (input, want) in cases {
            assert_eq!(p(input), want, "input: {input}");
        }
    }

    #[test]
    fn odd_patterns() {
        let cases = [
            ("Quantum Break [FitGirl Repack]", t("Quantum Break", None, Some("FitGirl"))),
            ("Quantum Break - Complete Edition (CODEX)", t("Quantum Break", Some("Complete Edition"), Some("CODEX"))),
            ("Project.AETHER.First.Contact-CODEX", t("Project AETHER First Contact", None, Some("CODEX"))),
            ("Prototype_2-FLT", t("Prototype 2", None, Some("FLT"))),
            ("Metal-Slug-Collection(PC DVD)", t("Metal Slug Collection", None, None)),
            ("MotoGP 20 - CODEX", t("MotoGP 20", None, Some("CODEX"))),
            ("One Piece World Seeker- Codex", t("One Piece World Seeker", None, Some("CODEX"))),
            ("Nioh 2 - Complete Edition (v1.25+3 DLC's+Multiplayer) [FitGirl Repack]", t("Nioh 2", Some("Complete Edition"), Some("FitGirl"))),
            ("Need for Speed - Most Wanted - Remastered Edition [DODI Repack]", t("Need for Speed: Most Wanted", Some("Remastered Edition"), Some("DODI"))),
            ("Outward - [DODI Repack]", t("Outward", None, Some("DODI"))),
            ("Assassin's Creed-Shadows - Premium Edition-DODI [PC)", t("Assassin's Creed: Shadows", Some("Premium Edition"), Some("DODI"))),
            ("Project CARS 2 Deluxe Edition v7.1.0.1.1108 Incl 5 DLC", t("Project CARS 2", Some("Deluxe Edition"), None)),
            ("Ryse Son of Rome Legendary Edition [FitGirl Repack]", t("Ryse Son of Rome", Some("Legendary Edition"), Some("FitGirl"))),
            ("Need for Speed Shift 2 - Unleashed (RELOADED)", t("Need for Speed Shift 2: Unleashed", None, Some("RELOADED"))),
            ("One.Piece.Pirate.Warriors.3.PROPER-CODEX", t("One Piece Pirate Warriors 3", None, Some("CODEX"))),
        ];
        for (input, want) in cases {
            assert_eq!(p(input), want, "input: {input}");
        }
    }

    #[test]
    fn tags_and_platform() {
        let r = parse_folder_name("Fall Guys [Epic Games Launcher Backup] (PC) [No Crack]");
        assert_eq!(r.display_title, "Fall Guys");
        assert_eq!(r.source_tag.as_deref(), Some("Epic Games Launcher Backup, No Crack"));
        assert_eq!(r.platform.as_deref(), Some("PC"));
        assert_eq!(r.repacker, None);
    }

    #[test]
    fn grouping_keys_match() {
        let a = parse_folder_name("ONE PIECE - World Seeker [FitGirl Repack]").norm_title;
        let b = parse_folder_name("One Piece World Seeker- Codex").norm_title;
        assert_eq!(a, b);
        let a = parse_folder_name("Euro Truck Simulator 2-ElAmigos (PC)").norm_title;
        let b = parse_folder_name("Euro Truck Simulator 2+BD Map (PC)").norm_title;
        assert_eq!(a, b);
        assert_eq!(normalize_title("Fast & Furious: Showdown"), "fast and furious showdown");
    }

    /// Every real folder name parses to something sane.
    #[test]
    fn all_server_names_sane() {
        let names = include_str!("../../tests/fixtures/pc_folder_names.txt");
        for n in names.lines().filter(|l| !l.trim().is_empty()) {
            let r = parse_folder_name(n);
            assert!(!r.display_title.is_empty(), "{n}");
            assert!(!r.norm_title.is_empty(), "{n}");
            assert!(!r.display_title.ends_with(['-', ':', ' ']), "{n} -> {}", r.display_title);
            assert!(!r.display_title.contains(['[', ']']), "{n} -> {}", r.display_title);
        }
    }
}

#[cfg(test)]
mod dump {
    /// `cargo test --lib dump_names -- --ignored --nocapture` prints every parse for review.
    #[test]
    #[ignore]
    fn dump_names() {
        for n in include_str!("../../tests/fixtures/pc_folder_names.txt").lines().filter(|l| !l.is_empty()) {
            let r = super::parse_folder_name(n);
            println!("{n}\t=> {} | {} | {} | {}", r.display_title, r.edition.unwrap_or_default(), r.repacker.unwrap_or_default(), r.norm_title);
        }
    }
}
