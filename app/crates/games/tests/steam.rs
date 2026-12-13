//! Tests of the Steam detector against a fake installation (`tests/data/`).
//!
//! `libraryfolders.vdf` carries ABSOLUTE paths, so it cannot be versioned with this machine's.
//! Instead `steam/steamapps/libraryfolders.vdf.template` carries placeholders (`@ROOT@`,
//! `@LIBRARY2@`); each test copies `tests/data/` to a temporary directory and writes the real
//! `.vdf` with the copy's paths. The third library (`Z:\DoesNotExist`) does not exist anywhere.

use std::fs;
use std::path::{Path, PathBuf};

use games::{
    CoverKind, Game, MAX_COVER, NOT_GAMES, SteamError, cover_kind, installed_games, read_cover,
    steam_root,
};

/// Signature of a JPEG and of a PNG: the only thing the cover search looks at.
const JPEG: &[u8] = &[0xff, 0xd8, 0xff, 0xe0];
const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

const HOLLOW_KNIGHT: u32 = 367_520;
const OKAMI_HD: u32 = 587_620;
const CELESTE: u32 = 504_230;
const STEAMWORKS_REDIST: u32 = 228_980;

fn recursive_copy(origin: &Path, target: &Path) {
    fs::create_dir_all(target).unwrap();
    for input in fs::read_dir(origin).unwrap() {
        let input = input.unwrap();
        let dest = target.join(input.file_name());
        if input.file_type().unwrap().is_dir() {
            recursive_copy(&input.path(), &dest);
        } else {
            fs::copy(input.path(), dest).unwrap();
        }
    }
}

/// Inside VDF quotes, `\` is written `\\`.
fn vdf_path(p: &Path) -> String {
    p.to_str().unwrap().replace('\\', "\\\\")
}

/// Copies the fake installation to a temporary directory. Returns the temporary directory (which deletes it when dropped) and the
/// Steam root inside it.
fn test_steam() -> (tempfile::TempDir, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    recursive_copy(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/data"),
        tmp.path(),
    );
    let root = tmp.path().join("steam");
    let library2 = tmp.path().join("library2");
    let steamapps = root.join("steamapps");
    let template = fs::read_to_string(steamapps.join("libraryfolders.vdf.template")).unwrap();
    let vdf = template
        .replace("@ROOT@", &vdf_path(&root))
        .replace("@LIBRARY2@", &vdf_path(&library2));
    fs::write(steamapps.join("libraryfolders.vdf"), vdf).unwrap();
    (tmp, root)
}

/// Writes a minimal `appmanifest` in the copy's main library.
fn manifest(root: &Path, appid: u32, name: &str) {
    let text = format!(
        "\"AppState\"\n{{\n\t\"appid\"\t\t\"{appid}\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"{name}\"\n}}\n"
    );
    fs::write(
        root.join("steamapps")
            .join(format!("appmanifest_{appid}.acf")),
        text,
    )
    .unwrap();
}

fn by_appid(games: &[Game], appid: u32) -> Option<&Game> {
    games.iter().find(|j| j.appid == appid)
}

#[test]
fn lists_and_sorts() {
    let (_tmp, root) = test_steam();
    let games = installed_games(&root).unwrap();
    let names: Vec<&str> = games.iter().map(|j| j.name.as_str()).collect();
    // "Ō" keeps its exact name and, when sorting case-insensitively, falls after "H".
    assert_eq!(names, ["Celeste", "Hollow Knight", "Ōkami HD"]);
}

#[test]
fn sorts_case_insensitively() {
    let (_tmp, root) = test_steam();
    manifest(&root, 3_000_010, "aardvark");
    manifest(&root, 3_000_011, "Zelda");
    manifest(&root, 3_000_012, "Beta");
    let games = installed_games(&root).unwrap();
    let names: Vec<&str> = games.iter().map(|j| j.name.as_str()).collect();
    // The lower-case name is compared by code points, not with a language ordering: an
    // accented initial ("Ō", U+014D) falls after "z". That is what was asked for; interleaving it with
    // "O" would require a collation library (ICU).
    assert_eq!(
        names,
        [
            "aardvark",
            "Beta",
            "Celeste",
            "Hollow Knight",
            "Zelda",
            "Ōkami HD"
        ]
    );
}

