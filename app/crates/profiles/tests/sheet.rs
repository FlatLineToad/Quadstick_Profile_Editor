//! The sheet view of the open profile: every row of the CSV in one sheet, cell by cell, and the edits that address the
//! grid by row and column. An edit is done whole or not at all, and one that would leave a profile the app could not
//! open again, or that touches the file-name cell, changes nothing.

mod common;

use common::{ALL_FITTED, PROFILE};
use profiles::{
    Editing, FindingCode, GridOp, GridReason, PrefScope, ProfileError, ProfileView, SheetKind,
    sheet,
};
use protocol::Capabilities;
use sheetfile::ProfileFile;

/// One gesture on three rows (4, 5 and 6) and the lip on row 7 (the same as in `editing_rows.rs`).
const TWICE: &str = "Profile Name,,Two\nt.csv\nXBox Outputs,Function,usb\n\
RT,normal,mp_left_center_puff\nLB,normal,mp_left_center_puff\nincrement_mode,normal,mp_left_center_puff\nA,normal,lip\n";

/// A mode and an `Infrared` sheet after it.
const WITH_INFRARED: &str = "Profile Name,,Mode one\nir.csv\nXBox Outputs,Function,usb\nA,normal,lip\n\n\
Infrared\n\nCode,Name\n0x20DF10EF,power\n";

fn view(e: &Editing) -> ProfileView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
}

/// The lines of a CSV as the app writes it (CRLF).
fn lines(csv: &str) -> Vec<String> {
    csv.split("\r\n").map(str::to_owned).collect()
}

fn cells(rows: &[&[&str]]) -> Vec<Vec<String>> {
    rows.iter()
        .map(|r| r.iter().map(|c| (*c).to_owned()).collect())
        .collect()
}

#[test]
fn every_csv_row_is_in_one_sheet() {
    let e = Editing::new(PROFILE, None).unwrap();
    let v = view(&e);
    let rows: Vec<u32> = v
        .sheets
        .iter()
        .flat_map(|s| s.rows.iter().map(|r| r.row))
        .collect();
    let n = ProfileFile::load(PROFILE).grid.len();
    assert_eq!(rows, (1..=u32::try_from(n).unwrap()).collect::<Vec<_>>());
    // Every row carries the twelve cells A..L.
    assert!(
        v.sheets
            .iter()
            .flat_map(|s| &s.rows)
            .all(|r| r.cells.len() == 12)
    );
    // The file name is on row 3 (after the version header and the mode's keyword), and only that row is marked.
    let marked: Vec<u32> = v
        .sheets
        .iter()
        .flat_map(|s| &s.rows)
        .filter(|r| r.file_name_row)
        .map(|r| r.row)
        .collect();
    assert_eq!(marked, [3]);
    // The version header goes with the first sheet; each mode says which one it is.
    assert_eq!(v.sheets.len(), 2);
    assert_eq!(v.sheets[0].rows[0].cells[0], "QuadStick Configuration");
    assert_eq!(
        v.sheets
            .iter()
            .map(|s| (s.index, s.kind, s.name.as_str(), s.mode))
            .collect::<Vec<_>>(),
        [
            (0, SheetKind::Mode, "Mode one", Some(1)),
            (1, SheetKind::Mode, "Mode two", Some(2)),
        ]
    );
    // Every cell is shown as written (the note with a comma, the action name), and empty where the row has none.
    let grid = ProfileFile::load(PROFILE).grid;
    for r in v.sheets.iter().flat_map(|s| &s.rows) {
        let mut written = grid[usize::try_from(r.row).unwrap() - 1].clone();
        written.resize(12, String::new());
        assert_eq!(r.cells, written, "row {}", r.row);
    }
    let row5 = &v.sheets[0].rows[4];
    assert_eq!(row5.row, 5);
    assert!(row5.cells[10].contains(", "));
    assert_eq!(row5.cells[11], "Jump");
}

