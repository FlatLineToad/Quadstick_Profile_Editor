// SPDX-License-Identifier: GPL-3.0-or-later
//! The editing operations of a profile. Rows count from 1, columns from 0.

use sheetfile::{NOTE_COLUMN, ProfileFile};

const ONE: &str = "Profile Name,,Game\ngame.csv\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\nB,normal,lip\n";
const TWO: &str = "Profile Name,,One\ngame.csv\nXBox Outputs,Function,usb\nA,normal,lip\n\nProfile Name,,Two\n\nXBox Outputs,Function,usb\nB,normal,lip\n";

fn rows(p: &ProfileFile) -> Vec<String> {
    p.grid.iter().map(|r| r.join(",")).collect()
}

fn outputs(p: &ProfileFile, sheet: usize) -> Vec<&str> {
    p.document.sheets[sheet]
        .bindings
        .iter()
        .map(|b| b.output.as_str())
        .collect()
}

#[test]
fn set_cell_stores_the_value_raw_and_grows_the_grid() {
    let mut p = ProfileFile::load(ONE);
    assert_eq!(NOTE_COLUMN, 10);
    assert!(!p.set_cell(0, 0, "x".to_owned()));
    assert!(!p.dirty());
    assert!(p.set_cell(4, NOTE_COLUMN, " a note ".to_owned()));
    assert_eq!(p.grid[3].len(), 11);
    assert_eq!(p.grid[3][10], " a note ");
    assert_eq!(p.get_cell(4, 10), "a note");
    assert!(p.set_cell(8, 1, "far".to_owned()));
    assert_eq!(p.grid.len(), 8);
    assert!(p.grid[5].is_empty() && p.grid[6].is_empty());
    assert_eq!(p.grid[7], ["", "far"]);
}

#[test]
fn set_cell_reads_the_profile_again_even_for_the_same_value() {
    let mut p = ProfileFile::load(ONE);
    // A direct edit of the grid is not seen...
    p.grid[3][0] = "X".to_owned();
    assert_eq!(outputs(&p, 0), ["A", "B"]);
    // ...until a cell is set, even to what it already holds.
    assert!(p.set_cell(1, 0, "Profile Name".to_owned()));
    assert!(p.dirty());
    assert_eq!(outputs(&p, 0), ["X", "B"]);
}

#[test]
fn issues_follow_every_edit() {
    let mut p = ProfileFile::load(ONE);
    assert!(p.issues.is_empty(), "{:?}", p.issues);
    p.set_cell(4, 2, "ñ".to_owned());
    assert!(p.issues.iter().any(|i| i.cell == "C4"));
    p.set_cell(4, 2, "lip".to_owned());
    assert!(p.issues.is_empty());
}

#[test]
fn the_action_name_rules() {
    assert!(ProfileFile::is_legal_action_name("Jump"));
    assert!(ProfileFile::is_legal_action_name(&"a".repeat(40)));
    assert!(!ProfileFile::is_legal_action_name(&"a".repeat(41)));
    assert!(!ProfileFile::is_legal_action_name("   "));
    // It must not look like an output, in either naming, with `_` for the spaces and in any case.
    assert!(!ProfileFile::is_legal_action_name("circle"));
    assert!(!ProfileFile::is_legal_action_name("LEFT BUMPER"));
    assert!(!ProfileFile::is_legal_action_name(" mouse left "));
    assert!(!ProfileFile::is_legal_action_name("a"));
    assert!(ProfileFile::is_legal_action_name("left bumpers"));
}

#[test]
fn set_output_writes_the_output_the_name_and_the_heading() {
    let mut p = ProfileFile::load(ONE);
    assert!(p.set_output(4, "X", " Jump "));
    assert_eq!(p.get_cell(4, 0), "X");
    assert_eq!(p.get_cell(4, 11), "Jump");
    assert_eq!(p.get_cell(3, 11), "Action");
    assert_eq!(p.document.sheets[0].bindings[0].action_name, "Jump");
    assert!(p.dirty());
    // The same again is nothing to do.
    p.mark_clean();
    assert!(!p.set_output(4, "X", "Jump"));
    assert!(!p.dirty());
    // A heading that is already there is kept.
    p.set_cell(3, 11, "Mine".to_owned());
    assert!(p.set_output(5, "Y", "Run"));
    assert_eq!(p.get_cell(3, 11), "Mine");
    // Without a name, only the output changes and the name is cleared.
    assert!(p.set_output(5, "B", ""));
    assert_eq!(p.get_cell(5, 11), "");
    assert!(!p.set_output(0, "B", ""));
}

