//! Saving a file in the profiles folder when another program holds a SHORT lock on it
//! (OneDrive, the antivirus, the indexer, Excel for a moment) and the leftovers that failures leave behind.
//!
//! Before, `write_atomic` renamed only once: a lock lasting milliseconds made the save fail, the `.tmp`
//! had a fixed name (a foreign one that was open made it fail every time) and the leftovers of a failure stayed forever.
//! Everything runs in temporary folders (`tempfile`): never in the real profiles folder or in OneDrive.

use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use profiles::{ProfileStore, write_atomic};

/// The files in `dir` that end in `.tmp`.
fn temps_in(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|n| n.to_ascii_lowercase().ends_with(".tmp"))
        .collect();
    v.sort();
    v
}

/// Sets the file up as if it held `before` and had not been touched.
fn make_old(path: &Path, before: Duration) {
    let f = fs::OpenOptions::new().write(true).open(path).unwrap();
    f.set_modified(SystemTime::now() - before).unwrap();
}

#[cfg(windows)]
mod locks {
    use std::fs::{self, File, OpenOptions};
    use std::os::windows::fs::OpenOptionsExt;
    use std::path::Path;
    use std::thread;
    use std::time::{Duration, Instant};

    use super::{temps_in, write_atomic};

    const FILE_SHARE_READ: u32 = 0x1;
    const FILE_SHARE_WRITE: u32 = 0x2;

    /// Opens it the way Excel leaves a CSV that is open: read and write, sharing only reading (without
    /// `FILE_SHARE_DELETE`: it cannot be renamed over or deleted).
    fn open_like_excel(p: &Path) -> File {
        OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(FILE_SHARE_READ)
            .open(p)
            .unwrap()
    }

    #[test]
    fn a_short_lock_on_the_target_does_not_make_the_save_fail() {
        let t = tempfile::tempdir().unwrap();
        let target = t.path().join("Profile.csv");
        fs::write(&target, b"initial").unwrap();
        let excel = open_like_excel(&target);
        // It lets go right away, like OneDrive or the antivirus when it has finished looking at it.
        let releaser = thread::spawn(move || {
            thread::sleep(Duration::from_millis(250));
            drop(excel);
        });
        write_atomic(&target, b"new").expect("the lock ends before it gives up");
        releaser.join().unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        assert!(temps_in(t.path()).is_empty(), "{:?}", temps_in(t.path()));
    }

    #[test]
    fn a_lock_that_does_not_go_away_fails_in_just_over_a_second_and_leaves_everything_as_it_was() {
        let t = tempfile::tempdir().unwrap();
        let target = t.path().join("Profile.csv");
        fs::write(&target, b"initial").unwrap();
        let _excel = open_like_excel(&target);
        let from = Instant::now();
        let e = write_atomic(&target, b"new").unwrap_err();
        let took = from.elapsed();
        // Retries about five times in ~1 s (the core holds the lock meanwhile: it does not wait longer).
        assert!(
            took >= Duration::from_millis(700),
            "it gave up early: {took:?} ({e})"
        );
        assert!(
            took < Duration::from_secs(4),
            "it waited too long: {took:?} ({e})"
        );
        assert!(
            matches!(e.raw_os_error(), Some(5 | 32 | 33)),
            "the lock error is reported, not another one: {e} {:?}",
            e.raw_os_error()
        );
        assert_eq!(
            fs::read(&target).unwrap(),
            b"initial",
            "the target stays whole"
        );
        assert!(
            temps_in(t.path()).is_empty(),
            "the temp file is not left behind: {:?}",
            temps_in(t.path())
        );
    }

    #[test]
    fn the_temp_file_has_a_name_unique_to_each_write() {
        let t = tempfile::tempdir().unwrap();
        let target = t.path().join("Profile.csv");
        fs::write(&target, b"initial").unwrap();
        let _excel = open_like_excel(&target);
        let dir = t.path().to_owned();
        let thread = thread::spawn(move || write_atomic(&dir.join("Profile.csv"), b"new"));
        // While it retries, the temporary file is in the folder: its name is checked.
        let mut seen = Vec::new();
        let until = Instant::now() + Duration::from_millis(600);
        while seen.is_empty() && Instant::now() < until {
            seen = temps_in(t.path());
            thread::sleep(Duration::from_millis(10));
        }
        assert!(thread.join().unwrap().is_err());
        assert_eq!(seen.len(), 1, "{seen:?}");
        let name = &seen[0];
        assert_ne!(name, "Profile.csv.tmp", "the earlier fixed name");
        let pid = std::process::id().to_string();
        assert!(
            name.starts_with(".Profile.csv.") && name.contains(&format!(".{pid}.")),
            "`.<name>.<pid>.<n>.tmp` was expected: {name}"
        );
    }

