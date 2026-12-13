//! The core's errors: as data for the screen ([`ErrorCause`]) and as text for the log (in English).

use std::fmt;
use std::io;

use crate::folder::FolderReason;
use link::LinkError;
use profiles::ProfileError;
use protocol::{FrameError, FrameShape};
use serde::{Serialize, Serializer};
use ts_rs::TS;

/// Why an operation of the core could not be done.
///
/// The [`fmt::Display`] text goes to the log. In JSON (for the interface) it travels as
/// `{"kind": "pending_changes", "text": "there are unsaved changes…", "cause"?: …}`: the interface decides by
/// `kind` ([`CoreErrorKind`]) and writes the message from `cause` ([`ErrorCause`]) or, without one, from `kind`. It
/// never shows `text` (translations plan, D-10). Its TypeScript type is `CoreError`.
#[derive(Debug)]
pub enum CoreError {
    /// There are unsaved changes (in the app or being tested on the controller): they must be saved or
    /// discarded before opening, creating or importing another profile.
    PendingChanges,
    /// The operation needs an open profile and there is none.
    NoOpenProfile,
    /// The operation needs a configurable controller and there is none.
    NoController,
    /// No game is installed with that `appid` (nor a profile of its own in the folder).
    GameNotFound(u32),
    /// The controller answered the `commit`, but what it says it holds is not what was sent to it. Nothing has been
    /// written to the PC.
    NotConfirmed,
    /// A profiles error (reading, editing, importing or exporting them).
    Profile(ProfileError),
    /// A controller connection error.
    Link(LinkError),
    /// The profiles folder cannot be changed or the chosen folder is invalid: why, as data.
    Folder(FolderReason),
    /// A file or folder could not be read or written.
    Io(io::Error),
    /// The operation concerns profile slots and the connected controller does not have them (earlier firmware: a single
    /// profile).
    NoSlots,
    /// The controller's 5 slots are taken by other profiles and this one is in none: one must be chosen to
    /// replace ([`crate::SaveOutcome::NeedsSlot`]).
    NoFreeSlot,
    /// An invalid slot datum (a slot number, a file name, the gesture time): why, as data.
    Slots(SlotsReason),
    /// A failure of the app itself, not of the controller or the files (the interface layer uses it if
    /// a thread failed while holding the core): what failed, as data.
    Internal(InternalReason),
    /// The PC copy of `file` is behind what the controller holds and another profile is being saved: it has to be
    /// fixed first. `detail`, the error of the last attempt, without the PC's paths: for the log.
    PcCopyOutdated { file: String, detail: String },
    /// A firmware update cannot start: why, as data.
    Firmware(crate::FirmwareReason),
    /// The controller's event log cannot be read: why, as data ([`crate::Core::save_controller_log`]).
    ControllerLog(ControllerLogReason),
    /// A profile is being tested on the controller without saving, and the operation ends in a `commit` that would save it
    /// too (the controller's LED brightness, [`crate::Core::set_led_brightness`]): it has to be saved or discarded first.
    UnderTest,
}

/// Why the controller's event log cannot be read ([`CoreError::ControllerLog`]), as data for the screen. The
/// [`fmt::Display`] text, in English, is for the log.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ControllerLogReason {
    /// Its firmware has no event log: one older than 0.3.0 (it answers `log` with `cmd`).
    NotSupported,
    /// The controller could not read its log (it answered `busy` every time it was asked), or what it gave cannot be
    /// followed to its end.
    Unavailable,
}

impl fmt::Display for ControllerLogReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NotSupported => {
                "its firmware has no event log (it is older than 0.3.0): update it first"
            }
            Self::Unavailable => {
                "the controller could not read its event log: unplug it, plug it back in and try again"
            }
        })
    }
}

/// Why a slot datum is not valid, as data for the screen ([`ErrorCause::Slots`]). The [`fmt::Display`] text, in
/// English, is for the log. In JSON, `{"code": "slot_out_of_range", "n": 9, "max": 5}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum SlotsReason {
    /// The file name is not valid for a slot (the controller's rules, at most `max` bytes).
    FileNotSlotName {
        file: String,
        #[ts(type = "number")]
        max: u32,
    },
    /// There is no slot `n`: they go from 1 to `max`.
    SlotOutOfRange {
        #[ts(type = "number")]
        n: u32,
        #[ts(type = "number")]
        max: u32,
    },
    /// The gesture time (ms) is outside `min`..`max`.
    HoldOutOfRange {
        #[ts(type = "number")]
        value: u32,
        #[ts(type = "number")]
        min: u32,
        #[ts(type = "number")]
        max: u32,
    },
    /// It is not known what the controller holds of `file`: it is not removed from it.
    UnknownOnController { file: String },
}

impl fmt::Display for SlotsReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::FileNotSlotName { file, max } => write!(
                f,
                "\"{file}\" cannot go in a slot: the name must be valid for the controller (at most {max} characters: letters without accents, digits, \"_\", \".\" or \"-\", ending in .csv, and not prefs.csv or slots.csv)"
            ),
            Self::SlotOutOfRange { n, max } => {
                write!(
                    f,
                    "slot {n} does not exist: the controller has slots 1 to {max}"
                )
            }
            Self::HoldOutOfRange { value, min, max } => write!(
                f,
                "{value} ms is not valid for the gesture: it must be between {min} and {max} ms"
            ),
            Self::UnknownOnController { file } => write!(
                f,
                "it is not known what the controller holds of {file}: it is not removed from the controller. Unplug and plug the controller back in so the app reads it"
            ),
        }
    }
}

