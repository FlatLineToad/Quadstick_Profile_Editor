//! The app's CSV opened with a double click in Spanish-locale Excel (exhaustive review): with `;` as the
//! list separator, Excel puts each whole line in column A and, when saving as "CSV", quotes the lines that
//! contain quotes, `;` or a line break (the inner quotes doubled). The other lines are left as they were. A row with
//! a quoted cell (an action name with a comma, a note) reaches the app as ONE cell and its assignment
//! disappears without warning.
//!
//! The deformation is deterministic (the original line, inside one cell), so it can be undone without loss: `normalize`
//! recognises the signature of the whole file and returns the original text. This pins down that:
//! - the repaired text is **identical** to the one the app wrote (not "similar");
//! - `import_profile` reports it (a warning that is not serious);
//! - nothing without that signature is touched: a comma CSV with a quoted cell, a note in a single cell, a real Excel CSV
//!   with `;`, a half-quoted line.
//!
//! The V2 tests were the starting point: they model Excel's published rule on what the app really writes
//! (`Editing::profile_csv`), without starting from fixed bytes.

use std::fs;

use common::ALL_FITTED;
use profiles::{Editing, ProblemCode, import_profile, normalize};
use protocol::Capabilities;

mod common;

const PROFILE: &str = "QuadStick Configuration,Version 1.5,,Test\r\n\
Profile Name,,Mode one\r\n\
test.csv\r\n\
XBox Outputs,Function,usb\r\n\
A,normal,mp_center_puff\r\n\
B,normal,mp_center_sip\r\n\
\r\n\
Preferences,,,,\r\n\
\r\n\
Preference,Value,Units,Description\r\n";

