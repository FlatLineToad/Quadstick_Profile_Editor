//! Why an operation on profiles fails, as data (translations plan D-10, phase 5 R6.9): the variants of
//! [`crate::ProfileError`] that used to carry a ready sentence carry one of these instead, and the interface
//! writes the sentence in its language. The [`fmt::Display`] texts, in English, are for the log. In JSON, `{"code": …}` with the parameters next to it.

use std::fmt;

use serde::Serialize;

use crate::{AdvancedReason, Direction, PrefProblem, PrefsReason};

/// Why a text is not a usable QuadStick profile or `prefs.csv` ([`crate::ProfileError::UnreadableProfile`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum UnreadableReason {
    /// Opening a profile: it has no `Profile` sheet.
    NotQuadstickProfile,
    /// Editing a profile: it has no `Profile` sheet.
    ProfileWithoutProfileSheet,
    /// Importing a file: it has no QuadStick `Profile` sheet.
    FileWithoutProfileSheet,
    /// Writing a setting: the profile has no `Preferences` sheet.
    NoPreferencesSheet,
    /// The `Preferences` sheet could not be added to the profile.
    PreferencesSheetNotAdded,
    /// The controller preferences are not a QuadStick `prefs.csv`: they have no `Preferences` sheet.
    PrefsNotQuadstick,
    /// The controller would not read the `prefs.csv` the way the app does, and why.
    PrefsUnusable { reasons: Vec<PrefsReason> },
}

impl fmt::Display for UnreadableReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotQuadstickProfile => {
                f.write_str("not a QuadStick profile: it has no \"Profile\" sheet")
            }
            Self::ProfileWithoutProfileSheet => {
                f.write_str("the profile has no \"Profile\" sheet")
            }
            Self::FileWithoutProfileSheet => {
                f.write_str("the file has no QuadStick \"Profile\" sheet")
            }
            Self::NoPreferencesSheet => f.write_str("the \"Preferences\" sheet is missing"),
            Self::PreferencesSheetNotAdded => {
                f.write_str("could not add the \"Preferences\" sheet to the profile")
            }
            Self::PrefsNotQuadstick => f.write_str(
                "the preferences are not a QuadStick prefs.csv: the \"Preferences\" sheet is missing",
            ),
            Self::PrefsUnusable { reasons } => f.write_str(
                &reasons
                    .iter()
                    .map(crate::format::reason_text)
                    .collect::<Vec<_>>()
                    .join("; "),
            ),
        }
    }
}

/// Why an action name cannot be set on a row ([`crate::ProfileError::InvalidAction`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ActionReason {
    /// Not valid as an action name (up to 40 characters, and not an output's name).
    InvalidName { name: String },
    /// Another action already has that name with a different output.
    NameTaken { name: String },
    /// The name could not be written in the profile.
    CouldNotSet { name: String },
    /// No gesture of the mode activates that button, so there is no row to carry its name.
    NoGesture { name: String },
}

impl fmt::Display for ActionReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidName { name } => write!(
                f,
                "\"{name}\" is not valid as an action name (up to 40 characters, and it cannot be the name of an output)"
            ),
            Self::NameTaken { name } => {
                write!(
                    f,
                    "there is already another action called \"{name}\" with a different output"
                )
            }
            Self::CouldNotSet { name } => {
                write!(f, "could not set \"{name}\" as the action name")
            }
            Self::NoGesture { name } => {
                write!(
                    f,
                    "\"{name}\" cannot be set: no gesture of the mode activates that button"
                )
            }
        }
    }
}

/// Why the note of a row (column K) cannot be set ([`crate::ProfileError::InvalidNote`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum NoteReason {
    /// The gesture has no row with an output in that mode: there is no row to carry the note.
    NoRow,
    /// The note has a line break: a CSV row cannot carry one.
    LineBreak,
    /// With the note the row would be longer than the controller reads (1023 bytes, counting the `\r`), and the
    /// controller would discard the whole profile. `fits` is how many bytes of plain text fit in column K of that row.
    TooLong {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        fits: usize,
    },
}

