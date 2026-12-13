//! What the controller needs from the **format** of a CSV to use it: whether, with the text sent to it, the firmware
//! would discard the whole profile and run the **factory profile** (`qs_needs_factory` in `firmware/core/qs_run.c`).
//!
//! [`read`] is a copy of the firmware reader (`qs_parse` in `firmware/core/qs_csv.c`) as far as `qs_load` looks at it to
//! decide that, and nothing more: it reads **bytes**, splits rows at `\n` without looking at quotes, measures each row **with** the `\r`
//! and without the `\n` (one over 1023 bytes is not read: `QS_LINE_MAX`), cuts each cell at 63 bytes and strips only the
//! space and the tab at the edges, and recognises sheets with its rules: outside a sheet, any row whose A cell
//! **starts** with `Profile`, `Preferences` or `Infrared` (with exactly that capitalisation) opens one; inside, a blank line
//! closes it and, from the fourth row on, an A cell that is exactly `Preferences` or `Infrared`, or that
//! starts with one of the three words with an empty B cell, opens another. A sheet's channel is the C cell of its third row.
//!
//! With that, `qs_load` sends to the factory profile (`qs_needs_factory`) if:
//! - `QS_E_FORMAT`: the file (the profile or `prefs.csv`) has no sheet at all, or has some row over 1023 bytes;
//! - `QS_E_NO_PROFILE`: the profile has no profile sheet;
//! - `QS_E_NO_MODE`: the channel of the **first** profile sheet (mode 1) is neither `usb` nor `both` (ignoring
//!   case). The channel of the other modes does not count here.
//!
//! [`profile_problems`] and [`prefs_problems`] state it in English (for the log), row by row, with what to do. Also, mode 1
//! as the app sees it (the first profile sheet according to `qcm-config`) has to be the one the firmware reads: otherwise the controller
//! runs the factory one (it finds none) or **another mode** that is not the one shown, which is also a problem. And it has
//! to **end** where the firmware ends it: if the firmware closes it earlier (a row that for it opens
//! another sheet), the rows below are seen in mode 1 and the controller does not run them. The firmware runs up to 16 modes,
//! so from mode 2 on the two have to number them the same ([`mode_divergence`]): otherwise a row that changes mode takes the
//! controller to a different one from the one shown.

use qcm_config::{ProfileFile, SheetType};

use crate::modes::MAX_MODES;
use crate::{OpenedSheet, PrefsReason, Problem, ProblemCode, SeenAs};

/// The longest row the firmware reads, in bytes: **with** the `\r` and without the `\n` (`QS_LINE_MAX` in `qs_csv.h`).
pub(crate) const LINE_MAX: usize = 1023;
/// The bytes of a cell that the firmware reads (`QS_CELL_MAX`): the rest is discarded.
pub(crate) const CELL_MAX: usize = 63;
/// The cells of a row that the firmware keeps (`NCELLS`: A to L).
const CELLS: usize = 12;

/// The space and the tab: the only things the firmware treats as blank (`is_space` in `qs_csv.c`, and the cut of the
/// first word of the function in `function_is_normal` of `qs_run.c`). **Not** `char::is_whitespace`: U+00A0, the
/// vertical tab, U+3000, U+2028... are for the firmware letters like any other.
pub(crate) const CONTROLLER_WHITESPACE: [char; 2] = [' ', '\t'];

/// A cell as the firmware reader leaves it: cut at [`CELL_MAX`] bytes **before** trimming (if the cut
/// falls mid-letter, U+FFFD remains: it is neither a blank nor part of any name) and with no space or tab at the
/// edges ([`CONTROLLER_WHITESPACE`]). It is what `qs_run.c` sees and the app has to see the same: a 64-byte A column
/// (`A` + 62 spaces + `x`) is run by the controller as `A`.
pub(crate) fn controller_cell(cell: &str) -> std::borrow::Cow<'_, str> {
    use std::borrow::Cow;
    let truncated = if cell.len() > CELL_MAX {
        String::from_utf8_lossy(&cell.as_bytes()[..CELL_MAX])
    } else {
        Cow::Borrowed(cell)
    };
    match truncated {
        Cow::Borrowed(c) => Cow::Borrowed(c.trim_matches(CONTROLLER_WHITESPACE)),
        Cow::Owned(c) => Cow::Owned(c.trim_matches(CONTROLLER_WHITESPACE).to_owned()),
    }
}

/// The type of a sheet, as the firmware decides it (`type_of`): by how its A cell **starts**.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SheetKind {
    Profile,
    Preferences,
    Infrared,
}

/// A sheet as the firmware finds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ReadSheet {
    pub(crate) kind: SheetKind,
    /// The row (from 1) of its keyword.
    pub(crate) row: usize,
    /// Its channel, as the firmware reads it: the C cell of its third row, or empty if the sheet was closed before reaching
    /// it (or that row was not read because it was too long).
    pub(crate) channel: Vec<u8>,
    /// The row (from 1) where the firmware closes it: that of the blank line, or that of the keyword of the sheet it
    /// opens inside it. `None` if it continues to the end of the file. The rows it runs (or reads as preferences)
    /// are those in between.
    pub(crate) end: Option<usize>,
}

/// A sheet as the app sees it (`qcm-config`, on the working copy): its type, the row (from 1) of its keyword
/// and the row where it closes it, with the rules of `find_section_starts` and `parse_sheet` in `qcm-config`: the first blank line
/// from its fourth row, or the keyword of the next sheet; `None` if it reaches the end. The rows it shows of
/// it are those in between.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SeenSheet {
    pub(crate) kind: SheetType,
    pub(crate) row: usize,
    pub(crate) end: Option<usize>,
}

/// The sheets of `profile` as the app sees them, in order ([`SeenSheet`]).
pub(crate) fn seen_sheets(profile: &ProfileFile) -> Vec<SeenSheet> {
    // `is_blank_line` of `qcm-config`: the row has no cells, or has just one and it is whitespace.
    let blank = |f: &Vec<String>| f.is_empty() || (f.len() == 1 && f[0].trim().is_empty());
    let sheets = &profile.document.sheets;
    sheets
        .iter()
        .enumerate()
        .map(|(i, h)| {
            let next = sheets.get(i + 1).map(|s| s.start_row);
            let until = next.unwrap_or(profile.grid.len() + 1);
            let whitespace =
                (h.start_row + 3..until).find(|&f| profile.grid.get(f - 1).is_some_and(blank));
            SeenSheet {
                kind: h.sheet_type,
                row: h.start_row,
                end: whitespace.or(next),
            }
        })
        .collect()
}

/// `a` ends before `b` (`None`: at the end of the file).
pub(crate) fn ends_before(a: Option<usize>, b: Option<usize>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a < b,
        (Some(_), None) => true,
        (None, _) => false,
    }
}

