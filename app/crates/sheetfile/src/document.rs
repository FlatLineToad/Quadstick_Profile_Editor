// SPDX-License-Identifier: GPL-3.0-or-later
//! The sheets and rows of a profile, read from its grid of cells.
//!
//! The grid is the truth; a [`ProfileDocument`] is a reading of it, made again after every change. A
//! file is a run of sheets. Each sheet starts with a keyword row, then a row for the file name and a
//! row of column headers, then its rows, and ends at a blank line.

use crate::csv::{Grid, write_row};
use crate::issue::{Issue, IssueCode};
use crate::keywords::{
    firmware_reads_keyword, is_exact_side_sheet, is_file_header, is_sheet_keyword, sheet_type,
};

/// The first column that holds an input (C).
const FIRST_INPUT_COLUMN: usize = 2;
/// One past the last column the controller reads (J).
const DEVICE_COLUMNS: usize = 10;
/// The column of the action name (L).
const ACTION_COLUMN: usize = 11;
/// The longest line the controller reads, in bytes, with its line ending.
const MAX_ROW_BYTES: usize = 1023;
/// A cell this long, in UTF-16 units, or longer does not fit in the controller.
const CELL_LIMIT: usize = 64;

/// The kind of a sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SheetType {
    /// A mode: rows that tie an output to inputs.
    ProfileName,
    /// Settings: rows of name and value.
    Preferences,
    /// Infrared codes.
    Infrared,
}

/// One row of a sheet with something in the columns the controller reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Binding {
    /// The row in the file, counting from 1.
    pub row: usize,
    /// Column A, trimmed: the output, or the name of a setting.
    pub output: String,
    /// Column B, trimmed: the function, or the value of a setting.
    pub function: String,
    /// The non-empty cells of columns C to J, trimmed, in column order.
    pub inputs: Vec<String>,
    /// The 0-based column of each entry of `inputs`.
    pub input_cols: Vec<usize>,
    /// Column L, trimmed.
    pub action_name: String,
}

/// One sheet of the file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModeSheet {
    /// The kind of sheet.
    pub sheet_type: SheetType,
    /// Column C of the keyword row, trimmed.
    pub mode_name: String,
    /// Column A of the row under the keyword, trimmed. Only the first sheet has one.
    pub csv_file_name: Option<String>,
    /// Column A of the header row, trimmed (`XBox Outputs`, `Preference`).
    pub header_label: String,
    /// Column C of the header row, trimmed (`usb`, `bluetooth`).
    pub channel: String,
    /// The row of the keyword, counting from 1.
    pub start_row: usize,
    /// The rows of the sheet.
    pub bindings: Vec<Binding>,
}

/// The file as sheets.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ProfileDocument {
    /// The sheets, in file order.
    pub sheets: Vec<ModeSheet>,
    /// Row 1 is a version header.
    pub has_version_header: bool,
    /// B1 of the version header, trimmed.
    pub header_version: String,
    /// C1 of the version header, trimmed.
    pub header_source: String,
    /// D1 of the version header, trimmed.
    pub header_name: String,
}

impl ProfileDocument {
    /// The file name the profile carries inside, if there is a first sheet.
    pub fn csv_file_name(&self) -> Option<&str> {
        self.sheets.first()?.csv_file_name.as_deref()
    }

    /// The row (from 1) of the cell that holds the file name.
    pub fn file_name_cell_row(&self) -> usize {
        self.sheets.first().map_or(2, |s| s.start_row + 1)
    }

    /// The name to show: the one in the version header, or else the name of the first mode.
    pub fn title(&self) -> &str {
        if !self.header_name.is_empty() {
            return &self.header_name;
        }
        self.sheets
            .iter()
            .find(|s| s.sheet_type == SheetType::ProfileName)
            .map_or("", |s| s.mode_name.as_str())
    }

    /// The file name is `name`, whatever the case of its ASCII letters.
    pub(crate) fn is_named(&self, name: &str) -> bool {
        self.csv_file_name()
            .is_some_and(|f| f.eq_ignore_ascii_case(name))
    }
}

