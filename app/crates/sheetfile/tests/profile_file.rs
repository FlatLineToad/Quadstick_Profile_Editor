// SPDX-License-Identifier: GPL-3.0-or-later
//! Loading a profile, its text form and making it one the controller reads.

use sheetfile::{ProfileFile, SheetType};

const ONE: &str =
    "Profile Name,,Game\ngame.csv\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\n";
const TWO: &str = "Profile Name,,One\ngame.csv\nXBox Outputs,Function,usb\nA,normal,lip\n\nProfile Name,,Two\n\nXBox Outputs,Function,usb\nB,normal,lip\n";

#[test]
fn load_keeps_the_raw_cells_and_is_clean() {
    let p =
        ProfileFile::load("Profile Name,, Game \r\n game.csv \r\nH,F,usb\r\n A ,normal,lip\r\n");
    assert!(!p.dirty());
    assert_eq!(p.grid[0][2], " Game ");
    assert_eq!(p.grid[3][0], " A ");
    assert_eq!(p.document.sheets[0].mode_name, "Game");
    assert_eq!(p.document.csv_file_name(), Some("game.csv"));
    assert_eq!(p.get_cell(4, 0), "A");
    assert_eq!(p.get_cell(0, 0), "");
    assert_eq!(p.get_cell(99, 0), "");
    assert_eq!(p.get_cell(1, 99), "");
}

#[test]
fn the_text_trims_the_controllers_columns_and_keeps_the_notes() {
    let p = ProfileFile::load(" A\u{a0}, normal ,\tlip ,,,,,,,, a note , Jump ,  m\n");
    assert_eq!(
        p.to_csv_text(),
        "A,normal,lip,,,,,,,, a note , Jump ,  m\r\n"
    );
    // The grid itself is untouched.
    assert_eq!(p.grid[0][0], " A\u{a0}");
}

#[test]
fn line_breaks_inside_a_cell_become_one_space() {
    let p = ProfileFile::load("\"a\r\nb\",x,,,,,,,,,\" one\n\n two \"\n\"a\n  \nb\"\n");
    assert_eq!(p.to_csv_text(), "a b,x,,,,,,,,,one two\r\na  b\r\n");
}

#[test]
fn empty_rows_and_trailing_cells_are_written_as_they_are() {
    let p = ProfileFile::load("a,,\n\n,,\nb\n");
    assert_eq!(p.to_csv_text(), "a,,\r\n\r\n,,\r\nb\r\n");
}

#[test]
fn a_profile_ready_for_the_controller_is_left_alone() {
    let text = format!("QuadStick Configuration,Version 1.5,,game\n{TWO}");
    let mut p = ProfileFile::load(&text);
    let before = p.to_csv_text();
    assert!(!p.normalize_for_device_csv());
    assert!(!p.dirty());
    assert_eq!(p.to_csv_text(), before);
}

#[test]
fn normalizing_adds_the_version_header_named_after_the_file() {
    let mut p = ProfileFile::load(ONE);
    assert!(p.normalize_for_device_csv());
    assert!(p.dirty());
    assert!(
        p.to_csv_text()
            .starts_with("QuadStick Configuration,Version 1.5,,game\r\nProfile Name,,Game\r\n")
    );
    assert!(p.document.has_version_header);
    assert_eq!(p.document.header_name, "game");
    assert_eq!(p.document.sheets[0].start_row, 2);
    assert_eq!(p.document.file_name_cell_row(), 3);
    assert!(!p.normalize_for_device_csv());
}

#[test]
fn the_header_name_drops_folders_and_the_extension() {
    let name = |file: &str| {
        let mut p = ProfileFile::load(&format!("Profile Name\n{file}\nH,F,usb\n"));
        p.normalize_for_device_csv();
        p.grid[0][3].clone()
    };
    assert_eq!(name("dir/sub\\my.game.csv"), "my.game");
    assert_eq!(name(".csv"), "");
    assert_eq!(name(""), "");
    assert_eq!(name("plain"), "plain");
    let mut none = ProfileFile::load("just,a,row\n");
    assert!(none.normalize_for_device_csv());
    assert_eq!(
        none.grid[0],
        ["QuadStick Configuration", "Version 1.5", "", "config"]
    );
}

#[test]
fn normalizing_fixes_the_spelling_of_the_header_and_keeps_the_rest() {
    let mut p = ProfileFile::load(&format!("  quadstick CONFIGURATIONñ x,v,,Name\n{ONE}"));
    assert!(p.normalize_for_device_csv());
    assert_eq!(p.grid[0][0], "QuadStick Configurationñ x");
    assert_eq!(p.document.header_name, "Name");
    // Leading blanks alone are not a reason to touch it.
    let mut p = ProfileFile::load(&format!("  QuadStick Configuration,v\n{ONE}"));
    assert!(!p.normalize_for_device_csv());
    assert_eq!(p.grid[0][0], "  QuadStick Configuration");
    // A look-alike is not a header: a real one is added above it, and nothing panics.
    let mut p = ProfileFile::load(&format!("\u{212A}uadStick Configuration\n{ONE}"));
    assert!(p.normalize_for_device_csv());
    assert_eq!(p.grid[0][0], "QuadStick Configuration");
    assert_eq!(p.grid[1][0], "\u{212A}uadStick Configuration");
}

#[test]
fn normalizing_puts_an_empty_line_before_each_later_sheet() {
    // Two sheets with no line between them, and a third after a row of commas.
    let text = "QuadStick Configuration\nProfile Name,,One\ng.csv\nH,F,usb\nA,normal,lip\nProfile Name,,Two\n\nH,F,usb\n\n,,\nPreferences\n\nPreference,Value\n";
    let mut p = ProfileFile::load(text);
    assert_eq!(p.document.sheets.len(), 3);
    assert!(p.normalize_for_device_csv());
    assert_eq!(
        p.to_csv_text(),
        "QuadStick Configuration\r\nProfile Name,,One\r\ng.csv\r\nH,F,usb\r\nA,normal,lip\r\n\r\nProfile Name,,Two\r\n\r\nH,F,usb\r\n\r\n\r\nPreferences\r\n\r\nPreference,Value\r\n"
    );
    assert_eq!(p.document.sheets.len(), 3);
    assert_eq!(p.document.sheets[1].start_row, 7);
    assert_eq!(p.document.sheets[2].sheet_type, SheetType::Preferences);
    assert!(!p.normalize_for_device_csv());
}

#[test]
fn mark_clean_only_clears_the_flag() {
    let mut p = ProfileFile::load(ONE);
    assert!(p.set_cell(4, 0, "B".to_owned()));
    assert!(p.dirty());
    let text = p.to_csv_text();
    p.mark_clean();
    assert!(!p.dirty());
    assert_eq!(p.to_csv_text(), text);
    let copy = p.clone();
    assert_eq!(copy.document, p.document);
    assert_eq!(copy.issues, p.issues);
}

#[test]
fn the_template_loads_as_one_mode() {
    let p = ProfileFile::load(sheetfile::vocab::default_template());
    assert_eq!(p.document.sheets.len(), 1);
    assert_eq!(p.document.sheets[0].bindings.len(), 26);
    assert_eq!(p.document.sheets[0].header_label, "XBox Outputs");
    assert_eq!(p.document.sheets[0].channel, "usb");
    assert_eq!(p.document.csv_file_name(), Some("default.csv"));
}