impl From<profiles::SlotsError> for SlotsReason {
    fn from(e: profiles::SlotsError) -> Self {
        match e {
            profiles::SlotsError::HoldOutOfRange(v) => Self::HoldOutOfRange {
                value: u32::from(v),
                min: u32::from(profiles::HOLD_MIN_MS),
                max: u32::from(profiles::HOLD_MAX_MS),
            },
        }
    }
}

/// Why the link with the controller failed, as data for the screen ([`ErrorCause::Link`]), from the variant of
/// [`LinkError`]. `detail` is the controller's `msg`, untranslated (D-10): the screen does not show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum LinkReason {
    /// The controller has the old bench firmware: it must be updated.
    FirmwareBankTooOld,
    /// The device does not speak the controller's protocol at all.
    NotAControllerProtocol,
    /// The controller speaks another version of the protocol.
    ProtocolVersionMismatch {
        #[ts(type = "number")]
        device: u32,
        #[ts(type = "number")]
        app: u32,
    },
    /// The controller did not answer in time.
    NoReplyInTime,
    /// The controller was disconnected.
    Disconnected,
    /// The controller has no room (`space`): the profile and the preferences do not fit, or it already holds every
    /// profile it admits.
    DeviceNoRoom { detail: String },
    /// The controller rejected the command. `err` is the protocol's code (`busy`, `nofile`…; it cannot be called `code`,
    /// which is the tag).
    DeviceRejected { err: String, detail: String },
}

/// What is wrong with a reply of the controller, as data for the screen ([`ErrorCause::Frame`]): one code per case
/// (D-10). `detail` is a library's text (serde's, in English): for the log, not shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum FrameReason {
    /// The line is longer than `max` bytes.
    LineTooLong {
        #[ts(type = "number")]
        max: u32,
    },
    /// An empty line.
    EmptyLine,
    /// Not JSON.
    NotJson { detail: String },
    /// A field is missing or has another type.
    Malformed { detail: String },
    /// An event this app does not know.
    UnknownEvent { ev: String },
    /// A CRC that is not 8 lowercase hexadecimal digits.
    CrcBadFormat,
    /// A CRC that cannot be read.
    CrcInvalid,
    /// The line is not a JSON object.
    NotObject,
    /// `ev` is not a string.
    EvNotString,
    /// `ok` is a number other than 0 or 1.
    #[serde(rename = "ok_not_0_or_1")]
    OkNot0Or1,
    /// `ok` is not a boolean.
    OkNotBool,
    /// Neither `ev` nor `ok`.
    NoEvNoOk,
    /// `id` is not a `u32`.
    #[serde(rename = "id_not_u32")]
    IdNotU32,
    /// An error reply without `err`.
    ErrorWithoutErr,
    /// The controller returned a chunk of more than 512 bytes.
    ChunkTooBig,
    /// The controller returned a file of more than 64 KiB.
    FileTooBigDevice,
    /// The controller returned an empty chunk without reaching the end.
    EmptyChunk,
    /// The file to send is too large.
    FileTooBigLocal,
}

impl From<&FrameError> for FrameReason {
    fn from(e: &FrameError) -> Self {
        match e {
            FrameError::LineTooLong => Self::LineTooLong {
                max: protocol::MAX_LINE as u32,
            },
            FrameError::EmptyLine => Self::EmptyLine,
            FrameError::NotJson(d) => Self::NotJson { detail: d.clone() },
            FrameError::UnknownEvent(ev) => Self::UnknownEvent { ev: ev.clone() },
            FrameError::Shape(f) => match f {
                FrameShape::Malformed(d) => Self::Malformed { detail: d.clone() },
                FrameShape::CrcBadFormat(_) => Self::CrcBadFormat,
                FrameShape::CrcInvalid(..) => Self::CrcInvalid,
                FrameShape::NotObject => Self::NotObject,
                FrameShape::EvNotString => Self::EvNotString,
                FrameShape::OkNot0Or1 => Self::OkNot0Or1,
                FrameShape::OkNotBool => Self::OkNotBool,
                FrameShape::NoEvNoOk => Self::NoEvNoOk,
                FrameShape::IdNotU32 => Self::IdNotU32,
                FrameShape::ErrorWithoutErr => Self::ErrorWithoutErr,
                FrameShape::ChunkTooBig => Self::ChunkTooBig,
                FrameShape::FileTooBigDevice => Self::FileTooBigDevice,
                FrameShape::EmptyChunk => Self::EmptyChunk,
                FrameShape::FileTooBigLocal => Self::FileTooBigLocal,
            },
        }
    }
}