impl fmt::Display for NoteReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoRow => f.write_str("that gesture has no row in the mode to carry a note"),
            Self::LineBreak => f.write_str("a note cannot have line breaks"),
            Self::TooLong { fits } => write!(
                f,
                "the note makes the row too long for the controller: up to {fits} bytes fit"
            ),
        }
    }
}

/// Why an operation on a profile's modes fails ([`crate::ProfileError::Mode`]): editing a row of a mode, or adding,
/// duplicating, renaming or removing one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ModeReason {
    /// The profile has no mode with that number (they count from 1).
    NotFound { mode: u32 },
    /// The profile already has the most modes the controller loads.
    TooMany { max: u32 },
    /// A profile needs at least one mode: the only one cannot be removed.
    OnlyOne,
    /// Not valid as a mode name (up to 40 characters, no line breaks or other control characters).
    InvalidName { name: String },
    /// The mode could not be changed in the profile.
    CouldNotChange { mode: u32 },
}

impl fmt::Display for ModeReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound { mode } => write!(f, "the profile has no mode {mode}"),
            Self::TooMany { max } => write!(f, "a profile can have {max} modes at most"),
            Self::OnlyOne => f.write_str("a profile needs at least one mode"),
            Self::InvalidName { name } => write!(
                f,
                "\"{name}\" is not valid as a mode name (up to 40 characters, with no line breaks)"
            ),
            Self::CouldNotChange { mode } => write!(f, "could not change mode {mode}"),
        }
    }
}

/// Why an edit that addresses the profile's grid by its row (and column) numbers cannot be done
/// ([`crate::ProfileError::Grid`]); [`GridReason::Stale`] also refuses an edit that names a mode by its number. Rows count
/// from 1, as the CSV numbers them; columns from 0 (A is 0). Nothing is changed when it is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum GridReason {
    /// The profile has no row `row`.
    NoSuchRow { row: u32 },
    /// Row `row` is no longer the one the edit is about: it is not in that mode, or it does not carry that input alone
    /// (the view the edit came from is out of date).
    RowMoved { row: u32 },
    /// The profile has no column `col` that can be edited.
    NoSuchColumn { col: u32 },
    /// The cell at row `row` and column `col` cannot be changed from the sheet.
    ProtectedCell { row: u32, col: u32 },
    /// The gesture a row is moved to already has that row's output, in row `row`: it would send it twice.
    AlreadyThere { row: u32 },
    /// With the edit, the text would no longer open as a profile.
    WouldNotOpen,
    /// The edit was computed from a view of the profile that is out of date: since that view, an edit added, removed or
    /// moved rows or modes, so the numbers it names may now be other rows or modes ([`crate::ProfileView::revision`]).
    Stale,
}

impl fmt::Display for GridReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoSuchRow { row } => write!(f, "the profile has no row {row}"),
            Self::RowMoved { row } => {
                write!(
                    f,
                    "row {row} is no longer the row of that gesture in the mode"
                )
            }
            Self::NoSuchColumn { col } => write!(f, "the profile has no column {col} to edit"),
            Self::ProtectedCell { row, col } => {
                write!(f, "the cell at row {row}, column {col} cannot be changed")
            }
            Self::AlreadyThere { row } => {
                write!(f, "that gesture already has that output, in row {row}")
            }
            Self::WouldNotOpen => f.write_str("with that change the profile would no longer open"),
            Self::Stale => f.write_str(
                "the edit came from an out-of-date view of the profile: rows or modes changed their numbers since",
            ),
        }
    }
}

