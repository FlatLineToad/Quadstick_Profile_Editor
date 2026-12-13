//! Import and export profiles, and which rows of a profile the v1 controller can do.
//!
//! On import the file is validated and it is shown, row by row and in plain language, what this
//! controller does and what it does not (`PROTOCOL.md` §7). What the controller does not do is **not removed**: the profile is
//! kept whole, so that it stays valid on a QuadStick or on a controller with more capabilities.

use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::Path;
use std::sync::OnceLock;

use protocol::{
    Capabilities, Fitted, combination_sensors, in_jack_input, input_sensor, joystick_input,
    lip_input,
};
use qcm_config::{
    Binding, Issue, ModeSheet, ProfileFile, SheetType, SkippedTabKind, WorkbookLimitation,
    XLSX_MAX_WORKBOOK_BYTES, export_xlsx, import_xlsx,
};
use serde::{Deserialize, Serialize};

use crate::advanced::{AdvancedEditing, AdvancedRow, advanced_rows, last_row_of, normalize_rows};
use crate::format::{self, CONTROLLER_WHITESPACE, controller_cell};
use crate::modes::{ModeState, walk};
use crate::sensitivity;
use crate::store::write_atomic;
use crate::text::{MAX_TEXT, normalize_with_notice, read_bounded};
use crate::xbox::xbox_equivalent;
use crate::{Problem, ProblemCode, ProfileError};

/// Why the controller does not run a row of a mode, or why it is not available on this board ([`RowView::reason`](crate::RowView),
/// [`ReportRow::reason`]), as data: the interface composes the sentence. In JSON the code goes in `code` and its parameters
/// beside it (`{"code":"playstation_output","xbox":"A"}`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum RowReason {
    /// The row's output is a QuadStick setting the mode changes while active that this version does not run
    /// (`enable_rumble,,1`; the ones it runs are in [`Capabilities::mode_settings`]).
    UnsupportedSetting,
    /// The row sets, while the mode is active, a preference this version runs (`mouse_speed,,200`), but its value (column
    /// C) is not a single whole number from `min` to `max`: the controller skips the row and the mode keeps the profile's
    /// value.
    InvalidSettingValue { min: i32, max: i32 },
    /// The row has several inputs (a sequence): this version does not run them.
    UnsupportedSequence,
    /// The input is not one of this controller's.
    UnsupportedInput,
    /// The output function is not one this controller runs.
    UnsupportedFunction,
    /// The output is not one of this controller's.
    UnsupportedOutput,
    /// A PlayStation output that on this controller is the Xbox output `xbox` (a CSV name).
    PlaystationOutput { xbox: String },
    /// The pressure sensor `sensor` (1 to 4) is not mounted on this board.
    SensorNotFitted { sensor: u8 },
    /// The lip sensor is not mounted on this board.
    LipNotFitted,
    /// The joystick is not mounted on this board.
    JoystickNotFitted,
    /// The board has no IN jack (`digital_in_1`, `digital_in_2`): the rev04b.
    InJackNotFitted,
    /// The row's mode has a channel that is neither `usb` nor `both`: the controller keeps the mode in its cycle but runs
    /// none of its rows ([`crate::ModeState::NotUsb`]).
    ModeNotUsb,
    /// The row's mode is beyond the `max` modes the controller loads ([`crate::ModeState::Ignored`]).
    ModeIgnored { max: u32 },
    /// The controller numbers the modes differently from the row's mode on ([`crate::ModeState::Misread`]): what it runs
    /// as this mode is not what is shown.
    ModeMisread,
    /// The controller ends the row's mode at row `row` (from 1), before this row: it does not run it.
    ModeEndsEarly { row: usize },
    /// The mode already has the `max` rows the controller loads: it skips this one.
    TooManyRows { max: u32 },
    /// The row is over `max` bytes, the most the controller reads at once: it does not read it (and, because of it, runs
    /// the factory profile).
    RowTooLong { max: u32 },
}

