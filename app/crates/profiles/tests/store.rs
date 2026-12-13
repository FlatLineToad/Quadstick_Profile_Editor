mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::{PROFILE, excel_es};
use games::Game;
use profiles::{ProfileError, ProfileOnDisk, ProfileStore};
use protocol::{same_name, valid_name};
use qcm_config::ProfileFile;

fn game(appid: u32, name: &str) -> Game {
    Game {
        appid,
        name: name.to_owned(),
        folder: PathBuf::new(),
        cover: None,
    }
}

/// New profile and backup folders, and a store opened on them.
fn store() -> (tempfile::TempDir, ProfileStore) {
    let t = tempfile::tempdir().unwrap();
    let a = ProfileStore::open(&t.path().join("Profiles"), &t.path().join("backups")).unwrap();
    (t, a)
}

fn names_in(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    v.sort();
    v
}

#[test]
fn without_a_file_it_gives_the_empty_profile_to_rewrite_it_without_reading_anything() {
    let (t, mut a) = store();
    let root = t.path().join("Profiles");
    let p = a.create_for_game(&game(10, "Game One")).unwrap();
    fs::remove_file(root.join(&p.file)).unwrap();
    // With the game from the index and no text; it does not touch the disk.
    let empty = a.without_file(&p.file).unwrap();
    assert_eq!(
        (empty.file.as_str(), empty.appid),
        ("Game_One.csv", Some(10))
    );
    assert_eq!(empty.text, "");
    assert!(!root.join("Game_One.csv").exists());
    // Rewrite it with the text that is known.
    a.save(&empty.with_text(PROFILE.to_owned())).unwrap();
    assert_eq!(
        fs::read_to_string(root.join("Game_One.csv")).unwrap(),
        PROFILE
    );
    // A loose one has no game; a name that is not valid for the controller is rejected.
    assert_eq!(a.without_file("Loose.csv").unwrap().appid, None);
    assert!(matches!(
        a.without_file("../outside.csv"),
        Err(ProfileError::InvalidName(_))
    ));
    assert!(matches!(
        a.without_file("prefs.csv"),
        Err(ProfileError::InvalidName(_))
    ));
}

#[test]
fn profiles_without_a_game_and_recreating_a_deleted_one() {
    let (t, mut a) = store();
    let root = t.path().join("Profiles");
    let p = a.create_for_game(&game(10, "Game One")).unwrap();
    a.create_standalone("zeta", None).unwrap();
    a.create_standalone("Alpha", None).unwrap();
    // Neither what is not valid for the controller, nor prefs.csv, nor what is not a .csv.
    fs::write(root.join("with space.csv"), PROFILE).unwrap();
    fs::write(root.join("PREFS.csv"), "x").unwrap();
    // Advanced settings no longer have their own file: one with that name is a profile like any other.
    fs::write(root.join("perfil_avanzado.csv"), PROFILE).unwrap();
    fs::write(root.join("notes.txt"), "x").unwrap();
    fs::create_dir(root.join("folder.csv")).unwrap();
    assert_eq!(
        a.profiles_without_game().unwrap(),
        ["Alpha.csv", "perfil_avanzado.csv", "zeta.csv"]
    );

    // Recreate a game's file whose file was deleted: the same file, from the template.
    assert_eq!(
        a.recreate_game_profile(10).unwrap_err().kind(),
        std::io::ErrorKind::AlreadyExists,
        "if the file is still there it is not overwritten"
    );
    fs::remove_file(root.join(&p.file)).unwrap();
    let r = a.recreate_game_profile(10).unwrap();
    assert_eq!((r.file.as_str(), r.appid), (p.file.as_str(), Some(10)));
    assert_eq!(r.text, p.text);
    assert_eq!(fs::read_to_string(root.join(&p.file)).unwrap(), p.text);
    assert_eq!(a.entries().len(), 1, "the index does not change");
    assert_eq!(
        a.recreate_game_profile(99).unwrap_err().kind(),
        std::io::ErrorKind::NotFound
    );
}

