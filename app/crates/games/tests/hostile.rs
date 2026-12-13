//! Steam with hostile content (exhaustive review).
//!
//! `libraryfolders.vdf` and the `appmanifest_*.acf` files can be written by **any user of the PC**: the
//! `steamapps` folder of a normal installation has `BUILTIN\Usuarios:(F)` (measured with `icacls`). And the
//! app reads them at startup, on the main thread (`Core::new` inside `setup`, which on Windows has a 1 MiB
//! stack), and on every `games` command.
//!
//! ## How the failure is reproduced
//!
//! The stack overflow does **not** happen with 50,000 levels (`pest` stops earlier with a clean error) nor in
//! a debug build. It happens in a **band** of ~1,225 to ~2,675 levels (6-13 KB files), only
//! in `--release`, in the recursive conversion of `keyvalues-parser` 0.2.4 that `pest` no longer guards. A Rust
//! stack overflow **aborts the process** (`0xC00000FD`), it is not a panic that can be
//! caught: that is why the depth tests are launched **in a subprocess** (the same test binary,
//! with the `child_on_a_1_mib_thread` test) and how it ends is inspected, instead of letting the abort take the
//! whole binary down.
//!
//! To see them for real: `cargo test -p games --release --test hostile`. In debug they are `ignore`d
//! because they cannot fail (the stack use per level is so large that `pest` always trips first):
//! they would pass green without proving anything.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use games::{MAX_MANIFEST, SteamError, installed_games};

const GOOD: u32 = 3_000_100;

/// Variable with which the parent test tells `child_on_a_1_mib_thread` where the installation is.
const ROOT_VAR: &str = "GAMES_HOSTILE_ROOT";

/// Inside VDF quotes, `\` is written `\\`.
fn vdf_path(p: &Path) -> String {
    p.to_str().unwrap().replace('\\', "\\\\")
}

fn manifest(root: &Path, appid: u32, name: &str, extra: &str) {
    let text = format!(
        "\"AppState\"\n{{\n\t\"appid\"\t\t\"{appid}\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"Game{appid}\"\n{extra}}}\n"
    );
    fs::write(
        root.join("steamapps")
            .join(format!("appmanifest_{appid}.acf")),
        text,
    )
    .unwrap();
}

