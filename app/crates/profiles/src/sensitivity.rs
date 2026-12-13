//! Per-game sensitivity.
//!
//! The 12 QuadStick preferences the app models ([`crate::prefs`]) can live **in the profile**, as
//! `name,value` rows of its `Preferences` sheet, next to the advanced-settings rows
//! ([`crate::advanced`]). Those rows are read and written the way the firmware reads them (`on_pref` in
//! `firmware/core/qs_run.c`): the name ignoring ASCII case (`pref_name_cmp`), the value an integer within the preference's range, the
//! **last valid row** wins, and a bad row (not an integer or out of range) **is ignored** and keeps the
//! previous value -- the opposite of the advanced-settings rows, where a bad row clears the value.
//!
//! Precedence is that of `qs_load`: the profile's row, then `prefs.csv` (the controller's default value) and
//! then the factory value.
//!
//! This part only knows about rows: which one is reached, how it is set and how it is removed. Who wins and what is
//! checked (the order of the thresholds) belongs to [`crate::Editing`].

use qcm_config::{ProfileFile, SheetType};

use crate::advanced::{
    AdvancedReason, AdvancedRow, RowField, first_preferences_sheet, preferences_sheet,
    remove_sheet, space_firmware_does_not_trim,
};
use crate::prefs::Def;
use crate::{ProfileError, prefs};

/// The characters of a cell that the firmware reads (`QS_CELL_MAX` in `qs_csv.h`): the rest is discarded.
const FIRMWARE_MAX_CELL: usize = 63;

/// A cell as the firmware sees it (`split` and `trim` in `qs_csv.c`): its first 63 characters with the spaces and
/// tabs at the ends stripped, and nothing more. It does **not** strip the non-breaking space nor the Unicode
/// spaces that `str::trim` does strip (and the `qcm-config` reader): a value ending in one is ignored by the
/// firmware, and the app cannot take it as good.
pub(crate) fn firmware_cell(cell: &str) -> String {
    let bytes = cell.as_bytes();
    let cut = &bytes[..bytes.len().min(FIRMWARE_MAX_CELL)];
    String::from_utf8_lossy(cut)
        .trim_matches(|c| c == ' ' || c == '\t')
        .to_owned()
}

/// Cell `col` of row `row` (from 1) of `profile_file`, as the firmware reads it. Empty if it does not exist.
fn cell(profile_file: &ProfileFile, row: usize, col: usize) -> String {
    row.checked_sub(1)
        .and_then(|f| profile_file.grid.get(f))
        .and_then(|f| f.get(col))
        .map_or_else(String::new, |c| firmware_cell(c))
}

/// The rows of preference `name` in the `Preferences` sheets of `profile_file`, in order: the sheet, the row
/// (from 1) and the value it carries, **as the firmware reads it** ([`firmware_cell`]). The name is compared
/// ignoring ASCII case, as the firmware does (`pref_name_cmp` in `qs_run.c`).
pub(crate) fn rows_of(profile_file: &ProfileFile, name: &str) -> Vec<(usize, usize, String)> {
    profile_file
        .document
        .sheets
        .iter()
        .enumerate()
        .filter(|(_, s)| s.sheet_type == SheetType::Preferences)
        .flat_map(|(i, s)| {
            s.bindings
                .iter()
                .filter(|b| cell(profile_file, b.row, 0).eq_ignore_ascii_case(name))
                .map(move |b| (i, b.row, cell(profile_file, b.row, 1)))
        })
        .collect()
}