#[test]
fn save_is_atomic_and_makes_a_backup() {
    let (t, mut a) = store();
    let root = t.path().join("Profiles");
    let backups = t.path().join("backups");

    let mut p = a.create_standalone("My profile", None).unwrap();
    let v0 = p.text.clone();
    assert!(
        names_in(&backups).is_empty(),
        "creating a new profile makes no backup"
    );

    p.text = PROFILE.to_owned();
    a.save(&p).unwrap();
    assert_eq!(fs::read_to_string(root.join(&p.file)).unwrap(), PROFILE);
    let after_one = names_in(&backups);
    assert_eq!(after_one.len(), 1, "{after_one:?}");
    assert_eq!(fs::read_to_string(backups.join(&after_one[0])).unwrap(), v0);

    let v2 = format!("{PROFILE}\n");
    p.text = v2.clone();
    a.save(&p).unwrap();
    assert_eq!(fs::read_to_string(root.join(&p.file)).unwrap(), v2);
    let after_two = names_in(&backups);
    assert_eq!(after_two.len(), 2, "{after_two:?}");
    let contents: Vec<String> = after_two
        .iter()
        .map(|n| fs::read_to_string(backups.join(n)).unwrap())
        .collect();
    assert!(
        contents.contains(&v0),
        "the version from before the first one"
    );
    assert!(
        contents.iter().any(|c| c == PROFILE),
        "the version before the second one"
    );

    // Not a .tmp, either in the profiles folder or in the backups one.
    for dir in [&root, &backups] {
        for n in names_in(dir) {
            assert!(!n.to_ascii_lowercase().ends_with(".tmp"), "{n}");
        }
    }
}

#[test]
fn saving_over_something_that_is_not_a_file_is_an_error_and_leaves_no_leftovers() {
    let (t, mut a) = store();
    let mut p = a.create_standalone("Other", None).unwrap();
    // A folder with the destination's name: renaming over it fails.
    fs::remove_file(t.path().join("Profiles").join(&p.file)).unwrap();
    fs::create_dir(t.path().join("Profiles").join(&p.file)).unwrap();
    p.text = PROFILE.to_owned();
    assert!(a.save(&p).is_err());
    for n in names_in(&t.path().join("Profiles")) {
        assert!(!n.ends_with(".tmp"), "{n} is left");
    }
}

#[test]
fn external_change_detected() {
    let (t, mut a) = store();
    let p = a.create_standalone("With Excel", None).unwrap();
    assert!(!a.external_change(&p), "just created");

    let path = t.path().join("Profiles").join(&p.file);
    fs::write(&path, format!("{}\n,,,\n", p.text)).unwrap();
    assert!(a.external_change(&p), "rewritten from outside");

    // Reloading brings the fingerprint up to date.
    let q = a.load(&p.file).unwrap();
    assert!(!a.external_change(&q));

    // Touching the file without changing it does not count; deleting it does.
    fs::write(&path, fs::read(&path).unwrap()).unwrap();
    assert!(!a.external_change(&q), "same content");
    fs::remove_file(&path).unwrap();
    assert!(a.external_change(&q), "deleted");
}

#[test]
fn saving_does_not_count_as_an_external_change() {
    let (_t, mut a) = store();
    let p = a.create_standalone("Mine", None).unwrap();
    let new_value = ProfileOnDisk {
        text: PROFILE.to_owned(),
        fingerprint: profiles::fingerprint_of(PROFILE.as_bytes()),
        ..p
    };
    a.save(&new_value).unwrap();
    assert!(!a.external_change(&new_value));
}

#[test]
fn load_reads_a_csv_from_spanish_excel() {
    let (t, a) = store();
    let path = t.path().join("Profiles").join("excel.csv");
    fs::write(&path, excel_es(PROFILE)).unwrap();
    let p = a.load("excel.csv").unwrap();
    assert_eq!(
        ProfileFile::load(&p.text).document,
        ProfileFile::load(PROFILE).document
    );
    assert_eq!(p.appid, None);
    assert!(
        !a.external_change(&p),
        "the fingerprint is that of the bytes on disk"
    );
}

#[test]
fn create_for_game_creates_a_valid_profile_and_indexes_it() {
    let (t, mut a) = store();
    let root = t.path().join("Profiles");
    let p = a.create_for_game(&game(1_267_910, "Ōkami HD")).unwrap();
    assert_eq!(p.file, "Okami_HD.csv");
    assert_eq!(p.appid, Some(1_267_910));
    assert!(root.join("Okami_HD.csv").is_file());

    // The text is a QuadStick profile that can be read, with a header and the file name.
    let pf = ProfileFile::load(&p.text);
    assert!(pf.document.has_version_header);
    assert_eq!(pf.document.csv_file_name(), Some("Okami_HD.csv"));
    assert!(pf.document.title().contains("Okami"));
    assert!(
        pf.issues
            .iter()
            .all(|i| i.severity != qcm_config::Severity::Error),
        "{:?}",
        pf.issues
    );

    let input = a.game_profile(1_267_910).unwrap();
    assert_eq!(input.name, "Ōkami HD");
    assert_eq!(input.file, "Okami_HD.csv");
    assert!(a.game_profile(7).is_none());

    // The index is readable JSON and survives closing and opening.
    let index: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(root.join("index.json")).unwrap()).unwrap();
    assert_eq!(index["version"], 2);
    assert_eq!(index["profiles"][0]["appid"], 1_267_910);
    assert_eq!(index["profiles"][0]["name"], "Ōkami HD");
    assert_eq!(index["profiles"][0]["file"], "Okami_HD.csv");
    let another = ProfileStore::open(&root, &t.path().join("backups")).unwrap();
    assert_eq!(
        another.game_profile(1_267_910).unwrap().file,
        "Okami_HD.csv"
    );
    assert_eq!(another.load("Okami_HD.csv").unwrap().appid, Some(1_267_910));
}

