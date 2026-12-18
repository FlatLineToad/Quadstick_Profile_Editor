//! What the core tells the interface: the controller's state, the games, the result of
//! saving and the notifications.
//!
//! The types that reach the interface derive `ts_rs::TS`: when the tests pass, their `.ts` is written
//! to `app/ui/src/api/generated/` (see `app/.cargo/config.toml`). In JSON, enums with data
//! carry the variant name in `kind`: `{"kind":"Connected","fw":"…",…}`.

use std::path::PathBuf;

use profiles::{GamePlatform, GroupView, Slots};
use protocol::Fitted;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::ErrorCause;
use crate::firmware::{FirmwareStatus, UpdateStep};
use crate::folder::FolderOrigin;
use crate::log::LogEntry;

/// The state of the controller, as shown by the "Controller" screen.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum ControllerState {
    /// No controller is plugged in (or none has been found yet).
    Searching,
    /// A controller that speaks protocol v1 is present: it can be configured.
    Connected {
        /// The version of its firmware (`hello.fw`).
        fw: String,
        /// The board (`hello.board`).
        board: String,
        /// The chip's unique id: the USB serial number of its port, which the firmware takes from the RP2350's factory id
        /// (16 hexadecimal digits). It tells one unit of a board from another. `None` if the system does not say it.
        chip_id: Option<String>,
        /// When its firmware was built, `YYYY-MM-DD HH:MM` (`hello.built`); `None` if it does not say.
        built: Option<String>,
        /// The flash partition its firmware booted from, `"A"` or `"B"` (`hello.part`); `None` without a partition
        /// table (a firmware older than 0.2.0). With the loader A, always `"B"`.
        part: Option<String>,
        /// The version of the loader A that launched its firmware B (`hello.loader`), the rescue firmware: `None` without
        /// A (the layout of the 0.2.x images, or a B the bootrom booted itself because A is not valid).
        loader: Option<String>,
        /// Its firmware is on trial and has not bought itself yet (`hello.trial`): only a 0.2.x image, for a moment
        /// after it was installed.
        trial: bool,
        /// What the app can do with its firmware: the image it carries for this board and whether it is newer.
        firmware: FirmwareStatus,
        /// Which sensors it has mounted.
        fitted: Fitted,
        /// The profile it runs: with slots, that of the active slot; without them (earlier firmware), the profile
        /// saved in its flash, if it has one.
        profile: Option<String>,
        /// What that profile is called for display: the game's name if it belongs to one in the index (with its
        /// apostrophes, which the file does not have: `Baldurs_Gate_3.csv` is "Baldur's Gate 3") and, if not, that of the
        /// file without `.csv` or `_`. `None` if there is no profile.
        profile_name: Option<String>,
        /// The controller runs the built-in **factory profile** (the `factory` of the last `status`,
        /// `PROTOCOL.md` §6) instead of a profile: the flash holds none, or the saved one cannot be
        /// used. It is a datum of the controller, not of an app profile: it applies with or without an open profile, and it is sent with
        /// the `controller` event every time it changes.
        at_factory: bool,
        /// The active slot (1 to 5), the one the controller runs: it comes from `status.slot` and the `slot` event (the gesture
        /// of the side tube or the `slot` command). `None` if no slot has a profile or if the controller has no
        /// slots.
        active_slot: Option<u8>,
        /// The slots **the controller holds** (its `slots.csv`, with the controller's filter: a slot whose file
        /// is not there comes out empty). These are not the app's unsaved changes: [`crate::Core::slots`] gives those.
        /// `None` = the controller has no slots (earlier firmware, a single profile): the interface does not show them.
        slots: Option<Box<Slots>>,
        /// The controller's LED brightness, for the slider of the "Controller" screen ([`crate::Core::set_led_brightness`]).
        led_brightness: LedBrightness,
    },
    /// The controller is in the **rescue mode of the loader A** (its own `hello`, on its own USB identity): A did not
    /// launch the firmware B, and says why. There is nothing to configure: its firmware B can be written again
    /// (`firmware`; the update goes through A's own `bootsel`), and its event log read
    /// ([`crate::Core::save_controller_log`]).
    Rescue {
        /// The board (`hello.board`).
        board: String,
        /// The chip's unique id, as in [`ControllerState::Connected`]: the rescue mode gives the same USB serial number.
        chip_id: Option<String>,
        /// The version of the loader A (`hello.loader`).
        loader: String,
        /// The version of the firmware B that A found in its partition, `None` if there is no valid one.
        fw: Option<String>,
        /// Why A stayed in rescue.
        reason: RescueReason,
        /// What the app can do with its firmware: the image it carries for this board. `newer` is measured against
        /// `fw` (no valid B counts as older), but writing B again is offered whenever there is an image.
        firmware: FirmwareStatus,
    },
    /// The controller has the old bench firmware: it must be updated. Nothing is written to it.
    BenchFirmware,
    /// The controller speaks another protocol version (`proto`; 0 if it does not speak the protocol at
    /// all). Nothing is written to it.
    Incompatible { proto: u32 },
    /// None of ours is plugged in, but an original QuadStick is (`vid` and `pid`, its USB vendor and product ids:
    /// `16D0`, or `1FC9` on older devices). The app does not configure it: nothing is written to it, and ours is
    /// still looked for. `original_quadstick` in JSON (`snake_case` alone would split it into `quad_stick`).
    #[serde(rename = "original_quadstick")]
    OriginalQuadStick { vid: u16, pid: u16 },
    /// None of ours has a serial port, but a BOOTSEL drive is there: a controller waits for its firmware (after an
    /// update whose image does not boot, three crashes in a row, or held while plugging it in). The drive does not say
    /// which board it is: `board` is the last one this app saw connected, if any, for the screen to propose.
    Bootloader { board: Option<String> },
    /// The firmware is being updated: the step it is at. The controller is not looked for meanwhile.
    Updating { step: UpdateStep },
    /// Something failed when opening the connection; it retries on its own. Why, as data for the screen
    /// (translations plan, D-10): [`ErrorCause::SearchFailedRetrying`], [`ErrorCause::PortBusy`] or the cause of the link
    /// error ([`crate::link_cause`]). The log keeps its own line.
    Error { cause: ErrorCause },
}

