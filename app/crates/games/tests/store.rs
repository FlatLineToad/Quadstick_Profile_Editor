//! The cover found by title (`store.rs`): which game a title names, and the requests to the Steam store, through a fake
//! [`Fetch`] that answers from a table and writes down what it was asked. The real client (WinHTTP) has its own tests,
//! ignored because they use the network.

use std::collections::HashMap;
use std::fs;
use std::sync::Mutex;

use games::{
    CoverKind, CoverOrigin, Fetch, Game, IMAGE_HOST, MAX_COVER, MAX_SEARCH, Match, SEARCH_HOST,
    installed_cover, same_game, search_path, store_appid, store_cover,
};
use serde_json::Value;

const JPEG: &[u8] = &[0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];
const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 4, 5];
const HADES: u32 = 1_145_360;
const HADES_II: u32 = 1_145_350;

/// Answers each `(host, path)` from a table (anything else is `None`, as a 404) and writes down every request with its cap.
#[derive(Default)]
struct FakeStore {
    answers: HashMap<(String, String), Vec<u8>>,
    asked: Mutex<Vec<(String, String, u64)>>,
}

impl FakeStore {
    fn answering(mut self, host: &str, path: &str, body: &[u8]) -> Self {
        self.answers
            .insert((host.to_owned(), path.to_owned()), body.to_vec());
        self
    }

    fn searching(self, title: &str, body: &str) -> Self {
        self.answering(SEARCH_HOST, &search_path(title), body.as_bytes())
    }

    fn image(self, appid: u32, image: &str, bytes: &[u8]) -> Self {
        self.answering(
            IMAGE_HOST,
            &format!("/store_item_assets/steam/apps/{appid}/{image}"),
            bytes,
        )
    }

    fn asked(&self) -> Vec<(String, String, u64)> {
        self.asked.lock().unwrap().clone()
    }
}

impl Fetch for FakeStore {
    fn get(&self, host: &str, path: &str, cap: u64) -> Option<Vec<u8>> {
        self.asked
            .lock()
            .unwrap()
            .push((host.to_owned(), path.to_owned(), cap));
        let body = self.answers.get(&(host.to_owned(), path.to_owned()))?;
        (body.len() as u64 <= cap).then(|| body.clone())
    }
}

/// The store's answer for «hades» (shortened from the real one of 2026-12-09): «Hades II» first, then «Hades».
const HADES_SEARCH: &str = r#"{"total":3,"items":[
    {"type":"app","name":"Hades II","id":1145350,"tiny_image":"https://x/capsule_231x87.jpg"},
    {"type":"app","name":"Hades","id":1145360},
    {"type":"app","name":"Hades' Star","id":755800}]}"#;

/// The cases shared with the mock-up of the interface (`ui/src/api/demo-store.test.ts` reads the same file), so that both
/// decide the same about which game a title names.
#[test]
fn the_shared_title_cases() {
    let cases: Value =
        serde_json::from_str(include_str!("title_cases.json")).expect("title_cases.json");
    for case in cases.as_array().unwrap() {
        let (title, name) = (
            case["title"].as_str().unwrap(),
            case["name"].as_str().unwrap(),
        );
        let expected = match case["match"].as_str() {
            Some("whole") => Some(Match::Whole),
            Some("before_subtitle") => Some(Match::BeforeSubtitle),
            None => None,
            Some(other) => panic!("unknown match {other}"),
        };
        assert_eq!(
            same_game(title, name),
            expected,
            "{title:?} against {name:?}"
        );
    }
}

#[test]
fn the_search_picks_the_game_with_that_name_not_the_first_result() {
    assert_eq!(store_appid(HADES_SEARCH.as_bytes(), "Hades"), Some(HADES));
    assert_eq!(
        store_appid(HADES_SEARCH.as_bytes(), "hades ii"),
        Some(HADES_II)
    );
    assert_eq!(store_appid(HADES_SEARCH.as_bytes(), "Hades 3"), None);
}

#[test]
fn a_whole_name_wins_over_an_earlier_subtitle_match() {
    let body = r#"{"items":[{"type":"app","name":"DOOM - Eternal","id":1},{"type":"app","name":"DOOM","id":2}]}"#;
    assert_eq!(store_appid(body.as_bytes(), "Doom"), Some(2));
    let only_subtitles = r#"{"items":[{"type":"app","name":"DOOM: One","id":1},{"type":"app","name":"DOOM: Two","id":2}]}"#;
    assert_eq!(store_appid(only_subtitles.as_bytes(), "Doom"), Some(1));
}

