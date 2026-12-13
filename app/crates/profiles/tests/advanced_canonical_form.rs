//! Round 1 of the independent review's rulings (the third one was later replaced, in `sensitivity.rs`):
//!
//! - **Canonical form.** The app's own 58 keys are read tolerantly (decimal comma, `%`, `sí`, upper case) but
//!   are NORMALISED to the contract's canonical form (`PROTOCOL.md` §6.1) on open and on import, so that
//!   what goes to the controller and to disk is already canonical, and opening does not make anything dirty. A repeated key takes the last row.
//! - **Sheet ownership.** The `Preferences` sheet is only removed on reset if it belongs to the app.
//! - **Own sensitivity preferences** (replaced later): the profile's own sensitivity preferences are no longer warned about, they are used.

mod common;

use common::{ALL_FITTED, PROFILE};
use profiles::{Editing, Origin, import_profile};
use protocol::Capabilities;
use tempfile::TempDir;

const HEADER: &str = "Preferences\n\nPreference,Value,Units,Description\n";

/// A QuadStick profile with a `Preferences` sheet that carries `rows`.
fn with_sheet(rows: &str) -> String {
    format!("{PROFILE}\n{HEADER}{rows}")
}

fn editing(profile: &str) -> Editing {
    Editing::new(profile, None).expect("a test profile")
}

fn set(e: &mut Editing, key: &str, value: f64) {
    e.edit_advanced(|a, g| a.set(key, Some(value), g))
        .unwrap_or_else(|err| panic!("set {key}: {err}"));
}

fn reset(e: &mut Editing, key: &str) {
    e.edit_advanced(|a, g| a.set(key, None, g))
        .unwrap_or_else(|err| panic!("reset {key}: {err}"));
}

/// Imports `text` as if it were a `.csv` file and gives the text that would be saved plus the report.
fn import_text(text: &str) -> (String, profiles::ImportReport) {
    let t = TempDir::new().unwrap();
    let path = t.path().join("in.csv");
    std::fs::write(&path, text).unwrap();
    import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap()
}

fn row_of(text: &str, line: &str) -> usize {
    text.lines()
        .position(|l| l == line)
        .unwrap_or_else(|| panic!("the line «{line}» is not in:\n{text}"))
        + 1
}

/// The reviewer's three cases (`joy.dz` with a decimal comma, a `%` in a percentage and a `sí`) plus a name
/// in capitals with spaces.
const NON_CANONICAL: &str =
    "joy.dz,\"0,4\"\nps1.puff.soft,12 %\njoy.invx,sí\nPS2.PUFF.SOFT , 9 \nanti_dead_zone,30,,\n";

// ------------------------------------------------------------------------------------------- canonical form

#[test]
fn opening_a_profile_with_non_canonical_values_normalizes_them_and_does_not_dirty_it() {
    let e = editing(&with_sheet(NON_CANONICAL));
    // The baseline is already the normalised one: opening does not mark "unsaved".
    assert!(!e.is_dirty());
    assert!(!e.advanced().is_dirty());
    // What is sent to the controller and written to disk is canonical.
    let csv = e.profile_csv();
    for canonical in [
        "joy.dz,0.4",
        "ps1.puff.soft,12",
        "joy.invx,1",
        "ps2.puff.soft,9",
    ] {
        assert!(
            csv.lines().any(|l| l == canonical),
            "«{canonical}» is missing in:\n{csv}"
        );
    }
    for old in ["0,4", "12 %", "sí", "PS2", " 9 "] {
        assert!(!csv.contains(old), "«{old}» should not be in:\n{csv}");
    }
    // QuadStick's preferences are not touched.
    assert!(csv.contains("anti_dead_zone,30,,"));
    // And the values are read the same as before.
    let a = e.advanced();
    assert_eq!(a.own_value("joy.dz"), Some(0.4));
    assert_eq!(a.own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(a.own_value("joy.invx"), Some(1.0));
    assert_eq!(a.own_value("ps2.puff.soft"), Some(9.0));
    // The normalisations are reported, one per row.
    let mut keys: Vec<_> = e.normalizations().iter().map(|f| f.key.as_str()).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        ["joy.dz", "joy.invx", "ps1.puff.soft", "ps2.puff.soft"]
    );
    let reason = |key: &str| {
        e.normalizations()
            .iter()
            .find(|f| f.key == key)
            .unwrap()
            .reason()
            .clone()
    };
    assert!(
        reason("joy.dz").contains("\"0,4\"") && reason("joy.dz").contains("0.4"),
        "{}",
        reason("joy.dz")
    );
    assert!(reason("ps1.puff.soft").contains("\"12 %\""));
    assert!(reason("joy.invx").contains("\"sí\"") && reason("joy.invx").contains('1'));
    assert!(reason("ps2.puff.soft").contains("\"PS2.PUFF.SOFT\""));
    // Editing something else only adds that row (the rest was already canonical).
    let mut e = e;
    let before = e.profile_csv();
    set(&mut e, "az.n", 600.0);
    let after = e.profile_csv();
    let new_ones: Vec<_> = after.lines().filter(|l| !before.contains(l)).collect();
    assert_eq!(new_ones, ["az.n,600"]);
}

