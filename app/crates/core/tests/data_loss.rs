//! Exhaustive review (2026-11-01), track 4b-save: the last thing saved to the controller is not lost silently.
//!
//! - The PC copy fell behind (the CSV open in Excel), the app was closed, and on reopening it the
//!   next "Save" replaced on the controller what was saved the previous time, without asking and without leaving a copy.
//! - "Try on the controller" without editing anything counted as "unsaved changes" and what was edited in Excel got overwritten.
//!
//! Simulated controller and temporary folders (`tempfile`): never the real profiles folder or OneDrive. `FILE_SHARE_READ`
//! without `FILE_SHARE_DELETE` is what Excel does with an open CSV.

// Only the tests that hold the CSV open the way Excel does need Windows (`share_mode`): the rest run everywhere.

use std::fs;
#[cfg(windows)]
use std::fs::{File, OpenOptions};
#[cfg(windows)]
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
#[cfg(windows)]
use std::thread;
#[cfg(windows)]
use std::time::{Duration, Instant};

use app_core::{Connector, ControllerState, Core, Notification, Paths, SaveOutcome};
use link::{SimTransport, Transport};
use profiles::OnController;
use simulator::{SimConfig, Simulator};

type Sim = Arc<Mutex<Simulator>>;

const NEW: u32 = 1001;
#[cfg(windows)]
const FILE_SHARE_READ: u32 = 0x1;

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
    }
    root
}

struct ConnectorIfPluggedIn(Sim);

impl Connector for ConnectorIfPluggedIn {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        if !self
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .plugged_in()
        {
            return None;
        }
        Some(Box::new(SimTransport::new(self.0.clone())))
    }
}

/// Temporary folders, Steam with one game and a simulated controller that **outlives** the cores: closing the app and reopening
/// it means dropping the core and creating another with the same folders and the same controller.
struct Bench {
    _tmp: tempfile::TempDir,
    paths: Paths,
    sim: Sim,
}

impl Bench {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().to_path_buf();
        let paths = Paths::new(
            base.join("Profiles"),
            base.join("backups"),
            Some(steam(&base, &[(NEW, "new")])),
        );
        Self {
            _tmp: tmp,
            paths,
            sim: Arc::new(Mutex::new(Simulator::new(SimConfig::default()))),
        }
    }

    /// Opening the app with the controller plugged in.
    fn connected(&self) -> Core {
        let mut n = Core::new(
            self.paths.clone(),
            Box::new(ConnectorIfPluggedIn(self.sim.clone())),
        );
        n.poll();
        assert!(matches!(
            n.controller_state(),
            ControllerState::Connected { .. }
        ));
        n
    }

    fn csv(&self) -> PathBuf {
        self.paths.profiles.join("new.csv")
    }

    fn in_flash(&self, file: &str) -> String {
        let s = self.sim.lock().unwrap_or_else(PoisonError::into_inner);
        s.flash()
            .get(file)
            .map_or_else(String::new, |b| String::from_utf8_lossy(b).into_owned())
    }

    fn backups(&self) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(&self.paths.backups)
            .map(|d| {
                d.filter_map(Result::ok)
                    .map(|e| fs::read_to_string(e.path()).unwrap())
                    .collect()
            })
            .unwrap_or_default();
        v.sort();
        v
    }
}

#[cfg(windows)]
fn open_like_excel(p: &Path) -> File {
    OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(FILE_SHARE_READ)
        .open(p)
        .unwrap()
}

fn output_of(n: &Core, input: &str) -> Option<String> {
    n.view().unwrap().modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == [input] && f.editable)
        .and_then(|f| f.output.clone())
}

#[cfg(windows)]
fn log(n: &mut Core) -> Vec<String> {
    n.poll()
        .into_iter()
        .filter_map(|x| match x {
            Notification::Log(e) => Some(format!("{}: {}", e.level, e.text)),
            _ => None,
        })
        .collect()
}

/// "Excel" saves the profile CSV with a different assignment (`mp_left_sip` → `Y`), leaving the others untouched.
fn edit_outside(csv: &Path) {
    let text = fs::read_to_string(csv).unwrap();
    let new_value = text.replacen("left_trigger,normal,mp_left_sip", "Y,normal,mp_left_sip", 1);
    assert_ne!(new_value, text);
    fs::write(csv, new_value).unwrap();
}