#[test]
fn fills_in_appid_and_folder() {
    let (_tmp, root) = test_steam();
    let games = installed_games(&root).unwrap();
    let hk = by_appid(&games, HOLLOW_KNIGHT).unwrap();
    assert_eq!(hk.name, "Hollow Knight");
    assert_eq!(
        hk.folder,
        root.join("steamapps").join("common").join("Hollow Knight")
    );
    // Celeste lives in the second library: its folder hangs off that one, not off the root.
    let celeste = by_appid(&games, CELESTE).unwrap();
    let library2 = root.parent().unwrap().join("library2");
    assert_eq!(
        celeste.folder,
        library2.join("steamapps").join("common").join("Celeste")
    );
}

#[test]
fn removes_redistributables() {
    let (_tmp, root) = test_steam();
    let games = installed_games(&root).unwrap();
    assert!(by_appid(&games, STEAMWORKS_REDIST).is_none());
    assert!(games.iter().all(|j| !NOT_GAMES.contains(&j.appid)));
}

#[test]
fn removes_by_number() {
    // Any name with an appid from the list: it is removed by number, not by name.
    let (_tmp, root) = test_steam();
    for appid in NOT_GAMES {
        manifest(&root, *appid, "Something Ordinary");
    }
    let games = installed_games(&root).unwrap();
    assert_eq!(games.len(), 3);
}

#[test]
fn removes_by_name_prefix() {
    // appids that are NOT in NOT_GAMES: only the name gives them away.
    let (_tmp, root) = test_steam();
    manifest(&root, 3_000_001, "Proton 99.0");
    manifest(&root, 3_000_002, "Steam Linux Runtime 4.0 (future)");
    manifest(&root, 3_000_003, "Steamworks Shared");
    // Similar but legitimate: without the space of "Proton ", or with the prefix in the middle.
    manifest(&root, 3_000_004, "Protonic Sunrise");
    manifest(&root, 3_000_005, "The Proton Files");
    let games = installed_games(&root).unwrap();
    let ids: Vec<u32> = games.iter().map(|j| j.appid).collect();
    assert!(!ids.contains(&3_000_001));
    assert!(!ids.contains(&3_000_002));
    assert!(!ids.contains(&3_000_003));
    assert!(ids.contains(&3_000_004));
    assert!(ids.contains(&3_000_005));
}

#[test]
fn a_missing_library_does_not_break_anything() {
    // The template's third library is `Z:\DoesNotExist`: it is ignored, and the other two carry on.
    let (_tmp, root) = test_steam();
    // Precondition: Steam DOES declare three libraries, the last one non-existent.
    let declared = steamlocate::SteamDir::from_dir(&root)
        .unwrap()
        .library_paths()
        .unwrap();
    assert_eq!(declared.len(), 3);
    assert!(!declared[2].exists());
    let games = installed_games(&root).expect("a library that does not exist is not an error");
    assert_eq!(games.len(), 3);
}

#[test]
fn a_broken_manifest_is_skipped() {
    let (_tmp, root) = test_steam();
    let apps = root.join("steamapps");
    fs::write(
        apps.join("appmanifest_3000020.acf"),
        "this { is not \" a manifest",
    )
    .unwrap();
    fs::write(apps.join("appmanifest_3000021.acf"), "").unwrap();
    // Without `installdir` or `name`: it is no use either.
    fs::write(
        apps.join("appmanifest_3000022.acf"),
        "\"AppState\"\n{\n\t\"appid\"\t\t\"3000022\"\n}\n",
    )
    .unwrap();
    // With `installdir` but without `name`: there is nothing to label the game with.
    fs::write(
        apps.join("appmanifest_3000023.acf"),
        "\"AppState\"\n{\n\t\"appid\"\t\t\"3000023\"\n\t\"installdir\"\t\t\"Anonymous\"\n}\n",
    )
    .unwrap();
    let games = installed_games(&root).unwrap();
    assert_eq!(games.len(), 3);
}

#[test]
fn cover_in_both_layouts() {
    let (_tmp, root) = test_steam();
    let games = installed_games(&root).unwrap();
    // New layout: librarycache/<appid>/library_600x900.jpg
    let hk = by_appid(&games, HOLLOW_KNIGHT).unwrap();
    assert!(
        hk.cover.as_ref().is_some_and(|p| p.is_file()),
        "no cover: {hk:?}"
    );
    assert!(by_appid(&games, OKAMI_HD).unwrap().cover.is_some());
    // Old layout: librarycache/<appid>_library_600x900.jpg
    let celeste = by_appid(&games, CELESTE).unwrap();
    assert!(
        celeste.cover.as_ref().is_some_and(|p| p.is_file()),
        "no cover: {celeste:?}"
    );
}

