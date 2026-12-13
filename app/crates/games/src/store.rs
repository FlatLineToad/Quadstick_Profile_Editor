//! A game's cover found **by its title**: among the installed Steam games ([`installed_cover`], local disk only) or on the
//! Steam store, over the network ([`store_cover`]). It is what a new profile gets when it is created with no image of its
//! own («Perfil nuevo» in Games); the user can change it later.
//!
//! ## The network
//!
//! [`store_cover`] is **the only network request of the app** (`app/README.md`, «La red»). It asks the store's search
//! (`https://store.steampowered.com/api/storesearch/`) for the title and, if a game there has that name
//! ([`same_game`]), Steam's image server (`https://shared.steamstatic.com`) for its portrait (`library_600x900.jpg`) or,
//! without it, its header (`header.jpg`). What goes out is the title and nothing else: no cookies, no identifier of the
//! PC or of the user. At most three requests.
//!
//! Every failure is `None` and nothing else: no network, a proxy that refuses, a status other than 200, an answer over its
//! cap, JSON that does not parse, no game with that name, an image that is neither a JPEG nor a PNG. The caller keeps the
//! profile without a cover, with no error.
//!
//! The requests go through [`Fetch`], so the logic is tested with a fake one; the real one is `WinHttp` (Windows).
//!
//! ## Which game has «that name»
//!
//! The store's search is fuzzy and sorts by relevance: «Hades» gives «Hades II» first. So the title has to **be** the
//! game's name, compared with [`title_key`] (case, accents kept, apostrophes and ™ ® © dropped, any other mark a space),
//! either the whole name or the part before its subtitle (`:`, ` - `, ` – `, ` — `): «The Witcher 3» is «The Witcher 3:
//! Wild Hunt», but «Minecraft» is not «Minecraft Dungeons» nor «Hades» «Hades II». A whole-name match wins over a
//! subtitle one, whatever the order.

use serde::Deserialize;

use crate::{CoverKind, Game, MAX_COVER, cover_kind, read_cover};

/// The store's search: its host and the cap of its answer (a page of results weighs ~5 KiB).
pub const SEARCH_HOST: &str = "store.steampowered.com";
pub const MAX_SEARCH: u64 = 512 * 1024;

/// Steam's image server, and the images asked for, from best to worst: the portrait (the 2:3 of the cards) and the header.
/// Both live at `store_item_assets/steam/apps/<appid>/` (checked on 2026-12-09: the path with a hash that the search gives
/// for its small capsule does not have them).
pub const IMAGE_HOST: &str = "shared.steamstatic.com";
pub const STORE_IMAGES: &[&str] = &["library_600x900.jpg", "header.jpg"];

/// An HTTPS `GET`. Implemented by `WinHttp` (Windows) and, in the tests, by a fake.
pub trait Fetch: Send + Sync {
    /// The body of `GET https://{host}{path}` if the answer is a 200 of at most `cap` bytes; `None` for anything else
    /// (no network, a timeout, another status, a longer body).
    fn get(&self, host: &str, path: &str, cap: u64) -> Option<Vec<u8>>;
}

/// Where a cover found by title comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoverOrigin {
    /// The cache of the Steam installed on this PC.
    Installed,
    /// The Steam store, over the network.
    Store,
}

/// A cover found by title: the image (a JPEG or a PNG of at most [`MAX_COVER`]), the Steam game it is from and where.
#[derive(Clone, PartialEq, Eq)]
pub struct FoundCover {
    pub bytes: Vec<u8>,
    pub kind: CoverKind,
    pub appid: u32,
    pub origin: CoverOrigin,
}

impl std::fmt::Debug for FoundCover {
    /// Without the bytes: a few hundred KiB in a failed assertion say nothing.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FoundCover")
            .field("bytes", &self.bytes.len())
            .field("kind", &self.kind)
            .field("appid", &self.appid)
            .field("origin", &self.origin)
            .finish()
    }
}

/// `text` reduced to what tells two names apart: lower case, the letters and digits kept (accents included), the
/// apostrophes and ™ ® © dropped («Baldur’s» is «baldurs»), and any other mark a single space between words.
pub fn title_key(text: &str) -> String {
    let mut words = String::new();
    for c in text.chars() {
        if matches!(c, '\'' | '’' | '‘' | '`' | '´' | '™' | '®' | '©') {
            continue;
        }
        if c.is_alphanumeric() {
            words.extend(c.to_lowercase());
        } else {
            words.push(' ');
        }
    }
    words.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The marks that start a subtitle in a game's name: «The Witcher 3: Wild Hunt», «Sekiro™: Shadows Die Twice - GOTY
/// Edition».
const SUBTITLE_MARKS: &[&str] = &[":", " - ", " – ", " — "];

/// `name` without its subtitle (the part from the first of [`SUBTITLE_MARKS`]), or `None` if it has none.
fn without_subtitle(name: &str) -> Option<&str> {
    SUBTITLE_MARKS
        .iter()
        .filter_map(|mark| name.find(mark))
        .min()
        .map(|at| &name[..at])
}

/// How a game's name matches a title.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Match {
    /// The title is the part before the name's subtitle.
    BeforeSubtitle,
    /// The title is the whole name.
    Whole,
}

/// Whether the game named `name` is the one the user means by `title` ([`title_key`]): the whole name, or the part before
/// its subtitle. `None` if neither, or if the title has nothing to compare (only marks or spaces).
pub fn same_game(title: &str, name: &str) -> Option<Match> {
    let key = title_key(title);
    if key.is_empty() {
        return None;
    }
    if title_key(name) == key {
        Some(Match::Whole)
    } else if without_subtitle(name).is_some_and(|head| title_key(head) == key) {
        Some(Match::BeforeSubtitle)
    } else {
        None
    }
}