#[test]
fn two_games_with_the_same_name_do_not_clash() {
    let (_t, mut a) = store();
    let one = a.create_for_game(&game(1, "Ōkami HD")).unwrap();
    let two = a.create_for_game(&game(2, "Okami HD")).unwrap();
    let three = a.create_for_game(&game(3, "OKAMI HD")).unwrap();
    let free = a.create_standalone("okami_hd", None).unwrap();
    let all = [&one.file, &two.file, &three.file, &free.file];
    for (i, x) in all.iter().enumerate() {
        assert!(valid_name(x), "{x}");
        for y in &all[i + 1..] {
            assert!(!same_name(x, y), "{x} and {y} clash");
        }
    }
    assert_eq!(one.file, "Okami_HD.csv");
    // Nothing has been overwritten: each one has its own profile with its file name inside.
    for p in [&one, &two, &three, &free] {
        let read_back = a.load(&p.file).unwrap();
        let pf = ProfileFile::load(&read_back.text);
        assert_eq!(pf.document.csv_file_name(), Some(p.file.as_str()));
    }
}

#[test]
fn free_name_avoids_the_files_already_in_the_folder() {
    let (t, a) = store();
    // A file the user left in the folder by hand, with different capitalisation.
    fs::write(t.path().join("Profiles").join("OKAMI_HD.CSV"), "x").unwrap();
    let n = a.free_name("Okami HD");
    assert!(!same_name(&n, "Okami_HD.csv"), "{n}");
    assert!(valid_name(&n));
    // The controller's reserved name is used by nobody; the one that used to belong to advanced settings is a normal profile.
    assert!(!same_name(&a.free_name("Prefs"), "prefs.csv"));
    assert_eq!(a.free_name("Perfil avanzado"), "Perfil_avanzado.csv");
    assert_eq!(a.free_name("perfil_avanzado"), "perfil_avanzado.csv");
    // The suffix respects the limit of 31.
    let len = a.free_name(&"z".repeat(60));
    assert_eq!(len.len(), 31);
}

#[test]
fn the_same_game_twice_is_an_error() {
    let (_t, mut a) = store();
    a.create_for_game(&game(5, "Celeste")).unwrap();
    let e = a.create_for_game(&game(5, "Celeste")).unwrap_err();
    assert_eq!(e.kind(), std::io::ErrorKind::AlreadyExists);
}

#[test]
fn create_standalone_does_not_touch_the_index() {
    let (t, mut a) = store();
    let p = a.create_standalone("No Steam", None).unwrap();
    assert_eq!(p.appid, None);
    assert!(t.path().join("Profiles").join(&p.file).is_file());
    assert!(!t.path().join("Profiles").join("index.json").exists());
}

#[test]
fn a_broken_index_is_an_error_and_is_not_deleted() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("index.json"), "{ this is not json").unwrap();
    let e = ProfileStore::open(&root, &t.path().join("backups"))
        .err()
        .unwrap();
    assert_eq!(e.kind(), std::io::ErrorKind::InvalidData);
    assert_eq!(
        fs::read_to_string(root.join("index.json")).unwrap(),
        "{ this is not json"
    );

    // A file from the input that would escape the folder is not valid either.
    fs::write(
        root.join("index.json"),
        r#"{"version":1,"games":[{"appid":1,"name":"x","file":"..\\..\\x.csv"}]}"#,
    )
    .unwrap();
    assert_eq!(
        ProfileStore::open(&root, &t.path().join("backups"))
            .err()
            .unwrap()
            .kind(),
        std::io::ErrorKind::InvalidData
    );
    // Nor a version that this app does not know.
    fs::write(root.join("index.json"), r#"{"version":3,"profiles":[]}"#).unwrap();
    assert!(ProfileStore::open(&root, &t.path().join("backups")).is_err());
}

#[test]
fn the_index_with_a_bom_is_read() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    fs::write(
        root.join("index.json"),
        "\u{feff}{\"version\":1,\"games\":[{\"appid\":9,\"name\":\"Nine\",\"file\":\"nine.csv\"}]}",
    )
    .unwrap();
    let a = ProfileStore::open(&root, &t.path().join("backups")).unwrap();
    assert_eq!(a.game_profile(9).unwrap().file, "nine.csv");
}