/// The cell of a row, or `""` if the row is shorter.
pub(crate) fn cell(row: &[String], col: usize) -> &str {
    row.get(col).map_or("", String::as_str)
}

/// A line with nothing on it: no cells, or one cell of blanks. A row of commas is not one. It is the line that ends the rows
/// of a sheet, as our firmware reads them.
#[must_use]
pub fn is_blank_line(row: &[String]) -> bool {
    match row {
        [] => true,
        [only] => only.trim().is_empty(),
        _ => false,
    }
}

/// The grid indices where a sheet starts.
fn sheet_starts(grid: &Grid, scan_start: usize) -> Vec<usize> {
    let mut starts = Vec::new();
    // The keyword index of the sheet we are inside, if any.
    let mut inside: Option<usize> = None;
    for (index, row) in grid.iter().enumerate().skip(scan_start) {
        // The file name row and the header row belong to the sheet whatever they say.
        if inside.is_some_and(|keyword| index <= keyword + 2) {
            continue;
        }
        let a = cell(row, 0);
        let candidate = is_sheet_keyword(a);
        let b_is_empty = cell(row, 1).trim().is_empty();
        let opens = if inside.is_some() {
            if is_blank_line(row) {
                inside = None;
                continue;
            }
            candidate && firmware_reads_keyword(a) && (is_exact_side_sheet(a) || b_is_empty)
        } else {
            candidate && (firmware_reads_keyword(a) || b_is_empty)
        };
        if opens {
            starts.push(index);
            inside = Some(index);
        }
    }
    starts
}

/// The row has something in the columns the controller reads.
fn has_device_content(row: &[String]) -> bool {
    row.iter()
        .take(DEVICE_COLUMNS)
        .any(|c| !c.trim().is_empty())
}

fn read_binding(row: &[String], number: usize) -> Binding {
    let mut inputs = Vec::new();
    let mut input_cols = Vec::new();
    for col in FIRST_INPUT_COLUMN..DEVICE_COLUMNS {
        let input = cell(row, col).trim();
        if !input.is_empty() {
            inputs.push(input.to_owned());
            input_cols.push(col);
        }
    }
    Binding {
        row: number,
        output: cell(row, 0).trim().to_owned(),
        function: cell(row, 1).trim().to_owned(),
        inputs,
        input_cols,
        action_name: cell(row, ACTION_COLUMN).trim().to_owned(),
    }
}

/// Reads the sheet whose keyword is at `start` and that runs up to `end` (not included).
fn read_sheet(
    grid: &Grid,
    start: usize,
    end: usize,
    first: bool,
    issues: &mut Vec<Issue>,
) -> ModeSheet {
    // The two rows under the keyword are the sheet's whatever they say; the file may end before them.
    let under = |index: usize| grid.get(index).map_or(&[][..], Vec::as_slice);
    let mut sheet = ModeSheet {
        sheet_type: sheet_type(cell(&grid[start], 0)),
        mode_name: cell(&grid[start], 2).trim().to_owned(),
        csv_file_name: first.then(|| cell(under(start + 1), 0).trim().to_owned()),
        header_label: cell(under(start + 2), 0).trim().to_owned(),
        channel: cell(under(start + 2), 2).trim().to_owned(),
        start_row: start + 1,
        bindings: Vec::new(),
    };
    let mut terminated = false;
    for (index, cells) in grid.iter().enumerate().take(end).skip(start + 3) {
        if !has_device_content(cells) {
            terminated |= is_blank_line(cells);
        } else if terminated {
            issues.push(Issue::at(IssueCode::RowAfterModeEnd, 0, index + 1));
        } else {
            sheet.bindings.push(read_binding(cells, index + 1));
        }
    }
    sheet
}

/// A character the controller's reader takes in a cell.
fn is_plain(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ' ' | '-')
}

