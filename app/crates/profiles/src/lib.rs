//! The controller's profiles on the PC: the profiles folder, import and export, and the editing
//! model.
//!
//! A profile is a QuadStick CSV (read and written with `sheetfile`, our own crate in
//! `app/crates/sheetfile`). This crate uses no network and looks up no system folders: whoever
//! uses it supplies the root of the profiles and that of the backups.
//!
//! - [`ProfileStore`]: one CSV per profile in the profiles folder, the index of the profiles (`index.json`: each one's
//!   game, name, [`GamePlatform`] and cover, [`ProfileEntry`]), safe writes with a backup, and detection of changes made
//!   from outside. A profile's own cover is a copy of the chosen image in `covers/` ([`covers`]).
//! - [`normalize`]: the text of a Spanish-locale Excel CSV (`;`, Windows-1252) becomes UTF-8 with
//!   commas. [`name_for_controller`]: the file name the controller accepts.
//! - [`import_profile`] and [`export_profile`]: `.csv` and `.xlsx`, with a report of which rows this controller handles.
//! - [`Editing`]: what the editor changes (the output of each input and the sensitivity), without
//!   losing the rest of the file, and [`ProfileView`], what the editor shows. **Sensitivity is per
//!   game**: each preference takes, in this order, the row of the profile's `Preferences` sheet
//!   ([`PrefScope::Game`]), the controller's `prefs.csv` ([`PrefScope::Controller`]) or the factory value.
//! - [`AdvancedEditing`]: the **profile's** advanced settings (sensors, joystick and auto-zero), which are
//!   rows of the `Preferences` sheet of its CSV, with its parameter table ([`params`]) and the
//!   precedence own > general from `prefs.csv` > factory. Edited with [`Editing::edit_advanced`].

mod advanced;
pub mod covers;
mod editing;
mod format;
mod grid;
mod importer;
mod index;
mod layout;
mod mode_settings;
mod modes;
mod prefs;
mod problems;
mod reasons;
mod review;
mod sensitivity;
pub mod sheet;
mod slots;
mod store;
mod text;
mod xbox;

use std::fmt;
use std::io;

pub use advanced::{
    AdvancedEditing, AdvancedReason, AdvancedReport, AdvancedRow, AdvancedThresholds, Direction,
    GeneralPrefs, Group, GroupView, KEYS_READ_BY_CONTROLLER_V1, Origin, ParamCode, ParamDef,
    ParamKind, ParamView, ResetScope, RowField, Threshold, canonical_profile, controller_applies,
    groups, params,
};
pub use editing::{
    Editing, MAX_MODE_NAME, ModeView, OnController, PrefView, PrefsAdoption, PrefsConflict,
    ProfileView, RowView, usable_prefs,
};
pub use importer::{
    Format, ImportReport, ModeReport, ReportRow, RowReason, export_profile, import_profile,
};
pub use index::{GamePlatform, ProfileEntry};
pub use layout::{Layout, Renumbered};
pub use mode_settings::{ModeSettingView, ModeValue};
pub use modes::{MAX_MODES, MAX_ROWS_PER_MODE, ModeState};
pub use prefs::{
    PrefName, PrefOrigin, PrefProblem, PrefScope, PrefValue, own_pref_value, pref_value,
    with_pref_value,
};
pub use problems::{OpenedSheet, PrefsReason, Problem, ProblemCode, SeenAs};
pub use reasons::{
    ActionReason, FunctionReason, GridReason, ModeReason, NoteReason, OrderReason, PrefsChain,
    ProfileDataReason, SettingReason, UnreadableReason,
};
pub use review::{Finding, FindingCode, Severity};
pub use sheet::{GridOp, SheetKind, SheetRow, SheetView, SheetVocabulary, VocabWord};
pub use sheetfile::Issue;
pub use slots::{
    DEFAULT_COLOR, DEFAULT_HOLD_MS, GestureDirection, HOLD_MAX_MS, HOLD_MIN_MS, N_SLOTS,
    SLOT_COLOR, Slot, Slots, SlotsError, SlotsNotice,
};
pub use store::{
    MAX_TITLE, ProfileOnDisk, ProfileStore, fingerprint_of, set_internal_name, write_atomic,
};
pub use text::{name_for_controller, normalize};