#[test]
fn cover_in_a_subfolder_with_a_hash() {
    // Steam also leaves it in librarycache/<appid>/<hash>/library_600x900.jpg (26 of 1,361 on the
    // machine where this was written). Okami's is moved to that layout.
    let (_tmp, root) = test_steam();
    let cache = root
        .join("appcache")
        .join("librarycache")
        .join(OKAMI_HD.to_string());
    let hash = cache.join("48a2fcbda8565bb45025e98fd8ebde8a7203f6a0");
    fs::create_dir_all(&hash).unwrap();
    fs::rename(
        cache.join("library_600x900.jpg"),
        hash.join("library_600x900.jpg"),
    )
    .unwrap();
    // A loose file in the folder must not be mistaken for a subfolder.
    fs::write(cache.join("logo.png"), b"x").unwrap();
    let games = installed_games(&root).unwrap();
    let okami = by_appid(&games, OKAMI_HD).unwrap();
    assert_eq!(
        okami.cover.as_deref(),
        Some(hash.join("library_600x900.jpg").as_path())
    );
}

/// Writes `files` (name -> bytes) into the Steam library cache of the copy, for `appid`.
fn cache_of(root: &Path, appid: u32, files: &[&str]) -> PathBuf {
    let folder = root
        .join("appcache")
        .join("librarycache")
        .join(appid.to_string());
    fs::create_dir_all(&folder).unwrap();
    for f in files {
        // With the signature of a JPEG (what a real image has) and then the name.
        let mut bytes = JPEG.to_vec();
        bytes.extend_from_slice(f.as_bytes());
        fs::write(folder.join(f), bytes).unwrap();
    }
    folder
}

/// A new game with these images in the cache, and the name of the file chosen as the cover.
fn chosen_cover(files: &[&str]) -> Option<String> {
    let (_tmp, root) = test_steam();
    manifest(&root, 3_100_000, "With Images");
    cache_of(&root, 3_100_000, files);
    let games = installed_games(&root).unwrap();
    let j = by_appid(&games, 3_100_000).unwrap();
    j.cover
        .as_ref()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
}

#[test]
fn the_cover_is_searched_in_the_order_portrait_capsule_header_and_hero() {
    // Portrait -> capsule -> header -> hero. Always the first of the list that Steam has saved.
    let all = [
        "library_600x900.jpg",
        "library_capsule.jpg",
        "library_header.jpg",
        "library_hero.jpg",
        "library_hero_blur.jpg",
        "logo.png",
    ];
    for (from, expected) in [
        (0, "library_600x900.jpg"),
        (1, "library_capsule.jpg"),
        (2, "library_header.jpg"),
        (3, "library_hero.jpg"),
    ] {
        assert_eq!(
            chosen_cover(&all[from..]).as_deref(),
            Some(expected),
            "with {:?}",
            &all[from..]
        );
    }
    // Without the list order it does not matter in what order the files are: the one highest up wins.
    assert_eq!(
        chosen_cover(&["library_hero.jpg", "library_header.jpg"]).as_deref(),
        Some("library_header.jpg")
    );
    // Only the capsule (a demo): it is used.
    assert_eq!(
        chosen_cover(&["library_capsule.jpg", "logo.png"]).as_deref(),
        Some("library_capsule.jpg")
    );
}

#[test]
fn the_blurred_hero_and_the_logo_are_not_a_cover() {
    assert_eq!(chosen_cover(&["library_hero_blur.jpg"]), None);
    assert_eq!(chosen_cover(&["library_hero_blur.jpg", "logo.png"]), None);
    assert_eq!(chosen_cover(&[]), None);
    // `header.jpg` (the store header, which `main` added) is valid, but behind the library one.
    assert_eq!(
        chosen_cover(&["library_hero_blur.jpg", "header.jpg"]).as_deref(),
        Some("header.jpg")
    );
    assert_eq!(
        chosen_cover(&["header.jpg", "library_header.jpg"]).as_deref(),
        Some("library_header.jpg")
    );
}

#[test]
fn the_image_order_wins_over_the_folder_layout() {
    let (_tmp, root) = test_steam();
    manifest(&root, 3_100_001, "Mixed");
    // The capsule is in a subfolder with a hash and the header is loose: the capsule wins (it comes first).
    let folder = cache_of(&root, 3_100_001, &["library_header.jpg"]);
    let hash = folder.join("48a2fcbda8565bb45025e98fd8ebde8a7203f6a0");
    fs::create_dir_all(&hash).unwrap();
    fs::write(
        hash.join("library_capsule.jpg"),
        [JPEG, b"capsule"].concat(),
    )
    .unwrap();
    let games = installed_games(&root).unwrap();
    assert_eq!(
        by_appid(&games, 3_100_001).unwrap().cover.as_deref(),
        Some(hash.join("library_capsule.jpg").as_path())
    );
    // And the old layout (`<appid>_<image>`) is still valid, also for the header.
    manifest(&root, 3_100_002, "Old");
    let cache = root.join("appcache").join("librarycache");
    fs::write(
        cache.join("3100002_library_header.jpg"),
        [JPEG, b"header"].concat(),
    )
    .unwrap();
    let games = installed_games(&root).unwrap();
    assert_eq!(
        by_appid(&games, 3_100_002).unwrap().cover.as_deref(),
        Some(cache.join("3100002_library_header.jpg").as_path())
    );
    assert_eq!(
        read_cover(by_appid(&games, 3_100_002).unwrap()).unwrap(),
        [JPEG, b"header"].concat()
    );
}