const B: &str = "dpad_N,normal,mp_left_puff";

/// Session 1: `mp_left_puff → B` is saved with the CSV open in Excel (the controller saves, the PC does not) and the
/// app is closed without closing Excel. On return, Excel is already closed: the PC has the old profile and the controller the new one.
#[cfg(windows)]
fn session_one_with_excel_open(b: &Bench) {
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let excel = open_like_excel(&b.csv());
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    n.close().unwrap();
    drop(n);
    drop(excel);
    assert!(b.in_flash("new.csv").contains(B));
    assert!(!fs::read_to_string(b.csv()).unwrap().contains(B));
}

// ------------------------------------------------------------------------------------------------------------ the PC copy falls behind

/// The lane test turned around: in the second session the controller saves a version the PC does not have.
/// "Save" **asks** before replacing it (and touches nothing until confirmed); on confirming, the controller's text
/// ends up in `backups/`.
#[test]
#[cfg(windows)]
fn c2_another_version_on_the_controller_asks_and_is_rescued_before_being_replaced() {
    let b = Bench::new();
    session_one_with_excel_open(&b);

    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert!(matches!(
        n.view().unwrap().on_controller,
        OnController::OtherVersion { .. }
    ));
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();

    let r = n.save(false).unwrap();
    assert!(
        matches!(&r, SaveOutcome::NeedsConfirmation { replaces, .. } if replaces == "new.csv"),
        "{r:?}"
    );
    assert!(
        b.in_flash("new.csv").contains(B),
        "without confirming, the controller does not change"
    );
    assert!(n.has_changes(), "the changes are still unsaved");
    assert!(
        b.backups().iter().all(|c| !c.contains(B)),
        "nothing replaced yet, no backup is needed"
    );

    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    let flash = b.in_flash("new.csv");
    assert!(flash.contains("dpad_S,normal,mp_left_sip"));
    assert!(
        !flash.contains(B),
        "the controller now has the current version"
    );
    assert!(
        b.backups().iter().any(|c| c.contains(B)),
        "what the controller held was left in backups/"
    );
}

/// Editing is not even needed: "Save" with only "Try on the controller" overwrote the controller's version.
#[test]
#[cfg(windows)]
fn c2_saving_without_edits_with_another_version_on_the_controller_also_asks() {
    let b = Bench::new();
    session_one_with_excel_open(&b);

    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.try_on_controller().unwrap();
    let r = n.save(false).unwrap();
    assert!(
        matches!(&r, SaveOutcome::NeedsConfirmation { replaces, .. } if replaces == "new.csv"),
        "{r:?}"
    );
    assert!(b.in_flash("new.csv").contains(B));
}

/// Without any lock, two PCs and one controller. PC B has the old profile; the controller has what PC A saved.
#[test]
fn c2_two_pcs_and_one_controller_do_not_overwrite_each_other_without_asking() {
    let b = Bench::new();
    let old = {
        let mut n = b.connected();
        n.open_game(NEW).unwrap();
        fs::read_to_string(b.csv()).unwrap()
    };
    // PC A saves `B` (controller and PC)...
    {
        let mut n = b.connected();
        n.open_game(NEW).unwrap();
        n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
            .unwrap();
        assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    }
    // ...and PC B (another profiles folder) stays with what it had before.
    fs::write(b.csv(), &old).unwrap();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    let r = n.save(false).unwrap();
    assert!(matches!(r, SaveOutcome::NeedsConfirmation { .. }), "{r:?}");
    assert!(b.in_flash("new.csv").contains(B));
}

/// What must NOT ask: saving the usual profile, twice in a row, with the controller as it was left.
#[test]
fn c2_saving_the_usual_does_not_ask() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    // And after closing and opening, with the controller and the PC identical.
    drop(n);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_sip", "Y", None).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
}

/// What must NOT ask (2): with the PC copy behind **for this same profile**, the controller's version is the
/// app's own, not a foreign one: the second "Save" with Excel still open still does not ask.
#[test]
#[cfg(windows)]
fn c2_with_this_profiles_pc_copy_pending_saving_again_does_not_ask() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let excel = open_like_excel(&b.csv());
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    let r = n.save(false).unwrap();
    assert!(matches!(r, SaveOutcome::SavedWithoutPcCopy { .. }), "{r:?}");
    assert!(b.in_flash("new.csv").contains("dpad_S,normal,mp_left_sip"));
    drop(excel);
    assert_eq!(n.retry_pc_copy().unwrap(), SaveOutcome::Done);
}