#[test]
fn a_form_the_controller_already_reads_is_left_alone() {
    // `0.250` (extra zeros) and `2` are already dot decimals: there is nothing to normalise or warn about.
    let e = editing(&with_sheet(
        "joy.dz,0.250\nps1.fs,2\naz.n,500\njoy.invy,0\n",
    ));
    assert!(e.normalizations().is_empty(), "{:?}", e.normalizations());
    let csv = e.profile_csv();
    assert!(
        csv.lines().any(|l| l == "joy.dz,0.250") && csv.lines().any(|l| l == "ps1.fs,2"),
        "{csv}"
    );
    assert!(!e.is_dirty());
}

#[test]
fn an_integer_is_normalized_to_digits_without_point_or_comma() {
    // "500.0" is read by the app as an integer, but a `strtol` would leave the ".0" unread.
    let e = editing(&with_sheet("az.n,500.0\n"));
    assert!(
        e.profile_csv().lines().any(|l| l == "az.n,500"),
        "{}",
        e.profile_csv()
    );
    assert_eq!(e.normalizations().len(), 1);
}

#[test]
fn adc_counts_are_normalized_to_digits_like_any_integer() {
    // `az.maxdev`, `az.band` and `az.step` used to be decimals (and "120.0" or "6." passed as they were); now they are integers and the
    // controller reads them with an integer reader, which would leave the ".0" unread. What were already plain digits is not touched.
    let e = editing(&with_sheet(
        "az.maxdev,120.0
az.band,6.
az.step,\"30,0\"
az.n,500
",
    ));
    let csv = e.profile_csv();
    for row in ["az.maxdev,120", "az.band,6", "az.step,30", "az.n,500"] {
        assert!(
            csv.lines().any(|l| l == row),
            "{row} in
{csv}"
        );
    }
    let mut keys: Vec<_> = e.normalizations().iter().map(|f| f.key.as_str()).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["az.band", "az.maxdev", "az.step"]);
    assert!(e.advanced_report().errors.is_empty());
    // A genuine decimal is not "fixed": the row stays as it is, as an error, and that preference stays at its default.
    let e = editing(&with_sheet(
        "az.maxdev,120.5
",
    ));
    assert!(
        e.profile_csv().lines().any(|l| l == "az.maxdev,120.5"),
        "{}",
        e.profile_csv()
    );
    assert!(e.normalizations().is_empty());
    assert_eq!(e.advanced_report().errors.len(), 1);
    assert_eq!(e.advanced().own_value("az.maxdev"), None);
}

