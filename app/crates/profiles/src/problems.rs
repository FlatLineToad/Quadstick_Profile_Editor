//! The problems of a profile, as codes: the screen writes the sentence (phase 5 R2 of the translations plan).
//!
//! The validator of the profile format ([`sheetfile`]) gives each finding as a code ([`IssueCode`]); here each one becomes
//! the [`ProblemCode`] of the same name, one to one, and the interface writes the sentence from its catalog in the active
//! language (`problems.<code>`), saying what is wrong and, when possible, what to do.
//!
//! The app's own problems (the format the controller reads, [`crate::format`]; the import report, [`crate::importer`];
//! the Excel repair, [`crate::text`]) are codes of the same enum, with their parameters.

use serde::Serialize;
use sheetfile::{Issue, IssueCode, Severity};

/// A problem in a profile, to show to the user. In JSON the code and its parameters go next to the cell:
/// `{"cell_row":7,"cell":"A7","is_error":false,"code":"row_without_output"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Problem {
    /// The file row (from 1) of the cell, if the problem is in a cell. In JSON it is `cell_row`: several codes carry a
    /// `row` parameter of their own, and the code is flattened next to this field.
    #[serde(rename = "cell_row")]
    pub row: Option<usize>,
    /// The cell ("A5"), or empty if the problem is with the whole file.
    pub cell: String,
    /// The profile is not valid like this on a QuadStick (a validator error). Otherwise, it is a warning.
    pub is_error: bool,
    /// What is wrong: the code and its parameters. The interface writes the sentence.
    #[serde(flatten)]
    pub code: ProblemCode,
}

impl Problem {
    /// A warning with no cell (those from reading an `.xlsx`, the profile's own sensitivity...).
    pub(crate) fn warning(code: ProblemCode) -> Self {
        Self {
            row: None,
            cell: String::new(),
            is_error: false,
            code,
        }
    }

    /// The problem as a text for what Rust still writes itself: the log and the error that blocks saving
    /// ([`crate::ProfileError::Format`]). Only the format problems ([`crate::format`]) get there, with their English sentence
    /// (`format_text`). An advanced row gives its key and its reason; any other code comes out as itself.
    pub fn text(&self) -> String {
        crate::format::format_text(&self.code).unwrap_or_else(|| match &self.code {
            ProblemCode::AdvancedRow { key, reasons } => {
                let row = crate::AdvancedRow {
                    row: 0,
                    key: key.clone(),
                    reasons: reasons.clone(),
                };
                format!("{key}: {}", row.reason())
            }
            other => format!("{other:?}"),
        })
    }
}