/// The checks that look at each line of the file on its own.
fn check_lines(grid: &Grid, starts: &[usize], sheets: &[ModeSheet], issues: &mut Vec<Issue>) {
    let mut kind = SheetType::ProfileName;
    let mut keyword = 0;
    let mut next = 0;
    let mut written = String::new();
    for (index, row) in grid.iter().enumerate() {
        if starts.get(next) == Some(&index) {
            kind = sheets[next].sheet_type;
            keyword = index;
            next += 1;
        }
        let number = index + 1;
        if row.iter().any(|c| c.contains(['\n', '\r'])) {
            issues.push(Issue::at(IssueCode::CellLineBreak, 0, number));
        }
        written.clear();
        write_row(&mut written, row);
        if written.len() > MAX_ROW_BYTES {
            issues.push(Issue::at(IssueCode::RowTooLongForDevice, 0, number));
        }
        let version_row = index == 0 && cell(row, 0).starts_with("QuadStick");
        let columns = if kind == SheetType::Preferences {
            2
        } else {
            DEVICE_COLUMNS
        };
        for (col, text) in row.iter().enumerate().take(columns) {
            if !version_row && text.encode_utf16().count() >= CELL_LIMIT {
                issues.push(Issue::at(IssueCode::CellTooLong, col, number));
            }
            if kind != SheetType::Infrared
                && index >= keyword + 2
                && !text.chars().take(CELL_LIMIT).all(is_plain)
            {
                issues.push(Issue::at(IssueCode::UnsupportedCharacter, col, number));
            }
        }
    }
}