/// What the firmware sees of a file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct FirmwareReading {
    /// The sheets, in order.
    pub(crate) sheets: Vec<ReadSheet>,
    /// The rows (from 1) that are not read because they exceed [`LINE_MAX`] bytes, with their length (with the `\r`).
    pub(crate) too_long: Vec<(usize, usize)>,
    /// The rows the firmware reads as a preference (`pref` in `qs_csv.c`, which `on_pref` applies): those of a preferences
    /// sheet, from its fourth row, with something in columns A to J and the A one filled. The name (A) and the value (B), as
    /// it reads them, in file order (the row is not needed: nobody uses it).
    pub(crate) preferences: Vec<(Vec<u8>, Vec<u8>)>,
}

impl FirmwareReading {
    /// The first profile sheet: mode 1, the one the controller runs.
    pub(crate) fn first_profile(&self) -> Option<&ReadSheet> {
        self.sheets.iter().find(|h| h.kind == SheetKind::Profile)
    }

    /// The firmware does not read row `row` (from 1): it is over [`LINE_MAX`] bytes.
    pub(crate) fn is_long(&self, row: usize) -> bool {
        self.too_long.iter().any(|&(f, _)| f == row)
    }
}

/// The firmware runs a mode with this channel (`!ci_cmp(channel, "usb") || !ci_cmp(channel, "both")`).
pub(crate) fn channel_that_runs(channel: &[u8]) -> bool {
    channel.eq_ignore_ascii_case(b"usb") || channel.eq_ignore_ascii_case(b"both")
}

/// With this reading the firmware would discard the profile and run the factory one (`qs_needs_factory` in `qs_run.c`):
/// a row over [`LINE_MAX`] bytes or no sheet at all (`QS_E_FORMAT`), no profile sheet (`QS_E_NO_PROFILE`), or a first
/// profile sheet, mode 1, whose channel it does not run (`QS_E_NO_MODE`).
pub(crate) fn uses_factory(l: &FirmwareReading) -> bool {
    !l.too_long.is_empty()
        || l.sheets.is_empty()
        || l.first_profile()
            .is_none_or(|h| !channel_that_runs(&h.channel))
}

/// Where the modes of the app and those of the firmware stop matching ([`mode_divergence`]): from there on the firmware
/// numbers the modes differently from the app, or has one more after the app's last one.
///
/// Exactly one of `app_mode` and `controller_mode` is set: the side whose keyword row at `index` is `row`. Both sequences
/// are in file order and equal before `index`, so the other side's row there, if it has one, is further down and is not
/// what happens at `row`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Divergence {
    /// The position (from 0) in the two sequences of keyword rows where they first differ.
    pub index: usize,
    /// The lower of the two keyword rows (from 1) at that position: that of the sheet only the firmware sees there, or that
    /// of the app's mode the firmware does not read as that mode.
    pub row: usize,
    /// `index + 1` if the app's mode at that position starts at `row`: the firmware does not read that row as the start
    /// of this mode.
    pub app_mode: Option<u32>,
    /// `index + 1` if the firmware's profile sheet at that position starts at `row`: the app has no mode there.
    pub controller_mode: Option<u32>,
}

/// The first position where the keyword rows of the app's modes (`seen`, those of type `ProfileName`) and those of the
/// firmware's profile sheets (`l`) differ, also in length; `None` if they are the same sequence. Mode `i` of the app is
/// the firmware's mode `i` only before that position.
///
/// Only the first [`MAX_MODES`] positions are compared: the firmware loads that many profile sheets and ignores the rest
/// (`QS_MAX_MODES`), so a difference from there on cannot take the controller to another mode.
pub(crate) fn mode_divergence(l: &FirmwareReading, seen: &[SeenSheet]) -> Option<Divergence> {
    let app: Vec<usize> = seen
        .iter()
        .filter(|h| h.kind == SheetType::ProfileName)
        .map(|h| h.row)
        .collect();
    let controller: Vec<usize> = l
        .sheets
        .iter()
        .filter(|h| h.kind == SheetKind::Profile)
        .map(|h| h.row)
        .collect();
    let index = (0..app.len().max(controller.len()).min(MAX_MODES))
        .find(|&i| app.get(i) != controller.get(i))?;
    let (app_row, controller_row) = (app.get(index).copied(), controller.get(index).copied());
    // At least one of the two has a row there: otherwise they would not differ.
    let row = app_row.into_iter().chain(controller_row).min()?;
    // Only the side whose row is `row`: the other one's, if any, is a later sheet.
    let mode = |side: Option<usize>| {
        side.filter(|&r| r == row)
            .map(|_| u32::try_from(index + 1).unwrap_or(u32::MAX))
    };
    Some(Divergence {
        index,
        row,
        app_mode: mode(app_row),
        controller_mode: mode(controller_row),
    })
}

/// The rows of a text as the firmware splits them: at `\n`, without the `\n`, and without the empty row a trailing `\n` leaves.
fn rows(text: &[u8]) -> Vec<&[u8]> {
    let mut v: Vec<&[u8]> = text.split(|&b| b == b'\n').collect();
    if v.last().is_some_and(|f| f.is_empty()) {
        v.pop();
    }
    v
}

/// The length in bytes of row `row` (from 1) of `text` as the firmware measures it against [`LINE_MAX`] in [`read`]:
/// with the `\r`, without the `\n`. `None` if the text has no such row.
pub(crate) fn row_length(text: &str, row: usize) -> Option<usize> {
    row.checked_sub(1)
        .and_then(|f| rows(text.as_bytes()).get(f).map(|line| line.len()))
}

/// The cells of a row as the firmware splits them (`split`): quotes, `""` inside quotes, `\r` outside
/// quotes are ignored, each cell up to 63 bytes, only the first 12, and no space or tab at the edges.
/// It also gives how many cells the row really had.
fn split(row: &[u8]) -> ([Vec<u8>; CELLS], usize) {
    let mut c: [Vec<u8>; CELLS] = Default::default();
    let mut n = 1;
    let meter = |c: &mut [Vec<u8>; CELLS], n: usize, b: u8| {
        if n <= CELLS && c[n - 1].len() < CELL_MAX {
            c[n - 1].push(b);
        }
    };
    let mut quotes = false;
    let mut i = 0;
    while i < row.len() {
        let b = row[i];
        if quotes {
            if b == b'"' {
                if row.get(i + 1) == Some(&b'"') {
                    meter(&mut c, n, b'"');
                    i += 1;
                } else {
                    quotes = false;
                }
            } else {
                meter(&mut c, n, b);
            }
        } else if b == b'"' {
            quotes = true;
        } else if b == b',' {
            n += 1;
        } else if b != b'\r' {
            meter(&mut c, n, b);
        }
        i += 1;
    }
    for cell in &mut c {
        trim(cell);
    }
    (c, n)
}

/// Strips the space and the tab at the edges (`trim` in `qs_csv.c`): nothing more.
fn trim(cell: &mut Vec<u8>) {
    let is_space = |b: &u8| *b == b' ' || *b == b'\t';
    let end = cell.len() - cell.iter().rev().take_while(|b| is_space(b)).count();
    cell.truncate(end);
    let start = cell.iter().take_while(|b| is_space(b)).count();
    cell.drain(..start);
}