/// What a [`Problem`] says, as a code (`code` in JSON, `snake_case` English) and its parameters. The sentence is the
/// interface's (`problems.<code>` in its catalog).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ProblemCode {
    // ---------------------------------------- the validator: one per [`IssueCode`], with the same name
    /// Cell A2 of the first sheet has no file name.
    FilenameMissing,
    /// The file name in A2 has a character a file name cannot have, or does not end in `.csv`.
    FilenameUnsafe,
    /// The file name in A2 is a name Windows keeps for a device (`CON`, `NUL`, `COM1`...).
    FilenameReserved,
    /// The file name in A2 is longer than the 31 characters the controller keeps.
    FilenameTooLong,
    /// The file name in A2 is `prefs.csv`, the controller's own settings file.
    FilenameIsPrefs,
    /// The file name in A2 is `default.csv`, the QuadStick's fallback profile.
    FilenameIsDefault,
    /// More than 16 modes: the ones after the 16th never run.
    TooManyModes,
    /// A mode with more than 128 rows: the ones after the 128th are not read.
    TooManyRows,
    /// The channel of a mode (cell C) is not exactly one of the four the firmware knows.
    ChannelInexact,
    /// The `both` channel, which only a newer QuadStick firmware runs.
    ChannelBothNeedsNewerFirmware,
    /// Mouse or keyboard outputs in a mode whose channel is not USB: on a QuadStick they do nothing.
    MouseKeyboardUsbOnly,
    /// A setting the QuadStick stores but does not act on.
    SettingHasNoEffect,
    /// A value whose meaning differs between old and new QuadStick firmware.
    ValueMeaningChanged,
    /// A start-up USB emulation in which the QuadStick no longer shows its disk drive.
    BootUsbHidesDrive,
    /// A mode's USB emulation in which the QuadStick does not show its disk drive while the mode is active.
    ModeUsbHidesDrive,
    /// A row with no output in column A.
    RowWithoutOutput,
    /// An old output name that the QuadStick firmware still accepts.
    LegacyOutputName,
    /// An output name that is not in the catalogue.
    UnknownOutput,
    /// The `reset_quadstick` output: it restarts the QuadStick, into update mode if a button is held.
    ResetQuadstickBootloader,
    /// An old input name that the QuadStick firmware still accepts.
    LegacyInputName,
    /// An input name that is not in the catalogue.
    UnknownInput,
    /// An empty function cell, which the controller takes as `normal`.
    EmptyFunction,
    /// A function cell that is not exactly one of the function names.
    InexactFunction,
    /// A function with more numbers than it uses.
    ExtraFunctionNumbers,
    /// A number of a function that is not a whole number.
    FunctionNumberNotInteger,
    /// A negative number of a function.
    FunctionNumberNegative,
    /// A first number of a function that does not fit in its 14 bits (over 16383).
    FunctionNumberTooLarge,
    /// A number of a function outside the range known to work.
    FunctionNumberOutOfRange,
    /// A setting changed by a mode with its value in column B instead of C.
    ModeSettingInWrongColumn,
    /// A setting changed by a mode with no value in column C.
    ModeSettingWithoutValue,
    /// A setting changed by a mode whose value is not a whole number.
    ModeSettingNotInteger,
    /// A setting value too large for the controller's 32-bit number.
    SettingTooLarge,
    /// A preference name that is not in the catalogue.
    UnknownSetting,
    /// A preference with its value in column C instead of B.
    SettingInWrongColumn,
    /// A preference with no value in column B.
    SettingWithoutValue,
    /// A preference value that is not a whole number.
    SettingNotInteger,
    /// A preference value outside its range.
    SettingOutOfRange,
    /// An on/off preference whose value is neither 0 nor 1.
    ToggleNotZeroOrOne,
    /// A choice value newer than the ones this app knows.
    NewerChoice,
    /// A choice value that is not one of the setting's options.
    UnknownChoice,
    /// Two paired preferences in the wrong order or without the margin between them.
    PairedSettingsTooClose,
    /// Sip or puff thresholds less than 2 points apart.
    ThresholdsTooClose,
    /// No sheet the controller recognises (`Profile Name`, `Preferences`, `Infrared`).
    NoDeviceSheet,
    /// Rows before the first sheet, which are not read.
    RowsBeforeFirstSheet,
    /// A word in column A that this app reads as opening a sheet and the firmware does not, so it skips the sheet.
    InexactSheetKeyword,
    /// A row after the blank line that ends a mode, which is not read.
    RowAfterModeEnd,
    /// A cell with a line break, which the controller reads as another row.
    CellLineBreak,
    /// A row longer than the controller's line buffer.
    RowTooLongForDevice,
    /// A cell longer than the 63 characters the controller's keyword reader takes.
    CellTooLong,
    /// A cell with a character at which the controller stops reading it.
    UnsupportedCharacter,

    // ---------------------------------------- how the controller reads the file ([`crate::format`]): all serious
    /// Row `row` is longer than `max` bytes (`length`): the controller discards the profile and runs the factory one.
    RowTooLong {
        row: usize,
        max: usize,
        length: usize,
    },
    /// The controller reads the sheet of row `row` (cell A says `cell_text`) as preferences, and the app does not.
    DevicePrefsSheetOnly {
        row: usize,
        cell_text: String,
        seen_as: SeenAs,
    },
    /// The app reads the sheet of row `row` as preferences, and the controller does not.
    AppPrefsSheetOnly { row: usize, cell_text: String },
    /// The controller ends the preferences sheet of row `start` at row `row`, earlier than the app: it opens there
    /// `opens` (`None`: it reads it as a blank line), and its cell A says `cell_text`.
    PrefsSheetEndsEarly {
        start: usize,
        row: usize,
        cell_text: String,
        opens: Option<OpenedSheet>,
    },
    /// The channel of mode 1 (cell C of row `row`) is `channel` (empty: no channel), and the controller only runs mode 1 by
    /// usb or both.
    Mode1Channel { row: usize, channel: String },
    /// The controller runs as mode 1 the sheet of row `row` (cell A: `cell_text`), and the app sees mode 1 at `seen_row`.
    Mode1EarlierSheet {
        row: usize,
        cell_text: String,
        seen_row: usize,
    },
    /// The controller reads cell A of row `row` (`cell_text`), where the app sees mode 1, as the start of `opens`. With
    /// `other_row` it runs the sheet of that row; without it, the factory profile.
    Mode1ReadAsOtherSheet {
        row: usize,
        cell_text: String,
        opens: OpenedSheet,
        other_row: Option<usize>,
    },
    /// The controller does not read the mode 1 sheet at row `row`: an earlier row makes it read the file otherwise.
    /// `other_row` as in [`ProblemCode::Mode1ReadAsOtherSheet`].
    Mode1Misread {
        row: usize,
        other_row: Option<usize>,
    },
    /// The controller does not recognise the mode 1 sheet: cell A of row `row` says `cell_text` and has to start with
    /// «Profile». `other_row` as in [`ProblemCode::Mode1ReadAsOtherSheet`].
    Mode1Unrecognized {
        row: usize,
        cell_text: String,
        other_row: Option<usize>,
    },
    /// The controller ends mode 1 at row `row`, earlier than the app: it opens there `opens` (`None`: a blank line) and
    /// its cell A says `cell_text`.
    Mode1EndsEarly {
        row: usize,
        cell_text: String,
        opens: Option<OpenedSheet>,
    },
    /// The controller numbers the modes differently from the app from mode 2 on: either the app has mode `app_mode` at row
    /// `row` and the controller does not read that row as the start of it, or the controller reads a mode
    /// `controller_mode` at row `row` and the app has none there. Only one of the two is set.
    ModeNumbering {
        row: usize,
        app_mode: Option<u32>,
        controller_mode: Option<u32>,
    },
    /// The controller would not use the `prefs.csv` that would be sent as it is seen here.
    PrefsCsvUnusable { reason: PrefsReason },

    // ---------------------------------------- the import report ([`crate::importer`], [`crate::text`])
    /// An advanced-settings row of the profile (key `key`) that is not valid or deserves a note: what happens, as data
    /// ([`crate::AdvancedReason`], one or more, in order).
    AdvancedRow {
        key: String,
        reasons: Vec<crate::AdvancedReason>,
    },
    /// The profile brings its own sensitivity (`count` preferences): it is used for this game instead of the controller's.
    OwnSensitivity { count: usize },
    /// The workbook tab `tab` is a helper one (Inputs, Outputs…) and was not imported.
    HelperTabSkipped { tab: String },
    /// The workbook tab `tab` looks like it has bindings, but its cell A1 does not say it is a mode: it was not imported.
    TabNotMode { tab: String },
    /// The workbook has more than `max` tabs: only the first ones were read.
    TooManyTabs { max: usize },
    /// The workbook tab `tab` has more than `max` rows: only the first ones were read.
    TabTooManyRows { tab: String, max: usize },
    /// The workbook has more than `max` rows in all: the tabs up to there were read.
    BookTooManyRows { max: usize },
    /// Excel had put each row in a single column on opening the file with a double click: the rows were split again.
    ExcelColumnsRejoined,
}