#[test]
fn set_cell_changes_the_visual_view_too() {
    let mut e = Editing::new(TWICE, None).unwrap();
    e.edit_sheet(&GridOp::SetCell {
        row: 4,
        col: 0,
        value: "Y".to_owned(),
    })
    .unwrap();
    let v = view(&e);
    let first = v.modes[0]
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_left_center_puff"])
        .unwrap();
    assert_eq!(first.row, Some(4));
    assert_eq!(first.output.as_deref(), Some("Y"));
    assert_eq!(v.sheets[0].rows[3].cells[0], "Y");
    assert!(v.profile_dirty);
    // Only that cell changed.
    let (before, after) = (
        lines(&Editing::new(TWICE, None).unwrap().profile_csv()),
        lines(&e.profile_csv()),
    );
    let changed: Vec<usize> = (0..before.len())
        .filter(|&i| before[i] != after[i])
        .collect();
    assert_eq!(changed, [3]);
    assert_eq!(after[3], "Y,normal,mp_left_center_puff");
}

#[test]
fn writing_what_a_cell_already_has_changes_nothing() {
    let mut e = Editing::new(TWICE, None).unwrap();
    let before = e.profile_csv();
    // The same value, and an empty value in a cell the row does not have: no trailing commas appear.
    for (col, value) in [(0, "RT"), (5, ""), (11, "")] {
        e.edit_sheet(&GridOp::SetCell {
            row: 4,
            col,
            value: value.to_owned(),
        })
        .unwrap();
    }
    assert_eq!(e.profile_csv(), before);
    assert!(!e.profile_dirty());
}

#[test]
fn a_paste_adds_the_rows_it_needs() {
    let mut e = Editing::new(TWICE, None).unwrap();
    let mode_rows = |e: &Editing| view(e).sheets[0].rows.len();
    assert_eq!(mode_rows(&e), 7);
    // Three rows by two columns from the mode's last row (7): it runs two rows past it.
    e.edit_sheet(&GridOp::Paste {
        row: 7,
        col: 0,
        cells: cells(&[&["B", "toggle"], &["X", "normal"], &["Y", "pulse 100"]]),
    })
    .unwrap();
    let v = view(&e);
    assert_eq!(v.sheets.len(), 1);
    assert_eq!(mode_rows(&e), 9);
    let csv = lines(&e.profile_csv());
    // Row 7 keeps its input; the new ones have nothing outside the two pasted columns.
    assert_eq!(
        csv[6..9],
        ["B,toggle,lip", "X,normal", "Y,pulse 100"].map(str::to_owned)
    );
    for row in &v.sheets[0].rows[7..9] {
        assert!(row.cells[2..].iter().all(String::is_empty), "{row:?}");
    }
}

#[test]
fn a_paste_past_a_mode_that_is_not_the_last_stays_in_that_mode() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    // Mode 1 ends on row 8, the blank line before mode 2 (row 9).
    let before = view(&e);
    assert_eq!(before.sheets[0].rows.last().unwrap().row, 8);
    e.edit_sheet(&GridOp::Paste {
        row: 8,
        col: 0,
        cells: cells(&[
            &["X", "normal", "mp_left_puff"],
            &["Y", "normal", "mp_right_puff"],
        ]),
    })
    .unwrap();
    let v = view(&e);
    assert_eq!(v.sheets[0].rows.last().unwrap().row, 9);
    assert_eq!(v.sheets[1].rows[0].row, 10);
    assert_eq!(v.sheets[1].name, "Mode two");
    assert_eq!(v.modes.len(), 2);
    let pf = ProfileFile::load(&e.profile_csv());
    let outputs: Vec<&str> = pf.document.sheets[0]
        .bindings
        .iter()
        .map(|b| b.output.as_str())
        .collect();
    assert_eq!(outputs, ["A", "B", "left_trigger", "X", "Y"]);
    assert_eq!(pf.document.sheets[1].bindings[0].output, "Y");
}

#[test]
fn a_paste_over_the_file_name_cell_changes_nothing() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    // Rows 2 to 4 from column A: row 3, column A is the file name.
    let r = e.edit_sheet(&GridOp::Paste {
        row: 2,
        col: 0,
        cells: cells(&[&["a", "b"], &["c", "d"], &["e", "f"]]),
    });
    assert!(
        matches!(
            r,
            Err(ProfileError::Grid(GridReason::ProtectedCell {
                row: 3,
                col: 0
            }))
        ),
        "{r:?}"
    );
    assert_eq!(e.profile_csv(), before);
    assert!(!e.profile_dirty());
    // The rest of that row can be changed.
    e.edit_sheet(&GridOp::SetCell {
        row: 3,
        col: 10,
        value: "a note".to_owned(),
    })
    .unwrap();
    assert_eq!(lines(&e.profile_csv())[2], "test.csv,,,,,,,,,,a note");
}