    #[test]
    fn an_old_temp_file_open_in_another_program_does_not_prevent_saving() {
        let t = tempfile::tempdir().unwrap();
        let target = t.path().join("Profile.csv");
        fs::write(&target, b"initial").unwrap();
        // The antivirus has the `.tmp` of an earlier write open without sharing deletion.
        let old = t.path().join("Profile.csv.tmp");
        fs::write(&old, b"old").unwrap();
        let _av = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .open(&old)
            .unwrap();
        write_atomic(&target, b"new").expect("it no longer depends on that name");
        assert_eq!(fs::read(&target).unwrap(), b"new");
    }

    #[test]
    fn when_saving_a_profile_the_short_lock_does_not_spoil_it_either() {
        use profiles::ProfileStore;
        let t = tempfile::tempdir().unwrap();
        let mut a =
            ProfileStore::open(&t.path().join("Profiles"), &t.path().join("backups")).unwrap();
        let mut p = a.create_standalone("My profile", None).unwrap();
        let path = a.root().join(&p.file);
        p.text.push_str("# edited\n");
        let excel = open_like_excel(&path);
        let releaser = thread::spawn(move || {
            thread::sleep(Duration::from_millis(250));
            drop(excel);
        });
        a.save(&p).expect("the lock ends before it gives up");
        releaser.join().unwrap();
        assert!(fs::read_to_string(&path).unwrap().contains("# edited"));
        // The copy of the earlier file is there.
        assert!(
            fs::read_dir(t.path().join("backups"))
                .unwrap()
                .next()
                .is_some()
        );
        assert!(temps_in(a.root()).is_empty());
        assert!(temps_in(&t.path().join("backups")).is_empty());
    }
}

#[test]
fn on_open_the_old_temp_files_of_an_unfinished_write_are_cleaned_up() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Profiles");
    let backups = t.path().join("backups");
    fs::create_dir_all(&root).unwrap();
    fs::create_dir_all(&backups).unwrap();
    // The two names `write_atomic` could have left: the earlier fixed one and the one specific to each write.
    let old = [
        root.join("Mine.csv.tmp"),
        root.join(".Mine.csv.4242.7.tmp"),
        root.join("indice.json.tmp"),
        backups.join("Mine.del-mando.20260101T000000Z.csv.tmp"),
        backups.join(".Mine.del-mando.20260101T000000Z.csv.4242.9.tmp"),
    ];
    for v in &old {
        fs::write(v, b"half done").unwrap();
        make_old(v, Duration::from_secs(3600));
    }
    // What is NOT ours, or is from right now (another copy of the app writing), stays.
    let recent = root.join(".Other.csv.4343.1.tmp");
    fs::write(&recent, b"writing").unwrap();
    let foreign = root.join("notes.tmp");
    fs::write(&foreign, b"mine").unwrap();
    make_old(&foreign, Duration::from_secs(3600));
    let profile = root.join("Good.csv");
    fs::write(&profile, b"profile").unwrap();
    make_old(&profile, Duration::from_secs(3600));

    let _a = ProfileStore::open(&root, &backups).unwrap();

    for v in &old {
        assert!(!v.exists(), "still there: {}", v.display());
    }
    assert!(recent.exists(), "it is from right now: it is left alone");
    assert!(foreign.exists(), "it is not the app's");
    assert!(profile.exists());
}

#[test]
fn writing_without_locks_leaves_no_temp_files_and_each_write_uses_its_own_name() {
    let t = tempfile::tempdir().unwrap();
    let target = t.path().join("Profile.csv");
    for i in 0..5 {
        write_atomic(&target, format!("v{i}").as_bytes()).unwrap();
        assert_eq!(fs::read(&target).unwrap(), format!("v{i}").as_bytes());
        assert!(temps_in(t.path()).is_empty(), "{:?}", temps_in(t.path()));
    }
}
