//! The open profile as a spreadsheet: every sheet of the CSV with its rows, cell by cell ([`SheetView`]), the edits that
//! address the grid by row and column ([`GridOp`]) and the words each column offers ([`vocabulary`]).
//!
//! `sheet_views` and the vocabulary are brought from `qsprofiles/crates/core/src/editor.rs` (`sheet_views` and `vocab`),
//! adapted to this app's types.
//!
//! An edit is done on a copy of the profile and kept only if the result can be opened again ([`Editing::new`]) and the
//! file-name cell (column A of [`ProfileDocument::file_name_cell_row`], which the app manages) is left as it was. The
//! rest is allowed, even what the controller will not run: that shows as a problem of the profile.
//!
//! [`ProfileDocument::file_name_cell_row`]: sheetfile::ProfileDocument::file_name_cell_row

use std::collections::BTreeSet;
use std::sync::OnceLock;

use protocol::Capabilities;
use serde::{Deserialize, Serialize};
use sheetfile::vocab::{LEGACY_INPUTS, functions_in_firmware_order};
use sheetfile::{ProfileFile, SheetType, is_blank_line, load_preferences, load_validation};

use crate::grid::{INPUT_COLUMNS, as_u32, last_row};
use crate::{Editing, GridReason, ProfileError, prefs};

/// The columns a sheet row shows and the grid edits reach: A to L.
pub const COLUMNS: usize = 12;

/// A sheet of the profile as the sheet view shows it: its rows, from its keyword row to the row before the next sheet's
/// (the rows above the first sheet, such as the version header, go with the first one), so every row of the CSV is in
/// exactly one sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SheetView {
    /// The sheet's position in the file, from 0.
    pub index: u32,
    pub kind: SheetKind,
    /// A mode's name (cell C of its `Profile Name` row, possibly empty); for any other sheet, its keyword as written
    /// (`Preferences`, `Infrared`).
    pub name: String,
    /// The mode's number (from 1, the N-th `Profile Name` sheet, as [`crate::ModeView::n`]) if the sheet is a mode.
    pub mode: Option<u32>,
    pub rows: Vec<SheetRow>,
}

/// What a sheet is. In JSON, `"mode"`, `"preferences"` or `"other"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum SheetKind {
    /// A `Profile Name` sheet.
    Mode,
    /// The `Preferences` sheet.
    Preferences,
    /// Any other sheet: `Infrared`.
    Other,
}

/// A row of the CSV in the sheet view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SheetRow {
    /// The row's number in the CSV, from 1: the one [`GridOp`] takes.
    pub row: u32,
    /// Its cells A to L ([`COLUMNS`]), as written; empty where the row has none. The cells after L are kept, not shown.
    pub cells: Vec<String>,
    /// Its cell A is the file name the app manages: it cannot be changed from the sheet, and the row cannot be deleted or
    /// moved.
    pub file_name_row: bool,
}

/// An edit of the sheet view, by row (from 1) and column (from 0, A to L). In JSON the variant goes in `type`:
/// `{"type":"set_cell","row":4,"col":0,"value":"Y"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum GridOp {
    /// Writes `value` in a cell, as it is.
    SetCell { row: u32, col: u32, value: String },
    /// Writes a block of cells (`cells`, row by row) with its top left corner at `row` and `col`. The rows that run past
    /// the last row of the sheet `row` is in are added at its end, empty but for what is pasted.
    Paste {
        row: u32,
        col: u32,
        cells: Vec<Vec<String>>,
    },
    /// Inserts an empty row right after row `after`, in its sheet.
    InsertRow { after: u32 },
    /// Deletes the rows.
    DeleteRows { rows: Vec<u32> },
    /// Moves the rows, as a block in their file order, right before row `before`; one past the last row moves them to the
    /// end of the file.
    MoveRows { rows: Vec<u32>, before: u32 },
}

impl GridOp {
    /// The edit reorders rows: then any row or mode may now have another number, whatever the layout says
    /// ([`crate::Layout::renumbered`] only sees rows added or removed).
    #[must_use]
    pub fn reorders(&self) -> bool {
        matches!(self, Self::MoveRows { .. })
    }
}

/// The words each column of the sheet offers: `by_column[0]` is A, up to L ([`COLUMNS`] lists).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SheetVocabulary {
    pub by_column: Vec<Vec<VocabWord>>,
}