#[test]
fn the_file_name_row_cannot_be_deleted_or_moved() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    let protected = |r: Result<(), ProfileError>| {
        matches!(
            r,
            Err(ProfileError::Grid(GridReason::ProtectedCell {
                row: 3,
                col: 0
            }))
        )
    };
    assert!(protected(e.edit_sheet(&GridOp::SetCell {
        row: 3,
        col: 0,
        value: "other.csv".to_owned(),
    })));
    assert!(protected(
        e.edit_sheet(&GridOp::DeleteRows { rows: vec![5, 3] })
    ));
    assert!(protected(e.edit_sheet(&GridOp::MoveRows {
        rows: vec![3],
        before: 6,
    })));
    // Nor pushed away from its keyword: a row put between them would become the file name.
    assert!(protected(e.edit_sheet(&GridOp::InsertRow { after: 2 })));
    assert!(protected(e.edit_sheet(&GridOp::MoveRows {
        rows: vec![6],
        before: 3,
    })));
    assert_eq!(e.profile_csv(), before);
}

#[test]
fn deleting_the_first_modes_marker_would_change_the_file_name_and_is_refused() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    // Mode 2 would still open, but the file name would then be read from the row after its marker.
    let r = e.edit_sheet(&GridOp::DeleteRows { rows: vec![2] });
    assert!(
        matches!(
            r,
            Err(ProfileError::Grid(GridReason::ProtectedCell {
                row: 3,
                col: 0
            }))
        ),
        "{r:?}"
    );
    assert_eq!(e.profile_csv(), before);
    // Deleting the version header above it is allowed: the file name is the same, one row up.
    e.edit_sheet(&GridOp::DeleteRows { rows: vec![1] }).unwrap();
    let v = view(&e);
    let marked: Vec<u32> = v
        .sheets
        .iter()
        .flat_map(|s| &s.rows)
        .filter(|r| r.file_name_row)
        .map(|r| r.row)
        .collect();
    assert_eq!(marked, [2]);
    assert_eq!(v.sheets[0].rows[1].cells[0], "test.csv");
}

#[test]
fn deleting_the_only_modes_marker_is_refused() {
    let mut e = Editing::new(TWICE, None).unwrap();
    let before = e.profile_csv();
    let r = e.edit_sheet(&GridOp::DeleteRows { rows: vec![1] });
    assert!(
        matches!(r, Err(ProfileError::Grid(GridReason::WouldNotOpen))),
        "{r:?}"
    );
    // Nor by writing over it.
    let r = e.edit_sheet(&GridOp::SetCell {
        row: 1,
        col: 0,
        value: "Mode".to_owned(),
    });
    assert!(
        matches!(r, Err(ProfileError::Grid(GridReason::WouldNotOpen))),
        "{r:?}"
    );
    assert_eq!(e.profile_csv(), before);
    assert!(!e.profile_dirty());
}

#[test]
fn a_broken_channel_is_allowed_and_shown() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    // Mode 2's header row is 11: `XBox Outputs,Function,usb`.
    e.edit_sheet(&GridOp::SetCell {
        row: 11,
        col: 2,
        value: "bluetooth".to_owned(),
    })
    .unwrap();
    let v = view(&e);
    assert!(
        v.findings
            .iter()
            .any(|f| f.mode == Some(2) && matches!(f.code, FindingCode::ModeNotRunning { .. })),
        "{:?}",
        v.findings
    );
    assert_eq!(v.sheets[1].rows[2].cells[2], "bluetooth");
}

#[test]
fn the_infrared_and_preferences_sheets_get_their_own_tab() {
    let v = view(&Editing::new(WITH_INFRARED, None).unwrap());
    assert_eq!(
        v.sheets
            .iter()
            .map(|s| (s.kind, s.name.as_str(), s.mode))
            .collect::<Vec<_>>(),
        [
            (SheetKind::Mode, "Mode one", Some(1)),
            (SheetKind::Other, "Infrared", None),
        ]
    );
    assert_eq!(v.sheets[1].rows[0].row, 6);
    assert_eq!(v.sheets[1].rows.last().unwrap().cells[1], "power");
    // A `Preferences` sheet is a kind of its own, with its name.
    let mut e = Editing::new(TWICE, None).unwrap();
    e.set_pref("mouse_speed", 150, profiles::PrefScope::Game)
        .unwrap();
    let v = view(&e);
    let last = v.sheets.last().unwrap();
    assert_eq!(
        (last.kind, last.name.as_str(), last.mode),
        (SheetKind::Preferences, "Preferences", None)
    );
}