/// How the app sees the sheet that the controller reads as preferences ([`ProblemCode::DevicePrefsSheetOnly`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum SeenAs {
    /// The app sees it as a mode.
    Mode,
    /// The app sees it as another kind of sheet.
    OtherSheet,
    /// For the app it is not a sheet.
    NotASheet,
}

/// The kind of sheet that the controller opens on a row.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum OpenedSheet {
    Preferences,
    Infrared,
    OtherMode,
}

/// Why the controller does not read a `prefs.csv` the way the app does (in JSON, `kind` and its parameters).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum PrefsReason {
    /// Its row `row` is longer than `max` bytes (`length`): the controller sets the factory profile.
    RowTooLong {
        row: usize,
        max: usize,
        length: usize,
    },
    /// It has no sheet the controller recognises: the controller sets the factory profile.
    NoRecognisedSheet,
    /// The controller reads its sheet of row `row` (`cell_text`) as preferences, and the app does not.
    DeviceReadsSheet { row: usize, cell_text: String },
    /// The app reads its sheet of row `row` (`cell_text`) as preferences, and the controller does not.
    AppReadsSheet { row: usize, cell_text: String },
    /// The controller ends its preferences sheet of row `row` at row `end` (`cell_text`), and the app does not.
    DeviceEndsSheet {
        row: usize,
        end: usize,
        cell_text: String,
    },
}

impl From<&Issue> for Problem {
    /// A validator finding as a problem: its code, its cell and how serious it is.
    fn from(i: &Issue) -> Self {
        Self {
            row: cell_row(&i.cell),
            cell: i.cell.clone(),
            is_error: i.severity == Severity::Error,
            code: i.code.into(),
        }
    }
}

