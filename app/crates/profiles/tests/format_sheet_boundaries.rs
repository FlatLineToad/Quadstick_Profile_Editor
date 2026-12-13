//! Cases that `cargo mutants` found uncovered in `src/format.rs` (the case table of the two readers is in its unit tests).
//!
//! 1. The preferences sheet that the controller and the app close on the same row is NOT reported as "finished early"
//!    (the guard in `preference_differences`: with `true` a false problem was also reported every time another
//!    sheet changed what the controller applies).
//! 2. A sheet whose closing blank line is the LAST row of the file (`seen_sheets`: the search range for the
//!    blank reaches the last row).

use profiles::{Editing, Problem};

fn profile(extra: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.5,,Test\r\nProfile Name,,Mode one\r\ntest.csv\r\nXBox Outputs,Function,usb\r\nA,normal,mp_center_puff\r\n{extra}"
    )
}

fn problems(text: &str) -> Vec<Problem> {
    Editing::new(text, None)
        .unwrap_or_else(|e| panic!("{e}: {text:?}"))
        .format_problems()
}

#[test]
fn a_preferences_sheet_both_close_on_the_same_row_is_not_reported_as_ended_early() {
    // The first `Preferences` (row 7) is closed by both at the blank line on row 11. The second
    // (`Preferences2`, row 12) is read by the controller only as preferences, and its `sip_threshold` changes what it applies.
    let text = profile(
        "\r\nPreferences,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,45,percent,,\r\n\r\nPreferences2,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_threshold,30,percent,,\r\n",
    );
    let p = problems(&text);
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(p[0].row, Some(12), "{p:?}");
    assert!(
        p[0].text()
            .contains("The controller reads the sheet at row 12"),
        "{}",
        p[0].text()
    );
}

#[test]
fn a_blank_line_that_closes_the_last_sheet_on_the_last_row_closes_it_for_both() {
    // The file ends in a blank line that closes mode 1 for the controller and for the app.
    for blank_ending in ["\r\n", "\r\n\r\n", "\r\n \r\n"] {
        let text = profile(blank_ending);
        let p = problems(&text);
        assert!(p.is_empty(), "{blank_ending:?}: {p:?}");
    }
}

#[test]
fn the_controller_ends_the_sheet_one_row_before_the_blank_line_that_closes_it_for_the_app() {
    // The app closes the `Preferences` on row 7 at the blank line on row 12; the controller, on row 11, where
    // `Preferences2` opens another preferences sheet (and reads the `sip_threshold` on row 14 from it). With the blank
    // row stuck to the `Preferences2` one, an off-by-one error when looking for the app's closing removes the warning.
    let text = profile(
        "\r\nPreferences,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,45,percent,,\r\nPreferences2,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_threshold,30,percent,,\r\n",
    );
    let p = problems(&text);
    assert_eq!(p.len(), 1, "{p:?}");
    assert!(
        p[0].text()
            .contains("The controller ends the preferences sheet from row 7 at row 11"),
        "{p:?}"
    );
    // And it says what the controller reads in that cell (`cell_in`): without that text the warning explains nothing.
    assert!(p[0].text().contains("(\"Preferences2\")"), "{p:?}");
}

#[test]
fn a_quoted_cell_with_double_quotes_is_read_as_the_firmware_reads_it() {
    // The controller runs as mode 1 the sheet on row 2, whose A cell is ` Profile "Name"` in quotes (the writer
    // strips the space); the app does not see it as a sheet (leading space and a filled B). The text shows what the controller reads in
    // that cell, keeping the inner double quote (`split`: `""` inside quotes is one quote).
    let text = "QuadStick Configuration,Version 1.5,,Test\r\n\" Profile \"\"Name\"\"\",x,Two\r\ntwo.csv\r\nXBox Outputs,Function,usb\r\nA,normal,mp_center_puff\r\n\r\nProfile Name,,Three\r\nthree.csv\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n";
    let p = problems(text);
    assert_eq!(p.len(), 1, "{p:?}");
    assert!(
        p[0].text().contains("(cell A2: \"Profile \"Name\"\")"),
        "{}",
        p[0].text()
    );
}

#[test]
fn the_bad_channel_of_a_mode_1_that_starts_on_row_3_is_pointed_at_in_cell_c5() {
    // A blank row before mode 1: the channel is two rows below the name (C5), not on the usual C4.
    let text = "QuadStick Configuration,Version 1.5,,Test\r\n\r\nProfile Name,,Mode one\r\ntest.csv\r\nXBox Outputs,Function,bluetooth\r\nA,normal,mp_center_puff\r\n";
    let p = problems(text);
    assert_eq!(p.len(), 1, "{p:?}");
    assert!(p[0].is_error);
    assert_eq!((p[0].row, p[0].cell.as_str()), (Some(5), "C5"), "{p:?}");
    assert!(
        p[0].text().contains("(cell C5) is \"bluetooth\""),
        "{}",
        p[0].text()
    );

    // If the channel row is one of the long ones (exceeds the one-line cap), it was already reported through it: the channel is not repeated.
    let long = format!("XBox Outputs,Function,bluetooth,{}", "x".repeat(1_100));
    let text = format!(
        "QuadStick Configuration,Version 1.5,,Test\r\n\r\nProfile Name,,Mode one\r\ntest.csv\r\n{long}\r\nA,normal,mp_center_puff\r\n"
    );
    let p = problems(&text);
    assert!(p.iter().all(|q| !q.text().contains("cell C5")), "{p:?}");
}