/// A word of the QuadStick format that a column offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct VocabWord {
    pub word: String,
    /// This controller runs it; if not, the sheet offers it marked as one it does not run.
    pub runs: bool,
}

/// The sheets of the profile as the sheet view shows them, every CSV row in exactly one. A grid with no sheet at all
/// (which [`Editing`] never holds) shows as one sheet of kind [`SheetKind::Other`] holding every row, so nothing is hidden.
pub(crate) fn sheet_views(profile: &ProfileFile) -> Vec<SheetView> {
    let grid = &profile.grid;
    let sheets = &profile.document.sheets;
    let file_name_row = (!sheets.is_empty()).then(|| profile.document.file_name_cell_row());
    let row_view = |r: usize| SheetRow {
        row: as_u32(r),
        cells: (0..COLUMNS)
            .map(|c| {
                grid.get(r - 1)
                    .and_then(|row| row.get(c))
                    .cloned()
                    .unwrap_or_default()
            })
            .collect(),
        file_name_row: Some(r) == file_name_row,
    };
    if sheets.is_empty() {
        return vec![SheetView {
            index: 0,
            kind: SheetKind::Other,
            name: String::new(),
            mode: None,
            rows: (1..=grid.len()).map(row_view).collect(),
        }];
    }
    let mut modes = 0;
    sheets
        .iter()
        .enumerate()
        .map(|(i, sheet)| {
            let (kind, name, mode) = match sheet.sheet_type {
                SheetType::ProfileName => {
                    modes += 1;
                    (SheetKind::Mode, sheet.mode_name.clone(), Some(modes))
                }
                SheetType::Preferences => (SheetKind::Preferences, keyword(profile, i), None),
                SheetType::Infrared => (SheetKind::Other, keyword(profile, i), None),
            };
            let (first, last) = sheet_rows(profile, i);
            SheetView {
                index: as_u32(i),
                kind,
                name,
                mode,
                rows: (first..=last).map(row_view).collect(),
            }
        })
        .collect()
}

/// The keyword of sheet `i` as written in cell A of its first row, trimmed.
fn keyword(profile: &ProfileFile, i: usize) -> String {
    profile
        .get_cell(profile.document.sheets[i].start_row, 0)
        .to_owned()
}

/// The first and last rows (from 1) of sheet `i` in the sheet view: from its keyword row (from row 1 for the first sheet)
/// to the row before the next sheet's keyword, or to the end of the file.
fn sheet_rows(profile: &ProfileFile, i: usize) -> (usize, usize) {
    let first = if i == 0 {
        1
    } else {
        profile.document.sheets[i].start_row.max(1)
    };
    (first, last_row(profile, i).min(profile.grid.len()))
}

/// The last row (from 1) of the sheet that row `row` is in, in the sheet view.
fn last_row_of_sheet(profile: &ProfileFile, row: usize) -> usize {
    (0..profile.document.sheets.len())
        .map(|i| sheet_rows(profile, i))
        .find(|&(first, last)| (first..=last).contains(&row))
        .map_or(profile.grid.len(), |(_, last)| last)
}