/// Why a profile's data in the index (the name it shows, its platform or its own cover) cannot be changed
/// ([`crate::ProfileError::ProfileData`]). Nothing is changed when it is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ProfileDataReason {
    /// The name is empty, or only spaces.
    EmptyName,
    /// The name has more than `max` characters (counted without the spaces around it).
    NameTooLong { max: usize },
    /// The image chosen as a cover is neither a JPEG nor a PNG (by its first bytes, whatever its name says).
    CoverNotImage,
    /// The image chosen as a cover is larger than `max` bytes.
    CoverTooLarge {
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        max: u64,
    },
    /// The profile has a platform, and it cannot go back to having none.
    PlatformRemoved,
}

impl fmt::Display for ProfileDataReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyName => f.write_str("the profile name is empty"),
            Self::NameTooLong { max } => {
                write!(f, "the profile name is longer than {max} characters")
            }
            Self::CoverNotImage => f.write_str("the cover is neither a JPEG nor a PNG image"),
            Self::CoverTooLarge { max } => {
                write!(f, "the cover is larger than {} MiB", max / (1024 * 1024))
            }
            Self::PlatformRemoved => {
                f.write_str("a profile with a platform cannot be left without one")
            }
        }
    }
}

/// Why an output function cannot be set on a row ([`crate::ProfileError::InvalidFunction`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum FunctionReason {
    /// `cell` is not a function of this controller, or a parameter is not an integer within its range.
    InvalidFunction { cell: String },
    /// The input has no output yet: one must be chosen first.
    NoOutput,
}

impl fmt::Display for FunctionReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidFunction { cell } => write!(
                f,
                "\"{cell}\" is not valid as a function: the name is not one of this controller's or a parameter is not an integer within its range"
            ),
            Self::NoOutput => f.write_str("that input has no output: choose first what it does"),
        }
    }
}

/// Why an advanced setting cannot be changed ([`crate::ProfileError::InvalidSetting`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum SettingReason {
    /// There is no sensor `n`: they go from 1 to `max`.
    SensorOutOfRange { n: u8, max: u8 },
    /// No value was given for the thresholds of that sensor and direction.
    NoThresholdValue { sensor: u8, direction: Direction },
    /// "Reset everything" only works with `true`.
    ResetAllNeedsTrue,
    /// The value of the setting with key `key` is not valid, and why.
    Value { key: String, reason: AdvancedReason },
}

/// Which chain of the sensitivity preferences a check is about: the general one or the sip or puff one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum PrefsChain {
    /// Sip and puff (the general values).
    General,
    Sip,
    Puff,
}

impl PrefsChain {
    /// "of sip and puff", "of sip", "of puff".
    pub(crate) fn text(self) -> &'static str {
        match self {
            Self::General => "of sip and puff",
            Self::Sip => "of sip",
            Self::Puff => "of puff",
        }
    }
}

/// Some thresholds would be (or are) in the wrong order, or the soft one too low ([`crate::ProfileError::Order`] and
/// the advanced-settings notices). The values with a unit travel as their canonical number; the unit of the thresholds is `%`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum OrderReason {
    /// A sensitivity preference change leaves the effective soft threshold of `chain` below `minimum` %.
    SoftBelowMinimum {
        chain: PrefsChain,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        value: i64,
        minimum: i32,
    },
    /// A sensitivity preference change leaves `lower` of `chain` less than `gap` points below `upper`.
    NotBelow {
        chain: PrefsChain,
        lower: crate::Threshold,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        lower_value: i64,
        upper: crate::Threshold,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        upper_value: i64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        gap: i64,
    },
    /// The effective soft threshold of a sensor and direction (advanced settings) is below `minimum` %.
    AdvancedSoftBelowMinimum {
        sensor: u8,
        direction: Direction,
        value: String,
        minimum: i32,
    },
    /// `lower` of a sensor and direction (advanced settings) is not at least 1 point below `upper`.
    AdvancedNotBelow {
        sensor: u8,
        direction: Direction,
        lower: crate::Threshold,
        lower_value: String,
        upper: crate::Threshold,
        upper_value: String,
    },
    /// The effective sensitivity is a chain the firmware cannot satisfy ([`PrefProblem`]).
    Chain { problem: PrefProblem },
}
