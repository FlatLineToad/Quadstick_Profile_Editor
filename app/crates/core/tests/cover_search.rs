//! A new profile's cover when no image was chosen: the cover of the Steam game its name names, from the installed games
//! or from the Steam store (`cover_search`). The store is a fake here: these tests never use the network.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use app_core::{Connector, Core, CoreError, NewProfileDetails, Paths};
use games::{Fetch, IMAGE_HOST, SEARCH_HOST, search_path};
use link::Transport;
use profiles::GamePlatform;

/// The first bytes of a JPEG and of a PNG: enough for the store to take them as covers.
const STORE_JPEG: &[u8] = b"\xff\xd8\xffSTORE";
const INSTALLED_JPEG: &[u8] = b"\xff\xd8\xffINSTALLED";
const CHOSEN_PNG: &[u8] = b"\x89PNG\r\n\x1a\nCHOSEN";

/// The appid of Hades on the Steam store.
const HADES: u32 = 1_145_360;

struct NoController;

impl Connector for NoController {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        None
    }
}

/// A Steam store that answers from a table, can be slow, and remembers what it was asked.
#[derive(Default)]
struct FakeStore {
    answers: Vec<((String, String), Vec<u8>)>,
    delay: Duration,
    asked: Mutex<Vec<String>>,
}

impl FakeStore {
    /// A store that knows Hades and has its portrait.
    fn with_hades() -> Self {
        let search = format!(
            r#"{{"total":2,"items":[{{"type":"app","name":"Hades II","id":1145350}},{{"type":"app","name":"Hades","id":{HADES}}}]}}"#
        );
        Self {
            answers: vec![
                (
                    (SEARCH_HOST.into(), search_path("Hades")),
                    search.into_bytes(),
                ),
                (
                    (
                        IMAGE_HOST.into(),
                        format!("/store_item_assets/steam/apps/{HADES}/library_600x900.jpg"),
                    ),
                    STORE_JPEG.to_vec(),
                ),
            ],
            ..Self::default()
        }
    }

    fn asked(&self) -> Vec<String> {
        self.asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl Fetch for FakeStore {
    fn get(&self, host: &str, path: &str, _cap: u64) -> Option<Vec<u8>> {
        self.asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(format!("{host}{path}"));
        thread::sleep(self.delay);
        self.answers
            .iter()
            .find(|((h, p), _)| h == host && p == path)
            .map(|(_, body)| body.clone())
    }
}

/// A fake Steam with these installed games, each with its cover in Steam's cache.
fn steam(dir: &Path, games: &[(u32, &str)]) -> PathBuf {
    let root = dir.join("steam");
    let apps = root.join("steamapps");
    fs::create_dir_all(&apps).unwrap();
    let path = root.to_str().unwrap().replace('\\', "\\\\");
    fs::write(
        apps.join("libraryfolders.vdf"),
        format!(
            "\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{path}\"\n\t\t\"label\"\t\t\"\"\n\t\t\"apps\"\n\t\t{{\n\t\t}}\n\t}}\n}}\n"
        ),
    )
    .unwrap();
    for (appid, name) in games {
        fs::write(
            apps.join(format!("appmanifest_{appid}.acf")),
            format!(
                "\"AppState\"\n{{\n\t\"appid\"\t\t\"{appid}\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"{name}\"\n}}\n"
            ),
        )
        .unwrap();
        let cache = root
            .join("appcache")
            .join("librarycache")
            .join(appid.to_string());
        fs::create_dir_all(&cache).unwrap();
        fs::write(cache.join("library_600x900.jpg"), INSTALLED_JPEG).unwrap();
    }
    root
}

/// Temporary folders and a core over them, with these installed games and, if given, this store.
fn core(tmp: &tempfile::TempDir, installed: &[(u32, &str)], store: Option<Arc<FakeStore>>) -> Core {
    let paths = Paths::new(
        tmp.path().join("Profiles"),
        tmp.path().join("backups"),
        Some(steam(tmp.path(), installed)),
    );
    let core = Core::new(paths, Box::new(NoController));
    match store {
        Some(store) => core.with_store_covers(store),
        None => core,
    }
}

fn pc(name: &str) -> NewProfileDetails {
    NewProfileDetails {
        name: name.into(),
        platform: GamePlatform::Pc,
        cover: None,
    }
}

/// The three steps the app takes, as `new_standalone_profile` in `commands.rs` does them.
fn create(core: &mut Core, details: NewProfileDetails) -> Result<String, CoreError> {
    let search = core.cover_search(&details)?;
    let found = search.run();
    core.new_standalone_profile_with(details, found)?;
    Ok(core.open_profile().expect("the new profile is open"))
}

#[test]
fn the_store_cover_becomes_the_profile_cover() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore::with_hades());
    let mut n = core(&tmp, &[], Some(store.clone()));

