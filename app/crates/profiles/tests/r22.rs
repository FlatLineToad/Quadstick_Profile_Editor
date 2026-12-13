//! The file's internal name (cell A2) and the `normal` function of what gets assigned.

mod common;

use common::ALL_FITTED;
use games::Game;
use profiles::{Editing, ProfileStore, RowReason, set_internal_name};
use protocol::Capabilities;
use qcm_config::{ProfileFile, Severity, parse_and_validate};

fn game(appid: u32, name: &str) -> Game {
    Game {
        appid,
        name: name.to_owned(),
        folder: std::path::PathBuf::new(),
        cover: None,
    }
}

// ---- A2 ----

#[test]
fn the_created_profile_carries_its_name_in_a2_and_the_validator_does_not_complain() {
    let t = tempfile::tempdir().unwrap();
    let mut a = ProfileStore::open(&t.path().join("Profiles"), &t.path().join("backups")).unwrap();
    let created = [
        a.create_standalone("A profile with spaces and ñ", None)
            .unwrap(),
        a.create_for_game(&game(1, "Ōkami HD")).unwrap(),
        a.create_for_game(&game(2, "The Legend of Zelda: Breath of the Wild"))
            .unwrap(),
    ];
    for p in created {
        let (document, problems) = parse_and_validate(&p.text);
        assert_eq!(document.csv_file_name(), Some(p.file.as_str()));
        let a2 = format!("A{}", document.file_name_cell_row());
        assert!(
            !problems
                .iter()
                .any(|i| i.cell == a2 && i.severity == Severity::Error),
            "{}: {problems:?}",
            p.file
        );
        assert!(
            problems.iter().all(|i| i.severity != Severity::Error),
            "{}: {problems:?}",
            p.file
        );
        // And the file on disk is the same text.
        assert_eq!(a.load(&p.file).unwrap().text, p.text);
    }
}

const IMPORTED: &str = "QuadStick Configuration,Version 1.5,,Imported\n\
Profile Name,,Mode one,,,,,,,,Notes\n\
My test profile with a naïve and very long name that does not fit.csv\n\
XBox Outputs,Function,usb,,,,,,,,,Action\n\
A,normal,mp_left_sip,,,,,,,,\"note, with a comma\",Jump\n\
\n\
Profile Name,,Mode two\n\
another name that is not read.csv\n\
XBox Outputs,Function,usb\n\
B,normal,lip\n";

#[test]
fn set_internal_name_fixes_the_a2_of_an_imported_profile() {
    let (_, before) = parse_and_validate(IMPORTED);
    let a2 = "A3";
    assert!(
        before
            .iter()
            .any(|i| i.cell == a2 && i.severity == Severity::Error),
        "the starting A2 has to give an error: {before:?}"
    );

    let fixed = set_internal_name(IMPORTED, "My_profile.csv");
    let (document, after) = parse_and_validate(&fixed);
    assert_eq!(document.csv_file_name(), Some("My_profile.csv"));
    assert!(
        after.iter().all(|i| i.severity != Severity::Error),
        "{after:?}"
    );

    // Only that cell changes: the rest of the grid is as before.
    let mut expected = ProfileFile::load(IMPORTED).grid;
    expected[2][0] = "My_profile.csv".to_owned();
    assert_eq!(ProfileFile::load(&fixed).grid, expected);
}

#[test]
fn set_internal_name_without_sheets_returns_the_text_unchanged() {
    for text in ["", "hello", "a,b,c\n1,2,3\n"] {
        assert_eq!(set_internal_name(text, "x.csv"), text);
    }
}

#[test]
fn set_internal_name_respects_the_version_header() {
    // With the version line, A2 is the third row; without it, the second.
    let stem = "Profile Name,,M\nold.csv\nXBox Outputs,Function,usb\nA,normal,lip\n";
    assert_eq!(
        ProfileFile::load(&set_internal_name(stem, "new.csv")).grid[1][0],
        "new.csv"
    );
    let with = set_internal_name(IMPORTED, "new.csv");
    let grid = ProfileFile::load(&with).grid;
    assert_eq!(grid[0][0], "QuadStick Configuration");
    assert_eq!(grid[2][0], "new.csv");
}

// ---- `normal` function ----

/// Mode 1 with a `macro` row (with a note, an action name and an M column), a `macro` with
/// parameters and one with an empty function (which the controller reads as `normal`). The controller runs neither
/// `macro` row.
const WITH_FUNCTIONS: &str = "QuadStick Configuration,Version 1.5,,T\n\
Profile Name,,M\n\
t.csv\n\
XBox Outputs,Function,usb,,,,,,,,Notes,Action\n\
B,macro,mp_left_sip,,,,,,,,\"note, x\",Jump,extra\n\
X,macro 100 2,mp_left_puff\n\
Y,,mp_center_sip\n";