/// Why the loader A stayed in its rescue mode (`reason` of its `hello`, `firmware/core/rescue.c`), as data for the
/// screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RescueReason {
    /// There is no valid firmware B: none in its partition, one whose hash does not match or that carries none (from
    /// the loader A 0.1.3, which checks it: a copy that was cut, or a bit flipped), or one the bootrom refused.
    BInvalid,
    /// The firmware B failed to boot three times in a row (it hung, or a processor fault). Unplugging the controller
    /// gives it three new tries.
    BFailed,
    /// The firmware B was asked to go into rescue (the `rescue` command, from the bench).
    Requested,
    /// Another reason, or one this app does not know (`unknown`, or a newer loader's).
    Unknown,
}

impl RescueReason {
    /// The reason of a rescue `hello` (`b_invalid`, `b_failed`, `requested`); any other text is [`Self::Unknown`].
    pub fn from_hello(reason: &str) -> Self {
        match reason {
            "b_invalid" => Self::BInvalid,
            "b_failed" => Self::BFailed,
            "requested" => Self::Requested,
            _ => Self::Unknown,
        }
    }
}

/// The profiles the app can send back to the controller after a firmware update ([`crate::Core::restore_offer`]): its
/// store came back empty and the copy its last update made first is there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct RestoreOffer {
    /// The folder of the copy, by its name, inside the backups folder (`before-firmware-update.<date>`): what
    /// [`crate::Core::restore_profiles`] takes.
    pub backup_dir: String,
    /// The files it holds that would go back to the controller, in order of name.
    pub files: Vec<String>,
}

