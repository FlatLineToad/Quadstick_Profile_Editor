//! How a profile numbers its rows and its modes ([`Layout`]), and which of those numbers an edit may have changed
//! ([`Renumbered`]).
//!
//! The editor names a row by its number in the CSV and a mode by its order (the N-th `Profile Name` sheet), as the view
//! on screen shows them. After an edit that adds, removes or moves rows or modes, a number computed from an older view may
//! name something else. The core numbers each state of the working copy ([`crate::ProfileView::revision`]) and keeps, with
//! this, the revision from which rows and modes keep their numbers: an edit computed from an older view is refused
//! ([`crate::GridReason::Stale`]). Edits that change neither keep every number valid, so two quick edits of the same mode
//! do not refuse each other.

use qcm_config::{ProfileFile, SheetType};

/// How the rows and the modes of a profile are numbered: how many rows the CSV has and where each sheet starts. Two
/// equal layouts give every row and every mode the same number, as long as no edit reordered rows in between
/// ([`crate::GridOp::reorders`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    /// How many rows the CSV has.
    rows: usize,
    /// Each sheet, in file order: whether it is a mode (a `Profile Name` sheet), and where its keyword row is in the grid.
    sheets: Vec<(bool, usize)>,
}

/// Which numbers an edit may have changed: a number that changed may now name another row or another mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Renumbered {
    /// A row number may now name another row.
    pub rows: bool,
    /// A mode number may now name another mode.
    pub modes: bool,
}

impl Renumbered {
    /// Every number may have changed: an edit that reordered rows, or a working copy replaced as a whole.
    pub const ALL: Self = Self {
        rows: true,
        modes: true,
    };
}

impl Layout {
    pub(crate) fn of(profile: &ProfileFile) -> Self {
        Self {
            rows: profile.grid.len(),
            sheets: profile
                .document
                .sheets
                .iter()
                .map(|s| (s.sheet_type == SheetType::ProfileName, s.start_row))
                .collect(),
        }
    }

    /// Which numbers an edit that left the profile with the layout `after` may have changed, for an edit that adds, removes
    /// or rewrites rows **without reordering them** (an edit that reorders them changes every number: [`Renumbered::ALL`]).
    ///
    /// - The rows keep their numbers only if the layout is the same: a row added or removed moves every row after it.
    /// - The modes (the `Profile Name` sheets, counted in order) keep theirs if none was removed and each one moved as
    ///   rows added or removed before it would move it, with any new mode after the last one (adding or duplicating a
    ///   mode). Other sheets do not count: a `Preferences` sheet added or grown renumbers no mode. A mode that moved
    ///   otherwise means a keyword was written or wiped: the N-th mode may be another one.
    pub fn renumbered(&self, after: &Self) -> Renumbered {
        Renumbered {
            rows: self != after,
            modes: !self.modes_kept(after),
        }
    }

    /// Every mode of this layout is the mode with the same number in `after`: there are as many or more, and each one
    /// moved by the rows added or removed before it. Every shift lies between 0 and the change in row count, and they
    /// never turn back (a mode does not move further than the modes after it).
    fn modes_kept(&self, after: &Self) -> bool {
        let (before, now) = (self.mode_starts(), after.mode_starts());
        if now.len() < before.len() {
            return false;
        }
        let grown = signed(after.rows) - signed(self.rows);
        let mut last = 0;
        for (from, to) in before.into_iter().zip(now) {
            let shift = signed(to) - signed(from);
            let within = if grown >= 0 {
                (last..=grown).contains(&shift)
            } else {
                (grown..=last).contains(&shift)
            };
            if !within {
                return false;
            }
            last = shift;
        }
        true
    }

    /// The keyword row of each mode, in order.
    fn mode_starts(&self) -> Vec<usize> {
        self.sheets
            .iter()
            .filter(|&&(mode, _)| mode)
            .map(|&(_, start)| start)
            .collect()
    }
}