/// `profile` with the edit `op` applied, if it changes something (`None` if it leaves the grid as it is).
///
/// Fails, and nothing is applied, if a row or a column is not in the profile ([`GridReason::NoSuchRow`],
/// [`GridReason::NoSuchColumn`]), if the edit touches the file-name cell, deletes or moves its row or leaves another value
/// in it ([`GridReason::ProtectedCell`]), or if the result could not be opened again ([`GridReason::WouldNotOpen`]).
pub(crate) fn edited(
    profile: &ProfileFile,
    op: &GridOp,
) -> Result<Option<ProfileFile>, ProfileError> {
    let file_name_row = profile.document.file_name_cell_row();
    let protected = || {
        grid_error(GridReason::ProtectedCell {
            row: as_u32(file_name_row),
            col: 0,
        })
    };
    let mut copy = profile.clone();
    match op {
        GridOp::SetCell { row, col, value } => {
            let row = existing_row(profile, *row)?;
            let col = column(*col)?;
            if (row, col) == (file_name_row, 0) {
                return Err(protected());
            }
            write(&mut copy, row, col, value)?;
        }
        GridOp::Paste { row, col, cells } => {
            let row = existing_row(profile, *row)?;
            let col = column(*col)?;
            if cells.iter().any(|line| col + line.len() > COLUMNS) {
                return Err(grid_error(GridReason::NoSuchColumn {
                    col: as_u32(COLUMNS),
                }));
            }
            let covers = file_name_row
                .checked_sub(row)
                .and_then(|i| cells.get(i))
                .is_some_and(|line| col == 0 && !line.is_empty());
            if covers {
                return Err(protected());
            }
            // The rows past the end of the sheet go at its end: from there on the pasted rows are consecutive. They and the
            // cells are put straight into the grid, which is read again once at the end: through `set_cell`, `sheetfile`
            // would read the whole profile again after every cell, and a paste of a few hundred rows took seconds.
            let last = last_row_of_sheet(profile, row);
            let needed = (row + cells.len()).saturating_sub(last + 1);
            insert_empty_rows(&mut copy, last, needed);
            for (i, line) in cells.iter().enumerate() {
                for (j, value) in line.iter().enumerate() {
                    put(&mut copy, row + i, col + j, value);
                }
            }
            read_again(profile, &mut copy)?;
        }
        GridOp::InsertRow { after } => {
            let after = existing_row(profile, *after)?;
            insert_empty_rows(&mut copy, insertion_point(profile, after), 1);
            read_again(profile, &mut copy)?;
        }
        GridOp::DeleteRows { rows } => {
            let rows = existing_rows(profile, rows)?;
            if rows.contains(&file_name_row) {
                return Err(protected());
            }
            if !rows.is_empty() && !copy.delete_rows(&rows) {
                return Err(could_not_edit(rows[0]));
            }
        }
        GridOp::MoveRows { rows, before } => {
            let rows = existing_rows(profile, rows)?;
            let len = profile.grid.len();
            let before = usize::try_from(*before)
                .ok()
                .filter(|b| (1..=len + 1).contains(b))
                .ok_or(ProfileError::Grid(GridReason::NoSuchRow { row: *before }))?;
            if rows.contains(&file_name_row) {
                return Err(protected());
            }
            move_rows(&mut copy, &rows, before)?;
        }
    }
    if copy.grid == profile.grid {
        return Ok(None);
    }
    if Editing::new(&copy.to_csv_text(), None).is_err() {
        return Err(grid_error(GridReason::WouldNotOpen));
    }
    // A row put between the first sheet's keyword and the file name, or that keyword removed, would leave another value
    // as the file name.
    if copy.document.csv_file_name() != profile.document.csv_file_name() {
        return Err(protected());
    }
    Ok(Some(copy))
}

/// Puts `value` straight into a cell of an existing row of the grid, unless the cell already says that (an empty value in
/// a cell the row does not have puts nothing, so no commas are added to the row). The grid has to be read again
/// afterwards ([`read_again`]).
fn put(copy: &mut ProfileFile, row: usize, col: usize, value: &str) {
    let Some(cells) = copy.grid.get_mut(row - 1) else {
        return;
    };
    if cells.get(col).map_or(value.is_empty(), |c| c == value) {
        return;
    }
    if cells.len() <= col {
        cells.resize(col + 1, String::new());
    }
    cells[col] = value.to_owned();
}

/// Makes `copy` read its grid again, once, after rows and cells were put straight into it, if they changed it. Setting a
/// cell to what it already has is what makes `sheetfile` read the grid again (and mark the profile as changed); the
/// cell is column A of the first row that has one.
fn read_again(profile: &ProfileFile, copy: &mut ProfileFile) -> Result<(), ProfileError> {
    if copy.grid == profile.grid {
        return Ok(());
    }
    let Some(i) = copy.grid.iter().position(|cells| !cells.is_empty()) else {
        return Err(grid_error(GridReason::WouldNotOpen));
    };
    let value = copy.grid[i][0].clone();
    if copy.set_cell(i + 1, 0, value) {
        Ok(())
    } else {
        Err(could_not_edit(i + 1))
    }
}

/// Writes `value` in a cell of an existing row, unless the cell already says that (an empty value in a cell the row does
/// not have writes nothing, so no commas are added to the row).
fn write(copy: &mut ProfileFile, row: usize, col: usize, value: &str) -> Result<(), ProfileError> {
    let current = copy.grid.get(row - 1).and_then(|cells| cells.get(col));
    if current.map_or(value.is_empty(), |c| c == value) {
        return Ok(());
    }
    if copy.set_cell(row, col, value.to_owned()) {
        Ok(())
    } else {
        Err(could_not_edit(row))
    }
}