#[test]
fn an_inserted_row_is_empty_and_does_not_end_the_mode() {
    let mut e = Editing::new(TWICE, None).unwrap();
    e.edit_sheet(&GridOp::InsertRow { after: 4 }).unwrap();
    let v = view(&e);
    assert_eq!(v.sheets[0].rows[4].row, 5);
    assert!(v.sheets[0].rows[4].cells.iter().all(String::is_empty));
    // The rows after it are still the mode's: a truly empty line would have ended it.
    let pf = ProfileFile::load(&e.profile_csv());
    let outputs: Vec<&str> = pf.document.sheets[0]
        .bindings
        .iter()
        .map(|b| b.output.as_str())
        .collect();
    assert_eq!(outputs, ["RT", "LB", "increment_mode", "A"]);
    // After the last row it is still the mode's.
    e.edit_sheet(&GridOp::InsertRow { after: 8 }).unwrap();
    assert_eq!(view(&e).sheets[0].rows.len(), 9);
}

#[test]
fn a_row_inserted_after_the_blank_line_that_ends_a_mode_goes_before_it() {
    // Row 8 of `PROFILE` is the blank line that ends mode one. A row inserted after it would be past the end of the
    // mode, and what is typed in it would not be the mode's: it goes before the blank line, as the mode's last row.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.edit_sheet(&GridOp::InsertRow { after: 8 }).unwrap();
    let grid = ProfileFile::load(&e.profile_csv()).grid;
    // The new row is an empty row of two cells (`,`); the blank line that ends the mode has at most one.
    assert_eq!(grid[7], ["", ""], "the new row is row 8");
    assert!(
        grid[8].len() <= 1 && grid[8].iter().all(|c| c.trim().is_empty()),
        "the blank line is now row 9"
    );
    for (col, value) in [(0, "X"), (1, "normal"), (2, "mp_right_sip")] {
        e.edit_sheet(&GridOp::SetCell {
            row: 8,
            col,
            value: value.to_owned(),
        })
        .unwrap();
    }
    let pf = ProfileFile::load(&e.profile_csv());
    let mode_one: Vec<(usize, &str)> = pf.document.sheets[0]
        .bindings
        .iter()
        .map(|b| (b.row, b.output.as_str()))
        .collect();
    assert_eq!(
        mode_one,
        [(5, "A"), (6, "B"), (7, "left_trigger"), (8, "X")]
    );
    assert!(
        !pf.issues
            .iter()
            .any(|i| i.code == sheetfile::IssueCode::RowAfterModeEnd),
        "{:?}",
        pf.issues
    );
    let v = view(&e);
    assert!(
        v.modes[0]
            .rows
            .iter()
            .any(|r| r.row == Some(8) && r.output.as_deref() == Some("X"))
    );
    // Inserting after a row that is not blank is as before: right after it.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.edit_sheet(&GridOp::InsertRow { after: 7 }).unwrap();
    let grid = ProfileFile::load(&e.profile_csv()).grid;
    assert_eq!(grid[6][0], "left_trigger");
    assert_eq!(grid[7], ["", ""]);
    assert!(grid[8].len() <= 1 && grid[8].iter().all(|c| c.trim().is_empty()));
}