/// A game with these images (name, bytes) in the cache; returns the name of the one that is chosen.
fn cover_with_bytes(images: &[(&str, &[u8])]) -> Option<String> {
    let (_tmp, root) = test_steam();
    manifest(&root, 3_100_010, "With Bytes");
    let folder = cache_of(&root, 3_100_010, &[]);
    for (name, bytes) in images {
        fs::write(folder.join(name), bytes).unwrap();
    }
    let games = installed_games(&root).unwrap();
    by_appid(&games, 3_100_010)
        .unwrap()
        .cover
        .as_ref()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
}

#[test]
fn an_empty_image_or_one_that_is_neither_jpeg_nor_png_is_skipped_for_the_next_one() {
    // A cut-off download leaves a 0-byte file (or something that is not an
    // image) and must not steal the place of a good capsule or header.
    let jpeg: &[u8] = &[JPEG, b"jpeg"].concat();
    let png: &[u8] = &[PNG, b"xx"].concat();
    assert_eq!(
        cover_with_bytes(&[("library_600x900.jpg", b""), ("library_capsule.jpg", jpeg)]).as_deref(),
        Some("library_capsule.jpg"),
        "empty"
    );
    assert_eq!(
        cover_with_bytes(&[
            ("library_600x900.jpg", b"<html>I am not an image</html>"),
            ("library_capsule.jpg", &JPEG[..2]),
            ("library_header.jpg", png),
        ])
        .as_deref(),
        Some("library_header.jpg"),
        "neither JPEG nor PNG, and a truncated JPEG"
    );
    // A PNG is as good as the JPEG.
    assert_eq!(
        cover_with_bytes(&[("library_600x900.jpg", png)]).as_deref(),
        Some("library_600x900.jpg")
    );
    // If none is usable, there is no cover (and it does not settle for a bad one).
    assert_eq!(
        cover_with_bytes(&[("library_600x900.jpg", b""), ("library_hero.jpg", b"x")]),
        None
    );
}

#[test]
fn an_empty_image_is_skipped_in_the_other_layouts_too() {
    let (_tmp, root) = test_steam();
    manifest(&root, 3_100_011, "Layouts");
    let folder = cache_of(&root, 3_100_011, &[]);
    let hash = folder.join("48a2fcbda8565bb45025e98fd8ebde8a7203f6a0");
    fs::create_dir_all(&hash).unwrap();
    fs::write(folder.join("library_600x900.jpg"), b"").unwrap();
    fs::write(hash.join("library_600x900.jpg"), b"").unwrap();
    let cache = root.join("appcache").join("librarycache");
    fs::write(cache.join("3100011_library_600x900.jpg"), b"").unwrap();
    fs::write(
        cache.join("3100011_library_capsule.jpg"),
        [JPEG, b"old"].concat(),
    )
    .unwrap();
    let games = installed_games(&root).unwrap();
    assert_eq!(
        by_appid(&games, 3_100_011).unwrap().cover.as_deref(),
        Some(cache.join("3100011_library_capsule.jpg").as_path())
    );
}

#[test]
fn an_image_over_8_mib_is_neither_read_nor_chosen() {
    // Read cap: the cover is passed to base64 and to the window; a huge hero must not eat the
    // memory. It is skipped like a bad image and the next one is tried.
    assert_eq!(MAX_COVER, 8 * 1024 * 1024);
    let mut large = JPEG.to_vec();
    large.resize(usize::try_from(MAX_COVER).unwrap() + 1, 0);
    let mut exact = JPEG.to_vec();
    exact.resize(usize::try_from(MAX_COVER).unwrap(), 0);
    let (_tmp, root) = test_steam();
    manifest(&root, 3_100_012, "Large");
    let folder = cache_of(&root, 3_100_012, &[]);
    fs::write(folder.join("library_600x900.jpg"), &large).unwrap();
    fs::write(folder.join("library_capsule.jpg"), &exact).unwrap();
    let games = installed_games(&root).unwrap();
    let j = by_appid(&games, 3_100_012).unwrap();
    assert_eq!(
        j.cover.as_ref().unwrap().file_name().unwrap(),
        "library_capsule.jpg",
        "the one of exactly 8 MiB is fine, the one of 8 MiB + 1 is not"
    );
    assert_eq!(read_cover(j).unwrap().len(), exact.len());
    // `read_cover` also refuses on its own if the file grew after it was looked up.
    let grown = Game {
        cover: Some(folder.join("library_600x900.jpg")),
        ..j.clone()
    };
    assert!(read_cover(&grown).is_none());
}