#[test]
fn a_repeated_key_takes_the_last_good_row_and_is_collapsed() {
    let e = editing(&with_sheet(
        "ps1.puff.soft,10\nanti_dead_zone,30,,\nps1.puff.soft,20\n",
    ));
    assert!(!e.is_dirty());
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(20.0));
    let csv = e.profile_csv();
    assert_eq!(csv.matches("ps1.puff.soft").count(), 1, "{csv}");
    assert!(csv.contains("ps1.puff.soft,20") && csv.contains("anti_dead_zone,30,,"));
    let n = e.normalizations();
    assert_eq!(n.len(), 1, "{n:?}");
    assert!(
        n[0].reason().contains("2 times") && n[0].reason().contains("the last row"),
        "{}",
        n[0].reason()
    );
    // And with the last good one after a bad one, the good one counts.
    let e = editing(&with_sheet("ps1.puff.soft,abc\nps1.puff.soft,15\n"));
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(15.0));
    assert!(e.advanced_report().errors.is_empty());
}

#[test]
fn a_repeated_key_with_a_bad_last_row_goes_back_to_its_default_with_an_error_of_that_row() {
    let e = editing(&with_sheet("ps1.puff.soft,12\nps1.puff.soft,abc\n"));
    // The last row wins, and it is bad: that setting goes back to its default (with no prefs.csv, the factory one), the
    // 12 does not stay.
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), None);
    let g = e.general_prefs();
    assert_eq!(
        e.advanced().origin("ps1.puff.soft", &g),
        Some(Origin::Factory)
    );
    let report = e.advanced_report();
    assert_eq!(report.errors.len(), 1, "{report:?}");
    assert_eq!(report.errors[0].key, "ps1.puff.soft");
    // The repeated key is collapsed: only the last row remains, the bad one, so the controller does the same.
    let csv = e.profile_csv();
    assert_eq!(csv.matches("ps1.puff.soft").count(), 1, "{csv}");
    assert!(csv.contains("ps1.puff.soft,abc"));
    assert!(!e.is_dirty());
}

#[test]
fn import_normalizes_the_text_and_says_so_as_warnings_with_the_row_of_the_returned_text() {
    let (text, report) = import_text(&with_sheet(NON_CANONICAL));
    for canonical in [
        "joy.dz,0.4",
        "ps1.puff.soft,12",
        "joy.invx,1",
        "ps2.puff.soft,9",
    ] {
        assert!(text.lines().any(|l| l == canonical), "{text}");
    }
    assert!(!text.contains("12 %") && !text.contains("sí"));
    let warnings: Vec<_> = report
        .problems
        .iter()
        .filter(|p| !p.is_error && p.text().starts_with(['j', 'p']))
        .collect();
    assert_eq!(warnings.len(), 4, "{:?}", report.problems);
    let prefixed = |prefix: &str| {
        warnings
            .iter()
            .find(|p| p.text().starts_with(prefix))
            .unwrap_or_else(|| panic!("the warning of {prefix} is missing: {warnings:?}"))
    };
    assert_eq!(
        prefixed("joy.dz:").row,
        Some(row_of(&text, "joy.dz,0.4")),
        "the row is that of the returned text"
    );
    assert!(prefixed("joy.dz:").text().contains("\"0,4\""));
    assert_eq!(
        prefixed("ps1.puff.soft:").row,
        Some(row_of(&text, "ps1.puff.soft,12"))
    );
    assert!(prefixed("joy.invx:").text().contains("\"sí\""));
    assert!(
        prefixed("ps2.puff.soft:")
            .text()
            .contains("\"PS2.PUFF.SOFT\"")
    );
    // What was imported is already canonical: opening it does not normalise anything again.
    assert!(editing(&text).normalizations().is_empty());
}

#[test]
fn importing_a_repeated_key_collapses_and_warns_on_the_row_that_remains() {
    let (text, report) = import_text(&with_sheet(
        "ps1.puff.soft,10\nanti_dead_zone,30,,\nps1.puff.soft,20\n",
    ));
    assert_eq!(text.matches("ps1.puff.soft").count(), 1, "{text}");
    let warning = report
        .problems
        .iter()
        .find(|p| p.text().starts_with("ps1.puff.soft:"))
        .unwrap_or_else(|| panic!("{:?}", report.problems));
    assert!(!warning.is_error);
    assert!(warning.text().contains("2 times"), "{}", warning.text());
    assert_eq!(warning.row, Some(row_of(&text, "ps1.puff.soft,20")));
}