#[test]
fn a_row_typed_in_the_preferences_sheet_the_app_made_is_not_removed_with_it() {
    // The app creates the `Preferences` sheet with the first preference set for the game, and removes it when the last
    // one is reset. A row with only a note typed into it in the sheet view is the user's: the sheet stays, with the
    // note, whether the profile was saved after typing it or not.
    for saved in [false, true] {
        let mut e = Editing::new(PROFILE, None).unwrap();
        e.set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
            .unwrap();
        let grid = ProfileFile::load(&e.profile_csv()).grid;
        let pref_row = grid
            .iter()
            .position(|r| r.first().is_some_and(|c| c == "sip_puff_threshold_soft"))
            .unwrap()
            + 1;
        let pref_row = u32::try_from(pref_row).unwrap();
        e.edit_sheet(&GridOp::InsertRow { after: pref_row })
            .unwrap();
        e.edit_sheet(&GridOp::SetCell {
            row: pref_row + 1,
            col: 10,
            value: "keep me".to_owned(),
        })
        .unwrap();
        if saved {
            e.clear();
        }
        e.reset_pref("sip_puff_threshold_soft", PrefScope::Game)
            .unwrap();
        let csv = e.profile_csv();
        assert!(
            csv.contains("Preferences") && csv.contains("keep me"),
            "saved: {saved}
{csv}"
        );
        assert!(!csv.contains("sip_puff_threshold_soft"), "{csv}");
    }
    // A sheet edit elsewhere leaves the sheet the app's: it still goes with its last preference.
    let mut e = Editing::new(PROFILE, None).unwrap();
    let original = e.profile_csv();
    e.set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
        .unwrap();
    e.edit_sheet(&GridOp::SetCell {
        row: 5,
        col: 0,
        value: "Y".to_owned(),
    })
    .unwrap();
    e.reset_pref("sip_puff_threshold_soft", PrefScope::Game)
        .unwrap();
    assert!(
        !e.profile_csv().contains("Preferences"),
        "{}",
        e.profile_csv()
    );
    assert_ne!(e.profile_csv(), original);
}

#[test]
fn a_note_above_the_rows_of_the_preferences_sheet_the_app_made_is_not_removed_with_it() {
    // Its first three rows (the keyword, the file name and the captions) can be typed in too: with a note there, the sheet
    // is the user's also after saving, when the app looks again at whose it is.
    for offset in 0..3 {
        let mut e = Editing::new(PROFILE, None).unwrap();
        e.set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
            .unwrap();
        let keyword = ProfileFile::load(&e.profile_csv())
            .grid
            .iter()
            .position(|r| r.first().is_some_and(|c| c == "Preferences"))
            .unwrap()
            + 1;
        e.edit_sheet(&GridOp::SetCell {
            row: u32::try_from(keyword).unwrap() + offset,
            col: 10,
            value: "keep me".to_owned(),
        })
        .unwrap();
        e.clear();
        e.reset_pref("sip_puff_threshold_soft", PrefScope::Game)
            .unwrap();
        let csv = e.profile_csv();
        assert!(
            csv.contains("Preferences") && csv.contains("keep me"),
            "row {offset} of the sheet:\n{csv}"
        );
        assert!(!csv.contains("sip_puff_threshold_soft"), "{csv}");
    }
}

#[test]
fn a_row_of_commas_does_not_end_the_preferences_sheet() {
    // The controller goes on reading after `,,,`: so does the app, for what is in the sheet and for whose the sheet is.
    let with_sheet = |rows: &str| {
        format!("{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\n{rows}")
    };
    let reset = |e: &mut Editing, name: &str| e.reset_pref(name, PrefScope::Game).unwrap();
    // Only the app's rows, with one of commas between them: the sheet goes with the last one, the commas included.
    let mut e = Editing::new(
        &with_sheet("sip_puff_threshold_soft,15,percent,\n,,,\nmouse_speed,150,,\n"),
        None,
    )
    .unwrap();
    reset(&mut e, "sip_puff_threshold_soft");
    assert!(e.profile_csv().contains("mouse_speed,150"));
    reset(&mut e, "mouse_speed");
    assert_eq!(
        e.profile_csv(),
        Editing::new(PROFILE, None).unwrap().profile_csv()
    );
    // A note (column K) after the commas is in the sheet: the sheet is not only the app's, and stays with it.
    let mut e = Editing::new(
        &with_sheet("sip_puff_threshold_soft,15,percent,\n,,,\n,,,,,,,,,,keep me\n"),
        None,
    )
    .unwrap();
    reset(&mut e, "sip_puff_threshold_soft");
    let csv = e.profile_csv();
    assert!(
        csv.contains("Preferences") && csv.contains("keep me"),
        "{csv}"
    );
}

#[test]
fn the_preferences_sheet_goes_after_a_blank_line_even_if_the_file_ends_in_commas() {
    let mut e = Editing::new(&format!("{PROFILE},,,\n"), None).unwrap();
    let original = e.profile_csv();
    e.set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
        .unwrap();
    let after = lines(&e.profile_csv());
    let keyword = after.iter().position(|l| l == "Preferences").unwrap();
    assert_eq!(after[keyword - 1], "", "{after:?}");
    // Removing it leaves the file as it was, with its row of commas.
    e.reset_pref("sip_puff_threshold_soft", PrefScope::Game)
        .unwrap();
    assert_eq!(e.profile_csv(), original);
}