#[test]
fn set_output_refuses_a_bad_or_taken_name() {
    let mut p = ProfileFile::load(TWO);
    assert!(!p.set_output(4, "A", "circle"));
    assert!(p.set_output(4, "A", "Jump"));
    p.mark_clean();
    // The same name for another output, in any mode and in any case, is taken.
    assert!(!p.set_output(9, "B", "JUMP"));
    assert!(!p.set_output(9, "B", "jump"));
    assert!(!p.dirty());
    // For the same output it is fine.
    assert!(p.set_output(9, "A", "jump"));
    // And case folding goes beyond ASCII.
    assert!(p.set_output(4, "A", "Ñu"));
    assert!(p.set_output(9, "A", "Other"));
    assert!(!p.set_output(9, "B", "ñU"));
}

#[test]
fn set_output_names_only_rows_of_a_mode() {
    let mut p = ProfileFile::load(&format!(
        "{ONE}\nPreferences\n\nPreference,Value\nvolume,10\n"
    ));
    assert!(!p.set_output(10, "volume", "Loud"));
    assert!(p.set_output(10, "brightness", ""));
    assert_eq!(p.get_cell(10, 0), "brightness");
    // Above the first sheet there is no mode either.
    let mut p = ProfileFile::load(&format!("QuadStick Configuration\n{ONE}"));
    assert!(!p.set_output(1, "x", "Name"));
}

#[test]
fn a_new_row_goes_after_the_last_row_of_the_sheet() {
    let text = "Profile Name,,One\ng.csv\nH,F,usb\nA,normal,lip\n,,,,,,,,,,only a note\n\nPreferences\n\nPreference,Value\n";
    let mut p = ProfileFile::load(text);
    assert_eq!(p.add_binding_row(0), Some(5));
    assert_eq!(p.grid[4], ["", "normal", ""]);
    assert_eq!(p.grid[5][10], "only a note");
    // A sheet with no rows gets it right under its header row; other sheets get name and value.
    assert_eq!(p.add_binding_row(1), Some(11));
    assert_eq!(p.grid[10], ["", "0"]);
    assert_eq!(p.add_binding_row(2), None);
    // Past the end of the grid there is nowhere to insert.
    let mut short = ProfileFile::load("Profile Name\n");
    assert_eq!(short.add_binding_row(0), None);
    assert!(!short.dirty());
}

#[test]
fn appended_sheet_rows_land_after_one_empty_line() {
    let mut p = ProfileFile::load(ONE);
    let n = p.grid.len();
    let new: Vec<Vec<String>> = [
        vec!["Profile Name", "", "Two"],
        vec![],
        vec!["XBox Outputs", "Function", "usb"],
    ]
    .iter()
    .map(|r| r.iter().map(|c| (*c).to_owned()).collect())
    .collect();
    assert_eq!(p.append_sheet_rows(&new), Some(1));
    assert!(p.grid[n].is_empty());
    assert_eq!(p.grid[n + 1][0], "Profile Name");
    assert_eq!(p.document.sheets[1].mode_name, "Two");
    assert_eq!(p.append_sheet_rows(&[vec!["A".to_owned()]]), None);
    assert_eq!(p.append_sheet_rows(&[]), None);
    assert_eq!(p.append_sheet_rows(&[vec![]]), None);
    // An empty grid gets no empty line first.
    let mut empty = ProfileFile::load("");
    assert_eq!(empty.append_sheet_rows(&new), Some(0));
    assert_eq!(empty.grid.len(), 3);
}

#[test]
fn a_preferences_sheet_is_added_once_and_with_no_line_before_it() {
    let mut p = ProfileFile::load(&format!("{ONE}\n"));
    let n = p.grid.len();
    assert_eq!(p.add_preferences_sheet(), Some(1));
    assert_eq!(p.grid.len(), n + 3);
    assert_eq!(p.grid[n], ["Preferences"]);
    assert!(p.grid[n + 1].is_empty());
    assert_eq!(
        p.grid[n + 2],
        ["Preference", "Value", "Units", "Description"]
    );
    assert_eq!(p.add_preferences_sheet(), None);
}