#[test]
fn importing_with_a_bad_last_row_leaves_an_error_of_that_row() {
    let (text, report) = import_text(&with_sheet("ps1.puff.soft,12\nps1.puff.soft,abc\n"));
    assert_eq!(text.matches("ps1.puff.soft").count(), 1, "{text}");
    let error = report
        .problems
        .iter()
        .find(|p| p.is_error && p.text().starts_with("ps1.puff.soft:"))
        .unwrap_or_else(|| panic!("{:?}", report.problems));
    assert_eq!(error.row, Some(row_of(&text, "ps1.puff.soft,abc")));
}

// ------------------------------------------------------------------------------------------- sheet ownership

#[test]
fn a_preferences_sheet_that_came_empty_is_not_removed_on_reset() {
    let foreign_empty = with_sheet("");
    let mut e = editing(&foreign_empty);
    let original = e.profile_csv();
    set(&mut e, "ps1.puff.soft", 12.0);
    reset(&mut e, "ps1.puff.soft");
    assert_eq!(
        e.profile_csv(),
        original,
        "the empty QuadStick sheet stays as it was"
    );
    assert!(!e.is_dirty());
}

#[test]
fn a_sheet_with_a_foreign_row_is_never_removed() {
    let mut e = editing(&with_sheet("anti_dead_zone,30,,\n"));
    set(&mut e, "ps1.puff.soft", 12.0);
    reset(&mut e, "ps1.puff.soft");
    let csv = e.profile_csv();
    assert!(csv.contains("Preferences") && csv.contains("anti_dead_zone,30,,"));
    assert!(!csv.contains("ps1.puff.soft"));
}

#[test]
fn a_sheet_with_only_app_rows_is_removed_on_resetting_the_last_one() {
    // It is opened with only our rows: it is ours.
    let mut e = editing(&with_sheet("ps1.puff.soft,12\nps2.puff.soft,15\n"));
    reset(&mut e, "ps1.puff.soft");
    assert!(e.profile_csv().contains("Preferences"));
    reset(&mut e, "ps2.puff.soft");
    assert!(
        !e.profile_csv().contains("Preferences"),
        "{}",
        e.profile_csv()
    );
    // And the one the app creates in this edit as well.
    let mut e = editing(PROFILE);
    set(&mut e, "ps1.puff.soft", 12.0);
    reset(&mut e, "ps1.puff.soft");
    assert!(!e.profile_csv().contains("Preferences"));
}

#[test]
fn a_sheet_created_by_the_app_and_saved_is_still_the_apps() {
    // It is created, "saved" (clean) and, now with only our rows, opened again as a new file.
    let mut e = editing(PROFILE);
    set(&mut e, "ps1.puff.soft", 12.0);
    let saved = e.profile_csv();
    let mut reopened = editing(&saved);
    reset(&mut reopened, "ps1.puff.soft");
    assert!(!reopened.profile_csv().contains("Preferences"));
    // Also without reopening: `clear` recomputes whose sheet it is.
    e.clear();
    reset(&mut e, "ps1.puff.soft");
    assert!(!e.profile_csv().contains("Preferences"));
}

// ---------------------------------------------------------------------- round 2