fn signed(n: usize) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: bool = true;
    const P: bool = false;
    const KEEPS: Renumbered = Renumbered {
        rows: false,
        modes: false,
    };
    const ROWS: Renumbered = Renumbered {
        rows: true,
        modes: false,
    };

    fn layout(rows: usize, sheets: &[(bool, usize)]) -> Layout {
        Layout {
            rows,
            sheets: sheets.to_vec(),
        }
    }

    #[test]
    fn rows_added_or_removed_inside_a_mode_move_no_mode() {
        let before = layout(40, &[(M, 1), (M, 20), (P, 30)]);
        assert_eq!(before.renumbered(&before), KEEPS);
        // A row added in mode 1: the sheets after it start one row later.
        assert_eq!(
            before.renumbered(&layout(41, &[(M, 1), (M, 21), (P, 31)])),
            ROWS
        );
        // Two rows removed, one in mode 1 and one in mode 2.
        assert_eq!(
            before.renumbered(&layout(38, &[(M, 1), (M, 19), (P, 28)])),
            ROWS
        );
        // A row added at the end of the file.
        assert_eq!(
            before.renumbered(&layout(41, &[(M, 1), (M, 20), (P, 30)])),
            ROWS
        );
    }

    #[test]
    fn a_keyword_that_moves_otherwise_renumbers_the_modes() {
        let before = layout(40, &[(M, 1), (M, 20), (P, 30)]);
        // The same rows, but mode 2's keyword is now on another row: what was in mode 2 may be in mode 1.
        let moved = layout(40, &[(M, 1), (M, 22), (P, 30)]);
        assert_eq!(before.renumbered(&moved), Renumbered::ALL);
        // A row more, but mode 2 moved three rows.
        let far = layout(41, &[(M, 1), (M, 23), (P, 31)]);
        assert_eq!(before.renumbered(&far), Renumbered::ALL);
        // Two rows more, but mode 2 moved two and mode 3 one.
        let three = layout(40, &[(M, 1), (M, 20), (M, 30)]);
        let back = layout(42, &[(M, 1), (M, 22), (M, 31)]);
        assert_eq!(three.renumbered(&back), Renumbered::ALL);
    }

    #[test]
    fn modes_or_other_sheets_added_after_the_last_mode_keep_the_mode_numbers() {
        let before = layout(40, &[(M, 1), (M, 20), (P, 30)]);
        let added = layout(50, &[(M, 1), (M, 20), (M, 30), (P, 40)]);
        assert_eq!(before.renumbered(&added), ROWS);
        let no_prefs = layout(30, &[(M, 1), (M, 20)]);
        let two = layout(50, &[(M, 1), (M, 20), (M, 31), (M, 41)]);
        assert_eq!(no_prefs.renumbered(&two), ROWS);
        // A Preferences sheet added at the end.
        let prefs = layout(35, &[(M, 1), (M, 20), (P, 31)]);
        assert_eq!(no_prefs.renumbered(&prefs), ROWS);
        // A mode after the preferences is still after the last mode.
        let after_prefs = layout(50, &[(M, 1), (M, 20), (P, 30), (M, 41)]);
        assert_eq!(before.renumbered(&after_prefs), ROWS);
    }

    #[test]
    fn a_mode_added_before_another_or_removed_renumbers_the_modes() {
        let before = layout(40, &[(M, 1), (M, 20), (P, 30)]);
        let cases = [
            // Before the last mode.
            layout(50, &[(M, 1), (M, 10), (M, 30), (P, 40)]),
            // The last mode moved while one was added after it, with no row added before it.
            layout(40, &[(M, 1), (M, 21), (M, 30)]),
            // A mode removed.
            layout(20, &[(M, 1), (P, 10)]),
        ];
        for after in cases {
            assert_eq!(before.renumbered(&after), Renumbered::ALL, "{after:?}");
        }
    }
}