/// The candidate `(appid, name)` that best matches `title`: the first whole-name match or, if none, the first that
/// matches before its subtitle.
fn best<'a>(candidates: impl IntoIterator<Item = (u32, &'a str)>, title: &str) -> Option<u32> {
    let mut before_subtitle = None;
    for (appid, name) in candidates {
        match same_game(title, name) {
            Some(Match::Whole) => return Some(appid),
            Some(Match::BeforeSubtitle) if before_subtitle.is_none() => {
                before_subtitle = Some(appid)
            }
            _ => {}
        }
    }
    before_subtitle
}

/// The cover of the installed game that `title` names ([`same_game`]), from Steam's cache on this PC. `None` if no
/// installed game has that name or it has no usable cover. Only local disk.
pub fn installed_cover(games: &[Game], title: &str) -> Option<FoundCover> {
    let appid = best(games.iter().map(|g| (g.appid, g.name.as_str())), title)?;
    let game = games.iter().find(|g| g.appid == appid)?;
    let bytes = read_cover(game)?;
    let kind = cover_kind(&bytes)?;
    Some(FoundCover {
        bytes,
        kind,
        appid,
        origin: CoverOrigin::Installed,
    })
}

/// The path of the store's search for `title`: in English and in the United States' store, the same for everyone (none of
/// it is the user's).
pub fn search_path(title: &str) -> String {
    format!(
        "/api/storesearch/?term={}&l=english&cc=us",
        percent_encode(title.trim())
    )
}

/// `text` as a URL query value: its UTF-8 bytes, with everything but `A-Z a-z 0-9 - _ . ~` written `%XX`.
fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The store's search answer, only what is read of it. Typed and never a `serde_json::Value`: what comes from the network is
/// not read as a free-form value (with Tauri's `raw_value` feature, a `Value` can be made to go past serde_json's nesting
/// limit: RUSTSEC-2026-0650), and what is not read is skipped within that limit.
#[derive(Deserialize)]
struct SearchAnswer {
    #[serde(default)]
    items: Vec<SearchItem>,
}

/// One result of the search: `{"type":"app","name":…,"id":…}` and more fields, which are skipped.
#[derive(Deserialize)]
struct SearchItem {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    name: Option<String>,
    /// Any JSON number: one that is not an appid (negative, too large, with decimals) skips the item, not the answer.
    #[serde(default)]
    id: Option<serde_json::Number>,
}

/// The appid of the game that `title` names in the store's search answer `body`
/// (`{"items":[{"type":"app","name":…,"id":…},…]}`), or `None`. Only the items of type `app` (or without a type) count.
pub fn store_appid(body: &[u8], title: &str) -> Option<u32> {
    let answer: SearchAnswer = serde_json::from_slice(body).ok()?;
    let candidates = answer.items.iter().filter_map(|item| {
        if item.kind.as_deref().is_some_and(|k| k != "app") {
            return None;
        }
        let appid = u32::try_from(item.id.as_ref()?.as_u64()?).ok()?;
        Some((appid, item.name.as_deref()?))
    });
    best(candidates, title)
}

/// The cover of the game that `title` names on the Steam store, through `fetch`: the search, then its portrait or its
/// header. `None` for any failure (see the module), and without asking anything when the title has nothing to compare.
pub fn store_cover(fetch: &dyn Fetch, title: &str) -> Option<FoundCover> {
    if title_key(title).is_empty() {
        return None;
    }
    let body = fetch.get(SEARCH_HOST, &search_path(title), MAX_SEARCH)?;
    let appid = store_appid(&body, title)?;
    STORE_IMAGES.iter().find_map(|image| {
        let path = format!("/store_item_assets/steam/apps/{appid}/{image}");
        let bytes = fetch.get(IMAGE_HOST, &path, MAX_COVER)?;
        let kind = cover_kind(&bytes)?;
        Some(FoundCover {
            bytes,
            kind,
            appid,
            origin: CoverOrigin::Store,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_title_key_keeps_letters_and_digits_only() {
        assert_eq!(title_key("  Baldur’s Gate 3 "), "baldurs gate 3");
        assert_eq!(title_key("Baldur's Gate 3"), "baldurs gate 3");
        assert_eq!(title_key("ELDEN RING™"), "elden ring");
        assert_eq!(title_key("Ōkami: Zetsubō Ø"), "ōkami zetsubō ø");
        assert_eq!(title_key("Half-Life 2"), "half life 2");
        assert_eq!(title_key(" - ™ "), "");
    }

    #[test]
    fn percent_encoding_keeps_only_the_unreserved_characters() {
        assert_eq!(percent_encode("Hades"), "Hades");
        assert_eq!(percent_encode("a b&c=d"), "a%20b%26c%3Dd");
        assert_eq!(percent_encode("Ō"), "%C5%8C");
        assert_eq!(
            search_path(" Half-Life 2 "),
            "/api/storesearch/?term=Half-Life%202&l=english&cc=us"
        );
    }

    #[test]
    fn the_subtitle_starts_at_the_first_mark() {
        assert_eq!(
            without_subtitle("The Witcher 3: Wild Hunt — Remastered"),
            Some("The Witcher 3")
        );
        assert_eq!(
            without_subtitle("Sekiro™: Shadows Die Twice - GOTY Edition"),
            Some("Sekiro™")
        );
        assert_eq!(without_subtitle("DOOM - Eternal"), Some("DOOM"));
        assert_eq!(without_subtitle("Half-Life 2"), None);
    }
}