/// A minimal installation: the main library (the root itself) with one good game, plus whatever is
/// added to `libraryfolders.vdf` (`extra_vdf`, inside the `libraryfolders` object).
fn minimal_steam(extra_vdf: &str) -> (tempfile::TempDir, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("steam");
    fs::create_dir_all(root.join("steamapps")).unwrap();
    let vdf = format!(
        "\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t\t\"label\"\t\t\"\"\n\t}}\n{extra_vdf}}}\n",
        vdf_path(&root)
    );
    fs::write(root.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();
    manifest(&root, GOOD, "Good Game", "");
    (tmp, root)
}

/// `"x" {"a" {"a" ... "a" "v" } ... }`, with `n` levels: valid VDF, only very deep.
fn nested(n: usize) -> String {
    let mut s = String::from("\t\"x\"\n");
    s.push_str(&"{\"a\"".repeat(n));
    s.push_str("\"v\"");
    s.push_str(&"}".repeat(n));
    s.push('\n');
    s
}

// ---------------------------------------------------------------------------------------------------
// Depth. The subprocess does the work; the parent looks at how it ended.
// ---------------------------------------------------------------------------------------------------

/// The "child": it only does something if the parent handed it the root. It runs `installed_games` on a thread with the stack
/// of Windows' main thread (1 MiB) and demands that the good one comes out. If the stack overflows, the process
/// dies with `STATUS_STACK_OVERFLOW` and the parent sees it.
#[test]
fn child_on_a_1_mib_thread() {
    let Some(root) = std::env::var_os(ROOT_VAR) else {
        return; // launched bare by `cargo test`: it is not the child.
    };
    let root = PathBuf::from(root);
    let r = std::thread::Builder::new()
        .stack_size(1 << 20)
        .spawn(move || {
            installed_games(&root)
                .map(|v| v.into_iter().map(|j| j.appid).collect::<Vec<_>>())
                .map_err(|e| e.to_string())
        })
        .unwrap()
        .join()
        .expect("the thread must not panic");
    // Either the good one comes out, or the deep file is rejected with an error: what is not acceptable is aborting.
    assert!(
        r.is_err() || r.as_ref().is_ok_and(|v| v.contains(&GOOD)),
        "{r:?}"
    );
}

/// Launches `child_on_a_1_mib_thread` as a separate process on `root` and returns (success, output).
fn in_subprocess(root: &Path) -> (bool, String) {
    let output = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "child_on_a_1_mib_thread",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(ROOT_VAR, root)
        .output()
        .unwrap();
    let text = format!(
        "status: {:?}\n{}\n{}",
        output.status,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    (output.status.success(), text)
}

fn deep_libraryfolders(n: usize) {
    let (_tmp, root) = minimal_steam(&nested(n));
    let (ok, output) = in_subprocess(&root);
    assert!(
        ok,
        "libraryfolders.vdf with {n} levels crashed the process:\n{output}"
    );
}

fn deep_manifest(n: usize) {
    let (_tmp, root) = minimal_steam("");
    manifest(&root, 3_000_101, "Deep", &nested(n));
    let (ok, output) = in_subprocess(&root);
    assert!(
        ok,
        "an appmanifest with {n} levels crashed the process:\n{output}"
    );
}

#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "the overflow only happens in --release: cargo test -p games --release --test hostile"
)]
fn a_libraryfolders_1500_levels_deep_does_not_crash_the_process() {
    deep_libraryfolders(1_500);
}

#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "the overflow only happens in --release: cargo test -p games --release --test hostile"
)]
fn a_libraryfolders_2000_levels_deep_does_not_crash_the_process() {
    deep_libraryfolders(2_000);
}

#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "the overflow only happens in --release: cargo test -p games --release --test hostile"
)]
fn an_appmanifest_1500_levels_deep_does_not_crash_the_process() {
    deep_manifest(1_500);
}

#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "the overflow only happens in --release: cargo test -p games --release --test hostile"
)]
fn an_appmanifest_2000_levels_deep_does_not_crash_the_process() {
    deep_manifest(2_000);
}

/// The cases that SHOULD still come out fine with the cap: a few real levels (Steam uses 4-5).
#[test]
fn the_good_libraries_are_still_listed() {
    let (_tmp, root) = minimal_steam("");
    let ids: Vec<u32> = installed_games(&root)
        .unwrap()
        .into_iter()
        .map(|j| j.appid)
        .collect();
    assert_eq!(ids, [GOOD]);
}

/// A manifest with a little natural nesting (`InstalledDepots` with a depth of 4) is read.
#[test]
fn a_manifest_with_steams_normal_nesting_is_read() {
    let (_tmp, root) = minimal_steam("");
    manifest(
        &root,
        3_000_103,
        "With Depots",
        "\t\"InstalledDepots\"\n\t{\n\t\t\"1\"\n\t\t{\n\t\t\t\"manifest\"\t\t\"123\"\n\t\t\t\"size\"\t\t\"456\"\n\t\t}\n\t}\n",
    );
    let ids: Vec<u32> = installed_games(&root)
        .unwrap()
        .into_iter()
        .map(|j| j.appid)
        .collect();
    assert!(ids.contains(&3_000_103), "{ids:?}");
}

/// A `libraryfolders.vdf` that is too deep is rejected as unreadable (and without reading it with steamlocate). This
/// test also holds in debug: 40 levels overflow nothing, they only pass the cap of 16.
#[test]
fn a_libraryfolders_that_is_too_deep_is_unreadable() {
    let (_tmp, root) = minimal_steam(&nested(40));
    assert!(matches!(
        installed_games(&root),
        Err(SteamError::Unreadable(_))
    ));
}