/// Spanish-locale Excel, a comma CSV opened with a double click and saved as "CSV": each line is the A cell of its row, and it is
/// quoted if it carries `"`, `;` or a line break (the inner `"` doubled).
fn double_click_and_save_in_excel_es(text: &str) -> String {
    text.split("\r\n")
        .map(|l| {
            if l.contains(['"', ';', '\n', '\r']) {
                format!("\"{}\"", l.replace('"', "\"\""))
            } else {
                l.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\r\n")
}

/// What the app would execute for each input row: `output<-input`.
fn executed(e: &Editing) -> Vec<String> {
    e.view(&Capabilities::v1(), &ALL_FITTED).modes[0]
        .rows
        .iter()
        .filter(|f| f.editable && f.output.is_some())
        .map(|f| format!("{}<-{}", f.output.clone().unwrap(), f.inputs.join(" ")))
        .collect()
}

/// The app's profile with an assignment whose action name contains a comma (that is how the app writes quotes).
fn profile_with_quotes() -> Editing {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_left_sip", "X", Some("Jump, crouch"))
        .unwrap();
    e
}

#[test]
fn the_text_excel_leaves_is_repaired_to_exactly_what_the_app_wrote() {
    let e = profile_with_quotes();
    let written = e.profile_csv();
    assert!(written.contains('"'), "the app itself writes quotes");
    let after_excel = double_click_and_save_in_excel_es(&written);
    assert_ne!(after_excel, written, "Excel has mangled the file");
    let repaired = normalize(after_excel.as_bytes()).unwrap();
    assert_eq!(
        repaired, written,
        "the repair is exact: not one cell more or less"
    );
}

#[test]
fn with_the_repair_the_quoted_assignment_survives_the_trip_through_excel() {
    let e = profile_with_quotes();
    let before = executed(&e);
    assert!(before.iter().any(|f| f.starts_with("X<-")));
    let after_excel = double_click_and_save_in_excel_es(&e.profile_csv());
    let text = normalize(after_excel.as_bytes()).unwrap();
    let e2 = Editing::new(&text, None).unwrap();
    assert_eq!(executed(&e2), before, "no assignment disappears");
    assert!(e2.profile_csv().contains("Jump, crouch"));
}

#[test]
fn with_more_than_one_quoted_row_and_quotes_inside_the_name() {
    let mut e = profile_with_quotes();
    e.assign(1, "mp_right_sip", "Y", Some("Says \"hello\", and goes on"))
        .unwrap();
    let written = e.profile_csv();
    let after_excel = double_click_and_save_in_excel_es(&written);
    assert_eq!(normalize(after_excel.as_bytes()).unwrap(), written);
}

#[test]
fn with_windows_1252_and_utf_8_with_bom_the_result_is_the_same() {
    let written = profile_with_quotes().profile_csv();
    let after_excel = double_click_and_save_in_excel_es(&written);
    // Excel's "CSV (comma delimited)" in Spanish: Windows-1252.
    let (w1252, _, _) = encoding_rs::WINDOWS_1252.encode(&after_excel);
    assert_eq!(normalize(&w1252).unwrap(), written);
    // "CSV UTF-8": with the BOM mark.
    let mut with_bom = vec![0xEF, 0xBB, 0xBF];
    with_bom.extend_from_slice(after_excel.as_bytes());
    assert_eq!(normalize(&with_bom).unwrap(), written);
}

#[test]
fn without_quotes_there_is_nothing_to_repair_and_the_text_is_left_alone() {
    let written = Editing::new(PROFILE, None).unwrap().profile_csv();
    assert!(!written.contains('"'));
    let after_excel = double_click_and_save_in_excel_es(&written);
    assert_eq!(after_excel, written, "without quotes Excel changes nothing");
    assert_eq!(normalize(after_excel.as_bytes()).unwrap(), written);
}

#[test]
fn import_says_it_repaired_the_file_and_does_not_count_it_as_an_error() {
    let written = profile_with_quotes().profile_csv();
    let after_excel = double_click_and_save_in_excel_es(&written);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.csv");
    fs::write(&path, &after_excel).unwrap();
    let (saved, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(
        saved.contains("Jump, crouch"),
        "the quoted row got in: {saved}"
    );
    assert!(
        report.modes[0]
            .supported
            .iter()
            .any(|f| f.inputs == ["mp_left_sip"]),
        "the mp_left_sip assignment reaches the report: {report:?}"
    );
    let warnings: Vec<_> = report
        .problems
        .iter()
        .filter(|p| p.code == ProblemCode::ExcelColumnsRejoined)
        .collect();
    assert_eq!(warnings.len(), 1, "a single repair warning: {warnings:?}");
    assert!(!warnings[0].is_error);
    assert_eq!(warnings[0].row, None);
}

#[test]
fn a_file_without_the_damage_carries_no_excel_warning() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.csv");
    fs::write(&path, profile_with_quotes().profile_csv()).unwrap();
    let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(
        report
            .problems
            .iter()
            .all(|p| p.code != ProblemCode::ExcelColumnsRejoined),
        "{:?}",
        report.problems
    );
    // And a file without a single quote (nothing Excel could have quoted) is not touched either: there is nothing to repair.
    fs::write(&path, PROFILE).unwrap();
    let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(
        report
            .problems
            .iter()
            .all(|p| p.code != ProblemCode::ExcelColumnsRejoined),
        "{:?}",
        report.problems
    );
}

// ---------------------------------------------------------------------------------------------------
// What is NOT touched.
// ---------------------------------------------------------------------------------------------------

#[test]
fn a_comma_csv_with_a_quoted_cell_is_not_the_excel_damage() {
    // This is what the app writes: a cell with quotes inside a multi-cell row. It is not a whole wrapped line.
    let written = profile_with_quotes().profile_csv();
    assert!(written.contains(",\"Jump, crouch\""));
    assert_eq!(normalize(written.as_bytes()).unwrap(), written);
}

#[test]
fn a_single_cell_note_with_a_comma_is_not_split() {
    // A quoted line with ONE comma inside (two cells when split): it does not have the shape of a profile row.
    let text = "A,normal,mp_center_puff\r\n\"note, with a comma\"\r\nB,normal,mp_center_sip\r\n";
    assert_eq!(normalize(text.as_bytes()).unwrap(), text);
}

#[test]
fn a_half_quoted_line_is_left_alone() {
    // Excel never writes this: it starts with quotes but does not end with them. It is not its signature.
    let text = "A,normal,mp_center_puff\r\n\"X,normal,mp_left_sip,,,,,,,,,\"\"hello, goodbye\"\" and more\r\nB,normal,mp_center_sip\r\n";
    assert_eq!(normalize(text.as_bytes()).unwrap(), text);
}

#[test]
fn mixed_with_a_normal_quoted_row_it_is_not_repaired() {
    // If any row with quotes is NOT a whole wrapped line, the file is not the one Excel left: nothing is touched.
    let text = "\"X,normal,mp_left_sip,,,,,,,,,\"\"a, b\"\"\"\r\nY,normal,mp_right_sip,,,,,,,,,\"c, d\",Name\r\n";
    assert_eq!(normalize(text.as_bytes()).unwrap(), text);
}

#[test]
fn an_unquoted_line_with_a_semicolon_is_not_the_excel_damage() {
    // Excel would have quoted that line: if it is not quoted, the file did not go through the double click.
    let text = "\"X,normal,mp_left_sip,,,,,,,,,\"\"a, b\"\"\"\r\nY,normal,mp_right_sip;1\r\n";
    assert_eq!(normalize(text.as_bytes()).unwrap(), text);
}

#[test]
fn a_wrapped_line_with_stray_quotes_inside_is_not_repaired() {
    // It starts and ends in quotes and the quotes balance, but inside there is an undoubled `"`: Excel does not write that.
    let text = "A,normal,mp_center_puff\r\n\"a,b,\"c\",d\"\r\n";
    assert_eq!(normalize(text.as_bytes()).unwrap(), text);
    // It ends in quotes but does not start with them (a single quote in the whole line): it is not a wrapped line either.
    let unopened = "A,normal,mp_center_puff\r\nB,normal,mp_center_sip,x\"\r\n";
    assert_eq!(normalize(unopened.as_bytes()).unwrap(), unopened);
    // It starts with quotes but does not end with them.
    let unclosed = "A,normal,mp_center_puff\r\n\"B,normal,mp_center_sip,x\r\n";
    assert_eq!(normalize(unclosed.as_bytes()).unwrap(), unclosed);
}

#[test]
fn a_cell_with_a_newline_inside_is_not_repaired() {
    // The app does not write cells with line breaks; if the file has them, it is not the signature of Excel's damage and is not touched.
    let with_break = "A,normal,mp_center_puff\r\n\"X,normal,mp_left_sip\r\n,a,b,c\"\r\n";
    assert_eq!(normalize(with_break.as_bytes()).unwrap(), with_break);
    // And a stray `\r` inside a wrapped line is not either.
    let with_return = "A,normal,mp_center_puff\r\n\"X,normal,mp_left_sip\ra,b,c\"\r\n";
    assert_eq!(normalize(with_return.as_bytes()).unwrap(), with_return);
}

#[test]
fn with_unix_line_endings_it_is_also_repaired_and_they_are_kept() {
    let text = "A,normal,mp_center_puff\n\"X,normal,mp_left_sip,,,,,,,,,\"\"a, b\"\"\"\nB,normal,mp_center_sip";
    assert_eq!(
        normalize(text.as_bytes()).unwrap(),
        "A,normal,mp_center_puff\nX,normal,mp_left_sip,,,,,,,,,\"a, b\"\nB,normal,mp_center_sip"
    );
}

#[test]
fn a_genuine_semicolon_csv_from_excel_stays_as_before() {
    // The case that already existed: columns separated by `;` (Spanish Excel saving a multi-column sheet).
    let after_excel = "A;normal;mp_center_puff\r\nB;normal;mp_center_sip\r\n";
    assert_eq!(
        normalize(after_excel.as_bytes()).unwrap(),
        "A,normal,mp_center_puff\r\nB,normal,mp_center_sip\r\n"
    );
}

#[test]
fn an_empty_or_one_line_file_is_not_an_error() {
    assert_eq!(normalize(b"").unwrap(), "");
    assert_eq!(normalize(b"\"\"").unwrap(), "\"\"");
    assert_eq!(
        normalize(b"\"a,b,c\"").unwrap(),
        "a,b,c",
        "a single wrapped line with three cells is the signature"
    );
}