/// The A cell opens a sheet (`firmware_keyword`): it starts with `Profile`, `Preferences` or `Infrared`, with exactly that capitalisation.
fn is_keyword(a: &[u8]) -> bool {
    a.starts_with(b"Profile") || a.starts_with(b"Preferences") || a.starts_with(b"Infrared")
}

fn kind_of(a: &[u8]) -> SheetKind {
    if a.starts_with(b"Preferences") {
        SheetKind::Preferences
    } else if a.starts_with(b"Infrared") {
        SheetKind::Infrared
    } else {
        SheetKind::Profile
    }
}

/// What the firmware sees of a file: its sheets (with their channel) and the rows it does not read for being too long. It is a copy of
/// `qs_parse` (`firmware/core/qs_csv.c`) as far as needed for that: see the module's `//!`.
pub(crate) fn read(text: &[u8]) -> FirmwareReading {
    let mut l = FirmwareReading::default();
    // Inside a sheet: the row (from 0) where it started and whether its channel was already read.
    let mut inside: Option<(usize, bool)> = None;
    let announce = |l: &mut FirmwareReading, inside: &mut Option<(usize, bool)>, channel: &[u8]| {
        if let Some((_, announced @ false)) = inside {
            *announced = true;
            if let Some(h) = l.sheets.last_mut() {
                h.channel = channel.to_vec();
            }
        }
    };
    for (row, line) in rows(text).into_iter().enumerate() {
        if line.len() > LINE_MAX {
            l.too_long.push((row + 1, line.len()));
            continue;
        }
        let (c, n) = split(line);
        if row == 0
            && c[0].len() >= 23
            && c[0][..23].eq_ignore_ascii_case(b"QuadStick Configuration")
        {
            continue;
        }
        let open = |l: &mut FirmwareReading, inside: &mut Option<(usize, bool)>| {
            announce(l, inside, b"");
            if inside.is_some()
                && let Some(h) = l.sheets.last_mut()
            {
                h.end = Some(row + 1);
            }
            *inside = Some((row, false));
            l.sheets.push(ReadSheet {
                kind: kind_of(&c[0]),
                row: row + 1,
                channel: Vec::new(),
                end: None,
            });
        };
        let Some((start, _)) = inside else {
            if is_keyword(&c[0]) {
                open(&mut l, &mut inside);
            }
            continue;
        };
        match row - start {
            1 => {}
            2 => announce(&mut l, &mut inside, &c[2]),
            _ => {
                if n == 1 && c[0].is_empty() {
                    announce(&mut l, &mut inside, b"");
                    if let Some(h) = l.sheets.last_mut() {
                        h.end = Some(row + 1);
                    }
                    inside = None;
                } else if is_keyword(&c[0])
                    && (c[0] == b"Preferences" || c[0] == b"Infrared" || c[1].is_empty())
                {
                    open(&mut l, &mut inside);
                } else if l
                    .sheets
                    .last()
                    .is_some_and(|h| h.kind == SheetKind::Preferences)
                    && !c[0].is_empty()
                {
                    // With A filled there is already something in columns A to J: `pref` delivers it.
                    l.preferences.push((c[0].clone(), c[1].clone()));
                }
            }
        }
    }
    announce(&mut l, &mut inside, b"");
    l
}

/// Cell `col` of row `row` (from 1) of `text` as the firmware reads it; empty if there is none.
fn cell_in(text: &[u8], row: usize, col: usize) -> String {
    row.checked_sub(1)
        .and_then(|f| rows(text).get(f).copied())
        .filter(|line| line.len() <= LINE_MAX)
        .map(|line| String::from_utf8_lossy(&split(line).0[col]).into_owned())
        .unwrap_or_default()
}

fn is_error(row: Option<usize>, cell: String, code: ProblemCode) -> Problem {
    Problem {
        row,
        cell,
        is_error: true,
        code,
    }
}

/// What would make the controller discard this **profile** (the text as it is sent to it) and run the factory one, or
/// run a mode that is not the one shown: an excess row, a mode 1 that the controller does not find where the app sees it,
/// that is not for USB or that the controller ends earlier than the app. `profile` is what the app shows (the working copy, from
/// which `text` comes): its rows are those of the text. Each problem gives the row and what to do; empty if the controller
/// can use it.
pub(crate) fn profile_problems(text: &str, profile: &ProfileFile) -> Vec<Problem> {
    let views = seen_sheets(profile);
    let mode1 = views.iter().find(|h| h.kind == SheetType::ProfileName);
    let bytes = text.as_bytes();
    let l = read(bytes);
    let mut v: Vec<Problem> = l
        .too_long
        .iter()
        .map(|&(row, len)| {
            is_error(
                Some(row),
                format!("A{row}"),
                ProblemCode::RowTooLong {
                    row,
                    max: LINE_MAX,
                    length: len,
                },
            )
        })
        .collect();
    if let Some(seen) = mode1 {
        mode_1_problems(&l, bytes, seen, &mut v);
    }
    // The sensitivity that is shown comes from the preferences sheets the app reads; the one the controller applies,
    // from those it reads. If the 12 come out different, it says which sheets it reads differently. A row already stated (that of mode 1, a
    // long one) is not repeated.
    for d in differences_that_count(&l, &views, profile) {
        let p = profile_preferences(&l, &views, bytes, d);
        if !v.iter().any(|q| q.row == p.row) {
            v.push(p);
        }
    }
    // From mode 2 to the last one it loads (`mode_divergence` stops there), the controller has to number the modes as the
    // app does; mode 1 is covered by its own errors above.
    if let Some(d) = mode_divergence(&l, &views)
        && d.index >= 1
        && !v.iter().any(|q| q.row == Some(d.row))
    {
        v.push(is_error(
            Some(d.row),
            format!("A{}", d.row),
            ProblemCode::ModeNumbering {
                row: d.row,
                app_mode: d.app_mode,
                controller_mode: d.controller_mode,
            },
        ));
    }
    v
}

/// The preferences sheets the controller reads (`type_of` in `qs_csv.c`: the A cell **starts** with `Preferences`, with that
/// capitalisation) versus those the app reads (`SheetType::Preferences` in `qcm-config`: the whole word, ignoring
/// case): where they do not match. The controller applies their values row by row (`on_pref`, all sheets) and the
/// app shows them (those of `qcm-config`), so they have to be the same sheets and end on the same row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PreferencesDifference {
    /// The controller reads the sheet of this row as preferences, and the app does not.
    ControllerOnly(usize),
    /// The app reads the sheet of this row as preferences, and the controller does not.
    AppOnly(usize),
    /// Both read it, but the controller ends it earlier, at `end`.
    EndsEarly { row: usize, end: usize },
}