/// What the app can say of the controller's profiles after its last firmware update that copied them to the PC first
/// ([`crate::Core::profiles_after_update`]): kept (it holds that copy's files), offered back (its store came back empty
/// and it has the loader A), copied (the app has the copy, and the controller's store cannot be read now, or it is empty
/// and the controller has no loader A yet, or no controller is connected after this run's update) or unknown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum ProfilesAfterUpdate {
    /// The controller holds exactly the files of that copy: they are kept.
    Kept,
    /// It runs its firmware B launched by the loader A and its store came back empty: the copy is offered, asking first
    /// ([`crate::Core::restore_profiles`]).
    Offer { offer: RestoreOffer },
    /// The app has the copy, and it is not offered yet: the controller's store cannot be read now (the rescue mode,
    /// BOOTSEL, an update running); or it is empty and the controller has no loader A (a move to the layout of the
    /// loader A that is not finished: "Update the firmware" finishes it first); or no controller is connected, and the
    /// last update of this run of the app made the copy. It is offered once its firmware B starts from A, if its store
    /// is empty.
    Copied,
    /// Nothing can be said: no update of this controller made a copy, or it holds other files (saved since), or no
    /// controller is connected and no update of this run of the app made a copy that is still there.
    Unknown,
}

/// The controller's **general** LED brightness (`brightness` of its `prefs.csv`, in %), the one every game without a
/// `brightness` row of its own uses. The "Controller" screen changes it with [`crate::Core::set_led_brightness`], with
/// or without an open profile.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct LedBrightness {
    /// 0 to 100: the one being shown on the controller without saving, if there is one, and otherwise the one of its
    /// saved `prefs.csv` (the factory 75 if it says nothing, has none or the app cannot use it).
    pub value: u8,
    /// The active profile's own brightness (the last valid `brightness` row of its `Preferences` sheet), which wins over
    /// the general one for that game. `None` if it has none or no profile is active.
    pub own: Option<u8>,
    /// Why it cannot be changed now, or `None` if it can.
    pub blocked: Option<BrightnessBlock>,
}

/// Why the controller's LED brightness cannot be changed now ([`LedBrightness::blocked`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum BrightnessBlock {
    /// A profile is being tested on the controller without saving, or a slot activated from the app is not saved: the
    /// `commit` that saves the brightness saves **everything** provisional (`PROTOCOL.md` §2 and §3 `slot`), so it would
    /// save them too.
    UnderTest,
}

/// An installed Steam game, for the "Games" screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct GameView {
    pub appid: u32,
    /// For display: the name its profile was given in the profiles folder's index if it has a profile, otherwise the
    /// game's name on Steam.
    pub name: String,
    /// It already has a profile in the profiles folder.
    pub has_profile: bool,
    /// The file of its profile (if it has one), to put it in a controller slot.
    pub file: Option<String>,
    /// The platform of its profile; `None` without a profile.
    pub platform: Option<GamePlatform>,
    /// The index records an own cover for its profile ([`crate::Core::profile_cover`] gives it, or Steam's if the
    /// copy turns out to be missing or broken when read).
    pub own_cover: bool,
}

/// A profile without a game in the profiles folder, to open it again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct StandaloneProfileView {
    /// The file, for [`crate::Core::open_standalone_profile`].
    pub file: String,
    /// For display: the name it was given in the profiles folder's index if it has an entry there, otherwise the file
    /// name without `.csv` and with spaces instead of `_`.
    pub name: String,
    /// Its platform; `None` if it was never given one (a profile copied by hand, or one from before the index kept
    /// profiles without a game).
    pub platform: Option<GamePlatform>,
    /// The index records an own cover for it ([`crate::Core::profile_cover`] gives it, or none if the copy turns out
    /// to be missing or broken when read).
    pub own_cover: bool,
}