/// The cause of a link error, as data: [`ErrorCause::Frame`] for an unreadable reply, [`ErrorCause::Link`] for the
/// rest. It is the same one the controller notice uses ([`crate::ControllerState::Error`]).
pub fn link_cause(e: &LinkError) -> ErrorCause {
    let reason = match e {
        LinkError::Frame(t) => return ErrorCause::Frame { reason: t.into() },
        LinkError::BenchFirmware => LinkReason::FirmwareBankTooOld,
        LinkError::IncompatibleProtocol(0) => LinkReason::NotAControllerProtocol,
        LinkError::IncompatibleProtocol(v) => LinkReason::ProtocolVersionMismatch {
            device: *v,
            app: protocol::PROTO_VERSION,
        },
        LinkError::Timeout => LinkReason::NoReplyInTime,
        LinkError::Disconnected => LinkReason::Disconnected,
        LinkError::Controller(m) if m.code == "space" => LinkReason::DeviceNoRoom {
            detail: m.msg.trim().to_owned(),
        },
        LinkError::Controller(m) => LinkReason::DeviceRejected {
            err: m.code.clone(),
            detail: m.msg.clone(),
        },
    };
    ErrorCause::Link { reason }
}

/// What failed inside the app, as data for the screen ([`ErrorCause::Internal`]). The [`fmt::Display`] text, in
/// English, is for the log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum InternalReason {
    /// The controller's slots have not been read (it should not happen: they are read on connecting).
    SlotsNotRead,
    /// A thread failed while working with the core, and what is in memory may be half done.
    ThreadFailed,
    /// A command of the app failed unexpectedly. `detail` (from the runtime, in English): not shown, nor in the log text.
    CommandFailed { detail: String },
}

impl fmt::Display for InternalReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SlotsNotRead => f.write_str("the controller's slots have not been read"),
            Self::ThreadFailed => f.write_str(
                "an app thread failed while working with the controller and the profiles, and what is in memory may be half-done. Close the app and open it again (what is stored on the controller and the PC is not lost)",
            ),
            // The runtime's text (in English) stays out of the log line too: it travels only in the cause, and to
            // stderr (`with_lock`).
            Self::CommandFailed { .. } => f.write_str(
                "an app command failed unexpectedly. Close the app and open it again",
            ),
        }
    }
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PendingChanges => f.write_str(
                "there are unsaved changes: save or discard them before going on",
            ),
            Self::NoOpenProfile => f.write_str("no profile is open"),
            Self::NoController => f.write_str("no controller that can be configured is connected"),
            Self::GameNotFound(appid) => write!(
                f,
                "game {appid} is not among those installed in Steam"
            ),
            Self::NotConfirmed => f.write_str(
                "the controller says it saved, but what it holds is not what was sent to it: it was not saved on the PC",
            ),
            Self::Profile(e) => write!(f, "{e}"),
            Self::Link(e) => write!(f, "{e}"),
            Self::Folder(reason) => write!(f, "{reason}"),
            Self::Io(e) => write!(f, "could not read or write a file: {e}"),
            Self::NoSlots => f.write_str(
                "the connected controller has no profile slots: its firmware stores a single profile",
            ),
            Self::NoFreeSlot => f.write_str(
                "all 5 controller slots are taken by other profiles: choose which one to replace",
            ),
            Self::Slots(reason) => write!(f, "{reason}"),
            Self::Internal(reason) => write!(f, "internal app failure: {reason}"),
            Self::PcCopyOutdated { file, detail } => write!(
                f,
                "could not read or write a file: the PC does not have the latest version of {file} that the controller already stores ({detail}): fix this before saving another profile. Press \"Retry the copy\" in the notice above; if it keeps failing, close whatever has that file open"
            ),
            Self::Firmware(reason) => write!(f, "the firmware cannot be updated: {reason}"),
            Self::ControllerLog(reason) => {
                write!(f, "the controller's event log cannot be read: {reason}")
            }
            Self::UnderTest => f.write_str(
                "a profile is being tested on the controller without saving: save it or discard it first (saving now would save it too)",
            ),
        }
    }
}

impl std::error::Error for CoreError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Profile(e) => Some(e),
            Self::Link(e) => Some(e),
            Self::Io(e) => Some(e),
            _ => None,
        }
    }
}

/// The kind of an [`CoreError`], so the interface can decide without comparing texts. In JSON, in
/// lower case with `_`: `"pending_changes"`, `"no_controller"`…
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CoreErrorKind {
    PendingChanges,
    NoOpenProfile,
    NoController,
    GameNotFound,
    NotConfirmed,
    Profile,
    Link,
    Folder,
    Io,
    NoSlots,
    NoFreeSlot,
    Slots,
    Internal,
    Firmware,
    ControllerLog,
    UnderTest,
}

impl CoreError {
    /// The kind of error.
    pub fn kind(&self) -> CoreErrorKind {
        match self {
            Self::PendingChanges => CoreErrorKind::PendingChanges,
            Self::NoOpenProfile => CoreErrorKind::NoOpenProfile,
            Self::NoController => CoreErrorKind::NoController,
            Self::GameNotFound(_) => CoreErrorKind::GameNotFound,
            Self::NotConfirmed => CoreErrorKind::NotConfirmed,
            Self::Profile(_) => CoreErrorKind::Profile,
            Self::Link(_) => CoreErrorKind::Link,
            Self::Folder(_) => CoreErrorKind::Folder,
            Self::Io(_) => CoreErrorKind::Io,
            Self::NoSlots => CoreErrorKind::NoSlots,
            Self::NoFreeSlot => CoreErrorKind::NoFreeSlot,
            Self::Slots(_) => CoreErrorKind::Slots,
            Self::Internal(_) => CoreErrorKind::Internal,
            Self::PcCopyOutdated { .. } => CoreErrorKind::Io,
            Self::Firmware(_) => CoreErrorKind::Firmware,
            Self::ControllerLog(_) => CoreErrorKind::ControllerLog,
            Self::UnderTest => CoreErrorKind::UnderTest,
        }
    }
}

