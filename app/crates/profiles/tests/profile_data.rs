//! A profile's data in the index: the name it shows, its platform and its own cover. None of it touches the CSV or the
//! profile's file name.

mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::PROFILE;
use games::{CoverKind, Game, MAX_COVER};
use profiles::{GamePlatform, ProfileDataReason, ProfileEntry, ProfileError, ProfileStore};

/// The first bytes of a PNG and of a JPEG, with something after them.
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nIHDR one";
const OTHER_PNG: &[u8] = b"\x89PNG\r\n\x1a\nIHDR two";
const JPEG: &[u8] = b"\xff\xd8\xff\xe0JFIF";

/// A profiles folder (`<tmp>/Profiles`) opened, with its backups in `<tmp>/backups`.
fn store() -> (tempfile::TempDir, PathBuf, ProfileStore) {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    let a = reopen(&t, &root);
    (t, root, a)
}

fn reopen(t: &tempfile::TempDir, root: &Path) -> ProfileStore {
    ProfileStore::open(root, &t.path().join("backups")).unwrap()
}

/// The names of what is directly inside `dir`, sorted; empty if it does not exist.
fn names_in(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .map(|d| {
            d.map(|e| e.unwrap().file_name().into_string().unwrap())
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

/// `bytes` written to `<tmp>/<name>`, outside the profiles folder, as an image the user would choose.
fn source(t: &tempfile::TempDir, name: &str, bytes: &[u8]) -> PathBuf {
    let path = t.path().join(name);
    fs::write(&path, bytes).unwrap();
    path
}

fn reason(r: Result<impl std::fmt::Debug, ProfileError>) -> ProfileDataReason {
    match r {
        Err(ProfileError::ProfileData(reason)) => reason,
        other => panic!("expected a ProfileData error, got {other:?}"),
    }
}

fn game(appid: u32, name: &str) -> Game {
    Game {
        appid,
        name: name.to_owned(),
        folder: PathBuf::new(),
        cover: None,
    }
}

#[test]
fn renaming_keeps_the_file_and_the_csv() {
    let (t, root, mut a) = store();
    let p = a
        .create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    assert_eq!(p.file, "Mario.csv");
    assert_eq!(
        a.entry("Mario.csv"),
        Some(&ProfileEntry {
            file: "Mario.csv".to_owned(),
            appid: None,
            name: "Mario".to_owned(),
            platform: Some(GamePlatform::Switch),
            cover: None,
        }),
        "created with a platform, it enters the index"
    );
    let csv = fs::read(root.join("Mario.csv")).unwrap();

    a.set_profile_data(
        "Mario.csv",
        "  Mario Kart 8 Deluxe ",
        Some(GamePlatform::Switch),
    )
    .unwrap();

    assert_eq!(a.entry("Mario.csv").unwrap().name, "Mario Kart 8 Deluxe");
    assert_eq!(fs::read(root.join("Mario.csv")).unwrap(), csv);
    assert_eq!(names_in(&root), ["Mario.csv", "index.json"]);
    let again = reopen(&t, &root);
    assert_eq!(
        again.entry("Mario.csv").unwrap().name,
        "Mario Kart 8 Deluxe"
    );
    assert_eq!(
        again.entry("Mario.csv").unwrap().platform,
        Some(GamePlatform::Switch)
    );
}

#[test]
fn without_a_platform_a_new_profile_stays_out_of_the_index() {
    let (_t, root, mut a) = store();
    let p = a.create_standalone("No Steam", None).unwrap();
    assert!(a.entry(&p.file).is_none());
    assert!(!root.join("index.json").exists());
}

#[test]
fn a_game_profile_keeps_its_game_when_renamed() {
    let (_t, _root, mut a) = store();
    let p = a.create_for_game(&game(587_620, "Okami HD")).unwrap();
    a.set_profile_data(&p.file, "Ōkami HD", Some(GamePlatform::Ps5))
        .unwrap();
    let e = a.game_profile(587_620).unwrap();
    assert_eq!(e.file, "Okami_HD.csv");
    assert_eq!(e.name, "Ōkami HD");
    assert_eq!(e.platform, Some(GamePlatform::Ps5));
}

#[test]
fn name_rules() {
    let (_t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Pc))
        .unwrap();
    let before = a.entry("Mario.csv").cloned();
    for empty in ["", "   ", "\t\n "] {
        assert_eq!(
            reason(a.set_profile_data("Mario.csv", empty, Some(GamePlatform::Pc))),
            ProfileDataReason::EmptyName,
            "{empty:?}"
        );
    }
    let long = "a".repeat(101);
    assert_eq!(
        reason(a.set_profile_data("Mario.csv", &long, Some(GamePlatform::Pc))),
        ProfileDataReason::NameTooLong { max: 100 }
    );
    assert_eq!(
        a.entry("Mario.csv").cloned(),
        before,
        "a refused name changes nothing"
    );

    // Characters, not bytes, and the spaces around do not count.
    for good in [
        "a".repeat(100),
        "Ō".repeat(100),
        format!("  {}  ", "a".repeat(100)),
        "Ōkami".to_owned(),
    ] {
        a.set_profile_data("Mario.csv", &good, Some(GamePlatform::Pc))
            .unwrap();
        assert_eq!(a.entry("Mario.csv").unwrap().name, good.trim());
    }

    // Creating with a platform checks the name too, before writing anything.
    assert_eq!(
        reason(a.create_standalone("  ", Some(GamePlatform::Pc))),
        ProfileDataReason::EmptyName
    );
    assert_eq!(
        reason(a.create_standalone(&long, Some(GamePlatform::Pc))),
        ProfileDataReason::NameTooLong { max: 100 }
    );
    assert_eq!(names_in(&root), ["Mario.csv", "index.json"]);
}

#[test]
fn platform_cannot_be_removed() {
    let (_t, _root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Ps5))
        .unwrap();
    let before = a.entry("Mario.csv").cloned();
    assert_eq!(
        reason(a.set_profile_data("Mario.csv", "Mario Kart", None)),
        ProfileDataReason::PlatformRemoved
    );
    assert_eq!(a.entry("Mario.csv").cloned(), before);
    // Another platform is fine.
    a.set_profile_data("Mario.csv", "Mario", Some(GamePlatform::Xbox))
        .unwrap();
    assert_eq!(
        a.entry("Mario.csv").unwrap().platform,
        Some(GamePlatform::Xbox)
    );
}

#[test]
fn a_profile_without_an_entry_gets_one_on_first_edit() {
    let (t, root, mut a) = store();
    fs::write(root.join("X.csv"), PROFILE).unwrap();
    assert!(a.entry("X.csv").is_none());

    // Without a platform it may stay without one: only the name changes.
    a.set_profile_data("X.csv", "Ex", None).unwrap();
    assert_eq!(
        a.entry("X.csv"),
        Some(&ProfileEntry {
            file: "X.csv".to_owned(),
            appid: None,
            name: "Ex".to_owned(),
            platform: None,
            cover: None,
        })
    );
    a.set_profile_data("x.CSV", "Ex", Some(GamePlatform::Xbox))
        .unwrap();
    assert_eq!(
        a.entry("X.csv").unwrap().platform,
        Some(GamePlatform::Xbox),
        "the same profile, ignoring case"
    );
    assert_eq!(reopen(&t, &root).entries(), a.entries());
    assert_eq!(fs::read_to_string(root.join("X.csv")).unwrap(), PROFILE);
}

#[test]
fn only_a_profile_in_the_folder_has_data() {
    let (t, root, mut a) = store();
    fs::write(root.join("prefs.csv"), PROFILE).unwrap();
    fs::create_dir(root.join("Folder.csv")).unwrap();
    let image = source(&t, "pic.png", PNG);
    // A name the controller does not take is `InvalidName`; a valid one that is not a file of the folder (deleted by
    // hand, or a folder with that name) is `NotFound`: the error says the file is not there, not that its name is wrong.
    fn not_valid(r: Result<(), ProfileError>) -> bool {
        matches!(r, Err(ProfileError::InvalidName(_)))
    }
    fn not_found(r: Result<(), ProfileError>) -> bool {
        matches!(r, Err(ProfileError::Io(e)) if e.kind() == std::io::ErrorKind::NotFound)
    }
    type Refused = fn(Result<(), ProfileError>) -> bool;
    for (file, refused) in [
        ("Missing.csv", not_found as Refused),
        ("Folder.csv", not_found),
        ("..\\Mario.csv", not_valid),
        ("prefs.csv", not_valid),
        ("a b.csv", not_valid),
    ] {
        assert!(
            refused(a.set_profile_data(file, "Name", Some(GamePlatform::Pc))),
            "{file}"
        );
        assert!(refused(a.set_cover(file, &image)), "{file}");
        assert!(refused(a.remove_cover(file)), "{file}");
    }
    assert!(a.entries().is_empty());
    assert!(!root.join("index.json").exists());
    assert!(!root.join("covers").exists());
}

#[test]
fn cover_is_copied_by_signature() {
    let (t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    let pic = source(&t, "pic.jpg", PNG);

    a.set_cover("Mario.csv", &pic).unwrap();

    assert_eq!(names_in(&root.join("covers")), ["Mario.png"]);
    assert_eq!(
        fs::read(root.join("covers").join("Mario.png")).unwrap(),
        PNG
    );
    assert_eq!(
        a.entry("Mario.csv").unwrap().cover.as_deref(),
        Some("covers/Mario.png")
    );
    assert_eq!(a.own_cover("Mario.csv").as_deref(), Some(PNG));
    assert_eq!(
        a.own_cover("MARIO.csv").as_deref(),
        Some(PNG),
        "ignoring case"
    );
    let again = reopen(&t, &root);
    assert_eq!(
        again.entry("Mario.csv").unwrap().cover.as_deref(),
        Some("covers/Mario.png")
    );
    assert_eq!(again.own_cover("Mario.csv").as_deref(), Some(PNG));
    // The source is left as it was.
    assert_eq!(fs::read(&pic).unwrap(), PNG);
}

#[test]
fn a_profile_without_an_entry_gets_one_with_its_cover() {
    let (t, root, mut a) = store();
    fs::write(root.join("Hand_Copied.csv"), PROFILE).unwrap();
    a.set_cover("Hand_Copied.csv", &source(&t, "x.png", JPEG))
        .unwrap();
    assert_eq!(
        a.entry("Hand_Copied.csv"),
        Some(&ProfileEntry {
            file: "Hand_Copied.csv".to_owned(),
            appid: None,
            name: "Hand Copied".to_owned(),
            platform: None,
            cover: Some("covers/Hand_Copied.jpg".to_owned()),
        }),
        "the name it showed until now: the file's, with spaces"
    );
}

#[test]
fn cover_rejected_keeps_the_old_one() {
    let (t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    a.set_cover("Mario.csv", &source(&t, "good.png", PNG))
        .unwrap();
    let before = a.entry("Mario.csv").cloned();

    let text = source(&t, "text.png", b"this is not an image");
    assert_eq!(
        reason(a.set_cover("Mario.csv", &text)),
        ProfileDataReason::CoverNotImage
    );
    assert_eq!(
        reason(a.set_cover("Mario.csv", &source(&t, "empty.png", b""))),
        ProfileDataReason::CoverNotImage
    );
    let mut large = JPEG.to_vec();
    large.resize(usize::try_from(MAX_COVER).unwrap() + 1, 0);
    let large = source(&t, "large.jpg", &large);
    assert_eq!(
        reason(a.set_cover("Mario.csv", &large)),
        ProfileDataReason::CoverTooLarge { max: MAX_COVER }
    );
    // Bytes that are not of the kind they are said to be.
    assert_eq!(
        reason(a.set_cover_bytes("Mario.csv", JPEG, CoverKind::Png)),
        ProfileDataReason::CoverNotImage
    );
    // A source that cannot be read.
    assert!(matches!(
        a.set_cover("Mario.csv", &t.path().join("missing.png")),
        Err(ProfileError::Io(_))
    ));

    assert_eq!(a.entry("Mario.csv").cloned(), before);
    assert_eq!(names_in(&root.join("covers")), ["Mario.png"]);
    assert_eq!(
        fs::read(root.join("covers").join("Mario.png")).unwrap(),
        PNG
    );
    assert_eq!(a.own_cover("Mario.csv").as_deref(), Some(PNG));
}

#[test]
fn a_cover_of_exactly_the_cap_is_fine() {
    let (t, _root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Pc))
        .unwrap();
    let mut exact = JPEG.to_vec();
    exact.resize(usize::try_from(MAX_COVER).unwrap(), 0);
    a.set_cover("Mario.csv", &source(&t, "exact.jpg", &exact))
        .unwrap();
    assert_eq!(a.own_cover("Mario.csv").map(|b| b.len()), Some(exact.len()));
}

#[test]
fn replacing_a_png_with_a_jpeg_leaves_one_file() {
    let (t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    a.set_cover("Mario.csv", &source(&t, "a.png", PNG)).unwrap();
    a.set_cover("Mario.csv", &source(&t, "b.png", JPEG))
        .unwrap();

    assert_eq!(names_in(&root.join("covers")), ["Mario.jpg"]);
    assert_eq!(
        a.entry("Mario.csv").unwrap().cover.as_deref(),
        Some("covers/Mario.jpg")
    );
    assert_eq!(a.own_cover("Mario.csv").as_deref(), Some(JPEG));

    // And a PNG over a PNG replaces it.
    a.set_cover_bytes("Mario.csv", PNG, CoverKind::Png).unwrap();
    a.set_cover_bytes("Mario.csv", OTHER_PNG, CoverKind::Png)
        .unwrap();
    assert_eq!(names_in(&root.join("covers")), ["Mario.png"]);
    assert_eq!(a.own_cover("Mario.csv").as_deref(), Some(OTHER_PNG));
    assert_eq!(reopen(&t, &root).entries(), a.entries());
}

#[test]
fn remove_cover_deletes_the_copy() {
    let (t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    a.set_cover("Mario.csv", &source(&t, "a.png", PNG)).unwrap();

    a.remove_cover("Mario.csv").unwrap();

    assert_eq!(a.entry("Mario.csv").unwrap().cover, None);
    assert!(!root.join("covers").join("Mario.png").exists());
    assert_eq!(names_in(&root.join("covers")), Vec::<String>::new());
    assert_eq!(a.own_cover("Mario.csv"), None);
    assert_eq!(reopen(&t, &root).entry("Mario.csv").unwrap().cover, None);
    // Again, or on a profile that never had one: nothing to do.
    a.remove_cover("Mario.csv").unwrap();
    fs::write(root.join("Other.csv"), PROFILE).unwrap();
    a.remove_cover("Other.csv").unwrap();
    assert!(a.entry("Other.csv").is_none());
}

/// Deleting a profile takes its file, its entry and its cover away, and leaves a copy of the file and the cover.
#[test]
fn delete_profile_leaves_a_copy_of_the_file_and_the_cover() {
    let (t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    a.create_standalone("Zelda", Some(GamePlatform::Switch))
        .unwrap();
    a.set_cover("Mario.csv", &source(&t, "pic.png", PNG))
        .unwrap();
    let text = fs::read(root.join("Mario.csv")).unwrap();

    let copy = a.delete_profile("MARIO.csv").unwrap().unwrap();

    assert_eq!(names_in(&root), ["Zelda.csv", "covers", "index.json"]);
    assert!(names_in(&root.join("covers")).is_empty());
    let files: Vec<&str> = a.entries().iter().map(|e| e.file.as_str()).collect();
    assert_eq!(files, ["Zelda.csv"]);
    assert_eq!(reopen(&t, &root).entries(), a.entries());
    // The copies: the same name, with «deleted» and the date.
    assert_eq!(fs::read(&copy).unwrap(), text);
    let name = copy.file_name().unwrap().to_str().unwrap();
    assert!(name.starts_with("Mario.deleted."), "{name}");
    assert_eq!(fs::read(copy.with_extension("png")).unwrap(), PNG);
    assert_eq!(copy.parent(), Some(t.path().join("backups").as_path()));
    // The name is free again.
    assert_eq!(
        a.create_standalone("Mario", Some(GamePlatform::Pc))
            .unwrap()
            .file,
        "Mario.csv"
    );
    assert_eq!(a.own_cover("Mario.csv"), None);
}

/// A game's profile, a loose file with no entry, a game's whose file was deleted by hand, and what is not a profile.
#[test]
fn delete_profile_of_a_game_a_loose_file_and_one_already_gone() {
    let (_t, root, mut a) = store();
    a.create_for_game(&game(10, "Game One")).unwrap();
    a.delete_profile("Game_One.csv").unwrap().unwrap();
    assert!(a.game_profile(10).is_none(), "the game has no profile");
    // It can have a new one.
    a.create_for_game(&game(10, "Game One")).unwrap();

    fs::write(root.join("Loose.csv"), PROFILE).unwrap();
    assert!(a.delete_profile("Loose.csv").unwrap().is_some());
    assert!(!root.join("Loose.csv").exists());

    fs::remove_file(root.join("Game_One.csv")).unwrap();
    assert_eq!(a.delete_profile("Game_One.csv").unwrap(), None);
    assert!(a.entries().is_empty());

    assert!(matches!(
        a.delete_profile("Game_One.csv"),
        Err(ProfileError::Io(e)) if e.kind() == std::io::ErrorKind::NotFound
    ));
    for name in ["prefs.csv", "..\\outside.csv", "../outside.csv"] {
        assert!(
            matches!(a.delete_profile(name), Err(ProfileError::InvalidName(_))),
            "{name}"
        );
    }
}

/// If the copy cannot be written, nothing is deleted.
#[test]
fn delete_profile_without_room_for_the_copy_deletes_nothing() {
    let (t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    let entries = a.entries().to_vec();
    let backups = t.path().join("backups");
    let _ = fs::remove_dir_all(&backups);
    fs::write(&backups, "in the way").unwrap();
    assert!(a.delete_profile("Mario.csv").is_err());
    assert!(root.join("Mario.csv").is_file());
    assert_eq!(a.entries(), entries);
}

#[test]
fn a_missing_or_broken_own_cover_reads_as_none() {
    let (t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    assert_eq!(a.own_cover("Mario.csv"), None, "no cover");
    assert_eq!(a.own_cover("Nobody.csv"), None, "no entry");
    let copy = root.join("covers").join("Mario.png");

    a.set_cover("Mario.csv", &source(&t, "a.png", PNG)).unwrap();
    fs::remove_file(&copy).unwrap();
    assert_eq!(a.own_cover("Mario.csv"), None, "deleted by hand");

    a.set_cover("Mario.csv", &source(&t, "a.png", PNG)).unwrap();
    fs::write(&copy, "text now").unwrap();
    assert_eq!(a.own_cover("Mario.csv"), None, "overwritten with text");

    let mut large = PNG.to_vec();
    large.resize(usize::try_from(MAX_COVER).unwrap() + 1, 0);
    fs::write(&copy, &large).unwrap();
    assert_eq!(a.own_cover("Mario.csv"), None, "over the cap");

    fs::remove_file(&copy).unwrap();
    fs::create_dir(&copy).unwrap();
    assert_eq!(a.own_cover("Mario.csv"), None, "a folder in its place");
    // The entry still names it: reading it is what fails, quietly.
    assert_eq!(
        a.entry("Mario.csv").unwrap().cover.as_deref(),
        Some("covers/Mario.png")
    );
}

/// Makes every write of `index.json` fail from now on: a folder takes its place.
fn break_the_index(root: &Path) {
    let index = root.join("index.json");
    if index.is_file() {
        fs::remove_file(&index).unwrap();
    }
    fs::create_dir_all(index.join("in_the_way")).unwrap();
}

fn mend_the_index(root: &Path) {
    fs::remove_dir_all(root.join("index.json")).unwrap();
}

#[test]
fn a_failed_index_write_leaves_the_store_as_it_was() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("Mario.csv"), PROFILE).unwrap();
    fs::write(root.join("Back.csv"), PROFILE).unwrap();
    // An entry without a game whose file is gone: a write drops it, but only once the write is done.
    fs::write(
        root.join("index.json"),
        r#"{"version":2,"profiles":[
            {"file":"Mario.csv","appid":null,"name":"Mario","platform":"switch","cover":null},
            {"file":"Gone.csv","appid":null,"name":"Gone","platform":"pc","cover":null}]}"#,
    )
    .unwrap();
    let mut a = reopen(&t, &root);
    let before = a.entries().to_vec();
    assert_eq!(before.len(), 2);
    break_the_index(&root);

    assert!(matches!(
        a.set_profile_data("Mario.csv", "Mario Kart", Some(GamePlatform::Switch)),
        Err(ProfileError::Io(_))
    ));
    assert!(matches!(
        a.set_profile_data("Back.csv", "Back", Some(GamePlatform::Pc)),
        Err(ProfileError::Io(_))
    ));
    assert!(matches!(
        a.set_cover_bytes("Mario.csv", PNG, CoverKind::Png),
        Err(ProfileError::Io(_))
    ));
    assert_eq!(
        names_in(&root.join("covers")),
        Vec::<String>::new(),
        "the copy nothing records is taken away"
    );
    assert!(matches!(
        a.create_standalone("Luigi", Some(GamePlatform::Switch)),
        Err(ProfileError::Io(_))
    ));
    assert!(
        !root.join("Luigi.csv").exists(),
        "the new profile is taken away"
    );
    assert_eq!(a.entries(), before, "nothing changed, nor was dropped");

    mend_the_index(&root);
    a.set_profile_data("Mario.csv", "Mario Kart", Some(GamePlatform::Switch))
        .unwrap();
    assert!(
        a.entry("Gone.csv").is_none(),
        "dropped with the first write"
    );
    assert_eq!(reopen(&t, &root).entries(), a.entries());
}

#[test]
fn a_failed_index_write_keeps_the_cover_it_had() {
    let (_t, root, mut a) = store();
    a.create_standalone("Mario", Some(GamePlatform::Switch))
        .unwrap();
    a.set_cover_bytes("Mario.csv", PNG, CoverKind::Png).unwrap();
    let before = a.entries().to_vec();
    break_the_index(&root);

    // A JPEG would need the index to say so: the PNG stays, and so does the index.
    assert!(matches!(
        a.set_cover_bytes("Mario.csv", JPEG, CoverKind::Jpeg),
        Err(ProfileError::Io(_))
    ));
    assert!(matches!(
        a.remove_cover("Mario.csv"),
        Err(ProfileError::Io(_))
    ));
    assert_eq!(a.entries(), before);
    assert_eq!(names_in(&root.join("covers")), ["Mario.png"]);
    assert_eq!(a.own_cover("Mario.csv").as_deref(), Some(PNG));

    // Another PNG does not change the index: it is only the copy.
    a.set_cover_bytes("Mario.csv", OTHER_PNG, CoverKind::Png)
        .unwrap();
    assert_eq!(a.own_cover("Mario.csv").as_deref(), Some(OTHER_PNG));
    mend_the_index(&root);
}
