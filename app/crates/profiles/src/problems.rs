//! The problems of a profile, as codes: the screen writes the sentence (phase 5 R2 of the translations plan).
//!
//! `qcm-config` (copied from another project, untouched) writes its warnings in English. Here each one is turned into a
//! [`Problem`] with a [`ProblemCode`], keyed by the exact text of the original message, and the interface writes the
//! sentence from its catalog in the active language (`problems.<code>`), saying what is wrong and, when possible, what to do.
//! A message that is not in the table comes out as [`ProblemCode::Unknown`] with the original English text: the test
//! `every_validator_sentence_has_a_code_or_a_fallback` lists those of the library that have no code.
//!
//! The app's own problems (the format the controller reads, [`crate::format`]; the import report, [`crate::importer`];
//! the Excel repair, [`crate::text`]) are codes of the same enum, with their parameters.

use qcm_config::{Issue, Severity};
use serde::Serialize;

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
    /// (`format_text`). An unknown validator message is its
    /// original; an advanced row, its key and its reason; any other code comes out as itself.
    pub fn text(&self) -> String {
        crate::format::format_text(&self.code).unwrap_or_else(|| match &self.code {
            ProblemCode::Unknown { message } => message.clone(),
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
    // ---------------------------------------- the `qcm-config` validator: one per message (the table, below)
    /// «The first sheet is missing its CSV filename.»
    FilenameMissing,
    /// «The profile filename is not safe on supported systems.»
    FilenameUnsafe,
    /// «This filename resolves to a Windows device name.»
    FilenameReserved,
    /// «The device filename slot holds at most 31 characters.»
    FilenameTooLong,
    /// «prefs.csv is the device-wide preferences file.»
    FilenameIsPrefs,
    /// «default.csv is the device fallback configuration.»
    FilenameIsDefault,
    /// «The device supports only sixteen profile modes.»
    TooManyModes,
    /// «The device ignores binding rows after the first 128.»
    TooManyRows,
    /// «The device does not recognize this channel exactly.»
    ChannelInexact,
    /// «The both channel requires newer firmware.»
    ChannelBothNeedsNewerFirmware,
    /// «Mouse and keyboard reports do not run on a non-USB channel in current firmware.»
    MouseKeyboardUsbOnly,
    /// «Current firmware stores this setting but does not act on it.»
    SettingHasNoEffect,
    /// «This value changed meaning between legacy and current firmware.»
    ValueMeaningChanged,
    /// «This boot USB emulation removes the mass-storage interface.»
    BootUsbHidesDrive,
    /// «This USB emulation removes the mass-storage interface while the mode is active.»
    ModeUsbHidesDrive,
    /// «This binding row has no output.»
    RowWithoutOutput,
    /// «This is a legacy firmware output alias.»
    LegacyOutputName,
    /// «This output is not in the documented output vocabulary.»
    UnknownOutput,
    /// «reset_quadstick restarts the device and can enter the bootloader with push held.»
    ResetQuadstickBootloader,
    /// «This is a legacy firmware input alias.»
    LegacyInputName,
    /// «This input is not in the documented input vocabulary.»
    UnknownInput,
    /// «An empty function cell falls back to normal on the device.»
    EmptyFunction,
    /// «This function text does not exactly match the documented function name.»
    InexactFunction,
    /// «The function has more parameters than firmware uses.»
    ExtraFunctionNumbers,
    /// «Firmware converts this function parameter with atoi.»
    FunctionNumberNotInteger,
    /// «Negative function parameters are not preserved by firmware semantics.»
    FunctionNumberNegative,
    /// «The first function parameter exceeds its 14-bit storage.»
    FunctionNumberTooLarge,
    /// «The function parameter is outside the proven firmware range.»
    FunctionNumberOutOfRange,
    /// «A mode preference keeps its value in column C, not B.»
    ModeSettingInWrongColumn,
    /// «This mode preference has no value in column C.»
    ModeSettingWithoutValue,
    /// «A mode preference value is read with atoi and must be a whole number.»
    ModeSettingNotInteger,
    /// «The device reads this preference through a 32-bit integer.»
    SettingTooLarge,
    /// «The current QuadStick preference catalog does not contain this name.»
    UnknownSetting,
    /// «Preferences sheets keep the value in column B, but it is in C.»
    SettingInWrongColumn,
    /// «This preference has no value in column B.»
    SettingWithoutValue,
    /// «This preference is read as a whole number by firmware.»
    SettingNotInteger,
    /// «The value is outside the range proven by the official manager.»
    SettingOutOfRange,
    /// «A toggle value should be 0 or 1.»
    ToggleNotZeroOrOne,
    /// «This choice is newer than the values known to this app.»
    NewerChoice,
    /// «This choice is not one of the firmware keyword values.»
    UnknownChoice,
    /// «These preference values are too close or reversed.»
    PairedSettingsTooClose,
    /// «The effective sip/puff thresholds need at least two points between them.»
    ThresholdsTooClose,
    /// «The first device section could not be found.»
    NoDeviceSheet,
    /// «Rows before the first device sheet are ignored.»
    RowsBeforeFirstSheet,
    /// «The sheet keyword is accepted by the converter but skipped by firmware.»
    InexactSheetKeyword,
    /// «This row appears after the blank line that ends the mode.»
    RowAfterModeEnd,
    /// «A quoted cell contains a line break that firmware reads as another row.»
    CellLineBreak,
    /// «The encoded CSV row exceeds the firmware line buffer.»
    RowTooLongForDevice,
    /// «The device keyword parser reads at most 63 characters.»
    CellTooLong,
    /// «Firmware stops reading this cell at an unsupported character.»
    UnsupportedCharacter,
    /// A validator message that is not in the table (a newer `qcm-config`): its original English text, which the screen
    /// shows in parentheses after a generic sentence.
    Unknown { message: String },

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
    /// The code of a validator warning. A message that is not in the table comes out as
    /// [`ProblemCode::Unknown`], with the original.
    fn from(i: &Issue) -> Self {
        Self {
            row: cell_row(&i.cell),
            cell: i.cell.clone(),
            is_error: i.severity == Severity::Error,
            code: validator_code(&i.message).unwrap_or_else(|| ProblemCode::Unknown {
                message: i.message.clone(),
            }),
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

fn validator_code(message: &str) -> Option<ProblemCode> {
    TABLE
        .iter()
        .find(|(en, _)| *en == message)
        .map(|(_, code)| code.clone())
}

/// Validator message -> code. All those of `qcm-config` are there (the tests check it); one that is not comes out as
/// [`ProblemCode::Unknown`].
const TABLE: &[(&str, ProblemCode)] = &[
    (
        "The first sheet is missing its CSV filename.",
        ProblemCode::FilenameMissing,
    ),
    (
        "The profile filename is not safe on supported systems.",
        ProblemCode::FilenameUnsafe,
    ),
    (
        "This filename resolves to a Windows device name.",
        ProblemCode::FilenameReserved,
    ),
    (
        "The device filename slot holds at most 31 characters.",
        ProblemCode::FilenameTooLong,
    ),
    (
        "prefs.csv is the device-wide preferences file.",
        ProblemCode::FilenameIsPrefs,
    ),
    (
        "default.csv is the device fallback configuration.",
        ProblemCode::FilenameIsDefault,
    ),
    (
        "The device supports only sixteen profile modes.",
        ProblemCode::TooManyModes,
    ),
    (
        "The device ignores binding rows after the first 128.",
        ProblemCode::TooManyRows,
    ),
    (
        "The device does not recognize this channel exactly.",
        ProblemCode::ChannelInexact,
    ),
    (
        "The both channel requires newer firmware.",
        ProblemCode::ChannelBothNeedsNewerFirmware,
    ),
    (
        "Mouse and keyboard reports do not run on a non-USB channel in current firmware.",
        ProblemCode::MouseKeyboardUsbOnly,
    ),
    (
        "Current firmware stores this setting but does not act on it.",
        ProblemCode::SettingHasNoEffect,
    ),
    (
        "This value changed meaning between legacy and current firmware.",
        ProblemCode::ValueMeaningChanged,
    ),
    (
        "This boot USB emulation removes the mass-storage interface.",
        ProblemCode::BootUsbHidesDrive,
    ),
    (
        "This USB emulation removes the mass-storage interface while the mode is active.",
        ProblemCode::ModeUsbHidesDrive,
    ),
    (
        "This binding row has no output.",
        ProblemCode::RowWithoutOutput,
    ),
    (
        "This is a legacy firmware output alias.",
        ProblemCode::LegacyOutputName,
    ),
    (
        "This output is not in the documented output vocabulary.",
        ProblemCode::UnknownOutput,
    ),
    (
        "reset_quadstick restarts the device and can enter the bootloader with push held.",
        ProblemCode::ResetQuadstickBootloader,
    ),
    (
        "This is a legacy firmware input alias.",
        ProblemCode::LegacyInputName,
    ),
    (
        "This input is not in the documented input vocabulary.",
        ProblemCode::UnknownInput,
    ),
    (
        "An empty function cell falls back to normal on the device.",
        ProblemCode::EmptyFunction,
    ),
    (
        "This function text does not exactly match the documented function name.",
        ProblemCode::InexactFunction,
    ),
    (
        "The function has more parameters than firmware uses.",
        ProblemCode::ExtraFunctionNumbers,
    ),
    (
        "Firmware converts this function parameter with atoi.",
        ProblemCode::FunctionNumberNotInteger,
    ),
    (
        "Negative function parameters are not preserved by firmware semantics.",
        ProblemCode::FunctionNumberNegative,
    ),
    (
        "The first function parameter exceeds its 14-bit storage.",
        ProblemCode::FunctionNumberTooLarge,
    ),
    (
        "The function parameter is outside the proven firmware range.",
        ProblemCode::FunctionNumberOutOfRange,
    ),
    (
        "A mode preference keeps its value in column C, not B.",
        ProblemCode::ModeSettingInWrongColumn,
    ),
    (
        "This mode preference has no value in column C.",
        ProblemCode::ModeSettingWithoutValue,
    ),
    (
        "A mode preference value is read with atoi and must be a whole number.",
        ProblemCode::ModeSettingNotInteger,
    ),
    (
        "The device reads this preference through a 32-bit integer.",
        ProblemCode::SettingTooLarge,
    ),
    (
        "The current QuadStick preference catalog does not contain this name.",
        ProblemCode::UnknownSetting,
    ),
    (
        "Preferences sheets keep the value in column B, but it is in C.",
        ProblemCode::SettingInWrongColumn,
    ),
    (
        "This preference has no value in column B.",
        ProblemCode::SettingWithoutValue,
    ),
    (
        "This preference is read as a whole number by firmware.",
        ProblemCode::SettingNotInteger,
    ),
    (
        "The value is outside the range proven by the official manager.",
        ProblemCode::SettingOutOfRange,
    ),
    (
        "A toggle value should be 0 or 1.",
        ProblemCode::ToggleNotZeroOrOne,
    ),
    (
        "This choice is newer than the values known to this app.",
        ProblemCode::NewerChoice,
    ),
    (
        "This choice is not one of the firmware keyword values.",
        ProblemCode::UnknownChoice,
    ),
    (
        "These preference values are too close or reversed.",
        ProblemCode::PairedSettingsTooClose,
    ),
    (
        "The effective sip/puff thresholds need at least two points between them.",
        ProblemCode::ThresholdsTooClose,
    ),
    (
        "The first device section could not be found.",
        ProblemCode::NoDeviceSheet,
    ),
    (
        "Rows before the first device sheet are ignored.",
        ProblemCode::RowsBeforeFirstSheet,
    ),
    (
        "The sheet keyword is accepted by the converter but skipped by firmware.",
        ProblemCode::InexactSheetKeyword,
    ),
    (
        "This row appears after the blank line that ends the mode.",
        ProblemCode::RowAfterModeEnd,
    ),
    (
        "A quoted cell contains a line break that firmware reads as another row.",
        ProblemCode::CellLineBreak,
    ),
    (
        "The encoded CSV row exceeds the firmware line buffer.",
        ProblemCode::RowTooLongForDevice,
    ),
    (
        "The device keyword parser reads at most 63 characters.",
        ProblemCode::CellTooLong,
    ),
    (
        "Firmware stops reading this cell at an unsupported character.",
        ProblemCode::UnsupportedCharacter,
    ),
];

#[cfg(test)]
mod tests {
    use super::*;

    /// The "how to fix it" phrases (`Issue::fix`). `Problem` does not carry them: what has to be
    /// done goes inside the sentence the interface writes for each code.
    const FIXES: &[&str] = &[
        "Review the value.",
        "Correct the value before installing.",
        "Choose a known input or leave it blank.",
        "Start the file with a Profile, Preferences, or Infrared sheet.",
        "Remove or move those rows.",
        "Begin the raw cell with the exact firmware sheet keyword.",
        "Move it above the first true blank line.",
        "Keep device CSV cells on one physical line.",
        "Shorten the row below 1024 bytes.",
        "Shorten the cell to 63 characters or fewer.",
        "Use only characters the firmware keyword reader accepts.",
    ];

    const VALIDATION_SOURCE: &str = include_str!("../../../vendor/qcm-config/src/validation.rs");
    const PARSER_SOURCE: &str = include_str!("../../../vendor/qcm-config/src/parser.rs");

    /// The string literals of a Rust file that look like a sentence (they contain a space and
    /// end in a period), not counting those of its tests module. Skips `//` comments and
    /// character literals (`'"'`).
    fn sentences(source: &str) -> Vec<String> {
        let code = source.split("#[cfg(test)]").next().unwrap_or(source);
        let c: Vec<char> = code.chars().collect();
        let mut output = Vec::new();
        let mut i = 0;
        while i < c.len() {
            match c[i] {
                '/' if c.get(i + 1) == Some(&'/') => {
                    while i < c.len() && c[i] != '\n' {
                        i += 1;
                    }
                }
                '\'' => {
                    // `'x'` or `'\x'` is a character; otherwise it is a lifetime (`'a`).
                    if c.get(i + 1) == Some(&'\\') && c.get(i + 3) == Some(&'\'') {
                        i += 4;
                    } else if c.get(i + 2) == Some(&'\'') {
                        i += 3;
                    } else {
                        i += 1;
                    }
                }
                '"' => {
                    let mut s = String::new();
                    i += 1;
                    while i < c.len() && c[i] != '"' {
                        if c[i] == '\\' {
                            i += 1;
                        }
                        if let Some(&ch) = c.get(i) {
                            s.push(ch);
                        }
                        i += 1;
                    }
                    i += 1;
                    if s.contains(' ') && s.ends_with('.') {
                        output.push(s);
                    }
                }
                _ => i += 1,
            }
        }
        output.sort();
        output.dedup();
        output
    }

    /// The messages of the library that have no code (a newer `qcm-config`): they would come out as `unknown`. The list
    /// must be empty; if it is not, each one gets its code here and its sentence in the catalogs.
    #[test]
    fn every_validator_sentence_has_a_code_or_a_fallback() {
        let all: Vec<String> = sentences(VALIDATION_SOURCE)
            .into_iter()
            .chain(sentences(PARSER_SOURCE))
            .collect();
        // That the literal reader works: the two hand-made lists are inside.
        assert!(all.len() > 50, "{all:#?}");
        let mut without_code = Vec::new();
        for f in &all {
            let in_table = validator_code(f).is_some();
            let fix = FIXES.contains(&f.as_str());
            assert!(!(in_table && fix), "«{f}» is in both lists");
            if !(in_table || fix) {
                without_code.push(f.clone());
            }
        }
        assert!(
            without_code.is_empty(),
            "qcm-config sentences without a code (they would come out as «unknown»): {without_code:#?}"
        );
        // And the other way round: nothing in the table or the lists is surplus (a text that qcm-config no longer uses).
        for f in TABLE.iter().map(|(en, _)| *en).chain(FIXES.iter().copied()) {
            assert!(
                all.iter().any(|t| t == f),
                "«{f}» is no longer in qcm-config"
            );
        }
    }

    #[test]
    fn the_table_repeats_neither_messages_nor_codes() {
        for (i, (en, code)) in TABLE.iter().enumerate() {
            assert!(
                !TABLE[..i].iter().any(|(other, _)| other == en),
                "repeated: {en}"
            );
            assert!(
                !TABLE[..i].iter().any(|(_, other)| other == code),
                "repeated code: {code:?}"
            );
            assert!(!matches!(code, ProblemCode::Unknown { .. }), "{en}");
        }
        assert_eq!(TABLE.len(), 50);
    }

    #[test]
    fn gives_the_code_of_what_it_knows_and_the_original_of_the_rest() {
        let known = Issue::new(
            Severity::Warning,
            "A7",
            "This binding row has no output.",
            "Review the value.",
        );
        let p = Problem::from(&known);
        assert_eq!(p.row, Some(7));
        assert_eq!(p.cell, "A7");
        assert!(!p.is_error);
        assert_eq!(p.code, ProblemCode::RowWithoutOutput);

        let unknown = Issue::new(Severity::Error, "", "Something new.", "Fix it.");
        let p = Problem::from(&unknown);
        assert_eq!(p.row, None);
        assert!(p.is_error);
        assert_eq!(
            p.code,
            ProblemCode::Unknown {
                message: "Something new.".to_owned()
            }
        );
        // The original goes, as it is, to what Rust still writes (the log).
        assert_eq!(p.text(), "Something new.");

        let generic = Issue::new(Severity::Warning, "C3", "Also new.", "Review the value.");
        let p = Problem::from(&generic);
        assert!(!p.is_error);
        assert_eq!(
            p.code,
            ProblemCode::Unknown {
                message: "Also new.".to_owned()
            }
        );

        // The six that talk about the original QuadStick firmware also have their code.
        for (message, code) in [
            (
                "The both channel requires newer firmware.",
                ProblemCode::ChannelBothNeedsNewerFirmware,
            ),
            (
                "Mouse and keyboard reports do not run on a non-USB channel in current firmware.",
                ProblemCode::MouseKeyboardUsbOnly,
            ),
            (
                "Current firmware stores this setting but does not act on it.",
                ProblemCode::SettingHasNoEffect,
            ),
            (
                "This value changed meaning between legacy and current firmware.",
                ProblemCode::ValueMeaningChanged,
            ),
            (
                "This boot USB emulation removes the mass-storage interface.",
                ProblemCode::BootUsbHidesDrive,
            ),
            (
                "This USB emulation removes the mass-storage interface while the mode is active.",
                ProblemCode::ModeUsbHidesDrive,
            ),
        ] {
            let i = Issue::new(Severity::Warning, "C3", message, "Review the value.");
            assert_eq!(Problem::from(&i).code, code, "{message}");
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
        assert_eq!(
            serde_json::to_value(ProblemCode::Unknown {
                message: "Also new.".to_owned()
            })
            .unwrap(),
            serde_json::json!({"code": "unknown", "message": "Also new."})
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