/// Why disk access failed, without the operating system's text (which comes out in Windows' language and carries
/// "os error N"). In JSON, in lower case with `_`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum IoReason {
    /// There is already something at that path that does not fit: a file where a folder should be, or vice versa.
    AlreadyExists,
    /// The file or folder is not there.
    NotFound,
    /// The system does not allow it.
    PermissionDenied,
    /// Any other reason (disk full, invalid path, a disk failure…).
    Other,
}

impl From<io::ErrorKind> for IoReason {
    fn from(k: io::ErrorKind) -> Self {
        match k {
            // With `--profiles` pointing at a file, Windows says "already exists" and Linux "not a directory".
            io::ErrorKind::AlreadyExists
            | io::ErrorKind::NotADirectory
            | io::ErrorKind::IsADirectory => Self::AlreadyExists,
            io::ErrorKind::NotFound => Self::NotFound,
            io::ErrorKind::PermissionDenied => Self::PermissionDenied,
            _ => Self::Other,
        }
    }
}

/// The cause of an [`CoreError`] **as data**, so the interface writes the message with the name
/// of the file or control and what to do, instead of showing the core's raw text (which carries internal names
/// and the operating system error, and is what goes to the log). Only the errors the screen
/// knows how to explain carry it; for the others the screen writes a generic message by `kind` (translations plan,
/// D-10). In JSON, `{"kind": "io", "reason": "already_exists", "detail": "…"}`: the codes in English `snake_case`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum ErrorCause {
    /// A file or folder could not be read or written. `detail` is the operating system's text, untranslated (it comes
    /// in Windows' language): the screen does not show it, it is for the log.
    Io { reason: IoReason, detail: String },
    /// No game is installed with that `appid` (nor a profile of its own in the folder).
    GameNotFound {
        #[ts(type = "number")]
        appid: u32,
    },
    /// The file is not a profile, or the controller settings cannot be used, or a sheet is missing when editing: why, as
    /// data ([`profiles::UnreadableReason`]). The interface reports it as "cannot be opened" when opening a profile and, in
    /// the rest, writes the reason.
    NotAProfile { reason: profiles::UnreadableReason },
    /// The file is not text (meaningless bytes).
    NotText,
    /// The file is larger than a profile can be.
    TooLarge {
        #[ts(type = "number")]
        max_kib: u64,
    },
    /// The Excel workbook could not be read or written.
    Xlsx,
    /// The profiles folder cannot be used or changed ([`FolderReason`]).
    Folder { reason: FolderReason },
    /// A slot datum is not valid ([`SlotsReason`]).
    Slots { reason: SlotsReason },
    /// A failure of the app itself ([`InternalReason`]).
    Internal { reason: InternalReason },
    /// The link with the controller failed ([`LinkReason`]).
    Link { reason: LinkReason },
    /// A reply of the controller could not be read ([`FrameReason`]).
    Frame { reason: FrameReason },
    /// Looking for the controller failed (the connector or the transport panicked); it is retried on its own. Only in
    /// [`crate::ControllerState::Error`].
    SearchFailedRetrying,
    /// The controller is plugged in (`port`), but another program has its port open. Only in
    /// [`crate::ControllerState::Error`].
    PortBusy { port: String },
    /// The PC copy of `file` is behind what the controller holds and another profile is being saved: it has to be
    /// fixed first ("Retry the copy"). `detail`, the error of the last attempt, without the PC's paths: not shown.
    PcCopyOutdated { file: String, detail: String },
    /// Only `.csv` and `.xlsx` can be imported: `extension` is the file's (empty if it has none).
    UnsupportedFormat { extension: String },
    /// The file name is not valid for a profile on the controller.
    InvalidProfileName { name: String },
    /// The input is not one this controller has.
    InvalidInput { input: String },
    /// The output is not one this controller has.
    InvalidOutput { output: String },
    /// The action name cannot be set ([`profiles::ActionReason`]).
    Action { reason: profiles::ActionReason },
    /// The note of a row cannot be set ([`profiles::NoteReason`]).
    Note { reason: profiles::NoteReason },
    /// The output function cannot be set ([`profiles::FunctionReason`]).
    Function { reason: profiles::FunctionReason },
    /// An operation on a mode is not possible ([`profiles::ModeReason`]).
    Mode { reason: profiles::ModeReason },
    /// The name, the platform or the own cover of a profile cannot be changed ([`profiles::ProfileDataReason`]).
    ProfileData { reason: profiles::ProfileDataReason },
    /// An edit that addresses the profile's grid by its row (and column) numbers is not possible
    /// ([`profiles::GridReason`]).
    Grid { reason: profiles::GridReason },
    /// The setting is not one that can be changed from the app.
    UnknownSetting { name: String },
    /// An advanced setting cannot be changed ([`profiles::SettingReason`]).
    Setting { reason: profiles::SettingReason },
    /// The value of the advanced setting with key `key` is outside `min`..`max` (canonical numbers; the unit is the
    /// setting's).
    SettingOutOfRange {
        key: String,
        value: String,
        min: String,
        max: String,
    },
    /// The thresholds would be in the wrong order ([`profiles::OrderReason`]).
    Order { reason: profiles::OrderReason },
    /// The thresholds (or the D-pad rings) of mode `mode`, put together with the profile's while that mode is active,
    /// would be in the wrong order ([`profiles::OrderReason::Chain`]).
    ModeOrder {
        #[ts(type = "number")]
        mode: u32,
        reason: profiles::OrderReason,
    },
    /// The controller could not use the profile as it would be sent: the problems, each with its row.
    Format { problems: Vec<profiles::Problem> },
    /// A firmware update cannot start ([`crate::FirmwareReason`]).
    Firmware { reason: crate::FirmwareReason },
    /// The controller's event log cannot be read ([`ControllerLogReason`]).
    ControllerLog { reason: ControllerLogReason },
    /// The value of a sensitivity preference is outside its range. `name` is the internal name of the
    /// preference: the screen looks up its label.
    OutOfRange {
        name: String,
        #[ts(type = "number")]
        value: i64,
        #[ts(type = "number")]
        min: i64,
        #[ts(type = "number")]
        max: i64,
    },
}