/// A manifest that is too deep is skipped, and the good one carries on. Also in debug.
#[test]
fn an_appmanifest_that_is_too_deep_is_skipped() {
    let (_tmp, root) = minimal_steam("");
    manifest(&root, 3_000_101, "Deep", &nested(40));
    let ids: Vec<u32> = installed_games(&root)
        .unwrap()
        .into_iter()
        .map(|j| j.appid)
        .collect();
    assert_eq!(ids, [GOOD]);
}

// ---------------------------------------------------------------------------------------------------
// Size.
// ---------------------------------------------------------------------------------------------------

/// A Steam manifest weighs ~1 KiB. One of 4 MiB is not from Steam: today it is read whole and its `name` reaches
/// the window whole (and the profile index if the profile is created).
#[test]
fn a_huge_manifest_does_not_reach_the_window() {
    let (_tmp, root) = minimal_steam("");
    manifest(&root, 3_000_102, &"a".repeat(4 << 20), "");
    let games = installed_games(&root).unwrap();
    assert!(
        games.iter().all(|j| j.name.len() <= 1024),
        "a name of {} bytes",
        games.iter().map(|j| j.name.len()).max().unwrap_or(0)
    );
    assert!(games.iter().any(|j| j.appid == GOOD));
}

/// The cap is `MAX_MANIFEST` bytes: one just below it is read, one that exceeds it by a byte is not.
#[test]
fn the_manifest_size_limit_is_exact() {
    let (_tmp, root) = minimal_steam("");
    // The rest of the manifest (everything but the name) is always the same size; the name is padded up to the cap.
    let empty = {
        manifest(&root, 3_000_104, "", "");
        let p = root.join("steamapps").join("appmanifest_3000104.acf");
        fs::metadata(p).unwrap().len()
    };
    let padding = (MAX_MANIFEST - empty) as usize;
    manifest(&root, 3_000_104, &"a".repeat(padding), "");
    let exact = fs::metadata(root.join("steamapps").join("appmanifest_3000104.acf"))
        .unwrap()
        .len();
    assert_eq!(exact, MAX_MANIFEST);
    manifest(&root, 3_000_105, &"a".repeat(padding + 1), "");

    let ids: Vec<u32> = installed_games(&root)
        .unwrap()
        .into_iter()
        .map(|j| j.appid)
        .collect();
    assert!(
        ids.contains(&3_000_104),
        "the one exactly at the limit is read"
    );
    assert!(
        !ids.contains(&3_000_105),
        "the one a byte over the limit is not"
    );
}

/// A `libraryfolders.vdf` of more than 256 KiB is not from Steam: it is rejected without reading it whole.
#[test]
fn a_huge_libraryfolders_is_unreadable() {
    let (_tmp, root) = minimal_steam("");
    let padding = format!("\t\"label\"\t\t\"{}\"\n", "a".repeat(300 * 1024));
    let vdf = format!(
        "\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n{padding}\t}}\n}}\n",
        vdf_path(&root)
    );
    fs::write(root.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();
    assert!(matches!(
        installed_games(&root),
        Err(SteamError::Unreadable(_))
    ));
}

// ---------------------------------------------------------------------------------------------------
// A broken libraryfolders entry does not leave the others without games.
// ---------------------------------------------------------------------------------------------------

/// An entry without `path` made the whole `parse_library_paths` fail (`collect::<Result<_>>()?` in
/// steamlocate 2.1.1): the app was left without any game because of a single broken entry.
#[test]
fn a_library_without_a_path_does_not_leave_the_others_without_games() {
    let (_tmp, root) = minimal_steam("\t\"1\"\n\t{\n\t\t\"label\"\t\t\"broken\"\n\t}\n");
    let r = installed_games(&root);
    assert!(
        matches!(&r, Ok(v) if v.iter().any(|j| j.appid == GOOD)),
        "{:?}",
        r.map(|v| v.len())
    );
}