#[test]
fn the_kind_of_a_cover_comes_from_its_first_bytes() {
    assert_eq!(cover_kind(JPEG), Some(CoverKind::Jpeg));
    assert_eq!(cover_kind(b"\xff\xd8\xff\xe0HK"), Some(CoverKind::Jpeg));
    assert_eq!(cover_kind(PNG), Some(CoverKind::Png));
    assert_eq!(cover_kind(&[PNG, b"IHDR"].concat()), Some(CoverKind::Png));
    // Cut short, empty, text or another format: not a cover.
    let not_covers: [&[u8]; 5] = [&PNG[..7], &JPEG[..2], b"", b"not an image", b"GIF89a"];
    for bytes in not_covers {
        assert_eq!(cover_kind(bytes), None, "{bytes:?}");
    }
    assert_eq!(CoverKind::Jpeg.extension(), "jpg");
    assert_eq!(CoverKind::Png.extension(), "png");
}

#[test]
fn game_without_a_cover() {
    let (_tmp, root) = test_steam();
    manifest(&root, 3_000_030, "No Cover");
    let games = installed_games(&root).unwrap();
    let j = by_appid(&games, 3_000_030).unwrap();
    assert!(j.cover.is_none());
    assert!(read_cover(j).is_none());
}

#[test]
fn reads_the_cover_bytes() {
    let (_tmp, root) = test_steam();
    let games = installed_games(&root).unwrap();
    let hk = read_cover(by_appid(&games, HOLLOW_KNIGHT).unwrap()).unwrap();
    assert_eq!(hk, b"\xff\xd8\xff\xe0HK");
    let celeste = read_cover(by_appid(&games, CELESTE).unwrap()).unwrap();
    assert_eq!(celeste, b"\xff\xd8\xff\xe0CE");
}

#[test]
fn a_cover_that_no_longer_exists_gives_none() {
    let j = Game {
        appid: 1,
        name: "Ghost".into(),
        folder: PathBuf::from("does/not/exist"),
        cover: Some(PathBuf::from("does/not/exist/library_600x900.jpg")),
    };
    assert!(read_cover(&j).is_none());
}

#[test]
fn without_steam() {
    // An empty directory is not a Steam installation: neither a panic nor invented games.
    let empty = tempfile::tempdir().unwrap();
    match installed_games(empty.path()) {
        Ok(games) => assert!(games.is_empty()),
        Err(SteamError::NotFound) => {}
        Err(other) => panic!("unexpected error: {other}"),
    }
    // And a path that does not even exist.
    match installed_games(&empty.path().join("nothing")) {
        Ok(games) => assert!(games.is_empty()),
        Err(SteamError::NotFound) => {}
        Err(other) => panic!("unexpected error: {other}"),
    }
}

#[test]
fn an_unreadable_libraryfolders_is_an_error_not_a_panic() {
    let (_tmp, root) = test_steam();
    fs::write(
        root.join("steamapps").join("libraryfolders.vdf"),
        "{{{ garbage",
    )
    .unwrap();
    assert!(matches!(
        installed_games(&root),
        Err(SteamError::Unreadable(_))
    ));
}

#[test]
fn the_error_can_be_displayed() {
    assert!(!SteamError::NotFound.to_string().is_empty());
    assert!(SteamError::Unreadable("x".into()).to_string().contains('x'));
}

/// Against this machine's REAL Steam. By hand:
/// `cargo test -p games -- --ignored --nocapture real_steam`
#[test]
#[ignore = "reads the Steam installed on this machine"]
fn real_steam() {
    let root = steam_root().expect("Steam was not found on this machine");
    println!("Steam root: {}", root.display());
    let games = installed_games(&root).expect("could not read the Steam library");
    println!("{} games:", games.len());
    for j in &games {
        let cover = match read_cover(j) {
            Some(bytes) => format!("{} bytes", bytes.len()),
            None => "no cover".to_string(),
        };
        println!("{:>9}  {}  [{}]", j.appid, j.name, cover);
    }
}