/// An [`CoreError`] as it reaches the interface.
#[derive(Serialize, TS)]
#[ts(export, rename = "CoreError")]
struct CoreErrorJson {
    kind: CoreErrorKind,
    /// The core's raw text, in English: the one recorded in the log, **never shown** (D-10). With a `cause` the
    /// screen writes its own message from it; without one, a generic message by `kind`.
    text: String,
    /// The cause as data, if the screen knows how to explain it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    cause: Option<ErrorCause>,
}

impl CoreError {
    /// The cause as data ([`ErrorCause`]), if the screen knows how to explain it.
    pub fn cause(&self) -> Option<ErrorCause> {
        match self {
            Self::Io(e) => Some(ErrorCause::Io {
                reason: e.kind().into(),
                detail: e.to_string(),
            }),
            Self::GameNotFound(appid) => Some(ErrorCause::GameNotFound { appid: *appid }),
            Self::Folder(reason) => Some(ErrorCause::Folder {
                reason: reason.clone(),
            }),
            Self::Link(e) => Some(link_cause(e)),
            Self::Slots(reason) => Some(ErrorCause::Slots {
                reason: reason.clone(),
            }),
            Self::Internal(reason) => Some(ErrorCause::Internal {
                reason: reason.clone(),
            }),
            Self::Profile(e) => profile_cause(e),
            Self::PcCopyOutdated { file, detail } => Some(ErrorCause::PcCopyOutdated {
                file: file.clone(),
                detail: detail.clone(),
            }),
            Self::Firmware(reason) => Some(ErrorCause::Firmware {
                reason: reason.clone(),
            }),
            Self::ControllerLog(reason) => Some(ErrorCause::ControllerLog { reason: *reason }),
            _ => None,
        }
    }
}

fn profile_cause(e: &ProfileError) -> Option<ErrorCause> {
    Some(match e {
        ProfileError::Io(e) => ErrorCause::Io {
            reason: e.kind().into(),
            detail: e.to_string(),
        },
        ProfileError::UnreadableProfile(m) => ErrorCause::NotAProfile { reason: m.clone() },
        ProfileError::NotText => ErrorCause::NotText,
        ProfileError::TooLarge { max } => ErrorCause::TooLarge {
            max_kib: (*max / 1024) as u64,
        },
        ProfileError::Xlsx(_) => ErrorCause::Xlsx,
        ProfileError::OutOfRange {
            name,
            value,
            min,
            max,
        } => ErrorCause::OutOfRange {
            name: name.clone(),
            value: *value,
            min: *min,
            max: *max,
        },
        ProfileError::UnsupportedFormat(e) => ErrorCause::UnsupportedFormat {
            extension: e.clone(),
        },
        ProfileError::InvalidName(n) => ErrorCause::InvalidProfileName { name: n.clone() },
        ProfileError::InvalidInput(e) => ErrorCause::InvalidInput { input: e.clone() },
        ProfileError::InvalidOutput(s) => ErrorCause::InvalidOutput { output: s.clone() },
        ProfileError::InvalidAction(m) => ErrorCause::Action { reason: m.clone() },
        ProfileError::InvalidNote(m) => ErrorCause::Note { reason: m.clone() },
        ProfileError::InvalidFunction(m) => ErrorCause::Function { reason: m.clone() },
        ProfileError::Mode(m) => ErrorCause::Mode { reason: m.clone() },
        ProfileError::ProfileData(m) => ErrorCause::ProfileData { reason: m.clone() },
        ProfileError::Grid(m) => ErrorCause::Grid { reason: m.clone() },
        ProfileError::ModeOrder { mode, reason } => ErrorCause::ModeOrder {
            mode: *mode,
            reason: reason.clone(),
        },
        ProfileError::UnknownPreference(n) => ErrorCause::UnknownSetting { name: n.clone() },
        ProfileError::InvalidSetting(m) => ErrorCause::Setting { reason: m.clone() },
        ProfileError::SettingOutOfRange {
            key,
            value,
            min,
            max,
        } => ErrorCause::SettingOutOfRange {
            key: key.clone(),
            value: value.clone(),
            min: min.clone(),
            max: max.clone(),
        },
        ProfileError::Order(m) => ErrorCause::Order { reason: m.clone() },
        ProfileError::Format(p) => ErrorCause::Format {
            problems: p.clone(),
        },
    })
}