/// The value of a cell if the firmware accepts it for `def`: what `parse_int` in `qs_run.c` reads, that is,
/// `strtol` in base 10 (skips leading whitespace, optional sign, digits and **nothing after**) and a
/// value within range. Anything else is a bad row.
pub(crate) fn valid_value(def: &Def, text: &str) -> Option<i64> {
    // The C whitespace that `strtol` skips: ' ', '\t', '\n', '\v', '\f' and '\r'.
    let s = text.trim_start_matches([' ', '\t', '\n', '\u{b}', '\u{c}', '\r']);
    let (negative, digits) = match s.as_bytes().first() {
        Some(b'-') => (true, &s[1..]),
        Some(b'+') => (false, &s[1..]),
        _ => (false, s),
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // A number that does not fit in 64 bits is, in any case, outside all the ranges.
    let value = digits.parse::<i64>().ok()?;
    let value = if negative { -value } else { value };
    (def.min..=def.max).contains(&value).then_some(value)
}

/// The value of the last **valid** row of `def` in `profile_file`: each valid row overrides the previous one and a bad one
/// overrides nobody (like `on_pref`). `None` if there is none.
pub(crate) fn value_in(profile_file: &ProfileFile, def: &Def) -> Option<i64> {
    rows_of(profile_file, def.name)
        .iter()
        .rev()
        .find_map(|(_, _, v)| valid_value(def, v))
}

/// What happens to the winning row of `def` if it is **not valid**: its text, to warn. `None` if there is no row or the
/// last one is valid.
pub(crate) fn bad_row_in(profile_file: &ProfileFile, def: &Def) -> Option<String> {
    let rows = rows_of(profile_file, def.name);
    let (_, _, value) = rows.last()?;
    valid_value(def, value).is_none().then(|| value.clone())
}

/// Sets **as they are sent** the name and value cells of the rows of the 12 preferences in the `Preferences` sheets
/// of `profile` that the firmware would read differently in the text sent to it.
///
/// The app's writer (`to_csv_text` in `qcm-config`, the same text for the controller and for disk) strips from
/// columns A to J all the Unicode whitespace at the edges and joins a cell with line breaks into one line. So a
/// U+00A0 at the end of `40` never reaches the controller: the firmware reads `40`. Reading the raw cell would show a bad row that the
/// controller does apply, and the view would not notice even on save. This is what import already does (it returns the text written
/// that way), and as there, each touched row carries its note (the row is that of the text that is sent, which has the same rows). The
/// text that is sent does not change, so opening does not dirty it. The rest of the row and the other rows are not touched.
pub(crate) fn as_sent(profile: &mut ProfileFile) -> Vec<AdvancedRow> {
    let sent = ProfileFile::load(&profile.to_csv_text());
    let raw = |a: &ProfileFile, row: usize, col: usize| {
        row.checked_sub(1)
            .and_then(|f| a.grid.get(f))
            .and_then(|f| f.get(col))
            .cloned()
            .unwrap_or_default()
    };
    let mut changes: Vec<(usize, usize, String)> = Vec::new();
    let mut notes = Vec::new();
    for b in profile
        .document
        .sheets
        .iter()
        .filter(|s| s.sheet_type == SheetType::Preferences)
        .flat_map(|s| &s.bindings)
    {
        let name = cell(&sent, b.row, 0);
        let Some(d) = prefs::defs()
            .iter()
            .find(|d| d.name.eq_ignore_ascii_case(&name))
        else {
            continue;
        };
        let mut reasons = Vec::new();
        for (col, field) in [(0, RowField::Name), (1, RowField::Value)] {
            let (before, after) = (raw(profile, b.row, col), raw(&sent, b.row, col));
            if firmware_cell(&before) == firmware_cell(&after) {
                continue;
            }
            reasons.push(match space_firmware_does_not_trim(&before) {
                Some((c, at_start)) => AdvancedReason::EdgeSpaceNotSent {
                    field,
                    code_point: u32::from(c),
                    at_start,
                },
                None => AdvancedReason::SentAs {
                    field,
                    text: after.clone(),
                },
            });
            changes.push((b.row, col, after));
        }
        if !reasons.is_empty() {
            notes.push(AdvancedRow {
                row: b.row,
                key: d.name.to_owned(),
                reasons,
            });
        }
    }
    for (row, col, text) in changes {
        profile.set_cell(row, col, text);
    }
    notes
}

/// How many of the 12 preferences the profile has with a value the firmware accepts.
pub(crate) fn count_in(profile: &ProfileFile) -> usize {
    crate::prefs::defs()
        .iter()
        .filter(|d| value_in(profile, d).is_some())
        .count()
}

/// The profile with `def` set to `value`: the value of the last row of that preference is rewritten (the one
/// that wins, and if it was bad it becomes good) or a row is added at the end of the first `Preferences` sheet, which is
/// created at the end of the file if there is none. The rest of the profile is not touched. It also says whether it created the sheet.
pub(crate) fn set(
    profile: &ProfileFile,
    def: &Def,
    value: i64,
) -> Result<(ProfileFile, bool), ProfileError> {
    let without_sheet =
        || ProfileError::UnreadableProfile(crate::UnreadableReason::NoPreferencesSheet);
    let mut copy = profile.clone();
    if let Some(&(_, row, _)) = rows_of(&copy, def.name).last() {
        copy.set_cell(row, 1, value.to_string());
        return Ok((copy, false));
    }
    let (sheet, created) = preferences_sheet(&mut copy)?;
    let row = copy.add_binding_row(sheet).ok_or_else(without_sheet)?;
    copy.set_cell(row, 0, def.name.to_owned());
    copy.set_cell(row, 1, value.to_string());
    if !def.unit.is_empty() {
        copy.set_cell(row, 2, def.unit.clone());
    }
    Ok((copy, created))
}

/// `target` with `def` **as `origin` has it**, row by row: if `origin` says nothing about it, its rows are removed
/// from `target`; if it does, the last row of `target` receives the value cell **exactly as written** in the
/// last one of `origin` (`050` stays `050`: the text of a foreign `prefs.csv` is not rewritten). It is the opposite of
/// [`set`]: this one leaves whatever is in `origin`, that one writes a number.
///
/// If `target` had no row of `def` (it does not happen with what the app writes: only one is added, at the end of the
/// same sheet), what `origin` holds is written.
pub(crate) fn as_in(target: &ProfileFile, origin: &ProfileFile, def: &Def) -> ProfileFile {
    let Some(&(_, source_row, _)) = rows_of(origin, def.name).last() else {
        return remove(target, def, false).unwrap_or_else(|| target.clone());
    };
    let value = value_in(origin, def).unwrap_or(def.default_value);
    let Some(&(_, row, _)) = rows_of(target, def.name).last() else {
        return set(target, def, value).map_or_else(|_| target.clone(), |(copy, _)| copy);
    };
    let raw = source_row
        .checked_sub(1)
        .and_then(|f| origin.grid.get(f))
        .and_then(|f| f.get(1))
        .cloned()
        .unwrap_or_else(|| value.to_string());
    let mut copy = target.clone();
    copy.set_cell(row, 1, raw);
    copy
}

/// The profile without **any** row of `def`, bad ones included. `None` if it had none. If the `Preferences`
/// sheet the app writes to is left without rows and belongs to the app (`own`), it is removed entirely:
/// an empty sheet of foreign origin is left.
pub(crate) fn remove(profile: &ProfileFile, def: &Def, own: bool) -> Option<ProfileFile> {
    let rows = rows_of(profile, def.name);
    if rows.is_empty() {
        return None;
    }
    let mut copy = profile.clone();
    let numbers: Vec<usize> = rows.iter().map(|&(_, row, _)| row).collect();
    copy.delete_rows(&numbers);
    if own
        && let Some(first) = first_preferences_sheet(&copy)
        && rows.iter().any(|&(sheet, _, _)| sheet == first)
        && copy.document.sheets[first].bindings.is_empty()
    {
        remove_sheet(&mut copy, first);
    }
    Some(copy)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn prefs(rows: &str) -> ProfileFile {
        ProfileFile::load(&format!(
            "QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\nPreference,Value,Units,Description,\n{rows}"
        ))
    }

    fn hard() -> &'static Def {
        crate::prefs::defs()
            .iter()
            .find(|d| d.name == "sip_puff_threshold")
            .expect("the hard one of the sip")
    }

    #[test]
    fn as_in_writes_the_value_if_the_target_had_no_row() {
        // Does not happen with what the app writes (a preference in conflict always has its row), but if it did the controller
        // keeps its value instead of the factory one.
        let (origin, target) = (prefs("sip_puff_threshold,50,percent,\n"), prefs(""));
        let r = as_in(&target, &origin, hard());
        assert_eq!(value_in(&r, hard()), Some(50));
    }

    #[test]
    fn as_in_without_rows_in_either_changes_nothing() {
        let (origin, target) = (prefs(""), prefs(""));
        let r = as_in(&target, &origin, hard());
        assert_eq!(r.to_csv_text(), target.to_csv_text());
    }

    #[test]
    fn as_in_copies_the_raw_cell_even_with_a_unicode_space() {
        // The origin's cell is not rewritten nor trimmed with Unicode; the firmware sees it just as bad there as here.
        let origin = prefs("sip_puff_threshold,\"\u{a0}50\",percent,\n");
        let target = prefs("sip_puff_threshold,45,percent,\n");
        let r = as_in(&target, &origin, hard());
        let rows = rows_of(&r, "sip_puff_threshold");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].2, "\u{a0}50", "the cell as is");
        assert_eq!(value_in(&r, hard()), None, "and the firmware ignores it");
    }

    #[test]
    fn firmware_cell_trims_only_space_and_tab() {
        assert_eq!(firmware_cell(" \t50\t "), "50");
        assert_eq!(firmware_cell("\u{a0}50"), "\u{a0}50");
        assert_eq!(firmware_cell("50\u{3000}"), "50\u{3000}");
    }

    #[test]
    fn as_in_copies_the_raw_cell_and_keeps_the_targets_unit() {
        let origin = prefs("sip_puff_threshold,050,percent,\n");
        let target = prefs("sip_puff_threshold,45,percentage,\n");
        let r = as_in(&target, &origin, hard());
        assert_eq!(value_in(&r, hard()), Some(50));
        assert!(
            r.to_csv_text()
                .contains("sip_puff_threshold,050,percentage,"),
            "{}",
            r.to_csv_text()
        );
    }
}