/// A row of a mode of an imported profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ReportRow {
    /// Row number (from 1) in the text [`import_profile`] returns, which is the one that gets saved.
    pub row: usize,
    /// The row's inputs, as they are in the file: one, or several in order (a sequence). The interface joins them in its
    /// language (`thenSeparator`); there is no separator in the data.
    pub inputs: Vec<String>,
    /// The row's output (column A).
    pub output: String,
    /// Why the controller does not run it, as data; `None` for the supported ones.
    pub reason: Option<RowReason>,
}

/// What the controller does with a mode of an imported profile and with each of its rows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ModeReport {
    /// The mode's number as the app shows it (from 1).
    pub n: u32,
    /// Its name, if it has one (the screen calls an unnamed one "Mode N" in its language).
    pub name: Option<String>,
    /// What the controller does with the mode as a whole.
    pub state: ModeState,
    /// The rows of the mode that this controller runs.
    pub supported: Vec<ReportRow>,
    /// The rows that it does not, each with its reason (the mode's own, if it is the mode that does not run). They are kept
    /// in the profile.
    pub unsupported: Vec<ReportRow>,
}

/// What the import of a profile reports.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ImportReport {
    /// Every mode of the file, in order, with the verdict of each of its rows.
    pub modes: Vec<ModeReport>,
    /// With the returned text the controller would discard the profile and run the factory one.
    pub uses_factory_profile: bool,
    /// What the `qcm-config` validator found in the file and the warnings from reading
    /// the `.xlsx` ([`Problem`]).
    pub problems: Vec<Problem>,
    /// How many outputs (in all the modes) had a PlayStation name with an Xbox equivalent and were converted to it on
    /// import (`circle` to `B`...; the "PlayStation Outputs" labels are converted too, and not counted). The rows of the
    /// report already carry the Xbox name.
    pub converted_to_xbox: usize,
}

/// Format of [`export_profile`]. In JSON, `"csv"` or `"xlsx"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Format {
    Csv,
    Xlsx,
}

/// What the v1 controller says about a row: see [`evaluate`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Verdict {
    /// None of its pieces goes beyond what the controller runs (input, function and output).
    pub supported: bool,
    /// The sensors it uses are mounted on this board.
    pub available: bool,
    /// The reason it does not run. What the mode does to the row comes first ([`crate::modes::walk`]: the row too long, the
    /// mode's state, the row after where the firmware ends the mode, the mode's 128 rows); then, in the order of
    /// [`evaluate`]: profile setting (one this version does not run, or its value), sequence, input, function, output (with
    /// the Xbox equivalent if it is a PlayStation one) and, last, what is not mounted. The one about the 128 rows is the
    /// exception: it comes after those of [`evaluate`].
    pub reason: Option<RowReason>,
    /// The output is a preference the mode sets while active, one the controller runs ([`Capabilities::mode_setting`],
    /// an output that is not a controller one), whether its value is valid or not. The firmware keeps those apart from the
    /// rows of the mode: they do not count towards its [`crate::modes::MAX_ROWS_PER_MODE`].
    pub mode_setting: bool,
}