/// What a profile is created with, from the "Profile details" dialog: on creating a profile without a game
/// ([`crate::Core::new_standalone_profile`]) or importing a file with no profile open ([`crate::Core::import_profile`]).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[ts(export)]
pub struct NewProfileDetails {
    /// The name it shows; its file is named after it. Trimmed, from 1 to 100 characters.
    pub name: String,
    /// Its platform: a new profile always has one.
    pub platform: GamePlatform,
    /// The image chosen as its own cover (a JPEG or a PNG), or `None` for none.
    pub cover: Option<PathBuf>,
}

/// What happens to a profile's own cover when its details are edited ([`ProfileDetails::cover`]). In JSON,
/// `{"kind": "keep"}`, `{"kind": "set", "path": "…"}` or `{"kind": "remove"}`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum CoverChange {
    /// It stays as it is: the one it has, or none.
    Keep,
    /// The image at `path` (a JPEG or a PNG) becomes its own cover, replacing the one it had.
    Set { path: PathBuf },
    /// It no longer has an own cover: its game's on Steam is shown again, if it belongs to one.
    Remove,
}

/// A profile's details as the "Profile details" dialog saves them ([`crate::Core::set_profile_details`]).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[ts(export)]
pub struct ProfileDetails {
    /// The name it shows. Trimmed, from 1 to 100 characters; its file keeps its name.
    pub name: String,
    /// Its platform. `None` only for a profile that has none yet: once chosen, it cannot go back to none.
    pub platform: Option<GamePlatform>,
    /// What happens to its own cover.
    pub cover: CoverChange,
}

/// An invalid row of the profile's advanced settings ([`AdvancedView::problems`]): the parameter key
/// (the table's, `ps1.puff.soft`) and the reasons as data, **separately**, so the interface knows which parameter
/// each refers to and composes the sentence in the active language.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct AdvancedProblem {
    /// The parameter key, the one in the table of `GroupView.params`.
    pub key: String,
    /// Why the row is invalid, as data (the interface composes the sentence), without the key in front.
    pub reasons: Vec<profiles::AdvancedReason>,
}

/// The **open profile's** advanced settings (sensors, joystick and auto-zero), for the "Advanced" screen:
/// each parameter with its own value, the effective one, where it comes from and, for thresholds, its kPa equivalent.
/// They are rows of the profile's `Preferences` sheet: with no open profile there is nothing to see (`open_profile`
/// false and `groups` empty).
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct AdvancedView {
    /// There is an open profile. If not, the rest is empty and the screen has to ask for one to be opened.
    pub open_profile: bool,
    /// The six groups, in the screen's order: the four sensors, the joystick and auto-zero. Empty
    /// with no open profile.
    pub groups: Vec<GroupView>,
    /// The profile carries some own value (some row of these settings in its `Preferences` sheet).
    pub has_own_values: bool,
    /// The profile's advanced settings are the saved ones (there are no unsaved changes in them).
    pub saved: bool,
    /// Thresholds that are not in the right order with the values in place, as data (the screen writes each one): the
    /// sensitivity chains the firmware cannot satisfy first, then the advanced thresholds; they only appear if the
    /// `prefs.csv` preferences leave the own ones wrong. Empty if everything is in order.
    pub warnings: Vec<profiles::OrderReason>,
    /// Rows of the profile's advanced settings that are **invalid** (a value that is not a number, that is outside its
    /// range, that is not an integer where it must be…), each with its key and its reason apart, in the order of the
    /// sheet. That row is not an own value —the parameter takes the general or the factory one— but it **stays in the
    /// profile and goes to the controller**, which will return that preference to its default and warn: the screen has to
    /// say so. "Reset" on that setting removes it. Empty if all are valid.
    pub problems: Vec<AdvancedProblem>,
    /// The "Sensor 1 triggers" preset ([`crate::Core::ps1_trigger_preset`]) **would overwrite** values
    /// already edited: one of sensor 1's eight thresholds (release, soft, hard and max, in puff and sip) has
    /// an own value different from what the preset would set. If so, the interface asks before applying it;
    /// if not (nothing own, values already equal or just an invalid row), it is applied without asking. False with no
    /// open profile.
    pub trigger_preset_overwrites_values: bool,
    /// The controller holds something the PC copy does not have yet (a save in which the PC failed): see
    /// [`SaveOutcome::SavedWithoutPcCopy`]. It is a global datum, the same as in `ProfileView`.
    pub pc_copy_stale: bool,
}

