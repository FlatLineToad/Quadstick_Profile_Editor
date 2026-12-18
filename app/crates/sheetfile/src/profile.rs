// SPDX-License-Identifier: GPL-3.0-or-later
//! A profile being edited: its grid of cells, the sheets read from it and what the validator says.
//!
//! The grid is the state. After every change the sheets and the issues are read again from the grid
//! as it would be written, so they always describe the current cells. Rows count from 1 and columns
//! from 0.

use crate::csv::{Grid, parse, write};
use crate::document::{ProfileDocument, SheetType, cell, is_blank_line};
use crate::issue::Issue;
use crate::keywords::{FILE_HEADER, is_sheet_keyword};
use crate::validate::read_and_validate;
use crate::vocab::names;

/// The column of the free note of a row (K).
pub const NOTE_COLUMN: usize = 10;
/// The column of the action name of a row (L).
const ACTION_COLUMN: usize = 11;
/// The columns the controller reads (A to J): their cells are trimmed when the file is written.
const DEVICE_COLUMNS: usize = 10;
/// The longest action name, in UTF-16 units.
const MAX_ACTION_NAME: usize = 40;
/// What the header row of a mode says over the action names.
const ACTION_HEADING: &str = "Action";
/// The version a new header declares.
const HEADER_VERSION: &str = "Version 1.5";

/// A profile open for editing.
#[derive(Debug, Clone)]
pub struct ProfileFile {
    /// The cells, as loaded or edited. Nothing is trimmed here.
    pub grid: Grid,
    /// The sheets read from `grid`.
    pub document: ProfileDocument,
    /// What the reader and the validator find in `grid`.
    pub issues: Vec<Issue>,
    dirty: bool,
}

/// A cell as it is sent to the controller: line breaks become one space, and the cells of the columns
/// the controller reads lose the blanks around them.
fn device_cell(text: &str, col: usize) -> String {
    let text = if col < DEVICE_COLUMNS {
        text.trim()
    } else {
        text
    };
    if !text.contains(['\n', '\r']) {
        return text.to_owned();
    }
    let pieces: Vec<&str> = text
        .split(['\n', '\r'])
        .filter(|piece| !piece.is_empty())
        .map(str::trim)
        .collect();
    pieces.join(" ").trim().to_owned()
}

/// The name a new version header gives the file: its file name without folders or extension.
fn header_name(file_name: &str) -> &str {
    let base = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
    base.rfind('.').map_or(base, |dot| &base[..dot])
}

impl ProfileFile {
    /// Opens a profile from its CSV text.
    pub fn load(csv_text: &str) -> Self {
        let mut profile = Self {
            grid: parse(csv_text),
            document: ProfileDocument::default(),
            issues: Vec::new(),
            dirty: false,
        };
        profile.read_again();
        profile
    }

    /// Reads `document` and `issues` again from the grid as it would be written.
    fn read_again(&mut self) {
        // Writing and reading back makes the reader see what a file on disk would hold: no carriage
        // returns outside quotes, and a row without cells as an empty line.
        let written = parse(&write(&self.grid));
        let (document, issues) = read_and_validate(&written);
        self.document = document;
        self.issues = issues;
    }

    /// A change was made: the profile is unsaved, and what was read from it is read again.
    fn changed(&mut self) {
        self.dirty = true;
        self.read_again();
    }

    /// Something changed since the profile was loaded or marked clean.
    pub const fn dirty(&self) -> bool {
        self.dirty
    }

    /// Forgets that the profile changed (it was just saved).
    pub fn mark_clean(&mut self) {
        self.dirty = false;
    }

    /// The text to save or send: the grid with the cells cleaned as the controller needs them.
    pub fn to_csv_text(&self) -> String {
        let rows: Grid = self
            .grid
            .iter()
            .map(|row| {
                row.iter()
                    .enumerate()
                    .map(|(col, text)| device_cell(text, col))
                    .collect()
            })
            .collect();
        write(&rows)
    }

    /// The grid indices of the keywords of the sheets after the first that have no empty line above.
    fn sheets_without_separator(&self) -> Vec<usize> {
        self.document
            .sheets
            .iter()
            .skip(1)
            .filter(|sheet| sheet.start_row >= 2)
            .map(|sheet| sheet.start_row - 1)
            .filter(|&keyword| !is_blank_line(&self.grid[keyword - 1]))
            .collect()
    }

