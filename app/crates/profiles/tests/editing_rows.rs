//! Several rows per gesture: the view shows every row of a mode that carries a gesture alone, each with its CSV row
//! number, and the row commands address one of those rows by that number.

mod common;

use common::ALL_FITTED;
use profiles::{Editing, GridReason, ProfileError, ProfileView, RowView};
use protocol::Capabilities;
use sheetfile::ProfileFile;

/// One gesture on three rows (4, 5 and 6) and the lip on row 7.
const TWICE: &str = "Profile Name,,Two\nt.csv\nXBox Outputs,Function,usb\n\
RT,normal,mp_left_center_puff\nLB,normal,mp_left_center_puff\nincrement_mode,normal,mp_left_center_puff\nA,normal,lip\n";

const GESTURE: &str = "mp_left_center_puff";

fn view(e: &Editing) -> ProfileView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
}

/// The rows the view of mode 1 shows for `input`, in their order.
fn gesture_rows<'a>(v: &'a ProfileView, input: &str) -> Vec<&'a RowView> {
    v.modes[0]
        .rows
        .iter()
        .filter(|r| r.inputs == [input])
        .collect()
}

/// The outputs of the rows of mode 1 that carry `input` alone, in file order.
fn outputs_in_file(csv: &str, input: &str) -> Vec<String> {
    ProfileFile::load(csv).document.sheets[0]
        .bindings
        .iter()
        .filter(|b| b.inputs == [input])
        .map(|b| b.output.clone())
        .collect()
}

/// The lines of a CSV as the app writes it (CRLF).
fn lines(csv: &str) -> Vec<String> {
    csv.split("\r\n").map(str::to_owned).collect()
}

#[test]
fn three_rows_of_one_gesture_are_all_editable() {
    let v = view(&Editing::new(TWICE, None).unwrap());
    let rows = gesture_rows(&v, GESTURE);
    assert_eq!(
        rows.iter().map(|r| r.row).collect::<Vec<_>>(),
        [Some(4), Some(5), Some(6)]
    );
    assert_eq!(
        rows.iter().map(|r| r.output.as_deref()).collect::<Vec<_>>(),
        [Some("RT"), Some("LB"), Some("increment_mode")]
    );
    assert!(rows.iter().all(|r| r.editable), "{rows:?}");
    // No row of the mode is kept apart as a repeated input: the only rows left non-editable are sequences and settings.
    assert!(v.modes[0].rows.iter().all(|r| r.editable), "{v:?}");
    // The lip keeps its own row.
    assert_eq!(
        gesture_rows(&v, "lip")
            .iter()
            .map(|r| (r.row, r.output.as_deref()))
            .collect::<Vec<_>>(),
        [(Some(7), Some("A"))]
    );
}

#[test]
fn a_gesture_without_rows_shows_once_with_no_row() {
    let v = view(&Editing::new(TWICE, None).unwrap());
    let rows = gesture_rows(&v, "mp_left_sip");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].row, None);
    assert_eq!(rows[0].output, None);
    assert!(rows[0].editable);
}

#[test]
fn a_row_without_an_output_is_not_a_row_of_the_gesture() {
    // It runs nothing: the gesture shows as one without rows, and `assign` fills that row.
    let text =
        "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\n,normal,mp_left_sip\nA,normal,lip\n";
    let mut e = Editing::new(text, None).unwrap();
    let v = view(&e);
    let rows = gesture_rows(&v, "mp_left_sip");
    assert_eq!(
        rows.iter()
            .map(|r| (r.row, r.output.clone()))
            .collect::<Vec<_>>(),
        [(None, None)]
    );
    e.assign(1, "mp_left_sip", "B", None).unwrap();
    let v = view(&e);
    assert_eq!(
        gesture_rows(&v, "mp_left_sip")
            .iter()
            .map(|r| (r.row, r.output.as_deref()))
            .collect::<Vec<_>>(),
        [(Some(4), Some("B"))]
    );
}

#[test]
fn set_output_at_changes_only_that_row() {
    let mut e = Editing::new(TWICE, None).unwrap();
    let before = lines(&e.profile_csv());
    // `RB` is not an output of this controller: its right bumper is `right_bumper`.
    e.set_output_at(1, 5, GESTURE, "right_bumper", None)
        .unwrap();
    let after = lines(&e.profile_csv());
    assert_eq!(after.len(), before.len());
    for i in [3, 5, 6] {
        assert_eq!(after[i], before[i], "row {}", i + 1);
    }
    assert!(
        after[4].starts_with("right_bumper,normal,mp_left_center_puff"),
        "{after:?}"
    );
    assert_eq!(
        outputs_in_file(&e.profile_csv(), GESTURE),
        ["RT", "right_bumper", "increment_mode"]
    );
    assert!(e.profile_dirty());
}