/// What happened on pressing "Save".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum SaveOutcome {
    /// Saved on the controller and on the PC.
    Done,
    /// Something would be replaced and it must be confirmed first: nothing has been saved. `replaces` is the file
    /// that would be replaced (another game's profile, the profile being saved itself, `prefs.csv` or `slots.csv`) and
    /// `reason` says what it is, as data ([`ConfirmReason`]): the screen writes the question.
    NeedsConfirmation {
        replaces: String,
        reason: ConfirmReason,
    },
    /// There is no configurable controller: nothing has been saved, neither on the controller nor on the PC.
    NoController,
    /// Saved **on the PC only**, without the controller ([`crate::Core::save_on_pc`]): the profile, with its advanced
    /// settings, is in the profiles folder. The controller's default values changed here are not saved: they live
    /// on the controller and stay unsaved (the view says so in `controller_dirty`).
    SavedOnPc,
    /// The controller has slots, the profile is in none and **all 5 are taken** by other profiles: one must
    /// be chosen to replace. Nothing has been saved. `occupied` are the 5, in order: number and file.
    ///
    /// The interface asks and, with the chosen one, calls [`crate::Core::assign_slot`] (`confirm` = `true`: the
    /// profile in that slot leaves the controller in the same `commit`; it stays on the PC) and calls
    /// [`crate::Core::save`] again.
    NeedsSlot { occupied: Vec<(u8, String)> },
    /// **The controller did save**, but the copy in the PC's profiles folder could not be written
    /// (disk disconnected, no permission, file open in another program…). What the controller holds is
    /// the good one: the working copy is left clean and the profile view tells the truth; the PC copy is left
    /// stale ([`crate::Core::pc_copy_stale`], `pc_copy_stale` in the views) and is
    /// retried on saving, on reconnecting the controller and on closing the app.
    SavedWithoutPcCopy {
        /// Why writing to the PC failed, as data (translations plan D-10, R6.7): the operating system's text goes in
        /// `detail`, without the PC's paths. `None` for an error the screen cannot explain (it then says nothing more).
        #[ts(optional)]
        #[serde(skip_serializing_if = "Option::is_none")]
        cause: Option<ErrorCause>,
    },
}

/// What a save would replace, as data for the question ([`SaveOutcome::NeedsConfirmation`], translations plan D-10,
/// R6.6). In JSON, `{"code": "other_profile", "name": "Baldur's Gate 3"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum ConfirmReason {
    /// The controller holds another game's profile and in v1 only one fits. `name` is what that profile is called for
    /// display: the game's name from the index, with its apostrophes (the file `Baldurs_Gate_3.csv` is
    /// "Baldur's Gate 3"), or that of the file without `.csv` or `_`.
    OtherProfile { name: String },
    /// The controller holds another version of the profile being saved, one this PC does not have; before replacing it,
    /// it is kept in the backups folder.
    VersionOnController,
    /// The profile's file in the profiles folder changed outside the app (in Excel, for example) since it was read.
    ChangedOnPc,
    /// The controller's default sensitivity values that would be overwritten (`prefs.csv`), one by one.
    ControllerPrefs { conflicts: Vec<PrefConflict> },
    /// The controller's `prefs.csv` cannot be used as it is: it is replaced entirely.
    UnusableControllerPrefs,
    /// Another PC saved other slots on the controller since the changes began (`slots.csv`).
    SlotsFromAnotherPc,
}