#[test]
fn rows_move_as_a_block_before_or_after_the_anchor() {
    let text = "a\nb\nc\nd\ne\n";
    let moved = |from: &[usize], anchor: usize, after: bool| {
        let mut p = ProfileFile::load(text);
        let ok = if after {
            p.move_rows_after(from, anchor)
        } else {
            p.move_rows_before(from, anchor)
        };
        (ok, rows(&p).join(""))
    };
    assert_eq!(moved(&[4, 2], 1, false), (true, "bdace".to_owned()));
    assert_eq!(moved(&[1, 2], 4, true), (true, "cdabe".to_owned()));
    assert_eq!(moved(&[1, 5], 3, false), (true, "baecd".to_owned()));
    assert_eq!(moved(&[1, 5, 5, 3, 9], 3, true), (true, "bcaed".to_owned()));
    assert_eq!(moved(&[1], 5, true), (true, "bcdea".to_owned()));
    assert_eq!(moved(&[3], 3, false), (false, "abcde".to_owned()));
    assert_eq!(moved(&[1], 0, false), (false, "abcde".to_owned()));
    assert_eq!(moved(&[1], 6, true), (false, "abcde".to_owned()));
    assert_eq!(moved(&[0, 9], 2, true), (false, "abcde".to_owned()));
}

#[test]
fn rows_are_deleted_by_number() {
    let mut p = ProfileFile::load("a\nb\nc\nd\n");
    assert!(p.delete_rows(&[4, 1, 1, 0, 9]));
    assert_eq!(rows(&p), ["b", "c"]);
    assert!(!p.delete_rows(&[0, 3]));
    assert!(!p.delete_rows(&[]));
    assert!(p.delete_row(1));
    assert!(!p.delete_row(0));
    assert!(!p.delete_row(2));
    assert_eq!(rows(&p), ["c"]);
}

#[test]
fn deleting_a_later_mode_removes_its_rows() {
    let mut p = ProfileFile::load(TWO);
    assert!(p.delete_mode(1));
    assert_eq!(
        p.to_csv_text(),
        "Profile Name,,One\r\ngame.csv\r\nXBox Outputs,Function,usb\r\nA,normal,lip\r\n\r\n"
    );
    // The only mode stays.
    assert!(!p.delete_mode(0));
    assert!(!p.delete_mode(1));
}

#[test]
fn deleting_the_first_mode_hands_its_file_name_on() {
    let mut p = ProfileFile::load(&format!(
        "QuadStick Configuration,v\n{}",
        TWO.replace("game.csv", " game.csv ")
    ));
    assert!(p.delete_mode(0));
    assert_eq!(
        p.to_csv_text(),
        "QuadStick Configuration,v\r\nProfile Name,,Two\r\ngame.csv\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n"
    );
    assert_eq!(p.grid[2], [" game.csv "]);
    assert_eq!(p.document.csv_file_name(), Some("game.csv"));
    // A file name row that has cells only has its first one replaced.
    let mut p = ProfileFile::load(&TWO.replace("Two\n\n", "Two\nold.csv,keep\n"));
    assert!(p.delete_mode(0));
    assert_eq!(p.grid[1], ["game.csv", "keep"]);
}

#[test]
fn what_delete_mode_refuses() {
    let text = format!(
        "{TWO}\nInfrared\n\nCommand Name,Code\n\nPreferences\n\nPreference,Value\nvolume,1\n"
    );
    let mut p = ProfileFile::load(&text);
    assert_eq!(p.document.sheets.len(), 4);
    assert!(!p.delete_mode(2));
    assert!(!p.delete_mode(7));
    assert!(!p.dirty());
    assert!(p.delete_mode(3));
    assert_eq!(p.document.sheets.len(), 3);
    // The first sheet cannot go when the next has no row for the file name.
    let mut p = ProfileFile::load("Preferences\n\nPreference,Value\n\nProfile Name");
    assert_eq!(p.document.sheets.len(), 2);
    assert!(!p.delete_mode(0));
    let mut p = ProfileFile::load("Preferences\n\nPreference,Value\n\nProfile Name\n\n");
    assert!(p.delete_mode(0));
    assert_eq!(
        p.grid,
        [vec!["Profile Name".to_owned()], vec![String::new()]]
    );
    // A lone preferences sheet has no next sheet at all.
    let mut p = ProfileFile::load("Preferences\n\nPreference,Value\n");
    assert!(!p.delete_mode(0));
}