/// Why an operation on profiles fails, with what the screen needs as data ([`crate::reasons`], translations plan D-10).
/// The [`fmt::Display`] text, in English, is for the log.
#[derive(Debug)]
pub enum ProfileError {
    /// A file could not be read or written.
    Io(io::Error),
    /// The file is not text (it has null characters: an Excel workbook, a zip...).
    NotText,
    /// The file is larger than a profile can be.
    TooLarge { max: usize },
    /// The Excel workbook could not be read or written.
    Xlsx(String),
    /// The extension is neither `.csv` nor `.xlsx` (the extension it had, empty if none).
    UnsupportedFormat(String),
    /// The text is not a QuadStick profile (or preferences), and why.
    UnreadableProfile(UnreadableReason),
    /// The file name is not valid for the controller (§6 of `PROTOCOL.md`) or is `prefs.csv`.
    InvalidName(String),
    /// The input is not one this controller has.
    InvalidInput(String),
    /// The output is not one this controller has.
    InvalidOutput(String),
    /// The action name is not valid, and why.
    InvalidAction(ActionReason),
    /// The note of a row (column K) cannot be set, and why.
    InvalidNote(NoteReason),
    /// The output function is not valid or cannot be set on that row, and why.
    InvalidFunction(FunctionReason),
    /// An operation on a mode (a row of it, or adding, duplicating, renaming or removing it) is not possible, and why.
    Mode(ModeReason),
    /// The preference is not one v1 edits.
    UnknownPreference(String),
    /// The value is out of range for the advanced setting with key `key`. The three values, as canonical numbers
    /// (`120`, `0.1`): the unit is the setting's.
    SettingOutOfRange {
        key: String,
        value: String,
        min: String,
        max: String,
    },
    /// An advanced setting cannot be changed (not a number, not an integer, not 0 or 1, a sensor that does not exist…), and why.
    InvalidSetting(SettingReason),
    /// The value is out of range for the preference.
    OutOfRange {
        name: String,
        value: i64,
        min: i64,
        max: i64,
    },
    /// The change leaves the soft threshold, the hard one and the maximum in the wrong order, and which.
    Order(OrderReason),
    /// With the text as it would be sent, the controller would discard the whole profile and run the factory one (or a
    /// mode other than the one shown): a row longer than 1023 bytes, a mode 1 it does not recognise or that is not for
    /// USB, or a `prefs.csv` it does not recognise ([`Editing::format_problems`]): the problems, each with its row.
    Format(Vec<Problem>),
    /// The name, the platform or the own cover of a profile cannot be changed in the index, and why.
    ProfileData(ProfileDataReason),
    /// An edit that addresses the grid by its row (and column) numbers cannot be done, and why.
    Grid(GridReason),
    /// The change leaves the thresholds (or the D-pad rings) of mode `mode`, put together with the profile's while that
    /// mode is active, in the wrong order, and which ([`OrderReason::Chain`]).
    ModeOrder { mode: u32, reason: OrderReason },
}

impl fmt::Display for ProfileError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(e) => write!(f, "could not read or write the file: {e}"),
            Self::NotText => f.write_str("the file is not profile text"),
            Self::TooLarge { max } => write!(
                f,
                "the file is too big to be a profile (over {} KiB)",
                max / 1024
            ),
            Self::Xlsx(reason) => write!(f, "could not use the Excel workbook: {reason}"),
            Self::UnsupportedFormat(e) if e.is_empty() => {
                f.write_str("the file has no extension; .csv or .xlsx is needed")
            }
            Self::UnsupportedFormat(e) => {
                write!(
                    f,
                    "files of type .{e} cannot be imported; .csv or .xlsx is needed"
                )
            }
            Self::UnreadableProfile(reason) => write!(f, "{reason}"),
            Self::InvalidName(n) => write!(
                f,
                "\"{n}\" is not valid as a profile name for the controller (up to 31 characters: letters without accents, digits, \"_\", \".\" or \"-\", ending in .csv)"
            ),
            Self::InvalidInput(e) => write!(f, "\"{e}\" is not an input of this controller"),
            Self::InvalidOutput(s) => write!(f, "\"{s}\" is not an output of this controller"),
            Self::InvalidAction(reason) => write!(f, "{reason}"),
            Self::InvalidNote(reason) => write!(f, "{reason}"),
            Self::InvalidFunction(reason) => write!(f, "{reason}"),
            Self::Mode(reason) => write!(f, "{reason}"),
            Self::UnknownPreference(n) => {
                write!(f, "\"{n}\" is not a setting that can be changed from here")
            }
            Self::OutOfRange {
                name,
                value,
                min,
                max,
            } => write!(
                f,
                "{value} is not valid for \"{name}\": it must be between {min} and {max}"
            ),
            Self::SettingOutOfRange {
                key,
                value,
                min,
                max,
            } => f.write_str(&advanced::out_of_range_text(key, value, min, max)),
            Self::InvalidSetting(reason) => write!(f, "{reason}"),
            Self::Order(reason) => write!(f, "{reason}"),
            Self::ProfileData(reason) => write!(f, "{reason}"),
            Self::Grid(reason) => write!(f, "{reason}"),
            Self::ModeOrder {
                mode,
                reason: OrderReason::Chain { problem },
            } => write!(
                f,
                "in mode {mode}, together with the profile's values: {}; the controller would keep the profile's",
                problem.detail()
            ),
            Self::ModeOrder { mode, reason } => write!(f, "in mode {mode}: {reason}"),
            Self::Format(problems) => f.write_str(
                &problems
                    .iter()
                    .map(Problem::text)
                    .collect::<Vec<_>>()
                    .join(" "),
            ),
        }
    }
}

impl std::error::Error for ProfileError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(e) => Some(e),
            _ => None,
        }
    }
}

impl From<io::Error> for ProfileError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}