#[test]
fn set_output_at_validates_like_assign() {
    let mut e = Editing::new(TWICE, None).unwrap();
    let before = e.profile_csv();
    assert!(matches!(
        e.set_output_at(1, 5, GESTURE, "RB", None),
        Err(ProfileError::InvalidOutput(o)) if o == "RB"
    ));
    assert!(matches!(
        e.set_output_at(1, 5, "NE", "A", None),
        Err(ProfileError::InvalidInput(i)) if i == "NE"
    ));
    assert!(matches!(
        e.set_output_at(1, 5, GESTURE, "A", Some("A")),
        Err(ProfileError::InvalidAction(
            profiles::ActionReason::InvalidName { .. }
        ))
    ));
    assert!(matches!(
        e.set_output_at(2, 5, GESTURE, "A", None),
        Err(ProfileError::Mode(profiles::ModeReason::NotFound {
            mode: 2
        }))
    ));
    assert_eq!(e.profile_csv(), before);
    // What is already there changes nothing.
    e.set_output_at(1, 7, "lip", "A", None).unwrap();
    assert!(!e.is_dirty());
}

#[test]
fn remove_row_removes_only_that_row() {
    let mut e = Editing::new(TWICE, None).unwrap();
    e.remove_row(1, 4, GESTURE).unwrap();
    assert_eq!(
        outputs_in_file(&e.profile_csv(), GESTURE),
        ["LB", "increment_mode"]
    );
    assert_eq!(outputs_in_file(&e.profile_csv(), "lip"), ["A"]);
}

#[test]
fn add_output_goes_after_the_gestures_last_row() {
    let mut e = Editing::new(TWICE, None).unwrap();
    assert_eq!(e.add_output(1, GESTURE, "X", None).unwrap(), 7);
    let csv = e.profile_csv();
    assert_eq!(
        outputs_in_file(&csv, GESTURE),
        ["RT", "LB", "increment_mode", "X"]
    );
    let lip = ProfileFile::load(&csv).document.sheets[0]
        .bindings
        .iter()
        .find(|b| b.inputs == ["lip"])
        .map(|b| b.row);
    assert_eq!(lip, Some(8));
    assert_eq!(
        gesture_rows(&view(&e), GESTURE)
            .iter()
            .map(|r| r.row)
            .collect::<Vec<_>>(),
        [Some(4), Some(5), Some(6), Some(7)]
    );
}

#[test]
fn add_output_to_a_gesture_without_rows_goes_at_the_end_of_the_mode() {
    let mut e = Editing::new(TWICE, None).unwrap();
    assert_eq!(
        e.add_output(1, "mp_left_sip", "B", Some("Dodge")).unwrap(),
        8
    );
    let pf = ProfileFile::load(&e.profile_csv());
    let last = pf.document.sheets[0].bindings.last().unwrap();
    assert_eq!(
        (last.row, last.output.as_str(), last.inputs.as_slice()),
        (8, "B", ["mp_left_sip".to_owned()].as_slice())
    );
    assert_eq!(last.action_name, "Dodge");
    assert_eq!(last.function, "normal");
}

#[test]
fn move_row_keeps_what_the_target_did() {
    let mut e = Editing::new(TWICE, None).unwrap();
    e.move_row(1, 7, "lip", GESTURE).unwrap();
    let csv = e.profile_csv();
    assert_eq!(
        outputs_in_file(&csv, GESTURE),
        ["RT", "LB", "increment_mode", "A"]
    );
    assert!(outputs_in_file(&csv, "lip").is_empty());
    let v = view(&e);
    assert_eq!(
        gesture_rows(&v, "lip")
            .iter()
            .map(|r| r.row)
            .collect::<Vec<_>>(),
        [None]
    );
}

#[test]
fn move_row_to_a_gesture_that_already_sends_that_is_refused() {
    let text = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\n\
A,normal,lip\nB,normal,mp_left_sip\nA,toggle,mp_left_sip\n\n\
Profile Name,,Other\n\nXBox Outputs,Function,usb\nB,normal,lip\n";
    let mut e = Editing::new(text, None).unwrap();
    let before = e.profile_csv();
    let there = |r: Result<(), ProfileError>, n: u32| matches!(r, Err(ProfileError::Grid(GridReason::AlreadyThere { row })) if row == n);
    // Row 6 already sends A on the left sip, whatever its function; and row 4, on the lip.
    assert!(there(e.move_row(1, 4, "lip", "mp_left_sip"), 6));
    assert!(there(e.move_row(1, 6, "mp_left_sip", "lip"), 4));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
    // B is on the lip only in the other mode: in this one it can go there.
    e.move_row(1, 5, "mp_left_sip", "lip").unwrap();
    assert_eq!(outputs_in_file(&e.profile_csv(), "lip"), ["A", "B"]);
    assert_eq!(outputs_in_file(&e.profile_csv(), "mp_left_sip"), ["A"]);
}