#[test]
fn a_thousand_with_a_comma_in_the_adc_counts_is_an_error_and_is_not_normalized() {
    // A round-2 behaviour later changed: `az.maxdev`, `az.band` and `az.step` are integers. Before,
    // "1,200" was saved as 1.2 with a warning that it might be 1200; now the row is an error, it is not touched (it still
    // says "1,200" so it is clear what needs fixing) and there is no normalisation or warning. In a decimal
    // percentage, "12,500" is normalised (12.5) and does not warn: a thousand does not fit in 0-100.
    let rows = "az.maxdev,\"1,200\"
ps2.puff.hard,\"12,500\"
az.band,1.200
";
    let e = editing(&with_sheet(rows));
    // The reasons as the log writes them (Rust still writes that text: phase 6 puts it in English).
    let notes_: Vec<(String, String)> = e
        .normalizations()
        .iter()
        .map(|f| (f.key.clone(), f.reason()))
        .collect();
    let notes: Vec<(&str, &str)> = notes_
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    assert_eq!(
        notes,
        [("ps2.puff.hard", "the value \"12,500\" is saved as 12.5")],
        "{notes:?}"
    );
    let csv = e.profile_csv();
    for as_is in ["az.maxdev,\"1,200\"", "az.band,1.200"] {
        assert!(
            csv.lines().any(|l| l == as_is),
            "{as_is} in
{csv}"
        );
    }
    let report = e.advanced_report();
    assert!(report.warnings.is_empty(), "{report:?}");
    let mut bad: Vec<_> = report.errors.iter().map(|f| f.key.as_str()).collect();
    bad.sort_unstable();
    assert_eq!(bad, ["az.band", "az.maxdev"]);
    assert!(
        report
            .errors
            .iter()
            .all(|f| f.reason().contains("ambiguous")),
        "{report:?}"
    );
    // On import: two serious errors (one per key, with the row of the text) and only the percentage normalisation.
    let (text, report) = import_text(&with_sheet(rows));
    let from = |key: &str| -> Vec<(Option<usize>, bool)> {
        report
            .problems
            .iter()
            .filter(|p| p.text().starts_with(&format!("{key}:")))
            .map(|p| (p.row, p.is_error))
            .collect()
    };
    assert_eq!(
        from("az.maxdev"),
        [(Some(row_of(&text, "az.maxdev,\"1,200\"")), true)]
    );
    assert_eq!(
        from("az.band"),
        [(Some(row_of(&text, "az.band,1.200")), true)]
    );
    assert_eq!(
        from("ps2.puff.hard"),
        [(Some(row_of(&text, "ps2.puff.hard,12.5")), false)]
    );
    assert!(
        report
            .problems
            .iter()
            .all(|p| !p.text().contains("se ha leído como")),
        "{:?}",
        report.problems
    );
    // The same happens with another integer.
    let (_, report) = import_text(&with_sheet(
        "az.n,\"1,000\"
",
    ));
    assert!(
        report
            .problems
            .iter()
            .any(|p| p.is_error && p.text().contains("ambiguous")),
        "{:?}",
        report.problems
    );
}

#[test]
fn the_decimal_is_strict_like_the_engines_reader() {
    // The engine reads with a strict grammar (optional sign, digits, point and digits). An exponent is
    // normalised (the engine does not read it); `0x10`, `inf` and `nan` are bad rows (a bare `strtod` would read them).
    let e = editing(&with_sheet(
        "joy.dz,1e-1\naz.maxdev,5e2\nps1.fs,+1\nps1.hyst,.5\nps2.fs,1.\nps3.fs,0x10\nps4.fs,inf\nps1.puff.soft,nan\n",
    ));
    let csv = e.profile_csv();
    for row in [
        "joy.dz,0.1",
        "az.maxdev,500",
        "ps1.fs,+1",
        "ps1.hyst,.5",
        "ps2.fs,1.",
        "ps3.fs,0x10",
        "ps4.fs,inf",
        "ps1.puff.soft,nan",
    ] {
        assert!(csv.lines().any(|l| l == row), "{row} in\n{csv}");
    }
    let mut normalized: Vec<_> = e.normalizations().iter().map(|f| f.key.as_str()).collect();
    normalized.sort_unstable();
    assert_eq!(normalized, ["az.maxdev", "joy.dz"]);
    let mut bad: Vec<_> = e
        .advanced_report()
        .errors
        .iter()
        .map(|f| f.key.clone())
        .collect();
    bad.sort_unstable();
    assert_eq!(bad, ["ps1.puff.soft", "ps3.fs", "ps4.fs"]);
    for key in ["ps3.fs", "ps4.fs", "ps1.puff.soft"] {
        assert_eq!(e.advanced().own_value(key), None, "{key}");
    }
    assert_eq!(e.advanced().own_value("ps1.fs"), Some(1.0));
    assert!(!e.is_dirty());
}