fn raw_row(e: &Editing, input: &str) -> Vec<String> {
    let pf = ProfileFile::load(&e.profile_csv());
    let b = pf.document.sheets[0]
        .bindings
        .iter()
        .find(|b| b.inputs == [input])
        .unwrap();
    pf.grid[b.row - 1].clone()
}

#[test]
fn assign_sets_the_normal_function_and_does_not_touch_the_rest_of_the_row() {
    let mut e = Editing::new(WITH_FUNCTIONS, None).unwrap();
    // Before: a `macro` row that the controller does not execute.
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    let f = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_sip"])
        .unwrap();
    assert!(!f.supported);
    assert_eq!(f.reason.clone(), Some(RowReason::UnsupportedFunction));

    e.assign(1, "mp_left_sip", "A", Some("Jump")).unwrap();
    assert!(e.is_dirty());
    let row = raw_row(&e, "mp_left_sip");
    let expected: Vec<String> = [
        "A",
        "normal",
        "mp_left_sip",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "note, x",
        "Jump",
        "extra",
    ]
    .map(str::to_owned)
    .to_vec();
    assert_eq!(row, expected);

    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    let f = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_sip"])
        .unwrap();
    assert!(f.supported);
    assert_eq!(f.reason, None);
    assert_eq!(f.output.as_deref(), Some("A"));
    assert_eq!(f.action.as_deref(), Some("Jump"));

    // The other rows have not been touched.
    assert_eq!(raw_row(&e, "mp_left_puff")[1], "macro 100 2");
}

#[test]
fn assigning_the_same_output_to_a_row_with_another_function_fixes_it_too() {
    // It is not a "do nothing": the function changes even though the output and the name are the same.
    let mut e = Editing::new(WITH_FUNCTIONS, None).unwrap();
    e.assign(1, "mp_left_puff", "X", None).unwrap();
    assert!(e.is_dirty());
    assert_eq!(raw_row(&e, "mp_left_puff"), ["X", "normal", "mp_left_puff"]);
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    assert!(
        v.modes[0]
            .rows
            .iter()
            .find(|f| f.inputs == ["mp_left_puff"])
            .unwrap()
            .supported
    );
}

#[test]
fn an_empty_function_is_already_normal_and_is_left_alone() {
    let mut e = Editing::new(WITH_FUNCTIONS, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    assert!(!e.is_dirty());
    assert_eq!(raw_row(&e, "mp_center_sip"), ["Y", "", "mp_center_sip"]);
    // But if the output changes, the row keeps the empty function: there is no need to write it.
    e.assign(1, "mp_center_sip", "A", None).unwrap();
    assert_eq!(raw_row(&e, "mp_center_sip")[0], "A");
}

#[test]
fn the_new_row_already_carries_the_normal_function() {
    let mut e = Editing::new(WITH_FUNCTIONS, None).unwrap();
    e.assign(1, "lip", "left_trigger", None).unwrap();
    assert_eq!(raw_row(&e, "lip")[1], "normal");
}

/// Mode 1 with functions the controller **does** run: `toggle` and `pulse` with parameters.
const WITH_FUNCTIONS_THAT_RUN: &str = "QuadStick Configuration,Version 1.5,,T\n\
Profile Name,,M\n\
t.csv\n\
XBox Outputs,Function,usb\n\
A,toggle,mp_center_puff\n\
B,pulse 300 2,mp_center_sip\n";

#[test]
fn assigning_another_output_keeps_a_function_the_controller_runs() {
    let mut e = Editing::new(WITH_FUNCTIONS_THAT_RUN, None).unwrap();
    e.assign(1, "mp_center_puff", "X", None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    // Setting the output also writes the (empty) action name column: only A to C matter here.
    assert_eq!(
        raw_row(&e, "mp_center_puff")[..3],
        ["X", "toggle", "mp_center_puff"]
    );
    assert_eq!(
        raw_row(&e, "mp_center_sip")[..3],
        ["Y", "pulse 300 2", "mp_center_sip"]
    );
}

#[test]
fn reassigning_the_same_output_to_a_running_function_does_not_dirty() {
    let mut e = Editing::new(WITH_FUNCTIONS_THAT_RUN, None).unwrap();
    e.assign(1, "mp_center_puff", "A", None).unwrap();
    e.assign(1, "mp_center_sip", "B", None).unwrap();
    assert!(!e.is_dirty());
    assert_eq!(
        raw_row(&e, "mp_center_puff"),
        ["A", "toggle", "mp_center_puff"]
    );
    assert_eq!(
        raw_row(&e, "mp_center_sip"),
        ["B", "pulse 300 2", "mp_center_sip"]
    );
}
