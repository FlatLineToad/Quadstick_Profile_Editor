//! What the modules that go through the rows of a profile share: the input columns, where a sheet ends and the rows with
//! nothing in them.
//!
//! There are two kinds of empty row, and they are not the same. The **blank line** that ends the rows of a sheet is
//! [`sheetfile::is_blank_line`], the rule of the firmware (`blank_line` in `qs_csv.c`): no cells, or a single one with only
//! spaces; after a row of commas (`,,,`) the sheet goes on. [`has_no_text`] takes a row of commas too: it is for knowing
//! whether a row has something of the user's in it.

use std::ops::RangeInclusive;

use sheetfile::ProfileFile;

/// The input columns, C to J (zero-based).
pub(crate) const INPUT_COLUMNS: RangeInclusive<usize> = 2..=9;

/// `n` as the `u32` the interface uses for rows, columns, modes and limits.
pub(crate) fn as_u32(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// The last row (from 1) of the sheet `index` of `profile`: the one before the next sheet's keyword, or the last of the
/// file.
pub(crate) fn last_row(profile: &ProfileFile, index: usize) -> usize {
    profile
        .document
        .sheets
        .get(index + 1)
        .map_or(profile.grid.len(), |next| next.start_row.saturating_sub(1))
}

/// Every cell of the row is blank, or it has none.
pub(crate) fn has_no_text(row: &[String]) -> bool {
    row.iter().all(|cell| cell.trim().is_empty())
}
