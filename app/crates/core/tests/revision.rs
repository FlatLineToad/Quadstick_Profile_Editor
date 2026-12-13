//! The edits that name a row or a mode by its number carry the revision of the view they were computed from, and the core
//! refuses them if those numbers changed since (`GridReason::Stale`): a queued edit, or a double activation of the mouth
//! pointer, never lands on a row or a mode the user did not point at.
//!
//! No controller and temporary folders (`tempfile`): never the real profiles folder.

use std::fs;

use app_core::{Connector, Core, CoreError, Paths};
use link::Transport;
use profiles::{GridOp, GridReason, PrefScope, ProfileError, ProfileView};

struct NoController;

impl Connector for NoController {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        None
    }
}

/// Three USB modes, `M1` to `M3`, each with the rows `A` (`mp_center_puff`) and `B` (`mp_center_sip`).
const THREE: &str = "QuadStick Configuration,Version 1.5,,Three\n\
Profile Name,,M1\n\
three.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
B,normal,mp_center_sip\n\
\n\
Profile Name,,M2\n\
\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
B,normal,mp_center_sip\n\
\n\
Profile Name,,M3\n\
\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
B,normal,mp_center_sip\n";

const PUFF: &str = "mp_center_puff";
const SIP: &str = "mp_center_sip";

/// A core with [`THREE`] open, and the folder it lives in.
fn opened() -> (tempfile::TempDir, Core) {
    let tmp = tempfile::tempdir().unwrap();
    let paths = Paths::new(
        tmp.path().join("Profiles"),
        tmp.path().join("backups"),
        None,
    );
    fs::create_dir_all(&paths.profiles).unwrap();
    fs::write(paths.profiles.join("three.csv"), THREE).unwrap();
    let mut n = Core::new(paths, Box::new(NoController));
    n.open_standalone_profile("three.csv").unwrap();
    (tmp, n)
}

fn view(n: &Core) -> ProfileView {
    n.view().unwrap()
}

/// The CSV rows of mode `mode` that carry `input`, as the view numbers them.
fn rows(v: &ProfileView, mode: u32, input: &str) -> Vec<u32> {
    v.modes[mode as usize - 1]
        .rows
        .iter()
        .filter(|r| r.inputs.first().map(String::as_str) == Some(input))
        .filter_map(|r| r.row)
        .collect()
}

fn output(v: &ProfileView, mode: u32, row: u32) -> Option<String> {
    v.modes[mode as usize - 1]
        .rows
        .iter()
        .find(|r| r.row == Some(row))
        .and_then(|r| r.output.clone())
}

fn is_stale<T: std::fmt::Debug>(result: Result<T, CoreError>) -> bool {
    match result {
        Err(CoreError::Profile(ProfileError::Grid(GridReason::Stale))) => true,
        Err(_) => false,
        Ok(v) => panic!("expected a refusal, got {v:?}"),
    }
}

#[test]
fn quick_edits_from_the_same_view_that_move_nothing_are_all_applied() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    let a2 = rows(&v, 2, PUFF)[0];
    n.assign(v.revision, 1, PUFF, "X", None).unwrap();
    n.assign(v.revision, 1, SIP, "Y", None).unwrap();
    n.set_note_at(v.revision, 2, a2, PUFF, Some("note"))
        .unwrap();
    n.rename_mode(v.revision, 3, "Menus").unwrap();
    let now = view(&n);
    assert!(now.revision > v.revision);
    assert_eq!(
        output(&now, 1, rows(&now, 1, PUFF)[0]).as_deref(),
        Some("X")
    );
    assert_eq!(output(&now, 1, rows(&now, 1, SIP)[0]).as_deref(), Some("Y"));
    assert_eq!(now.modes[2].name.as_deref(), Some("Menus"));
}

#[test]
fn a_row_removed_twice_from_the_same_view_removes_one_row() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    n.add_output(v.revision, 1, PUFF, "X", None).unwrap();
    // Two rows of the same gesture: the second one takes the first one's number when it goes.
    let v = view(&n);
    let first = rows(&v, 1, PUFF)[0];
    assert_eq!(rows(&v, 1, PUFF).len(), 2);
    n.remove_row(v.revision, 1, first, PUFF).unwrap();
    assert!(is_stale(n.remove_row(v.revision, 1, first, PUFF)));
    let now = view(&n);
    assert_eq!(rows(&now, 1, PUFF).len(), 1);
    // From the new view it goes.
    n.remove_row(now.revision, 1, first, PUFF).unwrap();
    assert!(rows(&view(&n), 1, PUFF).is_empty());
}

#[test]
fn a_row_edit_after_rows_moved_is_refused_and_changes_nothing() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    let a3 = rows(&v, 3, PUFF)[0];
    n.remove_row(v.revision, 1, rows(&v, 1, SIP)[0], SIP)
        .unwrap();
    let before = view(&n);
    assert!(is_stale(
        n.set_function_at(v.revision, 3, a3, PUFF, "toggle")
    ));
    assert!(is_stale(n.edit_sheet(
        v.revision,
        &GridOp::SetCell {
            row: a3,
            col: 0,
            value: "Y".into(),
        }
    )));
    assert_eq!(view(&n), before);
    // A mode edit from that view is still good: no mode moved.
    n.assign(v.revision, 3, PUFF, "Y", None).unwrap();
}

