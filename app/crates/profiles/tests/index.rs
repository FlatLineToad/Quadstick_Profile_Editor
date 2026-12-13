//! `index.json`, version 2: one entry per profile (with or without a game), with its name, its platform and its cover.
//! Version 1 (only the games) and the legacy `indice.json` are still read.

mod common;

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use common::PROFILE;
use games::Game;
use profiles::{GamePlatform, ProfileEntry, ProfileStore};
use serde_json::json;

fn game(appid: u32, name: &str) -> Game {
    Game {
        appid,
        name: name.to_owned(),
        folder: PathBuf::new(),
        cover: None,
    }
}

/// A profiles folder (`<tmp>/Profiles`) with `index.json` holding `index`, not opened yet.
fn folder_with_index(index: &str) -> (tempfile::TempDir, PathBuf) {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("index.json"), index).unwrap();
    (t, root)
}

fn open(t: &tempfile::TempDir, root: &Path) -> std::io::Result<ProfileStore> {
    ProfileStore::open(root, &t.path().join("backups"))
}

fn index_json(root: &Path) -> serde_json::Value {
    serde_json::from_str(&fs::read_to_string(root.join("index.json")).unwrap()).unwrap()
}

fn files_in_index(root: &Path) -> Vec<String> {
    index_json(root)["profiles"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["file"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn a_version_1_index_reads_as_pc_profiles_with_their_names() {
    let v1 = r#"{"version":1,"games":[{"appid":587620,"name":"Ōkami HD","file":"Okami_HD.csv"}]}"#;
    let (t, root) = folder_with_index(v1);
    let a = open(&t, &root).unwrap();
    assert_eq!(
        a.entries(),
        [ProfileEntry {
            file: "Okami_HD.csv".to_owned(),
            appid: Some(587_620),
            name: "Ōkami HD".to_owned(),
            platform: Some(GamePlatform::Pc),
            cover: None,
        }]
    );
    assert_eq!(
        fs::read_to_string(root.join("index.json")).unwrap(),
        v1,
        "opening does not rewrite the index"
    );
}

#[test]
fn version_2_round_trips() {
    let (t, root) = folder_with_index(
        &json!({"version": 2, "profiles": [{
            "file": "Mario_Kart.csv", "appid": null, "name": "Mario Kart 8 Deluxe",
            "platform": "switch", "cover": "covers/Mario_Kart.png"
        }]})
        .to_string(),
    );
    fs::write(root.join("Mario_Kart.csv"), PROFILE).unwrap();
    let mut a = open(&t, &root).unwrap();
    a.create_for_game(&game(587_620, "Ōkami HD")).unwrap();

    let index = index_json(&root);
    assert_eq!(index["version"], 2);
    assert_eq!(
        index["profiles"],
        json!([
            {"file": "Mario_Kart.csv", "appid": null, "name": "Mario Kart 8 Deluxe", "platform": "switch",
             "cover": "covers/Mario_Kart.png"},
            {"file": "Okami_HD.csv", "appid": 587_620, "name": "Ōkami HD", "platform": "pc", "cover": null},
        ])
    );
    assert!(index.get("games").is_none(), "{index}");

    let again = open(&t, &root).unwrap();
    assert_eq!(again.entries(), a.entries());
    let okami = again.game_profile(587_620).unwrap();
    assert_eq!(okami.name, "Ōkami HD", "the Steam name");
    assert_eq!(okami.platform, Some(GamePlatform::Pc));
    assert_eq!(
        again.entry("mario_kart.CSV").unwrap().platform,
        Some(GamePlatform::Switch),
        "looked up ignoring case"
    );
    assert!(again.entry("Other.csv").is_none());
}

#[test]
fn a_standalone_entry_without_its_file_is_dropped_on_rewrite() {
    let (t, root) = folder_with_index(
        &json!({"version": 2, "profiles": [
            {"file": "Gone.csv", "appid": null, "name": "Gone", "platform": "pc", "cover": null},
            {"file": "Deleted_Game.csv", "appid": 5, "name": "Deleted Game", "platform": "pc", "cover": null},
        ]})
        .to_string(),
    );
    let mut a = open(&t, &root).unwrap();
    a.create_for_game(&game(7, "Seven")).unwrap();
    // A game's entry without its file stays: `recreate_game_profile` still needs it.
    assert_eq!(files_in_index(&root), ["Deleted_Game.csv", "Seven.csv"]);
    assert!(a.entry("Gone.csv").is_none());
    assert_eq!(a.recreate_game_profile(5).unwrap().file, "Deleted_Game.csv");
}

#[test]
fn a_newer_version_is_refused_and_left_alone() {
    let v3 = r#"{"version":3,"profiles":[],"shelves":[]}"#;
    let (t, root) = folder_with_index(v3);
    let e = open(&t, &root).err().unwrap();
    assert_eq!(e.kind(), ErrorKind::InvalidData);
    assert_eq!(fs::read_to_string(root.join("index.json")).unwrap(), v3);
}

/// A platform code this app does not know is refused, not dropped: rewriting the index would lose it (ruling R5).
#[test]
fn an_unknown_platform_in_version_2_is_refused_and_left_alone() {
    let v2 = json!({"version": 2, "profiles": [
        {"file": "Solo.csv", "appid": null, "name": "Solo", "platform": "stadia", "cover": null}
    ]})
    .to_string();
    let (t, root) = folder_with_index(&v2);
    fs::write(root.join("Solo.csv"), PROFILE).unwrap();
    let e = open(&t, &root).err().unwrap();
    assert_eq!(e.kind(), ErrorKind::InvalidData);
    assert_eq!(fs::read_to_string(root.join("index.json")).unwrap(), v2);
}

/// A field this app does not know, in an entry or next to the profiles, is refused: rewriting the index would drop it. A
/// newer app that adds one has to raise the version.
#[test]
fn an_unknown_field_in_version_2_is_refused_and_left_alone() {
    let entry =
        json!({"file": "Solo.csv", "appid": null, "name": "Solo", "platform": "pc", "cover": null});
    let mut with_field = entry.clone();
    with_field["shelf"] = json!("Favourites");
    for v2 in [
        json!({"version": 2, "profiles": [with_field]}).to_string(),
        json!({"version": 2, "profiles": [entry], "shelves": []}).to_string(),
    ] {
        let (t, root) = folder_with_index(&v2);
        fs::write(root.join("Solo.csv"), PROFILE).unwrap();
        let e = open(&t, &root).err().unwrap();
        assert_eq!(e.kind(), ErrorKind::InvalidData, "{v2}");
        assert_eq!(fs::read_to_string(root.join("index.json")).unwrap(), v2);
    }
}

/// Version 1 is read as before: a field it does not know is ignored.
#[test]
fn a_version_1_index_with_an_unknown_field_still_reads() {
    let v1 = r#"{"version":1,"games":[{"appid":9,"name":"Nine","file":"nine.csv","extra":true}],"other":1}"#;
    let (t, root) = folder_with_index(v1);
    let a = open(&t, &root).unwrap();
    assert_eq!(a.game_profile(9).unwrap().name, "Nine");
    assert_eq!(fs::read_to_string(root.join("index.json")).unwrap(), v1);
}

#[test]
fn a_cover_outside_covers_is_dropped_not_fatal() {
    let outside = [
        "../x.png",
        "C:\\x.png",
        "covers/../x.png",
        "covers/sub/x.png",
        "covers\\x.png",
        "covers/x.gif",
        "covers/x:y.png",
        "covers/.png",
        "covers/",
        "",
    ];
    let entry = |file: &str, cover: &str| json!({"file": file, "appid": null, "name": "P", "platform": "pc", "cover": cover});
    let mut entries: Vec<serde_json::Value> = outside
        .iter()
        .enumerate()
        .map(|(i, cover)| entry(&format!("P{i}.csv"), cover))
        .collect();
    entries.push(entry("Okami_HD.csv", "covers/Okami_HD.png"));
    entries.push(entry("Celeste.csv", "covers/Celeste.jpg"));
    let (t, root) = folder_with_index(&json!({"version": 2, "profiles": entries}).to_string());
    let a = open(&t, &root).unwrap();
    for (i, cover) in outside.iter().enumerate() {
        assert_eq!(
            a.entry(&format!("P{i}.csv")).unwrap().cover,
            None,
            "{cover:?}"
        );
    }
    assert_eq!(
        a.entry("Okami_HD.csv").unwrap().cover.as_deref(),
        Some("covers/Okami_HD.png")
    );
    assert_eq!(
        a.entry("Celeste.csv").unwrap().cover.as_deref(),
        Some("covers/Celeste.jpg")
    );
}

#[test]
fn the_legacy_index_becomes_version_2() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    fs::write(
        root.join("indice.json"),
        r#"{"version":1,"juegos":[{"appid":9,"nombre":"Nine","fichero":"nine.csv"}]}"#,
    )
    .unwrap();
    let a = open(&t, &root).unwrap();
    assert_eq!(a.game_profile(9).unwrap().platform, Some(GamePlatform::Pc));
    assert_eq!(
        index_json(&root),
        json!({"version": 2, "profiles": [
            {"file": "nine.csv", "appid": 9, "name": "Nine", "platform": "pc", "cover": null}
        ]})
    );
}

#[test]
fn standalone_entries_do_not_count_as_games() {
    let (t, root) = folder_with_index(
        &json!({"version": 2, "profiles": [
            {"file": "Solo.csv", "appid": null, "name": "Solo run", "platform": "ps5", "cover": null}
        ]})
        .to_string(),
    );
    fs::write(root.join("Solo.csv"), PROFILE).unwrap();
    let a = open(&t, &root).unwrap();
    for appid in [0, 1, u32::MAX] {
        assert!(a.game_profile(appid).is_none(), "{appid}");
    }
    assert_eq!(a.profiles_without_game().unwrap(), ["Solo.csv"]);
    assert_eq!(a.load("Solo.csv").unwrap().appid, None);
    assert_eq!(a.entry("SOLO.csv").unwrap().name, "Solo run");
}