// ------------------------------------------------------- the whitespace the firmware does not trim
//
// `qs_csv.c` trims only the space and the tab from each cell. `str::trim` (and the `qcm-config` reader) also trim
// the non-breaking space (U+00A0) and the other Unicode spaces, so the tolerant reader accepted a cell that the controller
// does not read as a number. On **opening** a profile (the text as it is on the controller or on disk) a row with one of
// those spaces at the edge of the value is a bad row: it is shown, ignored and not touched. On **import**, which
// rewrites the file to the canonical form, the space is removed and the note says so.

/// The edge spaces that `str::trim` removes and the firmware does not, with what they count as in the message.
const ODD_SPACES: [&str; 7] = [
    "\u{a0}12",
    "12\u{a0}",
    "\u{2003}12",
    "12\u{3000}",
    "12\u{c}",
    "\u{b}12",
    " \u{a0}12 ",
];

fn with_cell(cell: &str) -> String {
    with_sheet(&format!("ps1.puff.soft,\"{cell}\"\n"))
}

#[test]
fn opening_with_a_unicode_space_at_the_edge_of_the_value_is_a_bad_row_that_is_left_alone() {
    for cell in ODD_SPACES {
        let e = editing(&with_cell(cell));
        assert_eq!(e.advanced().own_value("ps1.puff.soft"), None, "{cell:?}");
        let report = e.advanced_report();
        assert_eq!(report.errors.len(), 1, "{cell:?}: {report:?}");
        let error = &report.errors[0];
        assert_eq!(error.key, "ps1.puff.soft");
        assert!(
            error.reason().contains("U+") && error.reason().contains("space"),
            "the message says which character it is: {}",
            error.reason()
        );
        // It is not normalised (a bad row is not touched) and opening does not make it dirty.
        assert!(e.normalizations().is_empty(), "{cell:?}");
        assert!(!e.is_dirty(), "{cell:?}");
        // The setting goes back to its default, as on the controller.
        let g = e.general_prefs();
        assert_eq!(
            e.advanced().origin("ps1.puff.soft", &g),
            Some(Origin::Factory),
            "{cell:?}"
        );
    }
}

#[test]
fn the_no_break_space_message_names_it_and_says_where_it_is() {
    let ahead = editing(&with_cell("\u{a0}12")).advanced_report();
    let behind = editing(&with_cell("12\u{a0}")).advanced_report();
    assert!(
        ahead.errors[0].reason().contains("non-breaking")
            && ahead.errors[0].reason().contains("U+00A0")
            && ahead.errors[0].reason().contains("start"),
        "{}",
        ahead.errors[0].reason()
    );
    assert!(
        behind.errors[0].reason().contains("end"),
        "{}",
        behind.errors[0].reason()
    );
}

#[test]
fn a_value_of_only_unicode_spaces_is_a_bad_row_and_not_an_undefined_value() {
    let e = editing(&with_cell("\u{a0}"));
    assert_eq!(e.advanced_report().errors.len(), 1);
    // Spaces and tabs are indeed "no own value", without a warning.
    let e = editing(&with_cell(" \t "));
    assert!(e.advanced_report().errors.is_empty());
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), None);
}