fn preference_differences(l: &FirmwareReading, views: &[SeenSheet]) -> Vec<PreferencesDifference> {
    use std::collections::{BTreeMap, BTreeSet};
    // Keyword row -> row where it closes, for the firmware and for the app.
    let controller_value: BTreeMap<usize, Option<usize>> = l
        .sheets
        .iter()
        .filter(|h| h.kind == SheetKind::Preferences)
        .map(|h| (h.row, h.end))
        .collect();
    let app_value: BTreeMap<usize, Option<usize>> = views
        .iter()
        .filter(|h| h.kind == SheetType::Preferences)
        .map(|h| (h.row, h.end))
        .collect();
    let rows: BTreeSet<usize> = controller_value
        .keys()
        .chain(app_value.keys())
        .copied()
        .collect();
    rows.into_iter()
        .filter_map(
            |row| match (controller_value.get(&row), app_value.get(&row)) {
                (Some(_), None) => Some(PreferencesDifference::ControllerOnly(row)),
                (None, Some(_)) => Some(PreferencesDifference::AppOnly(row)),
                // As with mode 1: what closes the sheet for the app also closes it for the firmware.
                (Some(&Some(end)), Some(&app)) if ends_before(Some(end), app) => {
                    Some(PreferencesDifference::EndsEarly { row, end })
                }
                _ => None,
            },
        )
        .collect()
}

/// The 12 sensitivity preferences ([`crate::prefs::defs`], in their order) as the firmware leaves them with the rows it
/// reads from `l` (`on_pref`: the name ignoring ASCII case, the last valid row wins and a bad one overrides nothing); `None` if no row
/// says anything valid about it.
fn firmware_values(l: &FirmwareReading) -> Vec<Option<i64>> {
    crate::prefs::defs()
        .iter()
        .map(|d| {
            l.preferences
                .iter()
                .rev()
                .filter(|(name, _)| name.eq_ignore_ascii_case(d.name.as_bytes()))
                .find_map(|(_, value)| {
                    crate::sensitivity::valid_value(d, &String::from_utf8_lossy(value))
                })
        })
        .collect()
}

/// The [`PreferencesDifference`] of a file that **count**: all of them, if the 12 preferences the firmware leaves with
/// the rows it reads (`l`) are not those the app reads from `profile_file` (those of its `Preferences` sheets); none if they come out equal
/// (a sheet that only one of the two reads with none of the 12, such as a mode the controller reads as preferences, does not change
/// what is applied). What is outside the 12 is not applied by the firmware today.
fn differences_that_count(
    l: &FirmwareReading,
    views: &[SeenSheet],
    profile_file: &ProfileFile,
) -> Vec<PreferencesDifference> {
    let app_value: Vec<Option<i64>> = crate::prefs::defs()
        .iter()
        .map(|d| crate::sensitivity::value_in(profile_file, d))
        .collect();
    if firmware_values(l) == app_value {
        return Vec::new();
    }
    preference_differences(l, views)
}

/// What the controller opens at row `c` (from 1); `None` if it opens no sheet there (it reads it as a blank line).
fn what_it_opens(l: &FirmwareReading, c: usize) -> Option<OpenedSheet> {
    l.sheets.iter().find(|h| h.row == c).map(|h| match h.kind {
        SheetKind::Preferences => OpenedSheet::Preferences,
        SheetKind::Infrared => OpenedSheet::Infrared,
        SheetKind::Profile => OpenedSheet::OtherMode,
    })
}

/// The problem of a [`PreferencesDifference`] of the profile, with its row and what to do.
fn profile_preferences(
    l: &FirmwareReading,
    views: &[SeenSheet],
    bytes: &[u8],
    d: PreferencesDifference,
) -> Problem {
    match d {
        PreferencesDifference::ControllerOnly(r) => {
            let seen = match views.iter().find(|h| h.row == r).map(|h| h.kind) {
                Some(SheetType::ProfileName) => SeenAs::Mode,
                Some(_) => SeenAs::OtherSheet,
                None => SeenAs::NotASheet,
            };
            is_error(
                Some(r),
                format!("A{r}"),
                ProblemCode::DevicePrefsSheetOnly {
                    row: r,
                    cell_text: cell_in(bytes, r, 0),
                    seen_as: seen,
                },
            )
        }
        PreferencesDifference::AppOnly(r) => is_error(
            Some(r),
            format!("A{r}"),
            ProblemCode::AppPrefsSheetOnly {
                row: r,
                cell_text: cell_in(bytes, r, 0),
            },
        ),
        PreferencesDifference::EndsEarly { row, end: c } => is_error(
            Some(c),
            format!("A{c}"),
            ProblemCode::PrefsSheetEndsEarly {
                start: row,
                row: c,
                cell_text: cell_in(bytes, c, 0),
                opens: what_it_opens(l, c),
            },
        ),
    }
}

/// The problems of mode 1 as the app sees it (`seen`): where the controller finds it, its channel and where it ends it.
fn mode_1_problems(l: &FirmwareReading, bytes: &[u8], seen: &SeenSheet, v: &mut Vec<Problem>) {
    let n = seen.row;
    let controller_value = l.first_profile();
    match controller_value {
        Some(h) if h.row == n => {
            // The channel row, if it is one of the long ones, is already stated: the channel comes from there.
            if !l.is_long(n + 2) && !channel_that_runs(&h.channel) {
                v.push(is_error(
                    Some(n + 2),
                    format!("C{}", n + 2),
                    ProblemCode::Mode1Channel {
                        row: n + 2,
                        channel: String::from_utf8_lossy(&h.channel).into_owned(),
                    },
                ));
            }
            // The controller ends mode 1 earlier than the app. The rows seen in mode 1 from there on are not
            // run by it. (The reverse does not happen with the text that is sent: what closes a sheet for the app also closes it
            // for the firmware.) A long row closes nothing: it is not even read.
            if let Some(c) = h.end
                && ends_before(h.end, seen.end)
            {
                v.push(end_of_mode_1(l, bytes, c));
            }
        }
        // The sheet's row, if it is one of the long ones, is already stated.
        _ if l.is_long(n) => {}
        // The controller runs a sheet from before the one the app does not see as mode 1 (` Profile Name,x,...`: the app does not open it with the
        // space in front and B filled, and the writer strips the space). The cause is in that row.
        Some(h) if h.row < n => {
            let m = h.row;
            v.push(is_error(
                Some(m),
                format!("A{m}"),
                ProblemCode::Mode1EarlierSheet {
                    row: m,
                    cell_text: cell_in(bytes, m, 0),
                    seen_row: n,
                },
            ));
        }
        other => {
            // With another sheet, the controller runs it; without one, the factory profile.
            let other_row = other.map(|h| h.row);
            let a = cell_in(bytes, n, 0);
            // The cell itself opens for the controller another kind of sheet (`Preferences Profile`: the app reads it as a mode because
            // it carries "Profile").
            let other_sheet = l
                .sheets
                .iter()
                .find(|h| h.row == n && h.kind != SheetKind::Profile)
                .and_then(|_| what_it_opens(l, n));
            let code = if let Some(what) = other_sheet {
                ProblemCode::Mode1ReadAsOtherSheet {
                    row: n,
                    cell_text: a,
                    opens: what,
                    other_row,
                }
            } else if is_keyword(a.as_bytes()) {
                ProblemCode::Mode1Misread { row: n, other_row }
            } else {
                ProblemCode::Mode1Unrecognized {
                    row: n,
                    cell_text: a,
                    other_row,
                }
            };
            v.push(is_error(Some(n), format!("A{n}"), code));
        }
    }
}