impl Serialize for CoreError {
    /// `{"kind": …, "text": …, "cause": …}`: see [`CoreErrorKind`] and [`ErrorCause`]. Without a cause, it does not carry the field.
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        CoreErrorJson {
            kind: self.kind(),
            text: self.to_string(),
            cause: self.cause(),
        }
        .serialize(s)
    }
}

impl From<ProfileError> for CoreError {
    fn from(e: ProfileError) -> Self {
        Self::Profile(e)
    }
}

impl From<LinkError> for CoreError {
    fn from(e: LinkError) -> Self {
        Self::Link(e)
    }
}

impl From<io::Error> for CoreError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

#[cfg(test)]
mod tests {
    //! The error that reaches the interface carries, besides the core's raw text (which goes to the log), its cause
    //! as data, so the screen writes the message with the file name and what to do.
    use super::*;
    use serde_json::{Value, json};

    fn json_of(e: &CoreError) -> Value {
        serde_json::to_value(e).unwrap()
    }

    #[test]
    fn a_disk_error_says_why_without_the_system_text() {
        for (kind, reason) in [
            (io::ErrorKind::AlreadyExists, "already_exists"),
            (io::ErrorKind::NotFound, "not_found"),
            (io::ErrorKind::PermissionDenied, "permission_denied"),
            (io::ErrorKind::TimedOut, "other"),
        ] {
            let e = CoreError::Io(io::Error::new(kind, "system code 183"));
            // The system's text travels apart, as `detail`: untranslated, and the screen does not show it.
            assert_eq!(
                json_of(&e)["cause"],
                json!({"kind": "io", "reason": reason, "detail": "system code 183"}),
                "{kind:?}"
            );
            // The raw text is not touched: it is the log's.
            assert!(
                json_of(&e)["text"]
                    .as_str()
                    .unwrap()
                    .contains("system code 183")
            );
        }
        // Also when the disk failure comes from the profiles.
        let e = CoreError::Profile(ProfileError::Io(io::Error::from(
            io::ErrorKind::PermissionDenied,
        )));
        assert_eq!(json_of(&e)["cause"]["kind"], "io");
        assert_eq!(json_of(&e)["cause"]["reason"], "permission_denied");
        assert!(json_of(&e)["cause"]["detail"].is_string());
    }

    #[test]
    fn a_file_that_is_not_a_profile_is_told_apart_from_the_other_failures() {
        for (e, kind) in [
            (ProfileError::NotText, "not_text"),
            (ProfileError::Xlsx("x".into()), "xlsx"),
        ] {
            assert_eq!(
                json_of(&CoreError::Profile(e))["cause"],
                json!({ "kind": kind })
            );
        }
        assert_eq!(
            json_of(&CoreError::Profile(ProfileError::TooLarge { max: 2048 }))["cause"],
            json!({"kind": "too_large", "max_kib": 2})
        );
        assert_eq!(
            json_of(&CoreError::Profile(ProfileError::UnreadableProfile(
                profiles::UnreadableReason::NotQuadstickProfile
            )))["cause"],
            json!({"kind": "not_a_profile", "reason": {"code": "not_quadstick_profile"}})
        );
    }

    #[test]
    fn an_out_of_range_value_carries_the_name_the_value_and_the_range() {
        let e = CoreError::Profile(ProfileError::OutOfRange {
            name: "sip_threshold_soft".into(),
            value: 999,
            min: 0,
            max: 100,
        });
        assert_eq!(
            json_of(&e)["cause"],
            json!({"kind": "out_of_range", "name": "sip_threshold_soft", "value": 999, "min": 0, "max": 100})
        );
    }

    #[test]
    fn a_folder_error_carries_its_reason() {
        assert_eq!(
            json_of(&CoreError::Folder(FolderReason::NetworkPath))["cause"],
            json!({"kind": "folder", "reason": {"code": "network_path"}})
        );
        assert_eq!(
            json_of(&CoreError::Folder(FolderReason::PcCopyOutdated {
                file: None,
                detail: "x".into()
            }))["cause"],
            json!({"kind": "folder", "reason": {"code": "pc_copy_outdated", "detail": "x"}})
        );
    }

    #[test]
    fn slot_errors_and_internal_errors_carry_their_reason() {
        assert_eq!(
            json_of(&CoreError::Slots(SlotsReason::SlotOutOfRange {
                n: 9,
                max: 5
            }))["cause"],
            json!({"kind": "slots", "reason": {"code": "slot_out_of_range", "n": 9, "max": 5}})
        );
        assert_eq!(
            json_of(&CoreError::Slots(
                profiles::SlotsError::HoldOutOfRange(100).into()
            ))["cause"],
            json!({"kind": "slots", "reason": {"code": "hold_out_of_range", "value": 100, "min": 500, "max": 5000}})
        );
        assert_eq!(
            json_of(&CoreError::Internal(InternalReason::ThreadFailed))["cause"],
            json!({"kind": "internal", "reason": {"code": "thread_failed"}})
        );
        // The runtime's text travels only as `detail`: it is in English and is not in the log text either.
        let e = CoreError::Internal(InternalReason::CommandFailed {
            detail: "task panicked".into(),
        });
        assert_eq!(
            json_of(&e)["cause"],
            json!({"kind": "internal", "reason": {"code": "command_failed", "detail": "task panicked"}})
        );
        assert!(!e.to_string().contains("task panicked"));
    }