impl From<IssueCode> for ProblemCode {
    /// The code of the same name. The match has no catch-all: a new [`IssueCode`] does not compile until it has its
    /// [`ProblemCode`] here and its sentence in the interface's catalogs.
    fn from(code: IssueCode) -> Self {
        match code {
            IssueCode::FilenameMissing => Self::FilenameMissing,
            IssueCode::FilenameUnsafe => Self::FilenameUnsafe,
            IssueCode::FilenameReserved => Self::FilenameReserved,
            IssueCode::FilenameTooLong => Self::FilenameTooLong,
            IssueCode::FilenameIsPrefs => Self::FilenameIsPrefs,
            IssueCode::FilenameIsDefault => Self::FilenameIsDefault,
            IssueCode::TooManyModes => Self::TooManyModes,
            IssueCode::TooManyRows => Self::TooManyRows,
            IssueCode::ChannelInexact => Self::ChannelInexact,
            IssueCode::ChannelBothNeedsNewerFirmware => Self::ChannelBothNeedsNewerFirmware,
            IssueCode::MouseKeyboardUsbOnly => Self::MouseKeyboardUsbOnly,
            IssueCode::SettingHasNoEffect => Self::SettingHasNoEffect,
            IssueCode::ValueMeaningChanged => Self::ValueMeaningChanged,
            IssueCode::BootUsbHidesDrive => Self::BootUsbHidesDrive,
            IssueCode::ModeUsbHidesDrive => Self::ModeUsbHidesDrive,
            IssueCode::RowWithoutOutput => Self::RowWithoutOutput,
            IssueCode::LegacyOutputName => Self::LegacyOutputName,
            IssueCode::UnknownOutput => Self::UnknownOutput,
            IssueCode::ResetQuadstickBootloader => Self::ResetQuadstickBootloader,
            IssueCode::LegacyInputName => Self::LegacyInputName,
            IssueCode::UnknownInput => Self::UnknownInput,
            IssueCode::EmptyFunction => Self::EmptyFunction,
            IssueCode::InexactFunction => Self::InexactFunction,
            IssueCode::ExtraFunctionNumbers => Self::ExtraFunctionNumbers,
            IssueCode::FunctionNumberNotInteger => Self::FunctionNumberNotInteger,
            IssueCode::FunctionNumberNegative => Self::FunctionNumberNegative,
            IssueCode::FunctionNumberTooLarge => Self::FunctionNumberTooLarge,
            IssueCode::FunctionNumberOutOfRange => Self::FunctionNumberOutOfRange,
            IssueCode::ModeSettingInWrongColumn => Self::ModeSettingInWrongColumn,
            IssueCode::ModeSettingWithoutValue => Self::ModeSettingWithoutValue,
            IssueCode::ModeSettingNotInteger => Self::ModeSettingNotInteger,
            IssueCode::SettingTooLarge => Self::SettingTooLarge,
            IssueCode::UnknownSetting => Self::UnknownSetting,
            IssueCode::SettingInWrongColumn => Self::SettingInWrongColumn,
            IssueCode::SettingWithoutValue => Self::SettingWithoutValue,
            IssueCode::SettingNotInteger => Self::SettingNotInteger,
            IssueCode::SettingOutOfRange => Self::SettingOutOfRange,
            IssueCode::ToggleNotZeroOrOne => Self::ToggleNotZeroOrOne,
            IssueCode::NewerChoice => Self::NewerChoice,
            IssueCode::UnknownChoice => Self::UnknownChoice,
            IssueCode::PairedSettingsTooClose => Self::PairedSettingsTooClose,
            IssueCode::ThresholdsTooClose => Self::ThresholdsTooClose,
            IssueCode::NoDeviceSheet => Self::NoDeviceSheet,
            IssueCode::RowsBeforeFirstSheet => Self::RowsBeforeFirstSheet,
            IssueCode::InexactSheetKeyword => Self::InexactSheetKeyword,
            IssueCode::RowAfterModeEnd => Self::RowAfterModeEnd,
            IssueCode::CellLineBreak => Self::CellLineBreak,
            IssueCode::RowTooLongForDevice => Self::RowTooLongForDevice,
            IssueCode::CellTooLong => Self::CellTooLong,
            IssueCode::UnsupportedCharacter => Self::UnsupportedCharacter,
        }
    }
}