    let file = create(&mut n, pc("Hades")).unwrap();

    assert_eq!(file, "Hades.csv");
    assert_eq!(n.profile_cover(&file).as_deref(), Some(STORE_JPEG));
    assert!(
        n.standalone_profiles()
            .iter()
            .any(|p| p.file == file && p.own_cover)
    );
    // The search first, then the portrait of the right game (not Hades II).
    assert_eq!(
        store.asked(),
        [
            format!("{SEARCH_HOST}{}", search_path("Hades")),
            format!("{IMAGE_HOST}/store_item_assets/steam/apps/{HADES}/library_600x900.jpg"),
        ]
    );
}

#[test]
fn nothing_found_creates_the_profile_without_a_cover() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore::with_hades());
    let mut n = core(&tmp, &[], Some(store.clone()));

    let file = create(&mut n, pc("A game nobody made")).unwrap();

    assert_eq!(n.profile_cover(&file), None);
    assert!(
        n.standalone_profiles()
            .iter()
            .any(|p| p.file == file && !p.own_cover)
    );
    assert_eq!(
        store.asked().len(),
        1,
        "only the search: {:?}",
        store.asked()
    );
}

#[test]
fn an_installed_game_gives_its_cover_without_asking_the_store() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore::with_hades());
    let mut n = core(&tmp, &[(HADES, "Hades")], Some(store.clone()));

    let file = create(&mut n, pc("hades")).unwrap();

    assert_eq!(n.profile_cover(&file).as_deref(), Some(INSTALLED_JPEG));
    assert!(store.asked().is_empty(), "{:?}", store.asked());
}

#[test]
fn without_a_store_client_only_the_installed_games_are_looked_at() {
    let tmp = tempfile::tempdir().unwrap();
    let mut n = core(&tmp, &[(HADES, "Hades")], None);

    let found = create(&mut n, pc("Hades")).unwrap();
    assert_eq!(n.profile_cover(&found).as_deref(), Some(INSTALLED_JPEG));
    n.close().unwrap();

    let other = create(&mut n, pc("Celeste")).unwrap();
    assert_eq!(n.profile_cover(&other), None);
}

#[test]
fn a_chosen_image_wins_and_nothing_is_looked_for() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore::with_hades());
    let mut n = core(&tmp, &[], Some(store.clone()));
    let chosen = tmp.path().join("mine.png");
    fs::write(&chosen, CHOSEN_PNG).unwrap();

    let file = create(
        &mut n,
        NewProfileDetails {
            cover: Some(chosen),
            ..pc("Hades")
        },
    )
    .unwrap();

    assert_eq!(n.profile_cover(&file).as_deref(), Some(CHOSEN_PNG));
    assert!(store.asked().is_empty(), "{:?}", store.asked());
}

#[test]
fn a_name_that_would_be_refused_asks_nothing_and_is_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore::with_hades());
    let mut n = core(&tmp, &[], Some(store.clone()));

    assert!(create(&mut n, pc("   ")).is_err());
    assert!(create(&mut n, pc(&"x".repeat(profiles::MAX_TITLE + 1))).is_err());
    assert!(store.asked().is_empty(), "{:?}", store.asked());
}

#[test]
fn unsaved_changes_are_refused_before_looking() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore::with_hades());
    let mut n = core(&tmp, &[], Some(store.clone()));
    create(&mut n, pc("First")).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(n.has_changes());
    let asked = store.asked().len();

    assert!(matches!(
        n.cover_search(&pc("Hades")),
        Err(CoreError::PendingChanges)
    ));
    assert_eq!(store.asked().len(), asked);
}

#[test]
fn a_store_slower_than_the_deadline_leaves_the_profile_without_a_cover() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore {
        delay: Duration::from_millis(400),
        ..FakeStore::with_hades()
    });
    let mut n = core(&tmp, &[], Some(store)).with_store_deadline(Duration::from_millis(50));

    let file = create(&mut n, pc("Hades")).unwrap();

    assert_eq!(n.profile_cover(&file), None);
}
