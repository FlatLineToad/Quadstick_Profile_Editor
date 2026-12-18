// SPDX-License-Identifier: GPL-3.0-or-later
//! What the reader and the validator find in a profile: a code, a cell and how serious it is.
//!
//! An issue carries no sentence. The app words each code in its own catalogues.

/// How serious an issue is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Severity {
    /// The controller would not read the file as written, or would do something the user did not ask for.
    Error,
    /// Worth a look; the file still works.
    Warning,
}

/// Every kind of issue. The names are those of the app's `ProblemCode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum IssueCode {
    // The file name the profile carries inside.
    FilenameMissing,
    FilenameUnsafe,
    FilenameReserved,
    FilenameTooLong,
    FilenameIsPrefs,
    FilenameIsDefault,
    // Mode sheets.
    TooManyModes,
    TooManyRows,
    ChannelInexact,
    ChannelBothNeedsNewerFirmware,
    MouseKeyboardUsbOnly,
    // Settings with a special meaning.
    SettingHasNoEffect,
    ValueMeaningChanged,
    BootUsbHidesDrive,
    ModeUsbHidesDrive,
    // Rows of a mode sheet.
    RowWithoutOutput,
    LegacyOutputName,
    UnknownOutput,
    ResetQuadstickBootloader,
    LegacyInputName,
    UnknownInput,
    EmptyFunction,
    InexactFunction,
    ExtraFunctionNumbers,
    FunctionNumberNotInteger,
    FunctionNumberNegative,
    FunctionNumberTooLarge,
    FunctionNumberOutOfRange,
    // Settings inside a mode sheet.
    ModeSettingInWrongColumn,
    ModeSettingWithoutValue,
    ModeSettingNotInteger,
    SettingTooLarge,
    // Rows of a preferences sheet.
    UnknownSetting,
    SettingInWrongColumn,
    SettingWithoutValue,
    SettingNotInteger,
    SettingOutOfRange,
    ToggleNotZeroOrOne,
    NewerChoice,
    UnknownChoice,
    PairedSettingsTooClose,
    ThresholdsTooClose,
    // The shape of the file.
    NoDeviceSheet,
    RowsBeforeFirstSheet,
    InexactSheetKeyword,
    RowAfterModeEnd,
    CellLineBreak,
    RowTooLongForDevice,
    CellTooLong,
    UnsupportedCharacter,
}

impl IssueCode {
    /// Every code, in declaration order.
    pub const ALL: [Self; 50] = [
        Self::FilenameMissing,
        Self::FilenameUnsafe,
        Self::FilenameReserved,
        Self::FilenameTooLong,
        Self::FilenameIsPrefs,
        Self::FilenameIsDefault,
        Self::TooManyModes,
        Self::TooManyRows,
        Self::ChannelInexact,
        Self::ChannelBothNeedsNewerFirmware,
        Self::MouseKeyboardUsbOnly,
        Self::SettingHasNoEffect,
        Self::ValueMeaningChanged,
        Self::BootUsbHidesDrive,
        Self::ModeUsbHidesDrive,
        Self::RowWithoutOutput,
        Self::LegacyOutputName,
        Self::UnknownOutput,
        Self::ResetQuadstickBootloader,
        Self::LegacyInputName,
        Self::UnknownInput,
        Self::EmptyFunction,
        Self::InexactFunction,
        Self::ExtraFunctionNumbers,
        Self::FunctionNumberNotInteger,
        Self::FunctionNumberNegative,
        Self::FunctionNumberTooLarge,
        Self::FunctionNumberOutOfRange,
        Self::ModeSettingInWrongColumn,
        Self::ModeSettingWithoutValue,
        Self::ModeSettingNotInteger,
        Self::SettingTooLarge,
        Self::UnknownSetting,
        Self::SettingInWrongColumn,
        Self::SettingWithoutValue,
        Self::SettingNotInteger,
        Self::SettingOutOfRange,
        Self::ToggleNotZeroOrOne,
        Self::NewerChoice,
        Self::UnknownChoice,
        Self::PairedSettingsTooClose,
        Self::ThresholdsTooClose,
        Self::NoDeviceSheet,
        Self::RowsBeforeFirstSheet,
        Self::InexactSheetKeyword,
        Self::RowAfterModeEnd,
        Self::CellLineBreak,
        Self::RowTooLongForDevice,
        Self::CellTooLong,
        Self::UnsupportedCharacter,
    ];

    /// How serious this kind of issue is. It does not depend on where it is found.
    pub const fn severity(self) -> Severity {
        match self {
            Self::FilenameMissing
            | Self::FilenameUnsafe
            | Self::FilenameReserved
            | Self::FilenameTooLong
            | Self::BootUsbHidesDrive
            | Self::ModeSettingNotInteger
            | Self::SettingTooLarge
            | Self::SettingNotInteger
            | Self::UnknownChoice
            | Self::NoDeviceSheet
            | Self::InexactSheetKeyword
            | Self::RowTooLongForDevice => Severity::Error,
            _ => Severity::Warning,
        }
    }
}

/// One finding: what, where and how serious.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issue {
    /// How serious it is.
    pub severity: Severity,
    /// The cell it points at, as a spreadsheet names it (`A5`, `C12`). Rows count from 1.
    pub cell: String,
    /// What was found.
    pub code: IssueCode,
}

impl Issue {
    /// An issue at the cell in 0-based `col` (0 to 25) and 1-based `row`.
    pub(crate) fn at(code: IssueCode, col: usize, row: usize) -> Self {
        Self {
            severity: code.severity(),
            cell: cell_name(col, row),
            code,
        }
    }
}

/// The spreadsheet name of a cell: `cell_name(2, 5)` is `C5`.
pub(crate) fn cell_name(col: usize, row: usize) -> String {
    let letter = u8::try_from(col)
        .ok()
        .filter(|c| *c < 26)
        .map_or('?', |c| char::from(b'A' + c));
    format!("{letter}{row}")
}