/// What the controller does with row `b` of a mode, the row on its own: what the mode does to it (its channel, the
/// 128 rows, where the firmware ends it) is [`crate::modes::walk`]'s.
///
/// It reads the cells **like the firmware** ([`controller_cell`]): cut at 63 bytes and with no whitespace other than the space and the
/// tab. Otherwise the app takes as run a row the controller skips (`normal<U+00A0>300`) or the other way round (`A` +
/// 62 spaces + `x`). The test `firmware_contract` compares it with the real
/// `qs_load`.
///
/// The **function** does not need the cut: [`first_word`] already skips leading whitespace and the cut only shortens
/// a first word of 64 bytes or more, which is not a function either before or after shortening it.
///
/// Like `on_binding` of the firmware, an output that is not a controller one but a preference a mode can set
/// ([`Capabilities::mode_setting`]: `mouse_speed,normal,200`) is a **mode setting**: its value is column C, which has to be
/// the only input, and column B is ignored. It is run if the value is valid ([`Capabilities::mode_setting_value_ok`]).
pub(crate) fn evaluate(b: &Binding, caps: &Capabilities, fitted: &Fitted) -> Verdict {
    let output = controller_cell(&b.output);
    let inputs: Vec<_> = b.inputs.iter().map(|e| controller_cell(e)).collect();
    if let Some(range) = caps
        .mode_setting(&output)
        .filter(|_| !caps.runs_output(&output))
    {
        // The value is not a measured input: nothing to be mounted.
        let reason = (!Capabilities::mode_setting_value_ok(range, &inputs)).then_some(
            RowReason::InvalidSettingValue {
                min: range.0,
                max: range.1,
            },
        );
        return Verdict {
            supported: reason.is_none(),
            available: true,
            reason,
            mode_setting: true,
        };
    }
    let not_fitted = inputs
        .iter()
        .find_map(|input| fitting_reason(input, fitted));
    let available = not_fitted.is_none();
    let over_capacity = if is_mode_setting(&output) {
        Some(RowReason::UnsupportedSetting)
    } else if inputs.len() > 1 {
        Some(RowReason::UnsupportedSequence)
    } else if inputs.first().is_none_or(|e| !caps.runs_input(e)) {
        Some(RowReason::UnsupportedInput)
    } else if !caps.function_cell(&controller_cell(&b.function)) {
        Some(RowReason::UnsupportedFunction)
    } else if !caps.runs_output(&output) {
        Some(output_reason(&output))
    } else {
        None
    };
    Verdict {
        supported: over_capacity.is_none(),
        available,
        reason: over_capacity.or(not_fitted),
        mode_setting: false,
    }
}

/// Why an output is not valid: the PlayStation one that has an equivalent on this controller says which it is; any
/// other, that it is not from this controller. [`import_profile`] already converts them; a profile that reaches the editor
/// some other way keeps them until [`crate::Editing::convert_to_xbox`].
fn output_reason(output: &str) -> RowReason {
    match xbox_equivalent(output) {
        Some(xbox) => RowReason::PlaystationOutput {
            xbox: xbox.to_owned(),
        },
        None => RowReason::UnsupportedOutput,
    }
}

/// The function of a row whose cell is empty (what the controller does with it).
pub(crate) const DEFAULT_FUNCTION: &str = "normal";

/// The function of a row: its first word, and an empty cell is `normal` (what the
/// controller does with it). The word ends at a space or a tab and **only** there, as in `function_is_normal` of
/// `firmware/core/qs_run.c`: `str::split_whitespace` also cut at U+00A0, the vertical tab, U+3000..., and a
/// `normal<U+00A0>300` cell came out supported when the controller skips the row.
pub(crate) fn first_word(function: &str) -> &str {
    function
        .split(CONTROLLER_WHITESPACE)
        .find(|word| !word.is_empty())
        .unwrap_or(DEFAULT_FUNCTION)
}

/// Why an input is not measured on this board: a sensor (of a tube, or the first missing one of a tube combination), the
/// lip, the joystick (a direction or a zone) or the IN jack not mounted.
pub(crate) fn fitting_reason(input: &str, fitted: &Fitted) -> Option<RowReason> {
    let is_fitted = |sensor: u8| {
        usize::from(sensor)
            .checked_sub(1)
            .and_then(|i| fitted.ps.get(i))
            .copied()
            .unwrap_or(false)
    };
    if let Some(sensor) = input_sensor(input) {
        return (!is_fitted(sensor)).then_some(RowReason::SensorNotFitted { sensor });
    }
    if let Some(sensors) = combination_sensors(input) {
        return sensors
            .iter()
            .find(|&&s| !is_fitted(s))
            .map(|&sensor| RowReason::SensorNotFitted { sensor });
    }
    if lip_input(input) {
        return (!fitted.lip).then_some(RowReason::LipNotFitted);
    }
    if in_jack_input(input) {
        return (!fitted.in_jack).then_some(RowReason::InJackNotFitted);
    }
    (joystick_input(input) && !fitted.joy).then_some(RowReason::JoystickNotFitted)
}