/// `close()` waits a few seconds for the file to be released (OneDrive, antivirus, the indexer), not a single
/// attempt. Excel closes after ~700 ms: the PC copy is up to date before exiting.
#[test]
#[cfg(windows)]
fn c2_closing_retries_the_pc_copy_for_a_few_seconds() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let excel = open_like_excel(&b.csv());
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    let release = thread::spawn(move || {
        thread::sleep(Duration::from_millis(700));
        drop(excel);
    });
    let start = Instant::now();
    n.close().unwrap();
    release.join().unwrap();
    assert!(
        !n.pc_copy_stale(),
        "closing waited and brought the copy up to date (took {:?})",
        start.elapsed()
    );
    assert!(fs::read_to_string(b.csv()).unwrap().contains(B));
    assert!(
        start.elapsed() < Duration::from_secs(5),
        "it does not wait longer once free"
    );
}

/// The other side: if the file is **not** released, `close()` does not wait forever.
#[test]
#[cfg(windows)]
fn c2_closing_does_not_wait_forever_if_the_file_stays_busy() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let _excel = open_like_excel(&b.csv());
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    let start = Instant::now();
    n.close().unwrap();
    assert!(n.pc_copy_stale(), "still pending");
    assert!(
        start.elapsed() < Duration::from_secs(8),
        "took {:?}",
        start.elapsed()
    );
    // The log says it could not be done.
    assert!(
        log(&mut n).iter().any(|l| l.contains("still out of date")),
        "the log tells it"
    );
}

// ----------------------------------------------------------------------------------------------------------- the CSV is edited in Excel

/// No edits, only "Try on the controller", and the CSV edited in Excel in the meantime. The app reloads it (and tries it again on
/// the controller) instead of leaving it to be overwritten on saving.
#[test]
fn c14_trying_without_edits_and_editing_outside_reloads_the_outside_change() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.try_on_controller().unwrap();
    assert!(n.has_changes(), "the controller is trying something");
    edit_outside(&b.csv());
    let from_outside = fs::read_to_string(b.csv()).unwrap();
    assert!(
        n.reload_if_changed().is_some(),
        "with no changes made here the outside change is reloaded"
    );
    assert_eq!(output_of(&n, "mp_left_sip").as_deref(), Some("Y"));
    // The controller tries again what is shown.
    assert_eq!(n.view().unwrap().on_controller, OnController::Trying);
    // Saving no longer overwrites anything from Excel.
    n.save(true).unwrap();
    assert!(
        fs::read_to_string(b.csv())
            .unwrap()
            .contains("Y,normal,mp_left_sip")
    );
    assert!(from_outside.contains("Y,normal,mp_left_sip"));
}

/// No edits and nothing tried on the controller, it already reloaded: no change.
#[test]
fn c14_with_nothing_to_protect_it_reloads_as_usual() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    edit_outside(&b.csv());
    assert!(n.reload_if_changed().is_some());
    assert_eq!(output_of(&n, "mp_left_sip").as_deref(), Some("Y"));
    assert!(!n.has_changes());
}

/// With own edits and the file changed outside, "Save" **asks** before writing over it, and
/// writes nothing until confirmed.
#[test]
fn c14_with_edits_and_an_external_change_saving_asks_before_overwriting() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    edit_outside(&b.csv());
    let from_outside = fs::read_to_string(b.csv()).unwrap();
    assert!(n.reload_if_changed().is_none());

    let r = n.save(false).unwrap();
    assert!(
        matches!(&r, SaveOutcome::NeedsConfirmation { replaces, .. } if replaces == "new.csv"),
        "{r:?}"
    );
    assert_eq!(
        fs::read_to_string(b.csv()).unwrap(),
        from_outside,
        "nothing was written to the PC"
    );
    assert!(
        !b.in_flash("new.csv").contains(B),
        "nor to the controller: the question comes before the commit"
    );

    // Confirmed: what is in the app is saved and what was outside ends up in backups/.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    let now = fs::read_to_string(b.csv()).unwrap();
    assert!(now.contains(B) && !now.contains("Y,normal,mp_left_sip"));
    assert!(
        b.backups().contains(&from_outside),
        "the Excel version, in backups/"
    );
}