#[test]
fn only_apps_count_and_odd_items_are_skipped() {
    let body = r#"{"items":[
        {"type":"bundle","name":"Hades","id":1},
        {"type":"app","name":"Hades","id":-5},
        {"type":"app","name":"Hades","id":99999999999},
        {"type":"app","id":3},
        {"name":"Hades","id":4}]}"#;
    assert_eq!(store_appid(body.as_bytes(), "Hades"), Some(4));
    assert_eq!(store_appid(b"not json", "Hades"), None);
    assert_eq!(store_appid(br#"{"total":0}"#, "Hades"), None);
}

#[test]
fn the_store_gives_the_portrait_of_the_game_with_that_name() {
    let store = FakeStore::default()
        .searching("Hades", HADES_SEARCH)
        .image(HADES_II, "library_600x900.jpg", PNG)
        .image(HADES, "library_600x900.jpg", JPEG)
        .image(HADES, "header.jpg", PNG);
    let found = store_cover(&store, " Hades ").expect("a cover");
    assert_eq!(
        (found.appid, found.kind, found.origin),
        (HADES, CoverKind::Jpeg, CoverOrigin::Store)
    );
    assert_eq!(found.bytes, JPEG);
    assert_eq!(
        store.asked(),
        vec![
            (
                SEARCH_HOST.into(),
                "/api/storesearch/?term=Hades&l=english&cc=us".into(),
                MAX_SEARCH
            ),
            (
                IMAGE_HOST.into(),
                format!("/store_item_assets/steam/apps/{HADES}/library_600x900.jpg"),
                MAX_COVER
            ),
        ]
    );
}

#[test]
fn without_a_portrait_the_header_is_used() {
    let store =
        FakeStore::default()
            .searching("Hades", HADES_SEARCH)
            .image(HADES, "header.jpg", PNG);
    let found = store_cover(&store, "Hades").expect("a cover");
    assert_eq!((found.kind, found.bytes.as_slice()), (CoverKind::Png, PNG));
}

#[test]
fn an_answer_that_is_not_an_image_is_not_a_cover() {
    let store = FakeStore::default()
        .searching("Hades", HADES_SEARCH)
        .image(HADES, "library_600x900.jpg", b"<html>not found</html>")
        .image(HADES, "header.jpg", b"");
    assert_eq!(store_cover(&store, "Hades"), None);
    assert_eq!(store.asked().len(), 3);
}

#[test]
fn without_network_or_a_game_with_that_name_there_is_nothing_and_no_image_is_asked_for() {
    // No answer to the search: no network, a proxy that refuses, a 500…
    let offline = FakeStore::default();
    assert_eq!(store_cover(&offline, "Hades"), None);
    assert_eq!(offline.asked().len(), 1);
    // An answer with no game of that name.
    let other = FakeStore::default().searching(
        "Minecraft",
        r#"{"items":[{"type":"app","name":"Minecraft Dungeons","id":1672970}]}"#,
    );
    assert_eq!(store_cover(&other, "Minecraft"), None);
    assert_eq!(other.asked().len(), 1);
}

#[test]
fn a_title_with_nothing_to_compare_asks_nothing() {
    let store = FakeStore::default();
    assert_eq!(store_cover(&store, "  ™ - "), None);
    assert!(store.asked().is_empty());
}

#[test]
fn an_image_over_the_cap_is_not_taken() {
    let huge = {
        let mut b = JPEG.to_vec();
        b.resize(usize::try_from(MAX_COVER).unwrap() + 1, 0);
        b
    };
    let store = FakeStore::default()
        .searching("Hades", HADES_SEARCH)
        .image(HADES, "library_600x900.jpg", &huge)
        .image(HADES, "header.jpg", JPEG);
    let found = store_cover(&store, "Hades").expect("the header");
    assert_eq!(found.bytes, JPEG);
}

#[test]
fn an_installed_game_with_that_name_gives_its_cover_from_the_local_cache() {
    let dir = tempfile::tempdir().unwrap();
    let cover = dir.path().join("library_600x900.jpg");
    fs::write(&cover, JPEG).unwrap();
    let game = |appid, name: &str, cover: Option<&std::path::Path>| Game {
        appid,
        name: name.to_owned(),
        folder: dir.path().join(name),
        cover: cover.map(std::path::Path::to_path_buf),
    };
    let games = [
        game(HADES_II, "Hades II", Some(&cover)),
        game(HADES, "Hades", Some(&cover)),
        game(7, "No Cover", None),
    ];
    let found = installed_cover(&games, "hades").expect("Hades's cover");
    assert_eq!(
        (found.appid, found.origin, found.kind),
        (HADES, CoverOrigin::Installed, CoverKind::Jpeg)
    );
    // Not «Hades II» for «Hades», and a game without a cover gives nothing.
    assert_eq!(installed_cover(&games[..1], "Hades"), None);
    assert_eq!(installed_cover(&games, "No Cover"), None);
}

/// RUSTSEC-2026-0650: with Tauri's `raw_value` feature, a `serde_json::Value` can be made to go past the nesting limit and
/// overflow the stack. The store's answer is not read as a `Value`: such an answer is only an item without a name.
#[test]
fn an_answer_made_to_overflow_the_stack_gives_nothing() {
    let mut nested = "1".to_string();
    for _ in 0..400 {
        let text = format!("{}{nested}{}", "[".repeat(120), "]".repeat(120))
            .replace('\\', "\\u005c")
            .replace('"', "\\u0022");
        nested = format!(r#"{{"$serde_json::private::RawValue":"{text}"}}"#);
    }
    let body = format!(r#"{{"items":[{nested},{{"type":"app","name":"Hades","id":7}}]}}"#);
    assert_eq!(store_appid(body.as_bytes(), "Hades"), Some(7));
}