#[test]
fn moved_rows_keep_their_order() {
    let mut e = Editing::new(TWICE, None).unwrap();
    // Rows 6 and 4 before row 5: the block goes in file order.
    e.edit_sheet(&GridOp::MoveRows {
        rows: vec![6, 4],
        before: 5,
    })
    .unwrap();
    let outputs = |e: &Editing| -> Vec<String> {
        ProfileFile::load(&e.profile_csv()).document.sheets[0]
            .bindings
            .iter()
            .map(|b| b.output.clone())
            .collect()
    };
    assert_eq!(outputs(&e), ["RT", "increment_mode", "LB", "A"]);
    // To the end of the file: `before` is one past the last row.
    e.edit_sheet(&GridOp::MoveRows {
        rows: vec![4],
        before: 8,
    })
    .unwrap();
    assert_eq!(outputs(&e), ["increment_mode", "LB", "A", "RT"]);
    // Moving rows onto themselves changes nothing.
    let before = e.profile_csv();
    e.edit_sheet(&GridOp::MoveRows {
        rows: vec![5, 6],
        before: 6,
    })
    .unwrap();
    e.edit_sheet(&GridOp::MoveRows {
        rows: vec![7],
        before: 8,
    })
    .unwrap();
    assert_eq!(e.profile_csv(), before);
}

#[test]
fn rows_and_columns_out_of_the_profile_are_refused() {
    let mut e = Editing::new(TWICE, None).unwrap();
    let before = e.profile_csv();
    let no_row = |r: Result<(), ProfileError>, n: u32| matches!(r, Err(ProfileError::Grid(GridReason::NoSuchRow { row })) if row == n);
    let no_col = |r: Result<(), ProfileError>, n: u32| matches!(r, Err(ProfileError::Grid(GridReason::NoSuchColumn { col })) if col == n);
    let set = |row, col| GridOp::SetCell {
        row,
        col,
        value: "x".to_owned(),
    };
    assert!(no_row(e.edit_sheet(&set(0, 0)), 0));
    assert!(no_row(e.edit_sheet(&set(8, 0)), 8));
    assert!(no_col(e.edit_sheet(&set(4, 12)), 12));
    assert!(no_row(e.edit_sheet(&GridOp::InsertRow { after: 9 }), 9));
    assert!(no_row(
        e.edit_sheet(&GridOp::DeleteRows { rows: vec![4, 30] }),
        30
    ));
    assert!(no_row(
        e.edit_sheet(&GridOp::MoveRows {
            rows: vec![4],
            before: 9,
        }),
        9
    ));
    // A paste whose cells run past column L is refused whole.
    assert!(no_col(
        e.edit_sheet(&GridOp::Paste {
            row: 4,
            col: 10,
            cells: cells(&[&["a", "b"], &["c", "d", "e"]]),
        }),
        12
    ));
    assert_eq!(e.profile_csv(), before);
}

#[test]
fn the_vocabulary_marks_what_this_controller_does_not_run() {
    let v = sheet::vocabulary(&Capabilities::v1());
    assert_eq!(v.by_column.len(), 12);
    let a = &v.by_column[0];
    let at = |word: &str| a.iter().position(|w| w.word == word).unwrap();
    // `right_trigger` is the Xbox name of RT, which this controller runs; `ir_play` is an infrared output it does not.
    assert!(a[at("right_trigger")].runs);
    assert!(!a[at("ir_play")].runs);
    assert!(at("right_trigger") < at("ir_play"));
    // PlayStation outputs and preference names are there too.
    assert!(!a[at("circle")].runs);
    assert!(a[at("mouse_speed")].runs);
    // What it runs goes first in every column.
    for column in &v.by_column {
        let first_not = column.iter().position(|w| !w.runs).unwrap_or(column.len());
        assert!(column[first_not..].iter().all(|w| !w.runs));
    }
    let b = &v.by_column[1];
    assert_eq!(b[0].word, "normal");
    assert!(b.iter().any(|w| w.word == "increment_value" && !w.runs));
    for column in &v.by_column[2..10] {
        assert!(column.iter().any(|w| w.word == "mp_left_sip" && w.runs));
        assert!(
            column
                .iter()
                .any(|w| w.word == "mp_left_center_puff" && w.runs)
        );
    }
    assert!(v.by_column[10].is_empty() && v.by_column[11].is_empty());
}