/// The problem of a mode 1 that the controller ends at row `c` (from 1) of `bytes`, earlier than the app: what the
/// controller reads there and which cell to change.
fn end_of_mode_1(l: &FirmwareReading, bytes: &[u8], c: usize) -> Problem {
    is_error(
        Some(c),
        format!("A{c}"),
        ProblemCode::Mode1EndsEarly {
            row: c,
            cell_text: cell_in(bytes, c, 0),
            opens: what_it_opens(l, c),
        },
    )
}

/// Why the controller does not read **`prefs.csv`** (`prefs`, from which `text` comes, the text as it is sent to it) the way the
/// app does, in loose sentences that say what happens and not what to do: with an excess row or without any sheet
/// it recognises, the controller sets the factory profile; with a preferences sheet that it reads differently from the app (as in the
/// profile), it applies other preferences than those shown. Empty if it reads it the same.
///
/// Such a controller `prefs.csv` is not used ([`crate::Editing::new`]): it starts from the factory values and the app writes
/// its own on save. That is why fixing it is not requested: the app does not fix it, it replaces it.
pub(crate) fn prefs_reasons(text: &str, prefs: &ProfileFile) -> Vec<PrefsReason> {
    let bytes = text.as_bytes();
    let l = read(bytes);
    let mut v: Vec<PrefsReason> = l
        .too_long
        .iter()
        .map(|&(row, len)| PrefsReason::RowTooLong {
            row,
            max: LINE_MAX,
            length: len,
        })
        .collect();
    if l.sheets.is_empty() {
        v.push(PrefsReason::NoRecognisedSheet);
        return v;
    }
    let views = seen_sheets(prefs);
    for d in differences_that_count(&l, &views, prefs) {
        v.push(match d {
            PreferencesDifference::ControllerOnly(r) => PrefsReason::DeviceReadsSheet {
                row: r,
                cell_text: cell_in(bytes, r, 0),
            },
            PreferencesDifference::AppOnly(r) => PrefsReason::AppReadsSheet {
                row: r,
                cell_text: cell_in(bytes, r, 0),
            },
            PreferencesDifference::EndsEarly { row, end } => PrefsReason::DeviceEndsSheet {
                row,
                end,
                cell_text: cell_in(bytes, end, 0),
            },
        });
    }
    v
}

/// A [`PrefsReason`] as Rust writes it, in English: the error of a controller `prefs.csv` that is not used
/// ([`crate::ProfileError::UnreadableProfile`], phase 5 R6) and the text of [`format_text`] (the log, phase 6).
pub(crate) fn reason_text(m: &PrefsReason) -> String {
    match m {
        PrefsReason::RowTooLong { row, max, length } => format!(
            "its row {row} is over {max} bytes ({length}), the most the controller reads at once, and because of it the controller uses the factory profile"
        ),
        PrefsReason::NoRecognisedSheet => "it has no sheet the controller recognises, one that starts with \"Preferences\" with that capital letter, and because of that the controller uses the factory profile".to_owned(),
        PrefsReason::DeviceReadsSheet { row, cell_text } => format!(
            "the controller reads its sheet at row {row} (\"{cell_text}\") as preferences, and the app does not"
        ),
        PrefsReason::AppReadsSheet { row, cell_text } => format!(
            "the app reads its sheet at row {row} (\"{cell_text}\") as preferences, and the controller does not"
        ),
        PrefsReason::DeviceEndsSheet {
            row,
            end,
            cell_text,
        } => format!(
            "the controller ends its preferences sheet from row {row} at row {end} (\"{cell_text}\"), and the app does not"
        ),
    }
}

/// What the controller opens on a row, as the English texts of [`format_text`] say it.
fn sheet_in_text(h: OpenedSheet) -> &'static str {
    match h {
        OpenedSheet::Preferences => "a preferences sheet",
        OpenedSheet::Infrared => "an infrared sheet",
        OpenedSheet::OtherMode => "another mode",
    }
}