/// The row number of a cell reference such as "A5" or "AB12". `None` if it is not one.
fn cell_row(cell: &str) -> Option<usize> {
    let number = cell.trim_start_matches(|c: char| c.is_ascii_uppercase());
    if number.len() == cell.len() || number.is_empty() {
        return None;
    }
    number.parse().ok().filter(|&n| n > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `RowWithoutOutput` -> `row_without_output`: the name the code takes in JSON.
    fn snake_case(name: &str) -> String {
        let mut out = String::new();
        for (i, c) in name.chars().enumerate() {
            if c.is_ascii_uppercase() && i > 0 {
                out.push('_');
            }
            out.push(c.to_ascii_lowercase());
        }
        out
    }

    /// Every validator code has the problem code of the same name, and no two share one.
    #[test]
    fn every_issue_code_maps_to_the_problem_code_of_its_name() {
        let mut seen: Vec<ProblemCode> = Vec::new();
        for code in IssueCode::ALL {
            let problem = ProblemCode::from(code);
            let json = serde_json::to_value(&problem).unwrap();
            assert_eq!(
                json,
                serde_json::json!({ "code": snake_case(&format!("{code:?}")) }),
                "{code:?}"
            );
            assert!(!seen.contains(&problem), "repeated: {problem:?}");
            seen.push(problem);
        }
        assert_eq!(seen.len(), 50);
    }

    #[test]
    fn a_finding_keeps_its_cell_and_its_severity() {
        let p = Problem::from(&Issue {
            severity: Severity::Warning,
            cell: "A7".to_owned(),
            code: IssueCode::RowWithoutOutput,
        });
        assert_eq!(p.row, Some(7));
        assert_eq!(p.cell, "A7");
        assert!(!p.is_error);
        assert_eq!(p.code, ProblemCode::RowWithoutOutput);

        let p = Problem::from(&Issue {
            severity: Severity::Error,
            cell: String::new(),
            code: IssueCode::NoDeviceSheet,
        });
        assert_eq!(p.row, None);
        assert!(p.is_error);
        assert_eq!(p.code, ProblemCode::NoDeviceSheet);

        // The six about the original QuadStick firmware have their code too.
        for code in [
            IssueCode::ChannelBothNeedsNewerFirmware,
            IssueCode::MouseKeyboardUsbOnly,
            IssueCode::SettingHasNoEffect,
            IssueCode::ValueMeaningChanged,
            IssueCode::BootUsbHidesDrive,
            IssueCode::ModeUsbHidesDrive,
        ] {
            let i = Issue {
                severity: code.severity(),
                cell: "C3".to_owned(),
                code,
            };
            let p = Problem::from(&i);
            assert_eq!(p.row, Some(3));
            assert_eq!(p.is_error, code.severity() == Severity::Error, "{code:?}");
        }
    }

    /// In JSON the code and its parameters go next to the cell (`#[serde(flatten)]`), `snake_case` English.
    #[test]
    fn the_code_travels_with_the_cell() {
        let p = Problem {
            row: Some(7),
            cell: "A7".to_owned(),
            is_error: false,
            code: ProblemCode::RowWithoutOutput,
        };
        assert_eq!(
            serde_json::to_value(&p).unwrap(),
            serde_json::json!({"cell_row": 7, "cell": "A7", "is_error": false, "code": "row_without_output"})
        );
        let p = Problem::warning(ProblemCode::TabTooManyRows {
            tab: "Mode 2".to_owned(),
            max: 500,
        });
        assert_eq!(
            serde_json::to_value(&p).unwrap(),
            serde_json::json!({"cell_row": null, "cell": "", "is_error": false, "code": "tab_too_many_rows", "tab": "Mode 2", "max": 500})
        );
        let p = Problem::warning(ProblemCode::PrefsCsvUnusable {
            reason: PrefsReason::DeviceReadsSheet {
                row: 3,
                cell_text: "Preferencesx".to_owned(),
            },
        });
        assert_eq!(
            serde_json::to_value(&p).unwrap()["reason"],
            serde_json::json!({"kind": "device_reads_sheet", "row": 3, "cell_text": "Preferencesx"})
        );
    }

    #[test]
    fn row_of_the_cell() {
        assert_eq!(cell_row("A5"), Some(5));
        assert_eq!(cell_row("AB120"), Some(120));
        assert_eq!(cell_row(""), None);
        assert_eq!(cell_row("A"), None);
        assert_eq!(cell_row("12"), None);
        assert_eq!(cell_row("A0"), None);
        assert_eq!(cell_row("Sheet 1"), None);
        assert_eq!(cell_row("A5x"), None);
    }
}