/// The row a row inserted after row `after` goes after: `after` itself, unless it is the blank line that ends a sheet's
/// rows (or one of the blank lines after it). Then the new row goes before the first of those blank lines, as the sheet's
/// last row: after them it would be past the end of the sheet, and what is typed in it would not count.
fn insertion_point(profile: &ProfileFile, after: usize) -> usize {
    let Some(sheet) = profile
        .document
        .sheets
        .iter()
        .rev()
        .find(|s| s.start_row <= after)
    else {
        return after;
    };
    // The sheet's own rows start after its keyword, file-name and header rows, which a blank line does not end.
    let first = sheet.start_row + 3;
    let mut at = after;
    while at >= first && profile.grid.get(at - 1).is_some_and(|r| is_blank_line(r)) {
        at -= 1;
    }
    at
}

/// Puts `n` empty rows straight into the grid right after row `after` (from 0, before the first row, to the last row). An
/// empty row is `,` (two empty cells), not a truly empty line, which would end the mode it is in and leave the rows after
/// it out of it (`firmware/core/qs_csv.c`, `blank_line`). The grid has to be read again afterwards ([`read_again`]).
fn insert_empty_rows(copy: &mut ProfileFile, after: usize, n: usize) {
    let at = after.min(copy.grid.len());
    copy.grid.splice(
        at..at,
        std::iter::repeat_n(vec![String::new(), String::new()], n),
    );
}

/// Moves `rows` (sorted, existing) right before row `before` (from 1 to one past the last row). If `before` is one of
/// them, the block goes before the first row after it that is not moved: moving rows onto themselves changes nothing.
fn move_rows(copy: &mut ProfileFile, rows: &[usize], before: usize) -> Result<(), ProfileError> {
    let Some(&first) = rows.first() else {
        return Ok(());
    };
    let len = copy.grid.len();
    let moving: BTreeSet<usize> = rows.iter().copied().collect();
    let anchor = (before..=len).find(|r| !moving.contains(r));
    let moved = match anchor {
        Some(anchor) => copy.move_rows_before(rows, anchor),
        // To the end of the file: after the last row that stays.
        None => match (1..=len).rev().find(|r| !moving.contains(r)) {
            Some(last) => copy.move_rows_after(rows, last),
            None => return Ok(()),
        },
    };
    if moved {
        Ok(())
    } else {
        Err(could_not_edit(first))
    }
}

/// Row `row` (from 1) of the profile.
fn existing_row(profile: &ProfileFile, row: u32) -> Result<usize, ProfileError> {
    usize::try_from(row)
        .ok()
        .filter(|r| (1..=profile.grid.len()).contains(r))
        .ok_or(ProfileError::Grid(GridReason::NoSuchRow { row }))
}

/// The rows of the profile, sorted and without repeats; fails on the first that is not in it.
fn existing_rows(profile: &ProfileFile, rows: &[u32]) -> Result<Vec<usize>, ProfileError> {
    let rows: BTreeSet<usize> = rows
        .iter()
        .map(|&r| existing_row(profile, r))
        .collect::<Result<_, _>>()?;
    Ok(rows.into_iter().collect())
}

/// Column `col` (from 0), if it is one of A to L.
fn column(col: u32) -> Result<usize, ProfileError> {
    usize::try_from(col)
        .ok()
        .filter(|&c| c < COLUMNS)
        .ok_or(ProfileError::Grid(GridReason::NoSuchColumn { col }))
}

fn grid_error(reason: GridReason) -> ProfileError {
    ProfileError::Grid(reason)
}

/// `sheetfile` refused a row edit that was already checked: only a row out of the grid makes it refuse.
fn could_not_edit(row: usize) -> ProfileError {
    grid_error(GridReason::NoSuchRow { row: as_u32(row) })
}