/// The row's output is the name of a preference that the mode changes while active
/// (`mouse_speed,,25`), not a controller output. The value goes in column C. It is the same as what
/// the `qcm-config` validator does: it first checks whether it is one of those preferences. Without regard to case, like the
/// firmware's `pref_name_cmp`. The ones this version runs are answered before ([`Capabilities::mode_setting`]): this
/// one is for the reason of the others.
fn is_mode_setting(output: &str) -> bool {
    static SETTINGS: OnceLock<HashSet<String>> = OnceLock::new();
    SETTINGS
        .get_or_init(|| {
            qcm_config::load_preferences()
                .unwrap_or_default()
                .into_iter()
                .filter(|p| p.mode_override)
                .map(|p| p.name.to_ascii_lowercase())
                .collect()
        })
        .contains(&output.to_ascii_lowercase())
}

/// Mode 1: the first profile sheet of the file.
pub(crate) fn first_mode(profile: &ProfileFile) -> Option<(usize, &ModeSheet)> {
    profile
        .document
        .sheets
        .iter()
        .enumerate()
        .find(|(_, s)| s.sheet_type == SheetType::ProfileName)
}

/// The inputs of a row as they are shown: a single one, or the sequence in order.
pub(crate) fn inputs_of(b: &Binding) -> Vec<String> {
    b.inputs.clone()
}

/// A row that does something: it has an output and an input. The others (comments, half-finished
/// rows) do not run on any controller and are not listed.
pub(crate) fn is_assignment(b: &Binding) -> bool {
    !b.output.is_empty() && !b.inputs.is_empty()
}

/// The validator warning is about one of the profile's advanced rows (its name is not in the QuadStick catalogue, or a decimal
/// value is not an integer): it is neither a problem of the profile nor of those rows, which
/// [`AdvancedEditing`] reviews separately.
fn is_from_advanced_row(warning: &Issue, rows: &[usize]) -> bool {
    let Some(number) = warning.cell.strip_prefix(['A', 'B']) else {
        return false;
    };
    number.parse::<usize>().is_ok_and(|row| rows.contains(&row))
}

/// The validator warning about a long row: it is replaced by the firmware one ([`crate::format`]), which measures the row as
/// the controller reads it (with the `\r` and without the `\n`; `qcm-config` counts both and treats as long a row the controller reads).
const LONG_ROW_WARNING: &str = "The encoded CSV row exceeds the firmware line buffer.";
/// The validator warning about a keyword the firmware skips: in mode 1 it is replaced by the firmware one,
/// which also says what happens (the factory one, or another mode).
const KEYWORD_WARNING: &str =
    "The sheet keyword is accepted by the converter but skipped by firmware.";

/// What the `qcm-config` validator says about `profile` that the import report shows: without the warnings about the
/// advanced rows (reviewed separately), without what `format` (the [`crate::Editing::format_problems`]) already says
/// with more precision, and without the long cells of an Infrared sheet ([`in_infrared_sheet`]).
pub(crate) fn validator_problems(profile: &ProfileFile, format: &[Problem]) -> Vec<Problem> {
    let rows = advanced_rows(profile);
    let said = |i: &Issue| {
        i.message == LONG_ROW_WARNING
            || (i.message == KEYWORD_WARNING && format.iter().any(|p| p.cell == i.cell))
    };
    profile
        .issues
        .iter()
        .filter(|i| !is_from_advanced_row(i, &rows) && !said(i))
        .map(Problem::from)
        .filter(|p| {
            !(matches!(p.code, ProblemCode::CellTooLong)
                && p.row.is_some_and(|row| in_infrared_sheet(profile, row)))
        })
        .collect()
}