/// A controller default value that saving would overwrite: the preference (its QuadStick name, `sip_puff_threshold`,
/// so the screen writes its label), what the controller has and what the app would save.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct PrefConflict {
    pub name: String,
    #[ts(type = "number")]
    pub controller: i64,
    #[ts(type = "number")]
    pub app: i64,
}

impl PrefConflict {
    /// The conflicts of the editing, as data.
    pub(crate) fn from(conflicts: &[profiles::PrefsConflict]) -> Vec<Self> {
        conflicts
            .iter()
            .map(|c| Self {
                name: c.name.clone(),
                controller: c.controller_value,
                app: c.app_value,
            })
            .collect()
    }
}

/// What happened on assigning a profile to a slot ([`crate::Core::assign_slot`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum AssignOutcome {
    /// Assigned in the app (unsaved: it is saved with the profile's "Save" or with
    /// [`crate::Core::save_slots`]).
    Done,
    /// The slot is occupied by another profile (`occupied_by`, its file): replacing it must be confirmed. Nothing has been
    /// changed.
    NeedsConfirmation { occupied_by: String },
}

/// The **app's** slots (the controller's plus the unsaved changes), for the "Controller" and "Games" screens.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct SlotsView {
    /// The slots with the changes made in the app.
    pub slots: Slots,
    /// There are unsaved slot changes (assignments or the gesture).
    pub unsaved: bool,
}

/// What is known, on reconnecting the controller, about a "Save" that was cut off midway.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AfterReconnect {
    /// There was no interrupted save. The core does not notify it: it is the starting value for the
    /// interface.
    Nothing,
    /// The controller did manage to save it: the flash holds what was sent. It has also been written to the PC.
    DidSave,
    /// The controller did not save it: it keeps what it had before, and the changes remain unsaved in the app.
    DidNotSave,
}

/// What [`crate::Core::poll`] tells the interface layer has happened.
#[derive(Debug, Clone, PartialEq)]
pub enum Notification {
    /// The controller's state changed.
    Controller(ControllerState),
    /// A new entry in the visible log.
    Log(LogEntry),
    /// On reconnecting, it became known how an interrupted save ended.
    AfterReconnect(AfterReconnect),
}

/// The folders the core works with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Paths {
    /// The profiles folder: one CSV per game and its index. By default it is
    /// `Documents\configurator\Profiles\`; see [`FolderOrigin`] for the others.
    pub profiles: PathBuf,
    /// Where `profiles` comes from: decides whether the screen can change it.
    pub profiles_origin: FolderOrigin,
    /// The profiles' backups (in the app's data folder).
    pub backups: PathBuf,
    /// The Steam installation, or `None` if there is none: then there is no game list, but a profile without a game can
    /// be created or one imported.
    pub steam: Option<PathBuf>,
    /// The `settings.json` where the chosen folder is remembered, or `None` if it is not saved (the
    /// tests): then the folder change lasts only while the app is open.
    pub settings: Option<PathBuf>,
    /// What was learned when deciding the folders and has to be reported in the log at startup (an
    /// `settings.json` that could not be read, a `--profiles` without a path…). Each one, in English.
    pub notices: Vec<String>,
    /// What the profiles-folder section has to tell the user about their saved choice
    /// (that it could not be read, that it is invalid, that it is not used now). See
    /// [`crate::SavedChoice::notice`]. It goes away on choosing another folder.
    pub folder_notice: Option<crate::FolderNotice>,
}

impl Paths {
    /// The usual folders: the profiles one is the default, and no settings are saved.
    pub fn new(profiles: PathBuf, backups: PathBuf, steam: Option<PathBuf>) -> Self {
        Self {
            profiles,
            profiles_origin: FolderOrigin::Default,
            backups,
            steam,
            settings: None,
            notices: Vec::new(),
            folder_notice: None,
        }
    }
}