/// Reads the grid into sheets, with what is wrong with the shape of the file.
pub(crate) fn project(grid: &Grid) -> (ProfileDocument, Vec<Issue>) {
    let mut document = ProfileDocument::default();
    let mut issues = Vec::new();
    let mut scan_start = 0;
    if let Some(first) = grid.first().filter(|row| is_file_header(cell(row, 0))) {
        document.has_version_header = true;
        document.header_version = cell(first, 1).trim().to_owned();
        document.header_source = cell(first, 2).trim().to_owned();
        document.header_name = cell(first, 3).trim().to_owned();
        scan_start = 1;
    }
    let starts = sheet_starts(grid, scan_start);
    if starts.is_empty() {
        issues.push(Issue::at(IssueCode::NoDeviceSheet, 0, 1));
        return (document, issues);
    }
    if starts[0] != scan_start {
        issues.push(Issue::at(
            IssueCode::RowsBeforeFirstSheet,
            0,
            scan_start + 1,
        ));
    }
    for (i, &start) in starts.iter().enumerate() {
        let end = starts.get(i + 1).copied().unwrap_or(grid.len());
        let sheet = read_sheet(grid, start, end, i == 0, &mut issues);
        if !firmware_reads_keyword(cell(&grid[start], 0)) {
            issues.push(Issue::at(
                IssueCode::InexactSheetKeyword,
                0,
                sheet.start_row,
            ));
        }
        document.sheets.push(sheet);
    }
    check_lines(grid, &starts, &document.sheets, &mut issues);
    (document, issues)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::csv::parse;
    use crate::issue::Severity;

    fn read(text: &str) -> (ProfileDocument, Vec<Issue>) {
        project(&parse(text))
    }

    fn codes(issues: &[Issue]) -> Vec<(IssueCode, &str)> {
        issues.iter().map(|i| (i.code, i.cell.as_str())).collect()
    }

    const ONE: &str =
        "Profile Name,,Game\ngame.csv\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\n";

    #[test]
    fn one_sheet_is_read_field_by_field() {
        let (doc, issues) = read(ONE);
        assert!(issues.is_empty(), "{issues:?}");
        assert!(!doc.has_version_header);
        assert_eq!(doc.sheets.len(), 1);
        let sheet = &doc.sheets[0];
        assert_eq!(sheet.sheet_type, SheetType::ProfileName);
        assert_eq!(sheet.mode_name, "Game");
        assert_eq!(sheet.csv_file_name.as_deref(), Some("game.csv"));
        assert_eq!(sheet.header_label, "XBox Outputs");
        assert_eq!(sheet.channel, "usb");
        assert_eq!(sheet.start_row, 1);
        assert_eq!(
            sheet.bindings,
            vec![Binding {
                row: 4,
                output: "A".into(),
                function: "normal".into(),
                inputs: vec!["mp_center_puff".into()],
                input_cols: vec![2],
                action_name: String::new(),
            }]
        );
        assert_eq!(doc.csv_file_name(), Some("game.csv"));
        assert_eq!(doc.file_name_cell_row(), 2);
        assert_eq!(doc.title(), "Game");
    }

    #[test]
    fn the_version_header_gives_three_fields_and_moves_the_scan() {
        let text = format!(" quadstick configuration , Version 1.5 , src , My Game \n{ONE}");
        let (doc, issues) = read(&text);
        assert!(issues.is_empty(), "{issues:?}");
        assert!(doc.has_version_header);
        assert_eq!(doc.header_version, "Version 1.5");
        assert_eq!(doc.header_source, "src");
        assert_eq!(doc.header_name, "My Game");
        assert_eq!(doc.sheets[0].start_row, 2);
        assert_eq!(doc.file_name_cell_row(), 3);
        assert_eq!(doc.title(), "My Game");
    }

    #[test]
    fn the_title_falls_back_to_the_first_mode() {
        let text =
            "Preferences\n\nPreference,Value\nvolume,10\n\nProfile Name,,Second\n\nX,F,usb\n";
        let (doc, _) = read(text);
        assert_eq!(doc.sheets.len(), 2);
        assert_eq!(doc.sheets[0].sheet_type, SheetType::Preferences);
        assert_eq!(doc.sheets[0].csv_file_name.as_deref(), Some(""));
        assert_eq!(doc.sheets[1].csv_file_name, None);
        assert_eq!(doc.title(), "Second");
        assert_eq!(ProfileDocument::default().title(), "");
        assert_eq!(ProfileDocument::default().file_name_cell_row(), 2);
        assert_eq!(ProfileDocument::default().csv_file_name(), None);
    }

    #[test]
    fn inputs_keep_their_columns_and_k_is_not_read() {
        let text = "Profile Name\nf.csv\nH,F,usb\n A , normal 5 ,lip,,up,,,,,right,note,Jump,more\n,,,,,,,,,,only a note\n";
        let (doc, _) = read(text);
        let b = &doc.sheets[0].bindings;
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].output, "A");
        assert_eq!(b[0].function, "normal 5");
        assert_eq!(b[0].inputs, ["lip", "up", "right"]);
        assert_eq!(b[0].input_cols, [2, 4, 9]);
        assert_eq!(b[0].action_name, "Jump");
    }

    #[test]
    fn a_blank_line_ends_the_sheet_and_a_row_of_commas_does_not() {
        let text =
            "Profile Name\nf.csv\nH,F,usb\nA,normal,lip\n,,,\nB,normal,up\n\nX,normal,down\n";
        let (doc, issues) = read(text);
        assert_eq!(doc.sheets[0].bindings.len(), 2);
        assert_eq!(doc.sheets[0].bindings[1].row, 6);
        assert_eq!(codes(&issues), [(IssueCode::RowAfterModeEnd, "A8")]);
        assert_eq!(issues[0].severity, Severity::Warning);
    }

    #[test]
    fn a_keyword_opens_a_sheet_after_a_blank_line() {
        let text =
            format!("{ONE}\nProfile Name,,Two\n\nXBox Outputs,Function,bluetooth\nB,normal,lip\n");
        let (doc, issues) = read(&text);
        assert!(issues.is_empty(), "{issues:?}");
        assert_eq!(doc.sheets.len(), 2);
        assert_eq!(doc.sheets[1].start_row, 6);
        assert_eq!(doc.sheets[1].mode_name, "Two");
        assert_eq!(doc.sheets[1].channel, "bluetooth");
        assert_eq!(doc.sheets[1].bindings[0].row, 9);
    }

    #[test]
    fn outside_a_sheet_a_lenient_keyword_with_an_empty_b_opens_one() {
        let text = "GTA Profile,,Name\nf.csv\nH,F,usb\nA,normal,lip\n";
        let (doc, issues) = read(text);
        assert_eq!(doc.sheets.len(), 1);
        assert_eq!(codes(&issues), [(IssueCode::InexactSheetKeyword, "A1")]);
        assert_eq!(issues[0].severity, Severity::Error);
        // An output that merely mentions the word, with a function in B, opens nothing.
        let (doc, issues) = read("profile_x,normal,lip\n");
        assert!(doc.sheets.is_empty());
        assert_eq!(codes(&issues), [(IssueCode::NoDeviceSheet, "A1")]);
        // With the exact keyword, B does not matter outside a sheet.
        let (doc, _) = read("Profile Name,x,Name\n");
        assert_eq!(doc.sheets.len(), 1);
    }

    #[test]
    fn inside_a_sheet_only_an_exact_keyword_opens_another_without_a_blank_line() {
        let head = "Profile Name\nf.csv\nH,F,usb\nA,normal,lip\n";
        // Exact keyword and empty B.
        let (doc, _) = read(&format!("{head}Profile Name,,Two\n\nH,F,usb\n"));
        assert_eq!(doc.sheets.len(), 2);
        // Exact keyword with a B: content.
        let (doc, _) = read(&format!("{head}Profile Name,x,Two\n"));
        assert_eq!(doc.sheets.len(), 1);
        assert_eq!(doc.sheets[0].bindings.len(), 2);
        // `Preferences` and `Infrared`, exactly, open even with a B.
        let (doc, _) = read(&format!(
            "{head}Preferences,x\n\nPreference,Value\nInfrared,y\n"
        ));
        assert_eq!(doc.sheets.len(), 3);
        assert_eq!(doc.sheets[2].sheet_type, SheetType::Infrared);
        // A lenient keyword is content while inside a sheet.
        let (doc, _) = read(&format!("{head}GTA Profile\npreferences\n"));
        assert_eq!(doc.sheets.len(), 1);
        assert_eq!(doc.sheets[0].bindings.len(), 3);
    }

    #[test]
    fn the_two_rows_under_a_keyword_cannot_open_or_close_a_sheet() {
        let text = "Profile Name,,One\nProfile Name,,Not a sheet\n\nA,normal,lip\n";
        let (doc, _) = read(text);
        assert_eq!(doc.sheets.len(), 1);
        assert_eq!(doc.sheets[0].csv_file_name.as_deref(), Some("Profile Name"));
        assert_eq!(doc.sheets[0].header_label, "");
        assert_eq!(doc.sheets[0].bindings.len(), 1);
        let (doc, _) = read("Profile Name,,One\n");
        assert_eq!(doc.sheets[0].csv_file_name.as_deref(), Some(""));
        assert_eq!(doc.sheets[0].header_label, "");
    }

    #[test]
    fn rows_before_the_first_sheet_are_reported_once() {
        let (doc, issues) = read(&format!("junk,here\n{ONE}"));
        assert_eq!(doc.sheets[0].start_row, 2);
        assert_eq!(codes(&issues)[0], (IssueCode::RowsBeforeFirstSheet, "A1"));
        let (_, issues) = read(&format!("QuadStick Configuration\n\n{ONE}"));
        assert_eq!(codes(&issues), [(IssueCode::RowsBeforeFirstSheet, "A2")]);
    }

    #[test]
    fn with_no_sheet_the_line_checks_do_not_run() {
        let long = "x".repeat(70);
        let (doc, issues) = read(&format!("{long},é\n"));
        assert!(doc.sheets.is_empty());
        assert_eq!(codes(&issues), [(IssueCode::NoDeviceSheet, "A1")]);
        assert_eq!(codes(&read("").1), [(IssueCode::NoDeviceSheet, "A1")]);
    }

    #[test]
    fn a_line_break_in_a_cell_is_reported_on_its_row() {
        let text = "Profile Name\nf.csv\nH,F,usb\nA,normal,lip,,,,,,,,\"two\nlines\"\n";
        let (_, issues) = read(text);
        assert_eq!(codes(&issues), [(IssueCode::CellLineBreak, "A4")]);
    }

    #[test]
    fn a_row_is_too_long_from_1024_bytes_with_its_line_ending() {
        let row = |n: usize| format!("{ONE}A,normal,lip,,,,,,,,{}\n", "n".repeat(n));
        // "A,normal,lip,,,,,,,," is 20 bytes; 1001 more make 1021, plus CRLF 1023.
        assert!(read(&row(1001)).1.is_empty());
        assert_eq!(
            codes(&read(&row(1002)).1),
            [(IssueCode::RowTooLongForDevice, "A5")]
        );
    }

    #[test]
    fn a_cell_of_64_units_is_too_long_except_in_the_version_row() {
        let c63 = "a".repeat(63);
        let c64 = "a".repeat(64);
        assert!(read(&format!("{ONE}A,normal,{c63}\n")).1.is_empty());
        assert_eq!(
            codes(&read(&format!("{ONE}A,normal,{c64}\n")).1),
            [(IssueCode::CellTooLong, "C5")]
        );
        // Columns K and beyond are not the controller's.
        assert!(
            read(&format!("{ONE}A,normal,lip,,,,,,,,{c64}\n"))
                .1
                .is_empty()
        );
        // The version row is exempt.
        assert!(
            read(&format!("QuadStick Configuration {c64},v,,{c64}\n{ONE}"))
                .1
                .is_empty()
        );
        // But a lower-case header is not.
        assert_eq!(
            codes(&read(&format!("quadstick configuration {c64}\n{ONE}")).1),
            [(IssueCode::CellTooLong, "A1")]
        );
        // In a preferences sheet only A and B count.
        let prefs = format!("Preferences\n\nPreference,Value\nvolume,10,{c64}\n{c64},1\n");
        assert_eq!(codes(&read(&prefs).1), [(IssueCode::CellTooLong, "A5")]);
    }

    #[test]
    fn odd_characters_are_reported_from_the_header_row_down() {
        // Keyword and file name rows are exempt; the header row is not.
        let text = "Profile Name,,Año\nñ.csv\nH (x),F,usb\nA,normal,lip\tx\nB,normal,\u{a0}up\n";
        let (_, issues) = read(text);
        assert_eq!(
            codes(&issues),
            [
                (IssueCode::UnsupportedCharacter, "A3"),
                (IssueCode::UnsupportedCharacter, "C4"),
                (IssueCode::UnsupportedCharacter, "C5"),
            ]
        );
        // Only the first 64 characters are looked at, and a long cell gets both findings in order.
        let cell = format!("{}é", "a".repeat(64));
        assert_eq!(
            codes(&read(&format!("{ONE}A,normal,{cell}\n")).1),
            [(IssueCode::CellTooLong, "C5")]
        );
        let cell = format!("é{}", "a".repeat(64));
        assert_eq!(
            codes(&read(&format!("{ONE}A,normal,{cell}\n")).1),
            [
                (IssueCode::CellTooLong, "C5"),
                (IssueCode::UnsupportedCharacter, "C5")
            ]
        );
        // Infrared sheets are free.
        let ir = format!("{ONE}\nInfrared\n\nCommand Name,Code\nir_play,0000 006D (x)\n");
        assert!(read(&ir).1.is_empty());
    }

    #[test]
    fn issues_come_per_sheet_and_then_per_line() {
        let text = "x\ngta profile,,One\nf.csv\nH,F,usb\nA,normal,lip\n\nB,normal,é\n";
        let (_, issues) = read(text);
        assert_eq!(
            codes(&issues),
            [
                (IssueCode::RowsBeforeFirstSheet, "A1"),
                (IssueCode::RowAfterModeEnd, "A7"),
                (IssueCode::InexactSheetKeyword, "A2"),
                (IssueCode::UnsupportedCharacter, "C7"),
            ]
        );
    }
}