#[test]
fn a_mode_removed_twice_from_the_same_view_removes_one_mode() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    n.remove_mode(v.revision, 1).unwrap();
    assert!(is_stale(n.remove_mode(v.revision, 1)));
    assert!(is_stale(n.assign(v.revision, 2, PUFF, "X", None)));
    assert!(is_stale(n.rename_mode(v.revision, 2, "Other")));
    let now = view(&n);
    assert_eq!(now.modes.len(), 2);
    assert_eq!(now.modes[0].name.as_deref(), Some("M2"));
    n.rename_mode(now.revision, 1, "Other").unwrap();
}

#[test]
fn a_mode_added_at_the_end_keeps_the_mode_numbers() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    n.add_mode("New").unwrap();
    n.duplicate_mode(v.revision, 2, "Copy").unwrap();
    n.assign(v.revision, 3, PUFF, "X", None).unwrap();
    // The sensitivity of the game adds a Preferences sheet at the end: no mode moves.
    n.set_pref("mouse_speed", 200, PrefScope::Game).unwrap();
    n.assign(v.revision, 2, PUFF, "X", None).unwrap();
    // The rows did grow: a row edit from that view is refused.
    assert!(is_stale(n.set_note_at(
        v.revision,
        1,
        rows(&v, 1, PUFF)[0],
        PUFF,
        Some("x")
    )));
}

#[test]
fn moving_rows_in_the_sheet_refuses_row_and_mode_edits_from_before() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    let (a1, b1) = (rows(&v, 1, PUFF)[0], rows(&v, 1, SIP)[0]);
    n.edit_sheet(
        v.revision,
        &GridOp::MoveRows {
            rows: vec![b1],
            before: a1,
        },
    )
    .unwrap();
    assert!(is_stale(n.set_note_at(v.revision, 1, a1, PUFF, Some("x"))));
    assert!(is_stale(n.assign(v.revision, 1, PUFF, "X", None)));
}

#[test]
fn undo_refuses_edits_from_before_it() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    n.assign(v.revision, 1, PUFF, "X", None).unwrap();
    let edited = view(&n);
    let undone = n.undo().unwrap().unwrap();
    assert!(undone.revision > edited.revision);
    assert!(is_stale(n.assign(edited.revision, 1, PUFF, "Y", None)));
    n.assign(undone.revision, 1, PUFF, "Y", None).unwrap();
}

#[test]
fn a_change_on_disk_reloaded_refuses_edits_from_before_it() {
    let (tmp, mut n) = opened();
    let v = view(&n);
    let one_mode = THREE.split("\n\nProfile Name,,M2").next().unwrap();
    fs::write(tmp.path().join("Profiles").join("three.csv"), one_mode).unwrap();
    let reloaded = n.reload_if_changed().expect("the file changed on disk");
    assert_eq!(reloaded.modes.len(), 1);
    assert!(reloaded.revision > v.revision);
    assert!(is_stale(n.assign(v.revision, 1, PUFF, "X", None)));
    n.assign(reloaded.revision, 1, PUFF, "X", None).unwrap();
}

#[test]
fn a_revision_the_core_never_gave_is_refused() {
    let (_tmp, mut n) = opened();
    let v = view(&n);
    assert!(is_stale(n.assign(v.revision + 1, 1, PUFF, "X", None)));
    assert_eq!(view(&n), v);
}

#[test]
fn views_never_go_back_whatever_profile_they_show() {
    let (tmp, mut n) = opened();
    let first = view(&n).revision;
    n.close().unwrap();
    assert!(matches!(
        n.assign(first, 1, PUFF, "X", None),
        Err(CoreError::NoOpenProfile)
    ));
    // The same file as it was: every number still names the same row, so the revision does not move.
    let same = n.open_standalone_profile("three.csv").unwrap();
    assert_eq!(same.revision, first);
    n.close().unwrap();
    // Another profile, then this one again: later revisions, and the edits from before are refused.
    let other = THREE
        .replace("Three", "Other")
        .replace("three.csv", "other.csv");
    fs::write(tmp.path().join("Profiles").join("other.csv"), other).unwrap();
    let second = n.open_standalone_profile("other.csv").unwrap();
    assert!(second.revision > first);
    assert!(is_stale(n.assign(first, 1, PUFF, "X", None)));
    n.close().unwrap();
    let again = n.open_standalone_profile("three.csv").unwrap();
    assert!(again.revision > second.revision);
    assert!(is_stale(n.assign(second.revision, 1, PUFF, "X", None)));
    // Asking twice gives the same revision: nothing changed in between.
    assert_eq!(view(&n).revision, again.revision);
    assert_eq!(n.revision(), again.revision);
}