/// The text of a format problem ([`profile_problems`], [`prefs_problems`]) as Rust writes it, in English: the
/// log and the error that blocks saving ([`crate::Problem::text`]). The
/// screen writes its own from the code. `None` for a code that is not a format one.
pub(crate) fn format_text(c: &ProblemCode) -> Option<String> {
    let consequence = |another: &Option<usize>| match another {
        None => "the controller does not use this profile and uses the factory one".to_owned(),
        Some(f) => {
            format!("the controller runs the sheet at row {f}, which is not the one seen here")
        }
    };
    Some(match c {
        ProblemCode::RowTooLong { row, max, length } => format!(
            "Row {row} is over {max} bytes ({length}), the most the controller reads at once, and because of it the controller does not use this profile and uses the factory one: shorten that row in the profile file (for example, the note in column K)."
        ),
        ProblemCode::DevicePrefsSheetOnly {
            row: r,
            cell_text: a,
            seen_as,
        } => {
            let seen_text = match seen_as {
                SeenAs::Mode => "which is seen here as a mode",
                SeenAs::OtherSheet => "which is seen here as another sheet",
                SeenAs::NotASheet => "which is not a sheet here",
            };
            format!(
                "The controller reads the sheet at row {r} (cell A{r}: \"{a}\") as preferences, {seen_text}: it applies its values even if they are not seen in this game's sensitivity. If it is the preferences sheet, put \"Preferences\" in cell A{r} of the profile file; if not, change what it says so it does not start with \"Preferences\"."
            )
        }
        ProblemCode::AppPrefsSheetOnly {
            row: r,
            cell_text: a,
        } => format!(
            "The controller does not read the sheet at row {r} (cell A{r}: \"{a}\") as preferences: its values are seen in this game's sensitivity, but the controller does not apply them. It only recognises it if the cell says exactly \"Preferences\", with that capital letter: fix it in the profile file."
        ),
        ProblemCode::PrefsSheetEndsEarly {
            start: row,
            row: c,
            cell_text: a,
            opens,
        } => {
            let opened_as = opens.map_or_else(
                || "which it reads as a blank line".to_owned(),
                |what| {
                    format!(
                        "where it reads cell A{c} (\"{a}\") as the start of {}",
                        sheet_in_text(what)
                    )
                },
            );
            format!(
                "The controller ends the preferences sheet from row {row} at row {c}, {opened_as}: it does not apply the values below as they are seen in this game's sensitivity. Change what cell A{c} says in the profile file."
            )
        }
        ProblemCode::Mode1Channel { row, channel } => {
            let channel_is = if channel.is_empty() {
                "is empty".to_owned()
            } else {
                format!("is \"{channel}\"")
            };
            format!(
                "The channel of mode 1 (cell C{row}) {channel_is}, and the controller only runs mode 1 over usb or both: with another channel it does not use this profile and uses the factory one. Put \"usb\" in that cell of the profile file."
            )
        }
        ProblemCode::Mode1EarlierSheet {
            row: m,
            cell_text: a,
            seen_row: n,
        } => format!(
            "The controller runs the sheet at row {m} (cell A{m}: \"{a}\") as mode 1, and here mode 1 is seen at row {n}: what is seen is not what the controller runs. Change what cell A{m} says in the profile file, or remove that sheet."
        ),
        ProblemCode::Mode1ReadAsOtherSheet {
            row: n,
            cell_text: a,
            opens,
            other_row,
        } => format!(
            "The controller does not read row {n} as mode 1: it reads cell A{n} (\"{a}\") as the start of {}, not of a mode, and {}. Change that cell in the profile file so it starts with \"Profile\" (for example, \"Profile Name\").",
            sheet_in_text(*opens),
            consequence(other_row)
        ),
        ProblemCode::Mode1Misread { row: n, other_row } => format!(
            "The controller does not read the mode 1 sheet at row {n}, where the app sees it: an earlier row makes it read the file differently (for example, another sheet without the blank line that closes it), and {}. Check the earlier rows in the profile file.",
            consequence(other_row)
        ),
        ProblemCode::Mode1Unrecognized {
            row: n,
            cell_text: a,
            other_row,
        } => format!(
            "The controller does not recognise the mode 1 sheet: cell A{n} says \"{a}\" and it must start exactly with \"Profile\", with that capital letter (for example, \"Profile Name\"). So, {}: fix it in the profile file.",
            consequence(other_row)
        ),
        ProblemCode::Mode1EndsEarly {
            row: c,
            cell_text: a,
            opens,
        } => {
            let consequence = "it does not run that row or the ones below it, even though they are seen here in mode 1";
            match opens {
                Some(what) => format!(
                    "The controller ends mode 1 at row {c}: it reads cell A{c} (\"{a}\") as the start of {}, so {consequence}. Change what cell A{c} says in the profile file.",
                    sheet_in_text(*what)
                ),
                None => format!(
                    "The controller ends mode 1 at row {c}, which it reads as a blank line: {consequence}. Change what cell A{c} says in the profile file."
                ),
            }
        }
        ProblemCode::ModeNumbering {
            row: n,
            app_mode,
            controller_mode,
        } => {
            let consequence = "a row that changes mode would take the controller to a different mode from the one shown";
            // Only one of the two is ever set (`Divergence`): with both, what happens at row `n` is the app's side.
            match (app_mode, controller_mode) {
                (Some(a), _) => format!(
                    "The controller does not read row {n} as the start of mode {a}, where it is seen here: cell A{n} must start exactly with \"Profile\", with that capital letter (for example, \"Profile Name\"), and the rows above it must not make the controller read it otherwise. So {consequence}: fix it in the profile file."
                ),
                (None, Some(c)) => format!(
                    "The controller reads the sheet at row {n} as mode {c}, and here it is not a mode, so {consequence}. Change what cell A{n} says in the profile file so it does not start with \"Profile\"."
                ),
                (None, None) => return None,
            }
        }
        ProblemCode::PrefsCsvUnusable { reason } => format!(
            "The controller would not use the prefs.csv that would be sent as it is seen here: {}.",
            reason_text(reason)
        ),
        _ => return None,
    })
}