#[test]
fn names_with_a_path_are_rejected() {
    let (t, a) = store();
    fs::write(t.path().join("outside.csv"), PROFILE).unwrap();
    for bad in [
        "../outside.csv",
        "..\\outside.csv",
        "sub/x.csv",
        "C:\\x.csv",
        "x.txt",
        "",
        "prefs.csv",
        "PREFS.CSV",
    ] {
        assert!(
            matches!(a.load(bad), Err(ProfileError::InvalidName(_))),
            "load {bad:?}"
        );
        let p = ProfileOnDisk {
            file: bad.to_owned(),
            appid: None,
            text: "x".into(),
            fingerprint: 0,
            mtime: std::time::UNIX_EPOCH,
        };
        assert!(a.save(&p).is_err(), "save {bad:?}");
    }
    assert_eq!(
        fs::read_to_string(t.path().join("outside.csv")).unwrap(),
        PROFILE
    );
}

#[test]
fn loading_a_huge_or_binary_file_is_an_error_without_reading_it_whole() {
    let (t, a) = store();
    fs::write(
        t.path().join("Profiles").join("huge.csv"),
        vec![b'a'; 3 * 1024 * 1024],
    )
    .unwrap();
    assert!(matches!(
        a.load("huge.csv"),
        Err(ProfileError::TooLarge { .. })
    ));
    fs::write(t.path().join("Profiles").join("zip.csv"), b"PK\x03\x04\0\0").unwrap();
    assert!(matches!(a.load("zip.csv"), Err(ProfileError::NotText)));
    assert!(matches!(a.load("missing.csv"), Err(ProfileError::Io(_))));
}

// ------------------------------------------------------------- the user's path does not appear in errors

#[test]
fn saving_over_something_that_is_not_a_file_is_an_error_without_the_folder_path() {
    let (t, a) = store();
    let root = t.path().join("Profiles");
    fs::create_dir(root.join("folder.csv")).unwrap();
    let p = ProfileOnDisk {
        file: "folder.csv".to_owned(),
        appid: None,
        text: "x".into(),
        fingerprint: 0,
        mtime: std::time::UNIX_EPOCH,
    };
    let e = a.save(&p).unwrap_err().to_string();
    assert!(e.contains("folder.csv"), "{e}");
    // Neither the root nor any piece of it: only the file name.
    let chunk = root.to_string_lossy().into_owned();
    assert!(!e.contains(&chunk), "{e}");
    assert!(!e.contains(t.path().to_string_lossy().as_ref()), "{e}");
    assert!(root.join("folder.csv").is_dir(), "it is left alone");
}

// ------------------------------------------------- the index of before the names went to English

/// A folder from before has `indice.json` with the keys `juegos`, `nombre` and `fichero`: it is read, `index.json` is
/// written from it with the new keys (as version 2), and the old file stays as it was.
#[test]
fn the_legacy_index_is_read_once_and_written_with_the_new_names() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    let old = r#"{"version":1,"juegos":[{"appid":9,"nombre":"Nine","fichero":"nine.csv"}]}"#;
    fs::write(root.join("indice.json"), old).unwrap();

    let a = ProfileStore::open(&root, &t.path().join("backups")).unwrap();
    assert_eq!(a.game_profile(9).unwrap().file, "nine.csv");
    let index: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(root.join("index.json")).unwrap()).unwrap();
    assert_eq!(
        index,
        serde_json::json!({"version": 2, "profiles": [
            {"file": "nine.csv", "appid": 9, "name": "Nine", "platform": "pc", "cover": null}
        ]})
    );
    assert_eq!(
        fs::read_to_string(root.join("indice.json")).unwrap(),
        old,
        "the old index is left in place"
    );
}

/// With an `index.json` in the folder, the old index is not looked at any more.
#[test]
fn with_an_index_the_legacy_one_is_not_read() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("index.json"), r#"{"version":1,"games":[]}"#).unwrap();
    fs::write(
        root.join("indice.json"),
        r#"{"version":1,"juegos":[{"appid":9,"nombre":"Nine","fichero":"nine.csv"}]}"#,
    )
    .unwrap();
    let a = ProfileStore::open(&root, &t.path().join("backups")).unwrap();
    assert!(a.game_profile(9).is_none());
}

/// An old index that cannot be read gives the same error as a new one, is not touched, and no `index.json` appears.
#[test]
fn a_broken_legacy_index_is_an_error_and_is_not_touched() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("indice.json"), "{ not json").unwrap();
    let e = ProfileStore::open(&root, &t.path().join("backups"))
        .err()
        .unwrap();
    assert_eq!(e.kind(), std::io::ErrorKind::InvalidData);
    assert!(e.to_string().contains("indice.json"), "{e}");
    assert_eq!(
        fs::read_to_string(root.join("indice.json")).unwrap(),
        "{ not json"
    );
    assert!(!root.join("index.json").exists());
}