/// Row `row` (from 1) belongs to an Infrared sheet: the last sheet that opens at or before it is one. The validator measures
/// its cells against the 63 characters of the keyword reader, but the infrared codes (Pronto hex) are longer on purpose,
/// this controller does not run that sheet (`firmware/core/qs_run.c`), and shortening them would break them on a QuadStick.
///
/// ⚠️ Only for **this** controller (owner, 2026-12-04): a validator warning may be dropped only because this controller does not
/// run what it is about. For an original QuadStick every validator warning is kept, as `qsprofiles/` does: if this app ever
/// edits profiles for the original, this filter must not apply to them.
fn in_infrared_sheet(profile: &ProfileFile, row: usize) -> bool {
    profile
        .document
        .sheets
        .iter()
        .filter(|s| s.start_row <= row)
        .max_by_key(|s| s.start_row)
        .is_some_and(|s| s.sheet_type == SheetType::Infrared)
}

/// `format`: what would make the controller discard the profile ([`crate::Editing::format_problems`]), which goes
/// first and replaces what the validator said about the same thing with less precision.
fn report_of(
    profile: &ProfileFile,
    saved: &str,
    format: Vec<Problem>,
    normalized: &[AdvancedRow],
    caps: &Capabilities,
    fitted: &Fitted,
) -> ImportReport {
    let (_, advanced) = AdvancedEditing::from_profile(profile);
    let mut problems = validator_problems(profile, &format);
    problems.splice(0..0, format);
    // The advanced rows are reviewed one by one: a value that is not valid is an error of that row (the controller only
    // ignores that preference) and the rest, a warning.
    let from_profile = |f: &crate::AdvancedRow, is_error: bool| Problem {
        row: Some(f.row),
        cell: format!("B{}", f.row),
        is_error,
        code: ProblemCode::AdvancedRow {
            key: f.key.clone(),
            reasons: f.reasons.clone(),
        },
    };
    problems.extend(advanced.errors.iter().map(|f| from_profile(f, true)));
    // Warnings: what was put into its canonical form and what deserves a note.
    problems.extend(normalized.iter().map(|f| {
        // The row is that of the returned text (that of the key in `profile`, already reloaded).
        let row = last_row_of(profile, &f.key).unwrap_or(f.row);
        from_profile(&AdvancedRow { row, ..f.clone() }, false)
    }));
    problems.extend(advanced.warnings.iter().map(|f| from_profile(f, false)));
    // Sensitivity is per game: a profile that brings its own uses it. A single, informative line.
    let carried = sensitivity::count_in(profile);
    if carried > 0 {
        problems.push(Problem::warning(ProblemCode::OwnSensitivity {
            count: carried,
        }));
    }
    let walked = walk(profile, saved, caps, fitted);
    let modes = walked
        .modes
        .iter()
        .map(|mode| {
            let bindings = &profile.document.sheets[mode.sheet].bindings;
            let mut report = ModeReport {
                n: mode.n,
                name: mode.name.clone(),
                state: mode.state.clone(),
                supported: Vec::new(),
                unsupported: Vec::new(),
            };
            for r in &mode.rows {
                let Some(b) = bindings.iter().find(|b| b.row == r.row) else {
                    continue;
                };
                let row = ReportRow {
                    row: b.row,
                    inputs: inputs_of(b),
                    output: b.output.clone(),
                    reason: r.verdict.reason.clone(),
                };
                if row.reason.is_some() {
                    report.unsupported.push(row);
                } else {
                    report.supported.push(row);
                }
            }
            report
        })
        .collect();
    ImportReport {
        modes,
        uses_factory_profile: walked.uses_factory_profile,
        problems,
        converted_to_xbox: 0,
    }
}