#[test]
fn move_row_changes_the_cell_the_input_is_in() {
    // The input in column D with C empty: moving it must not leave a sequence of two inputs.
    let text = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\nA,normal,,lip\n";
    let mut e = Editing::new(text, None).unwrap();
    e.move_row(1, 4, "lip", "mp_left_sip").unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    let b = &pf.document.sheets[0].bindings[0];
    assert_eq!(b.inputs, ["mp_left_sip"]);
    assert_eq!(b.input_cols, [3]);
}

#[test]
fn a_row_command_with_a_stale_input_is_refused() {
    let mut e = Editing::new(TWICE, None).unwrap();
    let before = e.profile_csv();
    let moved = |r: Result<(), ProfileError>| {
        matches!(r, Err(ProfileError::Grid(GridReason::RowMoved { row: 7 })))
    };
    // Row 7 is the lip's.
    assert!(moved(e.set_output_at(1, 7, GESTURE, "B", None)));
    assert!(moved(e.set_function_at(1, 7, GESTURE, "toggle")));
    assert!(moved(e.set_note_at(1, 7, GESTURE, Some("x"))));
    assert!(moved(e.remove_row(1, 7, GESTURE)));
    assert!(moved(e.move_row(1, 7, GESTURE, "mp_left_sip")));
    // The mode's header row carries no gesture either.
    assert!(matches!(
        e.set_output_at(1, 3, GESTURE, "B", None),
        Err(ProfileError::Grid(GridReason::RowMoved { row: 3 }))
    ));
    let missing = |r: Result<(), ProfileError>| {
        matches!(
            r,
            Err(ProfileError::Grid(GridReason::NoSuchRow { row: 99 }))
        )
    };
    assert!(missing(e.set_output_at(1, 99, GESTURE, "B", None)));
    assert!(missing(e.set_function_at(1, 99, GESTURE, "toggle")));
    assert!(missing(e.set_note_at(1, 99, GESTURE, Some("x"))));
    assert!(missing(e.remove_row(1, 99, GESTURE)));
    assert!(missing(e.move_row(1, 99, GESTURE, "mp_left_sip")));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
}

#[test]
fn a_row_of_another_mode_is_refused() {
    let text = "Profile Name,,M1\nf.csv\nXBox Outputs,Function,usb\nA,normal,lip\n\n\
Profile Name,,M2\n\nXBox Outputs,Function,usb\nB,normal,lip\n";
    let mut e = Editing::new(text, None).unwrap();
    let before = e.profile_csv();
    // Row 4 is mode 1's lip, not mode 2's (row 9).
    assert!(matches!(
        e.set_output_at(2, 4, "lip", "X", None),
        Err(ProfileError::Grid(GridReason::RowMoved { row: 4 }))
    ));
    assert_eq!(e.profile_csv(), before);
    e.set_output_at(2, 9, "lip", "X", None).unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    assert_eq!(pf.document.sheets[0].bindings[0].output, "A");
    assert_eq!(pf.document.sheets[1].bindings[0].output, "X");
}

#[test]
fn row_commands_keep_the_unedited_columns() {
    let text = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb,,,,,,,,,Action\n\
A,normal,lip,,,,,,,,a note,Jump\nB,normal,lip\n";
    let mut e = Editing::new(text, None).unwrap();
    e.set_function_at(1, 4, "lip", "pulse 100 3").unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    assert_eq!(pf.grid[3][1], "pulse 100 3");
    assert_eq!(pf.get_cell(4, 10), "a note");
    assert_eq!(pf.get_cell(4, 11), "Jump");
    assert_eq!(pf.get_cell(4, 0), "A");

    e.set_note_at(1, 4, "lip", Some("another note")).unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    assert_eq!(pf.get_cell(4, 10), "another note");
    assert_eq!(pf.get_cell(4, 11), "Jump");
    assert_eq!(pf.get_cell(4, 1), "pulse 100 3");
    // The second row of the gesture is untouched.
    assert_eq!(pf.grid[4][..3], ["B", "normal", "lip"]);

    let v = view(&e);
    let rows = gesture_rows(&v, "lip");
    assert_eq!(rows[0].function, "pulse");
    assert_eq!(rows[0].params, "100 3");
    assert_eq!(rows[0].note.as_deref(), Some("another note"));
    assert_eq!(rows[0].action.as_deref(), Some("Jump"));
    assert_eq!((rows[1].row, rows[1].note.as_deref()), (Some(5), None));
}

#[test]
fn the_function_and_the_note_need_a_row_with_an_output() {
    let text = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\n,normal,lip\n";
    let mut e = Editing::new(text, None).unwrap();
    assert!(matches!(
        e.set_function_at(1, 4, "lip", "toggle"),
        Err(ProfileError::InvalidFunction(
            profiles::FunctionReason::NoOutput
        ))
    ));
    assert!(matches!(
        e.set_note_at(1, 4, "lip", Some("x")),
        Err(ProfileError::InvalidNote(profiles::NoteReason::NoRow))
    ));
    assert!(!e.is_dirty());
}