    /// Makes the grid one the controller reads: a version header in its exact spelling, and an empty
    /// line before every sheet after the first. Returns whether anything changed.
    pub fn normalize_for_device_csv(&mut self) -> bool {
        let mut changed = false;
        if !self.document.has_version_header {
            let name = match self.document.sheets.first() {
                Some(first) => header_name(first.csv_file_name.as_deref().unwrap_or("")),
                None => "config",
            };
            let header = vec![
                FILE_HEADER.to_owned(),
                HEADER_VERSION.to_owned(),
                String::new(),
                name.to_owned(),
            ];
            self.grid.insert(0, header);
            // The rows moved down: read again so that the sheets say where they are now.
            self.read_again();
            changed = true;
        } else if let Some(a1) = self.grid.first_mut().and_then(|row| row.first_mut()) {
            let start = a1.trim_start();
            if !start.starts_with(FILE_HEADER) {
                // The header was recognised byte by byte in ASCII, so the cut falls between characters.
                *a1 = format!("{FILE_HEADER}{}", &start[FILE_HEADER.len()..]);
                changed = true;
            }
        }
        let missing = self.sheets_without_separator();
        for &keyword in missing.iter().rev() {
            let above = &mut self.grid[keyword - 1];
            if above.iter().all(|c| c.trim().is_empty()) {
                above.clear();
            } else {
                self.grid.insert(keyword, Vec::new());
            }
            changed = true;
        }
        if changed {
            self.changed();
        }
        changed
    }

    /// The cell at `row` (from 1) and `col` (from 0), trimmed. Empty if there is no such cell.
    pub fn get_cell(&self, row: usize, col: usize) -> &str {
        row.checked_sub(1)
            .and_then(|index| self.grid.get(index))
            .map_or("", |cells| cell(cells, col).trim())
    }

    /// Makes sure the grid has the cell at `index` (from 0) and `col`, and returns it.
    fn cell_mut(&mut self, index: usize, col: usize) -> &mut String {
        if self.grid.len() <= index {
            self.grid.resize_with(index + 1, Vec::new);
        }
        let row = &mut self.grid[index];
        if row.len() <= col {
            row.resize_with(col + 1, String::new);
        }
        &mut row[col]
    }

    /// Writes a cell as given, growing the grid if needed. The profile is read again even if the cell
    /// already held that value. `false` only for row 0.
    pub fn set_cell(&mut self, row: usize, col: usize, value: String) -> bool {
        let Some(index) = row.checked_sub(1) else {
            return false;
        };
        *self.cell_mut(index, col) = value;
        self.changed();
        true
    }

    /// The sheet a row belongs to: the last one that starts at or above it.
    fn sheet_of_row(&self, row: usize) -> Option<&crate::document::ModeSheet> {
        self.document
            .sheets
            .iter()
            .rev()
            .find(|sheet| sheet.start_row <= row)
    }

    /// A name an action may have: not empty, at most 40 UTF-16 units, and not the name of an output
    /// (with `_` for its spaces, whatever the case).
    pub fn is_legal_action_name(name: &str) -> bool {
        let name = name.trim();
        if name.is_empty() || name.encode_utf16().count() > MAX_ACTION_NAME {
            return false;
        }
        let as_output = name.replace(' ', "_").to_ascii_lowercase();
        !names().is_ok_and(|n| n.outputs_lowercase.contains(&as_output))
    }

    /// Sets the output of a row (column A) and its action name (column L) as one change.
    ///
    /// Refused, with nothing changed, if the name is not legal, if the row is not in a mode, if another
    /// row already uses that name for a different output, or if the row already says exactly this.
    pub fn set_output(&mut self, row: usize, token: &str, action_name: &str) -> bool {
        let Some(index) = row.checked_sub(1) else {
            return false;
        };
        let name = action_name.trim();
        let mode_start = self
            .sheet_of_row(row)
            .filter(|sheet| sheet.sheet_type == SheetType::ProfileName)
            .map(|sheet| sheet.start_row);
        if !name.is_empty() {
            if !Self::is_legal_action_name(name) || mode_start.is_none() {
                return false;
            }
            let same_name = |other: &str| {
                other.eq_ignore_ascii_case(name) || other.to_lowercase() == name.to_lowercase()
            };
            let taken = self
                .document
                .sheets
                .iter()
                .filter(|sheet| sheet.sheet_type == SheetType::ProfileName)
                .flat_map(|sheet| &sheet.bindings)
                .any(|b| b.row != row && b.output != token.trim() && same_name(&b.action_name));
            if taken {
                return false;
            }
        }
        if self.get_cell(row, 0) == token && self.get_cell(row, ACTION_COLUMN) == name {
            return false;
        }
        self.cell_mut(index, ACTION_COLUMN).replace_range(.., name);
        self.cell_mut(index, 0).replace_range(.., token);
        if let Some(start) = mode_start.filter(|start| !name.is_empty() && row > start + 2) {
            let heading = self.cell_mut(start + 1, ACTION_COLUMN);
            if heading.trim().is_empty() {
                heading.replace_range(.., ACTION_HEADING);
            }
        }
        self.changed();
        true
    }

    /// Adds an empty row at the end of the rows of a sheet and returns its number.
    pub fn add_binding_row(&mut self, sheet_index: usize) -> Option<usize> {
        let sheet = self.document.sheets.get(sheet_index)?;
        // Right after the last row of the sheet, or after its header row if it has none.
        let index = sheet.bindings.last().map_or(sheet.start_row + 2, |b| b.row);
        if index > self.grid.len() {
            return None;
        }
        let cells: &[&str] = if sheet.sheet_type == SheetType::ProfileName {
            &["", "normal", ""]
        } else {
            &["", "0"]
        };
        self.grid
            .insert(index, cells.iter().map(|c| (*c).to_owned()).collect());
        self.changed();
        Some(index + 1)
    }