/// Reads a profile from a QuadStick `.csv` or `.xlsx` and says what this controller does with it.
///
/// The PlayStation output names that have an Xbox equivalent are converted to it, in all modes (the controller only reads
/// the Xbox ones): [`ImportReport::converted_to_xbox`] says how many.
///
/// Returns the CSV as it would be saved (UTF-8 with commas, with the version header and the
/// line breaks between modes that the controller requires, ready for disk) and the report. The row numbers
/// of the report are those of **that** text. Fails if the file cannot be read, is neither
/// text nor an Excel workbook, is too large or has no profile sheet.
pub fn import_profile(
    path: &Path,
    caps: &Capabilities,
    fitted: &Fitted,
) -> Result<(String, ImportReport), ProfileError> {
    let extension = path
        .extension()
        .and_then(OsStr::to_str)
        .map(str::to_ascii_lowercase);
    let (text, warnings) = match extension.as_deref() {
        Some("csv") => {
            let (text, warning) = normalize_with_notice(&read_bounded(path, MAX_TEXT)?)?;
            (text, warning.into_iter().collect())
        }
        Some("xlsx") => xlsx_text(&read_bounded(path, XLSX_MAX_WORKBOOK_BYTES)?)?,
        another => {
            return Err(ProfileError::UnsupportedFormat(
                another.unwrap_or_default().to_owned(),
            ));
        }
    };
    // The same limit as a `.csv` profile, for the text an `.xlsx` produces too (its workbook limits are in
    // bytes of the zip and rows, not in bytes of the CSV).
    too_large(&text)?;
    let mut profile = ProfileFile::load(&text);
    if first_mode(&profile).is_none() {
        return Err(ProfileError::UnreadableProfile(
            crate::UnreadableReason::FileWithoutProfileSheet,
        ));
    }
    let converted = crate::xbox::convert(&mut profile);
    profile.normalize_for_device_csv();
    // The advanced-settings rows, in canonical form: the returned text already is.
    let normalized = normalize_rows(&mut profile, false);
    let saved = profile.to_csv_text();
    too_large(&saved)?;
    let reread = ProfileFile::load(&saved);
    let format_problems = format::profile_problems(&saved, &reread);
    let mut report = report_of(&reread, &saved, format_problems, &normalized, caps, fitted);
    report.problems.extend(warnings);
    report.converted_to_xbox = converted.outputs;
    Ok((saved, report))
}

/// Fails with [`ProfileError::TooLarge`] if `text` is over [`MAX_TEXT`], the size of a profile text.
fn too_large(text: &str) -> Result<(), ProfileError> {
    if text.len() > MAX_TEXT {
        return Err(ProfileError::TooLarge { max: MAX_TEXT });
    }
    Ok(())
}

/// The CSV of an Excel workbook, with a warning for each tab that did not make it in.
fn xlsx_text(bytes: &[u8]) -> Result<(String, Vec<Problem>), ProfileError> {
    let workbook = import_xlsx(bytes).map_err(|e| ProfileError::Xlsx(e.to_string()))?;
    let mut warnings = Vec::new();
    for skipped_tab in &workbook.skipped {
        let tab = skipped_tab.name.clone();
        warnings.push(Problem::warning(match skipped_tab.kind {
            SkippedTabKind::Helper => ProblemCode::HelperTabSkipped { tab },
            SkippedTabKind::UnreadableA1 => ProblemCode::TabNotMode { tab },
        }));
    }
    if let Some(limit) = &workbook.limitation {
        // The screen adds, after each one, that the workbook can be split into smaller profiles.
        warnings.push(Problem::warning(match limit {
            WorkbookLimitation::SheetCount { max } => ProblemCode::TooManyTabs { max: *max },
            WorkbookLimitation::SheetRows { tab, max } => ProblemCode::TabTooManyRows {
                tab: tab.clone(),
                max: *max,
            },
            WorkbookLimitation::WorkbookRows { max, .. } => {
                ProblemCode::BookTooManyRows { max: *max }
            }
        }));
    }
    Ok((workbook.csv, warnings))
}

/// Writes `csv` to `path`: as is if it is `.csv` (the same file the controller carries), and as an
/// Excel workbook if it is `.xlsx`, with one tab per mode. The file appears whole or does not
/// appear.
pub fn export_profile(csv: &str, path: &Path, f: Format) -> Result<(), ProfileError> {
    match f {
        Format::Csv => write_atomic(path, csv.as_bytes())?,
        Format::Xlsx => {
            let workbook = export_xlsx(&ProfileFile::load(csv))
                .map_err(|e| ProfileError::Xlsx(e.to_string()))?;
            write_atomic(path, &workbook)?;
        }
    }
    Ok(())
}
