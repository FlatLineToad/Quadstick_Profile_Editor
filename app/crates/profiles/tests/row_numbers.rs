//! The four row numbers the view carries name the same CSV row: a gesture's row (`RowView::row`), a mode setting's
//! (`ModeSettingView::row`), the sheet's (`SheetRow::row`) and a finding's (`Finding::cell_row`). The interface goes from
//! one to the other («Editar en la hoja», «Ir» in the review, the marks on the sheet), so if one of them counted from
//! somewhere else it would open the wrong row. Checked on a profile with a version header, several modes, a gesture on two
//! rows, a mode setting and a `Preferences` sheet after the modes.

mod common;

use common::ALL_FITTED;
use profiles::{Editing, FindingCode, ProfileView, SheetKind, SheetRow, SheetView};
use protocol::Capabilities;

/// Row by row (the numbers on the right are the CSV rows, from 1).
const ROWS: &str = "QuadStick Configuration,Version 1.5,,Rows\n\
Profile Name,,Mode one\n\
rows.csv\n\
XBox Outputs,Function,usb,,,,,,,,,Action\n\
A,normal,mp_center_puff,,,,,,,,,Jump\n\
B,normal,mp_center_sip\n\
ir_play,normal,lip\n\
increment_mode,normal,mp_left_puff\n\
\n\
Profile Name,,Mode two\n\
\n\
XBox Outputs,Function,usb\n\
Y,normal,mp_left_sip\n\
right_trigger,normal,mp_left_sip\n\
Mouse_Speed,,250\n\
decrement_mode,normal,mp_left_puff\n\
\n\
Preferences\n\
\n\
Preference,Value,Units,Description\n\
mouse_speed,150\n";
//   1  version header           11 (blank)
//   2  Mode one                 12 XBox Outputs
//   3  file name                13 Y on mp_left_sip
//   4  XBox Outputs             14 right_trigger, the same gesture
//   5  A                        15 Mouse_Speed,,250 (a mode setting)
//   6  B                        16 decrement_mode
//   7  ir_play (not run)        17 (blank)
//   8  increment_mode           18 Preferences
//   9  (blank)                  19 (blank)
//  10  Mode two                 20 header, 21 mouse_speed,150

fn view() -> ProfileView {
    Editing::new(ROWS, None)
        .unwrap()
        .view(&Capabilities::v1(), &ALL_FITTED)
}

/// The sheet of mode `n`.
fn mode_sheet(v: &ProfileView, n: u32) -> &SheetView {
    v.sheets
        .iter()
        .find(|s| s.mode == Some(n))
        .unwrap_or_else(|| panic!("no sheet for mode {n}: {:?}", v.sheets))
}

/// The row `row` of a sheet, if it holds it.
fn in_sheet(sheet: &SheetView, row: u32) -> Option<&SheetRow> {
    sheet.rows.iter().find(|r| r.row == row)
}

/// The inputs of a sheet row as the view lists them: the cells C to J that have something.
fn inputs(r: &SheetRow) -> Vec<&str> {
    r.cells[2..10]
        .iter()
        .map(|c| c.trim())
        .filter(|c| !c.is_empty())
        .collect()
}

#[test]
fn gesture_rows_are_the_sheet_rows_of_their_mode() {
    let v = view();
    let mut checked = 0;
    for m in &v.modes {
        let sheet = mode_sheet(&v, m.n);
        for r in m.rows.iter().filter(|r| r.row.is_some()) {
            let row = r.row.unwrap();
            let s = in_sheet(sheet, row)
                .unwrap_or_else(|| panic!("mode {} row {row} not in its sheet", m.n));
            assert_eq!(Some(s.cells[0].as_str()), r.output.as_deref(), "row {row}");
            assert_eq!(inputs(s), r.inputs, "row {row}");
            checked += 1;
        }
    }
    // A, B, ir_play, increment_mode; Y, right_trigger, decrement_mode.
    assert_eq!(checked, 7);
    let rows = |n: u32| -> Vec<u32> {
        let mut rows: Vec<u32> = v.modes[n as usize - 1]
            .rows
            .iter()
            .filter_map(|r| r.row)
            .collect();
        rows.sort_unstable();
        rows
    };
    assert_eq!(rows(1), [5, 6, 7, 8]);
    assert_eq!(rows(2), [13, 14, 16]);
}

#[test]
fn a_mode_setting_is_its_sheet_row() {
    let v = view();
    let settings = &v.modes[1].settings;
    assert_eq!(settings.len(), 1, "{settings:?}");
    let s = &settings[0];
    assert_eq!(s.row, 15);
    let row = in_sheet(mode_sheet(&v, 2), s.row).unwrap();
    // The view names it as the capabilities do; the sheet shows it as written.
    assert!(row.cells[0].eq_ignore_ascii_case(&s.name), "{row:?}");
    assert_eq!(inputs(row), [s.value.as_str()]);
    // Mode one sets nothing.
    assert!(v.modes[0].settings.is_empty());
}

#[test]
fn findings_point_at_the_sheet_row_of_their_mode() {
    let v = view();
    let with_row: Vec<_> = v.findings.iter().filter(|f| f.cell_row.is_some()).collect();
    for f in &with_row {
        let row = u32::try_from(f.cell_row.unwrap()).unwrap();
        let mode = f.mode.expect("a finding on a row is about a mode");
        assert!(
            in_sheet(mode_sheet(&v, mode), row).is_some(),
            "{f:?} is not in mode {mode}'s sheet"
        );
        // And it is the row the gesture view says, when it names an input.
        if let Some(input) = &f.input {
            assert!(
                v.modes[mode as usize - 1]
                    .rows
                    .iter()
                    .any(|r| r.row == Some(row) && r.inputs == [input.clone()]),
                "{f:?}"
            );
        }
    }
    // At least the infrared output on row 7 and the gesture on two rows (13 and 14: the note goes on its first).
    let not_run = with_row
        .iter()
        .find(|f| matches!(f.code, FindingCode::RowNotRunnable { .. }))
        .unwrap_or_else(|| panic!("the infrared row is not run: {with_row:?}"));
    assert_eq!((not_run.mode, not_run.cell_row), (Some(1), Some(7)));
    let twice = with_row
        .iter()
        .find(|f| matches!(f.code, FindingCode::GestureTwice { .. }))
        .unwrap_or_else(|| panic!("Y and right_trigger on the same gesture: {:?}", v.findings));
    assert_eq!((twice.mode, twice.cell_row), (Some(2), Some(13)));
}

#[test]
fn the_preferences_sheet_holds_none_of_the_modes_rows() {
    let v = view();
    let prefs = v
        .sheets
        .iter()
        .find(|s| s.kind == SheetKind::Preferences)
        .expect("a Preferences sheet");
    assert_eq!(prefs.rows.first().map(|r| r.row), Some(18));
    assert_eq!(prefs.rows.last().map(|r| r.row), Some(21));
    let numbers = v
        .modes
        .iter()
        .flat_map(|m| {
            m.rows
                .iter()
                .filter_map(|r| r.row)
                .chain(m.settings.iter().map(|s| s.row))
        })
        .chain(
            v.findings
                .iter()
                .filter_map(|f| f.cell_row.map(|r| u32::try_from(r).unwrap())),
        );
    for row in numbers {
        assert!(in_sheet(prefs, row).is_none(), "row {row}");
    }
}