    #[test]
    fn a_link_error_carries_its_reason_and_the_controller_message_as_detail() {
        use protocol::ProtoError;
        let cause = |e: LinkError| json_of(&CoreError::Link(e))["cause"].clone();
        assert_eq!(
            cause(LinkError::Timeout),
            json!({"kind": "link", "reason": {"code": "no_reply_in_time"}})
        );
        assert_eq!(
            cause(LinkError::Disconnected),
            json!({"kind": "link", "reason": {"code": "disconnected"}})
        );
        assert_eq!(
            cause(LinkError::BenchFirmware),
            json!({"kind": "link", "reason": {"code": "firmware_bank_too_old"}})
        );
        assert_eq!(
            cause(LinkError::IncompatibleProtocol(0)),
            json!({"kind": "link", "reason": {"code": "not_a_controller_protocol"}})
        );
        assert_eq!(
            cause(LinkError::IncompatibleProtocol(2)),
            json!({"kind": "link", "reason": {"code": "protocol_version_mismatch", "device": 2, "app": protocol::PROTO_VERSION}})
        );
        assert_eq!(
            cause(LinkError::Controller(ProtoError {
                code: "space".into(),
                msg: " does not fit ".into()
            })),
            json!({"kind": "link", "reason": {"code": "device_no_room", "detail": "does not fit"}})
        );
        assert_eq!(
            cause(LinkError::Controller(ProtoError {
                code: "busy".into(),
                msg: "busy".into()
            })),
            json!({"kind": "link", "reason": {"code": "device_rejected", "err": "busy", "detail": "busy"}})
        );
    }

    #[test]
    fn each_frame_error_has_its_code() {
        let cause = |t: FrameError| json_of(&CoreError::Link(LinkError::Frame(t)))["cause"].clone();
        let code = |t: FrameError| cause(t)["reason"]["code"].as_str().unwrap().to_owned();
        let cases = [
            (FrameError::LineTooLong, "line_too_long"),
            (FrameError::EmptyLine, "empty_line"),
            (FrameError::NotJson("x".into()), "not_json"),
            (FrameError::UnknownEvent("zzz".into()), "unknown_event"),
            (
                FrameError::Shape(FrameShape::Malformed("x".into())),
                "malformed",
            ),
            (
                FrameError::Shape(FrameShape::CrcBadFormat("A".into())),
                "crc_bad_format",
            ),
            (
                FrameError::Shape(FrameShape::CrcInvalid("a".into(), "x".into())),
                "crc_invalid",
            ),
            (FrameError::Shape(FrameShape::NotObject), "not_object"),
            (FrameError::Shape(FrameShape::EvNotString), "ev_not_string"),
            (FrameError::Shape(FrameShape::OkNot0Or1), "ok_not_0_or_1"),
            (FrameError::Shape(FrameShape::OkNotBool), "ok_not_bool"),
            (FrameError::Shape(FrameShape::NoEvNoOk), "no_ev_no_ok"),
            (FrameError::Shape(FrameShape::IdNotU32), "id_not_u32"),
            (
                FrameError::Shape(FrameShape::ErrorWithoutErr),
                "error_without_err",
            ),
            (FrameError::Shape(FrameShape::ChunkTooBig), "chunk_too_big"),
            (
                FrameError::Shape(FrameShape::FileTooBigDevice),
                "file_too_big_device",
            ),
            (FrameError::Shape(FrameShape::EmptyChunk), "empty_chunk"),
            (
                FrameError::Shape(FrameShape::FileTooBigLocal),
                "file_too_big_local",
            ),
        ];
        let mut seen = std::collections::BTreeSet::new();
        for (t, expected) in cases {
            assert_eq!(cause(t.clone())["kind"], "frame");
            assert_eq!(code(t), expected);
            assert!(seen.insert(expected), "{expected} repeated");
        }
        assert_eq!(seen.len(), 18);
        // serde's text and the unknown event travel with the cause; serde's is the log's, not shown.
        assert_eq!(
            cause(FrameError::NotJson("expected value".into()))["reason"]["detail"],
            "expected value"
        );
        assert_eq!(
            cause(FrameError::UnknownEvent("zzz".into()))["reason"]["ev"],
            "zzz"
        );
        assert_eq!(
            cause(FrameError::LineTooLong)["reason"]["max"],
            protocol::MAX_LINE as u64
        );
    }

    #[test]
    fn a_game_that_is_not_found_carries_its_appid() {
        assert_eq!(
            json_of(&CoreError::GameNotFound(7))["cause"],
            json!({"kind": "game_not_found", "appid": 7})
        );
    }

    #[test]
    fn an_unreadable_controller_log_says_why() {
        let e = CoreError::ControllerLog(ControllerLogReason::Unavailable);
        assert_eq!(json_of(&e)["kind"], "controller_log");
        assert_eq!(
            json_of(&e)["cause"],
            json!({"kind": "controller_log", "reason": "unavailable"})
        );
        assert_eq!(
            json_of(&CoreError::ControllerLog(ControllerLogReason::NotSupported))["cause"]["reason"],
            "not_supported"
        );
    }