    /// Adds the rows of a new sheet at the end of the file, after an empty line. The first cell must be
    /// a sheet keyword. Returns the index of the last sheet.
    pub fn append_sheet_rows(&mut self, rows: &[Vec<String>]) -> Option<usize> {
        let keyword = rows.first()?.first()?;
        if !is_sheet_keyword(keyword) {
            return None;
        }
        if !self.grid.is_empty() {
            self.grid.push(Vec::new());
        }
        self.grid.extend_from_slice(rows);
        self.changed();
        Some(self.document.sheets.len().saturating_sub(1))
    }

    /// Adds an empty preferences sheet at the end of the file, if there is none. No empty line is put
    /// before it. Returns the index of the last sheet.
    pub fn add_preferences_sheet(&mut self) -> Option<usize> {
        let has_one = self
            .document
            .sheets
            .iter()
            .any(|sheet| sheet.sheet_type == SheetType::Preferences);
        if has_one {
            return None;
        }
        let header = ["Preference", "Value", "Units", "Description"];
        self.grid.push(vec!["Preferences".to_owned()]);
        self.grid.push(Vec::new());
        self.grid
            .push(header.iter().map(|c| (*c).to_owned()).collect());
        self.changed();
        Some(self.document.sheets.len().saturating_sub(1))
    }

    /// The rows of `rows` that exist, as grid indices, in order and without repeats.
    fn existing(&self, rows: &[usize]) -> Vec<usize> {
        let mut indices: Vec<usize> = rows
            .iter()
            .filter_map(|row| row.checked_sub(1))
            .filter(|&index| index < self.grid.len())
            .collect();
        indices.sort_unstable();
        indices.dedup();
        indices
    }

    fn move_rows(&mut self, from_rows: &[usize], anchor_row: usize, after: bool) -> bool {
        let Some(anchor) = anchor_row.checked_sub(1).filter(|&a| a < self.grid.len()) else {
            return false;
        };
        let mut moving = self.existing(from_rows);
        moving.retain(|&index| index != anchor);
        if moving.is_empty() {
            return false;
        }
        let above = moving.iter().filter(|&&index| index < anchor).count();
        let mut block = Vec::with_capacity(moving.len());
        for &index in moving.iter().rev() {
            block.push(self.grid.remove(index));
        }
        block.reverse();
        let at = (anchor - above + usize::from(after)).min(self.grid.len());
        self.grid.splice(at..at, block);
        self.changed();
        true
    }

    /// Moves rows, keeping their order, to just above `anchor_row`.
    pub fn move_rows_before(&mut self, from_rows: &[usize], anchor_row: usize) -> bool {
        self.move_rows(from_rows, anchor_row, false)
    }

    /// Moves rows, keeping their order, to just below `anchor_row`.
    pub fn move_rows_after(&mut self, from_rows: &[usize], anchor_row: usize) -> bool {
        self.move_rows(from_rows, anchor_row, true)
    }

    /// Removes the rows that exist among `rows`. `false` if none does.
    pub fn delete_rows(&mut self, rows: &[usize]) -> bool {
        let indices = self.existing(rows);
        if indices.is_empty() {
            return false;
        }
        for &index in indices.iter().rev() {
            self.grid.remove(index);
        }
        self.changed();
        true
    }

    /// Removes one row. `false` if there is no such row.
    pub fn delete_row(&mut self, row: usize) -> bool {
        self.delete_rows(&[row])
    }

    /// Removes a whole sheet: from its keyword to the row above the next keyword, or to the end.
    ///
    /// Refused for an infrared sheet, for the only mode, and for the first sheet when the next one has
    /// no row to take the file name. When the first sheet goes, its file name moves to the next one.
    pub fn delete_mode(&mut self, sheet_index: usize) -> bool {
        let sheets = &self.document.sheets;
        let Some(sheet) = sheets.get(sheet_index) else {
            return false;
        };
        let modes = sheets
            .iter()
            .filter(|s| s.sheet_type == SheetType::ProfileName)
            .count();
        let refused = match sheet.sheet_type {
            SheetType::Infrared => true,
            SheetType::ProfileName => modes == 1,
            SheetType::Preferences => false,
        };
        if refused {
            return false;
        }
        let start = sheet.start_row - 1;
        let next = sheets.get(sheet_index + 1).map(|s| s.start_row - 1);
        let end = next.unwrap_or(self.grid.len());
        if sheet_index == 0 {
            // The next sheet needs the row under its keyword, to hold the file name.
            let after_next = sheets.get(2).map_or(self.grid.len(), |s| s.start_row - 1);
            let Some(next) = next.filter(|&next| after_next - next >= 2) else {
                return false;
            };
            let file_name = cell(&self.grid[start + 1], 0).to_owned();
            match self.grid[next + 1].first_mut() {
                Some(a) => *a = file_name,
                None => self.grid[next + 1].push(file_name),
            }
        }
        self.grid.drain(start..end);
        self.changed();
        true
    }
}