/// The words of the QuadStick format each column offers, in the order of `qsprofiles`: the outputs (Xbox and
/// PlayStation) and then the names of the preferences that are not outputs in A, the functions in the firmware's order
/// in B, and the inputs (the old ones too) in C to J. K and L are free text.
fn words() -> &'static [Vec<String>] {
    static WORDS: OnceLock<Vec<Vec<String>>> = OnceLock::new();
    WORDS.get_or_init(|| {
        let mut by_column = vec![Vec::new(); COLUMNS];
        // The catalogue is embedded in `sheetfile`: it does not fail.
        let Ok(validation) = load_validation() else {
            return by_column;
        };
        let mut outputs: Vec<String> = validation
            .outputs_ps3
            .iter()
            .chain(&validation.outputs_xbox)
            .cloned()
            .collect();
        outputs.sort();
        outputs.dedup();
        let mut preferences: Vec<String> = load_preferences()
            .map(|p| p.into_iter().map(|d| d.name).collect())
            .unwrap_or_default();
        preferences.sort();
        preferences.retain(|p| !outputs.contains(p));
        outputs.extend(preferences);
        by_column[0] = outputs;
        by_column[1] = functions_in_firmware_order(&validation);
        let mut inputs = validation.inputs.clone();
        inputs.extend(LEGACY_INPUTS.iter().map(|s| (*s).to_owned()));
        inputs.sort();
        inputs.dedup();
        for column in &mut by_column[INPUT_COLUMNS] {
            column.clone_from(&inputs);
        }
        by_column
    })
}

/// The words each column of the sheet offers ([`SheetVocabulary`]), with what a controller with those `caps` runs first
/// and the rest after it, each part in the order of `qsprofiles`.
pub fn vocabulary(caps: &Capabilities) -> SheetVocabulary {
    let by_column = words()
        .iter()
        .enumerate()
        .map(|(col, list)| {
            let (mut runs, rest): (Vec<VocabWord>, Vec<VocabWord>) = list
                .iter()
                .map(|word| VocabWord {
                    word: word.clone(),
                    runs: runs_in(caps, col, word),
                })
                .partition(|w| w.runs);
            runs.extend(rest);
            runs
        })
        .collect();
    SheetVocabulary { by_column }
}

/// A controller with those `caps` runs `word` in column `col`: an output (or a preference, in a mode or in the
/// `Preferences` sheet) in A, a function in B, an input in C to J.
fn runs_in(caps: &Capabilities, col: usize, word: &str) -> bool {
    match col {
        0 => {
            caps.runs_output(word)
                || caps.mode_setting(word).is_some()
                || prefs::index_of_file_name(word).is_some()
        }
        1 => caps.function(word),
        c if INPUT_COLUMNS.contains(&c) => caps.runs_input(word),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use sheetfile::write_csv;

    use super::*;

    /// Two modes: rows 1 to 6 (the last one, the blank line that ends it) and 7 to 10.
    const TEXT: &str = "Profile Name,,One\nt.csv\nXBox Outputs,Function,usb\n\
RT,normal,mp_left_center_puff\nA,normal,lip\n\n\
Profile Name,,Two\n\nXBox Outputs,Function,usb\nB,normal,lip\n";

    #[test]
    fn what_an_edit_leaves_reads_like_its_own_text() {
        // The rows put straight into the grid are read once at the end (`read_again`): the sheets and the problems of the
        // copy have to be those the app would read from the text it writes.
        let profile = ProfileFile::load(TEXT);
        let line = |cells: &[&str]| cells.iter().map(|c| (*c).to_owned()).collect::<Vec<_>>();
        let ops = [
            // Past the end of the first mode: a row is added and the second mode goes down.
            GridOp::Paste {
                row: 5,
                col: 0,
                cells: vec![
                    line(&["Y", "toggle", "lip"]),
                    line(&["X", "normal", "mp_left_sip"]),
                    line(&["nope"]),
                ],
            },
            GridOp::InsertRow { after: 4 },
            GridOp::InsertRow { after: 6 },
            GridOp::SetCell {
                row: 9,
                col: 2,
                value: "bluetooth".to_owned(),
            },
            GridOp::DeleteRows { rows: vec![4, 6] },
            GridOp::MoveRows {
                rows: vec![4],
                before: 11,
            },
        ];
        for op in &ops {
            let copy = edited(&profile, op)
                .unwrap()
                .unwrap_or_else(|| panic!("{op:?} changes nothing"));
            let read = ProfileFile::load(&write_csv(&copy.grid));
            assert_eq!(copy.document, read.document, "{op:?}");
            assert_eq!(copy.issues, read.issues, "{op:?}");
        }
    }
}