/// [`prefs_reasons`] as serious problems of the `prefs.csv` that would be sent. They belong to another file: they carry no row or cell
/// of the profile. The app never writes such a `prefs.csv` (a controller one that is such is not used): it is a safety net.
pub(crate) fn prefs_problems(text: &str, prefs: &ProfileFile) -> Vec<Problem> {
    prefs_reasons(text, prefs)
        .into_iter()
        .map(|m| {
            is_error(
                None,
                String::new(),
                ProblemCode::PrefsCsvUnusable { reason: m },
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(kind: SheetKind, row: usize, channel: &str, end: Option<usize>) -> ReadSheet {
        ReadSheet {
            kind,
            row,
            channel: channel.as_bytes().to_vec(),
            end,
        }
    }

    #[test]
    fn the_mode_numbering_text_names_the_row_and_the_modes_of_each_shape() {
        let text = |app_mode, controller_mode| {
            format_text(&ProblemCode::ModeNumbering {
                row: 12,
                app_mode,
                controller_mode,
            })
        };
        let app_only = text(Some(3), None).expect("app only");
        assert!(
            app_only.contains("does not read row 12 as the start of mode 3"),
            "{app_only}"
        );
        assert!(
            app_only
                .contains("cell A12 must start exactly with \"Profile\", with that capital letter"),
            "{app_only}"
        );
        // Each side is set only when its own row is the divergence one, so both are never set: the shape with both
        // says what the app-only one says, and nothing about a mode the controller would open there.
        let both = text(Some(3), Some(4)).expect("both modes");
        assert_eq!(both, app_only);
        let controller_only = text(None, Some(4)).expect("controller only");
        assert!(controller_only.contains("row 12") && controller_only.contains("mode 4"));
        assert!(
            controller_only.contains("not a mode") && controller_only.contains("A12"),
            "{controller_only}"
        );
        for t in [&app_only, &controller_only] {
            assert!(t.contains("different mode"), "{t}");
        }
        assert_eq!(text(None, None), None);
    }

    #[test]
    fn the_row_is_measured_with_the_carriage_return_and_without_the_newline() {
        let with = |len: usize, end: &str| {
            format!(
                "Profile Name,,Mode\nf.csv\nOutputs,Function,usb\n{}{end}x,normal,lip\n",
                "n".repeat(len)
            )
        };
        // With `\n`: 1023 is read; 1024, not.
        assert!(read(with(1023, "\n").as_bytes()).too_long.is_empty());
        assert_eq!(read(with(1024, "\n").as_bytes()).too_long, [(4, 1024)]);
        // With `\r\n`, the `\r` counts: 1022 is read; 1023, not.
        assert!(read(with(1022, "\r\n").as_bytes()).too_long.is_empty());
        assert_eq!(read(with(1023, "\r\n").as_bytes()).too_long, [(4, 1024)]);
        // What is measured is bytes: a two-byte character straddling the limit makes it long.
        let multi = |n: usize| format!("Profile Name\nf\nO,F,usb\n{}é\n", "n".repeat(n));
        assert!(
            read(multi(1021).as_bytes()).too_long.is_empty(),
            "1023 bytes"
        );
        assert_eq!(read(multi(1022).as_bytes()).too_long, [(4, 1024)]);
        // The last row without a line break is also measured.
        let without_break = format!("Profile Name\nf\nO,F,usb\n{}", "n".repeat(1024));
        assert_eq!(read(without_break.as_bytes()).too_long, [(4, 1024)]);
    }

    #[test]
    fn the_sheets_and_their_channel_as_the_firmware_sees_them() {
        let l = read(
            b"QuadStick Configuration,Version 1.5\r\nProfile Name,,One\r\nf.csv\r\nXBox Outputs,Function,USB\r\nA,normal,lip\r\n\r\nProfile Name,,Two\r\n\r\nXBox Outputs,Function,bluetooth\r\n",
        );
        assert_eq!(
            l.sheets,
            [
                sheet(SheetKind::Profile, 2, "USB", Some(6)),
                sheet(SheetKind::Profile, 7, "bluetooth", None)
            ]
        );
        assert!(channel_that_runs(&l.first_profile().unwrap().channel));
        // The capitalisation of the keyword counts; the spaces and tabs at the edges do not.
        assert!(read(b"profile name\nf\nO,F,usb\n").sheets.is_empty());
        assert!(read(b"PROFILE NAME\nf\nO,F,usb\n").sheets.is_empty());
        assert!(read(b"My Profile\nf\nO,F,usb\n").sheets.is_empty());
        assert_eq!(
            read(b" \tProfile Name\nf\nO,F, usb \n").sheets,
            [sheet(SheetKind::Profile, 1, "usb", None)]
        );
        assert_eq!(
            read(b"\"Profile, with a comma\"\nf\nO,F,\"both\"\n").sheets,
            [sheet(SheetKind::Profile, 1, "both", None)]
        );
        // A non-breaking space is not a space for the firmware.
        assert!(
            read("\u{a0}Profile Name\nf\nO,F,usb\n".as_bytes())
                .sheets
                .is_empty()
        );
        // A sheet that closes before its third row has no channel.
        assert_eq!(
            read(b"Profile Name\nf\n").sheets,
            [sheet(SheetKind::Profile, 1, "", None)]
        );
        assert_eq!(
            read(b"Profile Name\nf\nO,F,usb\nx\n\nPreferences\n").sheets[1].kind,
            SheetKind::Preferences
        );
    }

    #[test]
    fn a_sheet_in_the_middle_of_another_only_opens_as_in_the_firmware() {
        // An exact `Preferences` opens a new sheet; `Profile...` only with the B cell empty.
        let l = read(b"Profile Name\nf\nO,F,usb\nx,normal,lip\nPreferences,,\np\nP,V\n");
        assert_eq!(l.sheets.len(), 2);
        let l = read(b"Profile Name\nf\nO,F,usb\nProfile switch,normal,lip\n");
        assert_eq!(l.sheets.len(), 1, "a row whose output starts with Profile");
        let l = read(b"Profile Name\nf\nO,F,usb\nProfile Name,,Two\n");
        assert_eq!(l.sheets.len(), 2);
        // In the second and third row of a sheet none is looked for.
        let l = read(b"Profile Name\nPreferences\nO,F,usb\n");
        assert_eq!(l.sheets.len(), 1);
        // A long row counts as a row: the third of the sheet is still the channel one.
        let len = format!("Profile Name\n{}\nO,F,usb\n", "n".repeat(2000));
        assert_eq!(
            read(len.as_bytes()).sheets,
            [sheet(SheetKind::Profile, 1, "usb", None)]
        );
        // The header is only the first row, and ignoring case. In another row it is just a row: here, the channel one
        // (without this, the channel stayed empty).
        assert!(read(b"quadstick configuration,1\n").sheets.is_empty());
        assert_eq!(read(b"x\nProfile Name\nf\nO,F,usb\n").sheets[0].row, 2);
        assert_eq!(
            read(b"Profile Name\nf\nQuadStick Configuration,F,usb\n").sheets,
            [sheet(SheetKind::Profile, 1, "usb", None)]
        );
    }

    #[test]
    fn where_the_firmware_closes_each_sheet() {
        // The blank line (just a row with no commas, or with spaces) closes it at its row.
        let l = read(b"Profile Name\nf\nO,F,usb\nx,normal,lip\n \t\nPreferences\np\nP,V\n");
        assert_eq!(
            l.sheets,
            [
                sheet(SheetKind::Profile, 1, "usb", Some(5)),
                sheet(SheetKind::Preferences, 6, "", None)
            ]
        );
        assert_eq!(read(b"Profile Name\nf\nO,F,usb\n,\n").sheets[0].end, None);
        // An exact `Preferences` and `Infrared` open another sheet even if B is not empty, and close it at their row;
        // with anything else after, only with B empty.
        for (row, kind) in [
            ("Preferences,normal,lip", SheetKind::Preferences),
            ("Infrared,normal,lip", SheetKind::Infrared),
            ("Preferences2,,lip", SheetKind::Preferences),
            ("Infrared x,,lip", SheetKind::Infrared),
            (" Infrared x\t,,lip", SheetKind::Infrared),
        ] {
            let l = read(
                format!("Profile Name\nf\nO,F,usb\nx,normal,lip\n{row}\nB,normal,lip\n").as_bytes(),
            );
            assert_eq!(l.sheets.len(), 2, "{row}");
            assert_eq!(l.sheets[0].end, Some(5), "{row}");
            assert_eq!((l.sheets[1].kind, l.sheets[1].row), (kind, 5), "{row}");
        }
        for row in [
            "Preferences2,normal,lip",
            "Infrared x,normal,lip",
            "preferences,,lip",
            "infrared,,",
        ] {
            let l = read(
                format!("Profile Name\nf\nO,F,usb\nx,normal,lip\n{row}\nB,normal,lip\n").as_bytes(),
            );
            assert_eq!(l.sheets.len(), 1, "{row}");
            assert_eq!(l.sheets[0].end, None, "{row}");
        }
        // Outside a sheet, `Infrared` also opens its own.
        assert_eq!(
            read(b"Infrared\nir.csv\nCode,Value\n").sheets,
            [sheet(SheetKind::Infrared, 1, "", None)]
        );
    }

    #[test]
    fn the_cell_is_cut_at_63_bytes_and_there_are_only_12() {
        let (c, n) = split(format!("{},b,c,d,e,f,g,h,i,j,k,l,m,n", "a".repeat(70)).as_bytes());
        assert_eq!(n, 14);
        assert_eq!(c[0].len(), 63);
        assert_eq!(c[11], b"l");
        // A channel with spaces beyond byte 63 is read up to there.
        let (c, _) = split(format!("O,F,usb{}x", " ".repeat(70)).as_bytes());
        assert_eq!(c[2], b"usb");
    }

    #[test]
    fn the_controller_cell_strips_only_space_and_tab_after_cutting_at_63_bytes() {
        // The edges: only ' ' and '\t', not the Unicode spaces (`trim` of qs_csv.c).
        assert_eq!(controller_cell(" \t A \t "), "A");
        assert_eq!(controller_cell("\u{a0}A"), "\u{a0}A");
        assert_eq!(controller_cell("A\u{3000}"), "A\u{3000}");
        // It is cut BEFORE trimming: `A` + 62 spaces + `x` is, for the controller, `A`.
        assert_eq!(controller_cell(&format!("A{}x", " ".repeat(62))), "A");
        // 63 bytes exactly are not cut; 64 are.
        assert_eq!(controller_cell(&format!("{}x", "a".repeat(62))).len(), 63);
        assert_eq!(controller_cell(&"a".repeat(64)), "a".repeat(63));
        // The cut can end in a Unicode blank and that one is not stripped: `A` + 60 spaces + NBSP is 63 bytes.
        let cell = format!("A{}\u{a0}x", " ".repeat(60));
        let truncated = controller_cell(&cell);
        assert_eq!(truncated, format!("A{}\u{a0}", " ".repeat(60)));
        // A cut mid-letter leaves U+FFFD, which is neither part of any name nor a blank; the edges are trimmed all the same.
        let cell = format!("A{}é", " ".repeat(61));
        let truncated = controller_cell(&cell);
        assert_eq!(truncated, format!("A{}\u{fffd}", " ".repeat(61)));
        let cell = format!("{}é", "\t".repeat(62));
        let truncated = controller_cell(&cell);
        assert_eq!(truncated, "\u{fffd}");
        // And an NBSP at the start of a cell cut mid-letter is not stripped either.
        let cell = format!("\u{a0}{}é", "a".repeat(60));
        let truncated = controller_cell(&cell);
        assert_eq!(truncated, format!("\u{a0}{}\u{fffd}", "a".repeat(60)));
    }

    /// A doubled double quote inside a quoted cell (`cargo mutants`, `split`: `+=` replaced by `*=` and by `-=`, which never terminate)
    /// stays inside the quotes, so a comma that comes after does not separate cells.
    #[test]
    fn splitting_a_double_quote_inside_quotes_does_not_close_them() {
        let (c, n) = split(br#"a,"x"",y",z"#);
        assert_eq!(n, 3);
        assert_eq!(c[0], b"a");
        assert_eq!(c[1], br#"x",y"#);
        assert_eq!(c[2], b"z");
    }

    /// The safety net of `prefs_problems` was exercised by nothing (`cargo mutants`: returning `vec![]` passed
    /// all the tests, including those of the core). The app never writes such a `prefs.csv`, and that is why it is only reached
    /// by hand.
    #[test]
    fn prefs_problems_says_what_the_controller_does_not_read_like_the_app() {
        let prefs = ProfileFile::load(&crate::prefs::default_text());
        // The text the app writes: the controller reads it as it does.
        assert!(prefs_problems(&prefs.to_csv_text(), &prefs).is_empty());
        // A text with no sheet the controller recognises: a serious problem of the `prefs.csv`, with no row or cell.
        let p = prefs_problems("nothing,more\n", &prefs);
        assert_eq!(p.len(), 1, "{p:?}");
        assert!(p[0].is_error);
        assert_eq!((p[0].row, p[0].cell.as_str()), (None, ""));
        assert_eq!(
            p[0].code,
            ProblemCode::PrefsCsvUnusable {
                reason: PrefsReason::NoRecognisedSheet
            }
        );
        // What Rust still writes of it (the log and the error that blocks saving).
        let text = p[0].text();
        assert!(
            text.starts_with(
                "The controller would not use the prefs.csv that would be sent as it is seen here: "
            ),
            "{}",
            text
        );
        assert!(text.contains("it has no sheet"), "{}", text);
        assert!(text.ends_with("uses the factory profile."), "{}", text);
    }

    /// ONE table of cases for the TWO readers. The app (`seen_sheets`, on `qcm-config`) and the controller (`read`, like
    /// `qs_csv.c`) close the first sheet of a file each in its own way, and on purpose: the controller also opens a sheet
    /// where the app does not (`Preferences2`), and that is why it closes it one row earlier. Each case states both answers, so a
    /// change in either reader (or in the search range of the blank line) shows up here with the file
    /// that breaks it. `None`: the sheet continues to the end of the file.
    #[test]
    fn where_the_first_sheet_closes_for_the_app_and_for_the_controller() {
        // (what it tests, file, close for the app, close for the controller)
        let cases: &[(&str, &str, Option<usize>, Option<usize>)] = &[
            (
                "no blank line and no other sheet: it reaches the end",
                "Profile Name\nf\nO,F,usb\nx,normal,lip\n",
                None,
                None,
            ),
            (
                "the blank line of the fourth row already closes it",
                "Profile Name\nf\nO,F,usb\n\nx,normal,lip\n",
                Some(4),
                Some(4),
            ),
            (
                "the one on the third row (where the channel goes) does not close it",
                "Profile Name\nf\n\nx,normal,lip\n",
                None,
                None,
            ),
            (
                "a blank line further down",
                "Profile Name\nf\nO,F,usb\nx,normal,lip\n\ny,normal,lip\n",
                Some(5),
                Some(5),
            ),
            (
                "with a space and a tab it is blank too",
                "Profile Name\nf\nO,F,usb\nx,normal,lip\n \t\ny,normal,lip\n",
                Some(5),
                Some(5),
            ),
            (
                "a row of a single cell with text is not a blank line",
                "Profile Name\nf\nO,F,usb\nnote\nx,normal,lip\n",
                None,
                None,
            ),
            (
                "nor is a row with only a comma (two empty cells)",
                "Profile Name\nf\nO,F,usb\n,\nx,normal,lip\n",
                None,
                None,
            ),
            (
                "the blank line is the last row of the file",
                "Profile Name\nf\nO,F,usb\nx,normal,lip\n\n",
                Some(5),
                Some(5),
            ),
            (
                "the keyword of another sheet closes it on its row",
                "Profile Name\nf\nO,F,usb\nx,normal,lip\nPreferences\np\nP,V\n",
                Some(5),
                Some(5),
            ),
            (
                "a sheet only the controller opens (Preferences2): it closes it earlier",
                "Profile Name\nf\nO,F,usb\nx,normal,lip\nPreferences2,,\ny,normal,lip\n\nz\n",
                Some(7),
                Some(5),
            ),
            (
                "with the blank line right next to that sheet, the app closes it one row later",
                "Profile Name\nf\nO,F,usb\nx,normal,lip\nPreferences2,,\n\nz\n",
                Some(6),
                Some(5),
            ),
        ];
        for (what, text, app, controller) in cases {
            let views = seen_sheets(&ProfileFile::load(text));
            let read_lines = read(text.as_bytes());
            assert_eq!(views[0].end, *app, "app: {what}");
            assert_eq!(read_lines.sheets[0].end, *controller, "controller: {what}");
        }
    }
}