    #[test]
    fn errors_without_a_cause_do_not_carry_the_field() {
        // The fixed ones, which the screen explains by their kind.
        for e in [
            CoreError::PendingChanges,
            CoreError::NoController,
            CoreError::UnderTest,
        ] {
            assert!(json_of(&e).get("cause").is_none(), "{e}");
        }
        assert_eq!(json_of(&CoreError::UnderTest)["kind"], "under_test");
    }

    /// Phase 5 R6.9: every profile error carries its cause as data, so the screen never shows the core's text.
    #[test]
    fn profile_errors_carry_their_cause_as_data() {
        for (e, expected) in [
            (
                ProfileError::UnsupportedFormat("pdf".into()),
                json!({"kind": "unsupported_format", "extension": "pdf"}),
            ),
            (
                ProfileError::InvalidName("a b.csv".into()),
                json!({"kind": "invalid_profile_name", "name": "a b.csv"}),
            ),
            (
                ProfileError::InvalidInput("mp_x".into()),
                json!({"kind": "invalid_input", "input": "mp_x"}),
            ),
            (
                ProfileError::InvalidOutput("zz".into()),
                json!({"kind": "invalid_output", "output": "zz"}),
            ),
            (
                ProfileError::InvalidAction(profiles::ActionReason::NameTaken {
                    name: "Jump".into(),
                }),
                json!({"kind": "action", "reason": {"code": "name_taken", "name": "Jump"}}),
            ),
            (
                ProfileError::InvalidNote(profiles::NoteReason::TooLong { fits: 12 }),
                json!({"kind": "note", "reason": {"code": "too_long", "fits": 12}}),
            ),
            (
                ProfileError::InvalidFunction(profiles::FunctionReason::NoOutput),
                json!({"kind": "function", "reason": {"code": "no_output"}}),
            ),
            (
                ProfileError::UnknownPreference("zz".into()),
                json!({"kind": "unknown_setting", "name": "zz"}),
            ),
            (
                ProfileError::InvalidSetting(profiles::SettingReason::ResetAllNeedsTrue),
                json!({"kind": "setting", "reason": {"code": "reset_all_needs_true"}}),
            ),
            (
                ProfileError::SettingOutOfRange {
                    key: "ps1.puff.soft".into(),
                    value: "120".into(),
                    min: "0".into(),
                    max: "100".into(),
                },
                json!({"kind": "setting_out_of_range", "key": "ps1.puff.soft", "value": "120", "min": "0", "max": "100"}),
            ),
            (
                ProfileError::Order(profiles::OrderReason::SoftBelowMinimum {
                    chain: profiles::PrefsChain::Sip,
                    value: 1,
                    minimum: 2,
                }),
                json!({"kind": "order", "reason": {"code": "soft_below_minimum", "chain": "sip", "value": 1, "minimum": 2}}),
            ),
            (
                ProfileError::Format(Vec::new()),
                json!({"kind": "format", "problems": []}),
            ),
            (
                ProfileError::ProfileData(profiles::ProfileDataReason::NameTooLong { max: 100 }),
                json!({"kind": "profile_data", "reason": {"code": "name_too_long", "max": 100}}),
            ),
            (
                ProfileError::ProfileData(profiles::ProfileDataReason::CoverTooLarge {
                    max: 8 * 1024 * 1024,
                }),
                json!({"kind": "profile_data", "reason": {"code": "cover_too_large", "max": 8_388_608}}),
            ),
            (
                ProfileError::ProfileData(profiles::ProfileDataReason::PlatformRemoved),
                json!({"kind": "profile_data", "reason": {"code": "platform_removed"}}),
            ),
            (
                ProfileError::Grid(profiles::GridReason::NoSuchRow { row: 99 }),
                json!({"kind": "grid", "reason": {"code": "no_such_row", "row": 99}}),
            ),
            (
                ProfileError::Grid(profiles::GridReason::ProtectedCell { row: 4, col: 2 }),
                json!({"kind": "grid", "reason": {"code": "protected_cell", "row": 4, "col": 2}}),
            ),
            (
                ProfileError::ModeOrder {
                    mode: 2,
                    reason: profiles::OrderReason::Chain {
                        problem: profiles::PrefProblem::NotBelow {
                            lower: profiles::PrefValue {
                                name: profiles::PrefName::PuffThresholdSoft,
                                value: 45,
                                origin: profiles::PrefOrigin::Game,
                            },
                            upper: profiles::PrefValue {
                                name: profiles::PrefName::SipPuffThreshold,
                                value: 40,
                                origin: profiles::PrefOrigin::Factory,
                            },
                            gap: 2,
                        },
                    },
                },
                json!({"kind": "mode_order", "mode": 2, "reason": {"code": "chain", "problem": {
                    "code": "not_below",
                    "lower": {"name": "puff_threshold_soft", "value": 45, "origin": "game"},
                    "upper": {"name": "sip_puff_threshold", "value": 40, "origin": "factory"},
                    "gap": 2
                }}}),
            ),
        ] {
            let e = CoreError::Profile(e);
            assert_eq!(json_of(&e)["cause"], expected, "{e}");
            // The text is still the log's.
            assert!(json_of(&e)["text"].is_string(), "{e}");
        }
    }
}