#[test]
fn the_space_and_the_tab_at_the_edges_are_still_read_and_are_normalized() {
    let e = editing(&with_cell(" 12\t"));
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(12.0));
    assert!(e.advanced_report().errors.is_empty());
    let n = e.normalizations();
    assert_eq!(n.len(), 1, "{n:?}");
    assert!(n[0].reason().contains("extra spaces"), "{}", n[0].reason());
    assert!(e.profile_csv().lines().any(|l| l == "ps1.puff.soft,12"));
    // A Unicode space in the middle is not an edge: it is part of the text, which is not a number.
    let e = editing(&with_cell("1\u{a0}2"));
    assert_eq!(e.advanced_report().errors.len(), 1);
    assert!(
        e.advanced_report().errors[0]
            .reason()
            .contains("is not a number"),
        "{}",
        e.advanced_report().errors[0].reason()
    );
}

#[test]
fn a_repeated_key_with_an_odd_space_last_row_goes_back_to_its_default() {
    // The last row wins, good or bad. A good one in front does not stay.
    let e = editing(&with_sheet(
        "ps1.puff.soft,10\nps1.puff.soft,\"\u{a0}20\"\n",
    ));
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), None);
    assert_eq!(e.advanced_report().errors.len(), 1);
    // And a bad one in front of a good one does not count.
    let e = editing(&with_sheet(
        "ps1.puff.soft,\"\u{a0}10\"\nps1.puff.soft,20\n",
    ));
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(20.0));
    assert!(e.advanced_report().errors.is_empty());
}

#[test]
fn the_odd_space_row_is_fixed_by_resetting_or_setting_a_value() {
    // Reset removes the bad row (the user's value is not lost unless they ask: the row stays until then).
    let mut e = editing(&with_cell("\u{a0}12"));
    assert!(e.profile_csv().contains("ps1.puff.soft"));
    reset(&mut e, "ps1.puff.soft");
    assert!(
        !e.profile_csv().contains("ps1.puff.soft"),
        "{}",
        e.profile_csv()
    );
    // Setting a value rewrites the cell in its canonical form and the row stops giving an error.
    let mut e = editing(&with_cell("\u{a0}12"));
    set(&mut e, "ps1.puff.soft", 15.0);
    assert!(e.advanced_report().errors.is_empty());
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(15.0));
    assert!(e.profile_csv().lines().any(|l| l == "ps1.puff.soft,15"));
}

#[test]
fn the_other_rows_do_not_change_next_to_an_odd_space_one() {
    let e = editing(&with_sheet(
        "ps1.puff.soft,\"\u{a0}12\"\nps1.puff.hard,45\nanti_dead_zone,30,,\nPS2.PUFF.SOFT , 9 \n",
    ));
    assert_eq!(e.advanced().own_value("ps1.puff.hard"), Some(45.0));
    assert_eq!(e.advanced().own_value("ps2.puff.soft"), Some(9.0));
    assert_eq!(e.advanced_report().errors.len(), 1);
    // The only normalisation note is the one for the usual good row.
    let n = e.normalizations();
    assert_eq!(n.len(), 1, "{n:?}");
    assert_eq!(n[0].key, "ps2.puff.soft");
}

#[test]
fn import_removes_the_unicode_space_and_says_so_in_a_note() {
    // On import the file is rewritten to the canonical form (the `qcm-config` writer would already trim that space on
    // save): it is normalised like an extra space, with its note, and does not go through silently.
    for cell in ODD_SPACES {
        let (text, report) = import_text(&with_cell(cell));
        assert!(
            text.lines().any(|l| l == "ps1.puff.soft,12"),
            "{cell:?}: {text}"
        );
        let warning = report
            .problems
            .iter()
            .find(|p| !p.is_error && p.text().starts_with("ps1.puff.soft:"))
            .unwrap_or_else(|| panic!("{cell:?}: no note: {:?}", report.problems));
        assert!(
            warning.text().contains("extra spaces"),
            "{}",
            warning.text()
        );
        assert_eq!(warning.row, Some(row_of(&text, "ps1.puff.soft,12")));
        // What was imported is already canonical and has no surprises.
        let e = editing(&text);
        assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(12.0));
        assert!(e.advanced_report().errors.is_empty());
    }
}
