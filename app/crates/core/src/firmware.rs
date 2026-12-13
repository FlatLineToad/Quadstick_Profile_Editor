//! The controller's firmware: the images the app carries, what the connected controller can take, and the update
//! without buttons (`firmware/partitions/LEEME.md`; `PROTOCOL.md` §3, `bootsel`).
//!
//! # The layout of the flash
//!
//! From 0.3.0 the flash holds the partition table, the **loader A** (it boots first on every reset, keeps the event log
//! and stays in its rescue mode when the firmware B cannot run), the log, the **firmware B** (the one in use) and its
//! data (the profiles). Each board has three images: `quad_pt_<board>.uf2` (the table, family `absolute`),
//! `quad_a_<board>.uf2` (A) and `quad_b_<board>.uf2` (B); the bootrom puts each UF2 in the partition whose family it has,
//! and refuses another board's. The app carries the three for each board ([`FirmwareImages`]) and installs only these:
//! a controller of the layout of the 0.2.x images (an A/B pair with try before you buy) is **moved** to the new one,
//! never updated to another 0.2.x.
//!
//! # What an update copies
//!
//! - A controller whose firmware B was launched by A (`hello.loader`), or A in rescue: only B.
//! - A controller without A (the 0.2.x layout, a v1 older than 0.2.0 without a table, the bench firmware) or found in
//!   BOOTSEL: the table, A and B, in that order. After the table the old 0.2.x image boots from the new A, and after A,
//!   A's rescue: each time the controller is sent back to BOOTSEL.
//! - A firmware B of 0.3.0 on without A (`hello.loader` absent: the bootrom booted B itself, A not valid, say after an
//!   update of A cut halfway): A and B. Its family only goes into the new table, so the table is not written again.
//! - The loader A alone, only when asked ([`Core::start_loader_update`]): the app's is newer and B is healthy.
//!
//! # The flow
//!
//! [`Core::start_firmware_update`] (with the core's lock) decides what to copy and takes the [`crate::Connector`] and,
//! if a controller is connected (its firmware or A's rescue), its session. From then on the connection is
//! [`ControllerState::Updating`] and polling does not look for the controller. [`FirmwareUpdate::run`] (**without the
//! lock**: it lasts up to a minute, and up to the user's time when they have to hold BOOTSEL) does the steps of
//! [`UpdateStep`]:
//!
//! 1. copies the controller's files to the backups folder (A's rescue holds none);
//! 2. sends it into BOOTSEL: `bootsel`, and if no drive appears, the 1200-baud touch; or waits for the user to hold
//!    BOOTSEL while plugging it in, when its firmware does not know `bootsel`;
//! 3. copies each file and, between two of them, gets the controller back to BOOTSEL;
//! 4. waits for the controller to come back: its firmware B answering for a few seconds ([`UpdateTimings::settle`]),
//!    A's rescue (the new B does not start, [`UpdateOutcome::Rescue`]) or the drive (no image boots).
//!
//! [`Core::finish_firmware_update`] (with the lock) gives the connector back and the next poll connects the controller
//! as usual. The result is an [`UpdateOutcome`]. If the controller comes back from any update with its store empty, the
//! app offers the copy its last update made ([`Core::restore_offer`], `restore.rs`).
//!
//! ⚠️ Only part of this has run on a board (the migration of the rev05b by hand, 2026-11-28): the rest is simulated.

use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use link::{LinkError, Session};
use protocol::uf2::{self, FAMILY_ABSOLUTE, FwVersion};
use protocol::{ControllerHello, Hello, RescueHello};
use serde::Serialize;
use ts_rs::TS;

use crate::connector::Bootrom;
use crate::controller::{Connection, Lent, read_checked};
use crate::log::Level;
use crate::{ControllerState, Core, CoreError, RescueReason, SearchOutcome};

/// The names the files are copied with to the drive (the bootrom does not look at them).
const TABLE_FILE: &str = "quad_pt.uf2";
const LOADER_FILE: &str = "quad_a.uf2";
const IMAGE_FILE: &str = "quad_b.uf2";
/// The first firmware B of the layout of the loader A: the app offers none older.
const FIRST_B: FwVersion = FwVersion {
    major: 0,
    minor: 3,
    patch: 0,
    suffix: None,
};
/// How long [`Core::start_firmware_update`]'s caller may retry while a controller search has the connector.
pub const SEARCH_WAIT: Duration = Duration::from_secs(10);

// ------------------------------------------------------------------------------------- images

/// The three files the app carries for one board, before they are checked ([`FirmwareImages::check`]): the partition
/// table (`quad_pt_<board>.uf2`), the loader A (`quad_a_<board>.uf2`) and the firmware B (`quad_b_<board>.uf2`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardFiles {
    pub board: String,
    pub table: Vec<u8>,
    pub loader: Vec<u8>,
    pub image: Vec<u8>,
}

/// The images the app carries for one board, checked: the partition table, the loader A and the firmware B, with the
/// versions of A and B.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardImages {
    pub board: String,
    pub table: Vec<u8>,
    pub loader: Vec<u8>,
    pub image: Vec<u8>,
    pub loader_version: FwVersion,
    pub version: FwVersion,
}

/// The firmware images the app carries (embedded in the `.exe`, `app/firmware/`), three per board.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FirmwareImages {
    boards: Vec<BoardImages>,
}

impl FirmwareImages {
    /// Checks each board's three files: the table has to be one of the layout of the loader A for that board (the
    /// `absolute` family, naming the board's A and B families); A and B, images of that board's families with a version
    /// and not bench test images, and B from 0.3.0. A board whose files do not pass is left out, and the second list
    /// says why, in English, for the log.
    pub fn check(files: Vec<BoardFiles>) -> (Self, Vec<String>) {
        let mut boards = Vec::new();
        let mut notices = Vec::new();
        for f in files {
            match check_board(&f) {
                Ok(b) => boards.push(b),
                Err(why) => notices.push(format!(
                    "the app's firmware for the {} is not offered: {why}",
                    f.board
                )),
            }
        }
        (Self { boards }, notices)
    }

    /// The images for that board (`hello.board`), if the app carries them.
    pub fn for_board(&self, board: &str) -> Option<&BoardImages> {
        self.boards.iter().find(|b| b.board == board)
    }

    fn view(&self) -> Vec<BoardImageView> {
        self.boards
            .iter()
            .map(|b| BoardImageView {
                board: b.board.clone(),
                image: b.version.to_string(),
                loader: b.loader_version.to_string(),
            })
            .collect()
    }
}

/// Why one board's carried files cannot be offered, or its images.
fn check_board(f: &BoardFiles) -> Result<BoardImages, String> {
    let board = f.board.as_str();
    let (Some(a), Some(b)) = (uf2::board_loader_family(board), uf2::board_family(board)) else {
        return Err("the firmware does not build for that board".to_owned());
    };
    let table_ok = uf2::parse(&f.table).is_ok_and(|u| u.family == FAMILY_ABSOLUTE)
        && uf2::names_family(&f.table, a)
        && uf2::names_family(&f.table, b);
    if !table_ok {
        return Err(
            "its partition table is not one of the layout of the loader A for that board"
                .to_owned(),
        );
    }
    let loader_version = match classify(board, &f.loader) {
        Ok(Kind::Loader(Some(v))) if v.is_test() => {
            return Err(format!("its loader A is a bench test image ({v})"));
        }
        Ok(Kind::Loader(Some(v))) => v,
        Ok(Kind::Loader(None)) => return Err("its loader A carries no version".to_owned()),
        Ok(_) => return Err("its loader A is not that board's loader A".to_owned()),
        Err(e) => return Err(format!("its loader A cannot be used ({e})")),
    };
    let version = match classify(board, &f.image) {
        Ok(Kind::Firmware(Some(v))) if v.is_test() => {
            return Err(format!("its firmware B is a bench test image ({v})"));
        }
        Ok(Kind::Firmware(Some(v))) if v < FIRST_B => {
            return Err(format!(
                "its firmware B is {v}, older than {FIRST_B}, the first of the layout of the loader A"
            ));
        }
        Ok(Kind::Firmware(Some(v))) => v,
        Ok(Kind::Firmware(None)) => return Err("its firmware B carries no version".to_owned()),
        Ok(_) => return Err("its firmware B is not that board's firmware B".to_owned()),
        Err(e) => return Err(format!("its firmware B cannot be used ({e})")),
    };
    Ok(BoardImages {
        board: f.board.clone(),
        table: f.table.clone(),
        loader: f.loader.clone(),
        image: f.image.clone(),
        loader_version,
        version,
    })
}

/// What a UF2 is for `board`.
enum Kind {
    /// The board's loader A, with its version.
    Loader(Option<FwVersion>),
    /// The board's firmware B, with its version.
    Firmware(Option<FwVersion>),
}

/// What the UF2 `bytes` is for `board`, or why it is none of its images.
fn classify(board: &str, bytes: &[u8]) -> Result<Kind, FirmwareReason> {
    let file = uf2::parse(bytes).map_err(|e| FirmwareReason::NotAnImage {
        detail: e.to_string(),
    })?;
    // `legacy_family_board` only recognises a 0.2.x image, to refuse it with its own reason: copied, the new table
    // would refuse it, and the app would see an untouched controller where an update was expected.
    if uf2::legacy_family_board(file.family).is_some() {
        return Err(FirmwareReason::OldLayoutImage);
    }
    if Some(file.family) == uf2::board_loader_family(board) {
        return Ok(Kind::Loader(file.version));
    }
    if Some(file.family) == uf2::board_family(board) {
        return Ok(Kind::Firmware(file.version));
    }
    Err(FirmwareReason::WrongBoard {
        board: board.to_owned(),
        image_board: uf2::family_board(file.family).map(str::to_owned),
    })
}

/// The bytes are a firmware B for `board` that "Install from a file" can copy: its version, or why not. A bench test
/// image is allowed from a file.
fn check_file(board: &str, bytes: &[u8]) -> Result<FwVersion, FirmwareReason> {
    match classify(board, bytes)? {
        Kind::Firmware(Some(v)) => Ok(v),
        Kind::Firmware(None) => Err(FirmwareReason::NotAnImage {
            detail: "the image carries no version".to_owned(),
        }),
        Kind::Loader(_) => Err(FirmwareReason::LoaderImage),
    }
}

// ------------------------------------------------------------------------------ what the UI sees

/// What the app can do with the firmware of the connected controller (in [`ControllerState::Connected`] and
/// [`ControllerState::Rescue`]).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct FirmwareStatus {
    /// This connection can update the firmware: the real port or the simulated controller (not the test transport).
    /// Without it, nothing of the update is offered, not even "from a file".
    pub can_update: bool,
    /// The controller goes into BOOTSEL by itself (`hello.bootsel`; A's rescue always does). Without it the user has to
    /// hold BOOTSEL while plugging it in, once (a firmware older than 0.2.0).
    pub automatic: bool,
    /// The version of the firmware B the app carries for this board, if it carries one.
    pub image: Option<String>,
    /// That image is newer than what the controller runs, or the controller has no loader A (`migrates`): "Update
    /// firmware" is offered. A firmware version the app cannot read (not `MAJOR.MINOR.PATCH`) counts as older.
    pub newer: bool,
    /// Updating moves the controller to the layout of the loader A, after backing up its profiles. It has no A
    /// (`hello.loader` absent): with the 0.2.x layout or a v1 without a table, the table, A and B are copied; with a B
    /// the bootrom booted itself (0.3.0 on, already in the new table), only A and B.
    pub migrates: bool,
    /// The version of the loader A the app carries for this board, if it carries one.
    pub loader_image: Option<String>,
    /// That loader A is newer than the controller's, and its firmware B is healthy (launched by A): updating A is
    /// offered, apart and only when asked ([`Core::start_loader_update`]). Never with B.
    pub loader_newer: bool,
}

/// The images the app carries for a board: the board, the firmware B's version and the loader A's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct BoardImageView {
    pub board: String,
    /// The firmware B.
    pub image: String,
    /// The loader A.
    pub loader: String,
}

/// The images the app carries, for a controller whose board is not known (the bench firmware, or one found in
/// BOOTSEL): the screen lets the user choose the board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct FirmwareImagesView {
    /// This connection can update the firmware (see [`FirmwareStatus::can_update`]).
    pub can_update: bool,
    /// The boards the app carries images for, in order.
    pub boards: Vec<BoardImageView>,
    /// The board of the last controller this app saw connected, if any: the one the screen proposes.
    pub last_board: Option<String>,
}

/// The step an update is at ([`ControllerState::Updating`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum UpdateStep {
    /// Copying the controller's files to the PC's backups folder.
    BackingUp,
    /// The controller is rebooting into BOOTSEL; waiting for its drive. Also between two files of a move to the new
    /// layout.
    Restarting,
    /// Waiting for the user to unplug the controller and plug it back in holding BOOTSEL.
    WaitingForBootsel,
    /// Copying the partition table and waiting for the drive to come back.
    WritingTable,
    /// Copying the loader A, the rescue firmware.
    WritingLoader,
    /// Copying the firmware B.
    WritingImage,
    /// Waiting for the controller to come back with its new firmware.
    Verifying,
}

/// How an update ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum UpdateOutcome {
    /// The controller came back with its firmware B and keeps answering: what it says now (`fw`, the partition it
    /// booted from and the version of the loader A that launched it, `None` without A).
    Stayed {
        fw: String,
        part: Option<String>,
        loader: Option<String>,
    },
    /// The new firmware B does not start: the controller came back in A's rescue mode, and `reason` is why A stayed
    /// there. The app carries one B per board, so there is no previous version to go back to: try again, or install one
    /// from a file.
    Rescue { reason: RescueReason },
    /// No image boots: the controller is (or ended) in BOOTSEL. It can be tried again.
    NoImageBoots,
    /// The update stopped: why. If it stopped before copying anything (`BackupFailed`, `NoDrive`), the controller
    /// still has its firmware.
    Failed { failure: UpdateFailure },
    /// The user cancelled while the app waited for BOOTSEL: nothing was copied.
    Cancelled,
}

/// Why an update stopped ([`UpdateOutcome::Failed`]). `detail` is the system's text, untranslated: not shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum UpdateFailure {
    /// The controller's files could not be copied to the PC: nothing was touched.
    BackupFailed { detail: String },
    /// No BOOTSEL drive appeared: the controller did not reboot into it (or the system did not mount it).
    NoDrive,
    /// The drive did not take the partition table (it stayed after the copy).
    TableNotTaken,
    /// The bootrom did not take the image (the drive stayed): it is for another board, or the flash has no partition
    /// table that admits it.
    ImageRefused,
    /// After a file that is not the last (the partition table, the loader A), which the bootrom took, the controller did
    /// not get back to BOOTSEL to take the next one: it came up with a firmware that does not know `bootsel`, or did not
    /// answer it, or nothing came.
    DriveDidNotReturn,
    /// After updating the loader A, or moving the controller to its layout, the controller runs its firmware B without
    /// A (or, after updating A, with the one it had): the new A does not start. B runs; it can be tried again (the move
    /// is offered again).
    LoaderDidNotStart,
    /// Writing to the drive failed.
    CopyFailed { detail: String },
    /// The controller did not come back after the update, and no drive did either.
    ControllerDidNotReturn,
    /// The update failed inside the app.
    Internal,
}

/// Why an update cannot start, as data for the screen ([`crate::ErrorCause::Firmware`]). The [`std::fmt::Display`]
/// text, in English, is for the log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum FirmwareReason {
    /// This connection cannot update the firmware (the test transport).
    NotAvailable,
    /// There is no controller to update: none connected and no BOOTSEL drive.
    NoController,
    /// An update is already running.
    UpdateInProgress,
    /// A controller search has the connection for a moment: try again.
    SearchInProgress,
    /// The controller's board is not known (the bench firmware, or a drive in BOOTSEL): it has to be chosen.
    BoardUnknown,
    /// The app carries no image for `board`.
    NoImage { board: String },
    /// The controller has to be moved to the layout of the loader A and the app carries no partition table nor A for
    /// `board`.
    NoTable { board: String },
    /// The file is not a firmware image (`detail`, in English: not shown).
    NotAnImage { detail: String },
    /// The image is for another board (`image_board`, or `None` if its family is not one of ours) than `board`.
    WrongBoard {
        board: String,
        image_board: Option<String>,
    },
    /// The file could not be read (`detail`: the system's text, not shown).
    FileUnreadable { detail: String },
    /// The file is a 0.2.x image (the layout before the loader A): the app installs only firmware from 0.3.0, and moves
    /// a controller of the old layout to the new one.
    OldLayoutImage,
    /// The file is the loader A, not a firmware B: A is only updated with the app's own, when it offers it.
    LoaderImage,
    /// The app carries no loader A newer than the controller's.
    LoaderNotNewer,
    /// The loader A is only updated with the controller running its firmware B launched by A: not in rescue, not
    /// without A.
    LoaderNeedsHealthyB,
}

impl std::fmt::Display for FirmwareReason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotAvailable => f.write_str("this connection cannot update the firmware"),
            Self::NoController => {
                f.write_str("there is no controller to update: none is connected and no BOOTSEL drive is there")
            }
            Self::UpdateInProgress => f.write_str("a firmware update is already running"),
            Self::SearchInProgress => {
                f.write_str("the app is looking for the controller right now: try again in a moment")
            }
            Self::BoardUnknown => f.write_str(
                "the controller does not say which board it is: choose the board (it is printed on it)",
            ),
            Self::NoImage { board } => write!(f, "the app carries no firmware for the {board}"),
            Self::NoTable { board } => write!(
                f,
                "the controller has to be moved to the new flash layout and the app carries no partition table nor loader A for the {board}"
            ),
            Self::NotAnImage { detail } => write!(f, "the file is not a firmware image: {detail}"),
            Self::WrongBoard { board, image_board } => match image_board {
                Some(other) => write!(f, "the image is for the {other} and the controller is a {board}"),
                None => write!(f, "the image is not for the {board}"),
            },
            Self::FileUnreadable { detail } => write!(f, "the file could not be read: {detail}"),
            Self::OldLayoutImage => f.write_str(
                "the file is a 0.2.x image, of the flash layout before the loader A: the app installs only firmware from 0.3.0",
            ),
            Self::LoaderImage => f.write_str(
                "the file is the loader A, not a firmware B: the app updates A with its own, when it offers it",
            ),
            Self::LoaderNotNewer => {
                f.write_str("the app carries no loader A newer than the controller's")
            }
            Self::LoaderNeedsHealthyB => f.write_str(
                "the loader A is only updated with the controller running its firmware B launched by A",
            ),
        }
    }
}

// ------------------------------------------------------------------------------------- timings

/// How long each wait of the update lasts. The defaults are for a real controller; the tests shorten them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UpdateTimings {
    /// For the drive after `bootsel` (and again after the 1200-baud touch).
    pub drive: Duration,
    /// For the user to hold BOOTSEL while plugging the controller in (it can be cancelled).
    pub manual: Duration,
    /// For the drive to go after copying a file. If it stays, the bootrom did not take it.
    pub gone: Duration,
    /// For the controller to be back in BOOTSEL after a file that is not the last (the drive again, or a port to send
    /// `bootsel` to: the old image after the table, A's rescue after A).
    pub table_back: Duration,
    /// For the controller to come back with its new firmware (a B that hangs needs three boots for A to stay in
    /// rescue).
    pub verify: Duration,
    /// How long the firmware B has to keep answering to count as having stayed.
    pub settle: Duration,
    /// Between two looks at the drive or the port.
    pub poll: Duration,
}

impl Default for UpdateTimings {
    fn default() -> Self {
        Self {
            drive: Duration::from_secs(15),
            manual: Duration::from_secs(300),
            gone: Duration::from_secs(15),
            table_back: Duration::from_secs(20),
            verify: Duration::from_secs(60),
            settle: Duration::from_secs(6),
            poll: Duration::from_millis(250),
        }
    }
}

// --------------------------------------------------------------------------------------- the job

/// How the controller gets into BOOTSEL.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Entry {
    /// With `bootsel` (and the 1200-baud touch if no drive appears).
    Command,
    /// The user holds BOOTSEL while plugging it in.
    Manual,
    /// It already is: its drive is there.
    AlreadyThere,
}

/// A file an update copies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Part {
    Table,
    Loader,
    Firmware,
}

impl Part {
    fn file(self) -> &'static str {
        match self {
            Self::Table => TABLE_FILE,
            Self::Loader => LOADER_FILE,
            Self::Firmware => IMAGE_FILE,
        }
    }

    fn step(self) -> UpdateStep {
        match self {
            Self::Table => UpdateStep::WritingTable,
            Self::Loader => UpdateStep::WritingLoader,
            Self::Firmware => UpdateStep::WritingImage,
        }
    }

    /// For the log: `partition table`, `loader A 0.1.0`, `firmware 0.3.0`.
    fn what(self, version: Option<&FwVersion>) -> String {
        let v = version.map(|v| format!(" {v}")).unwrap_or_default();
        match self {
            Self::Table => "partition table".to_owned(),
            Self::Loader => format!("loader A{v}"),
            Self::Firmware => format!("firmware{v}"),
        }
    }
}

/// What an update does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Goal {
    /// The firmware B alone.
    Firmware,
    /// The move to the layout of the loader A: the table, A and B.
    Migration,
    /// The loader A alone.
    Loader,
}

/// A file to copy: what it is, its bytes and its version (none for the table).
#[derive(Debug, Clone)]
struct ToCopy {
    part: Part,
    data: Vec<u8>,
    version: Option<FwVersion>,
}

/// What an update copies and how it reaches BOOTSEL.
#[derive(Debug, Clone)]
struct Plan {
    board: String,
    goal: Goal,
    /// In the order they are copied.
    copies: Vec<ToCopy>,
    entry: Entry,
}

impl Plan {
    /// The version of the last file copied: what the controller has to come back with.
    fn last_version(&self) -> Option<FwVersion> {
        self.copies.last().and_then(|c| c.version.clone())
    }
}

/// An update in progress, to run **without the core's lock** ([`FirmwareUpdate::run`]). It holds the connector: until it
/// is given back ([`Core::finish_firmware_update`]) no controller search starts.
pub struct FirmwareUpdate {
    lent: Lent,
    /// The connected controller's session: its firmware's (the profiles are backed up through it) or A's rescue's.
    session: Option<Session>,
    plan: Plan,
    backups: PathBuf,
    timings: UpdateTimings,
    timeout: Duration,
    cancel: Arc<AtomicBool>,
    log: Vec<(Level, String)>,
    /// The folder the backup was written to (its name), if there was one.
    backup: Option<String>,
    /// The bootrom took at least one of the files: the flash is no longer what it was.
    copied: bool,
    /// The USB serial number of the controller it started from: whose the backup is ([`crate::restore`]).
    serial: Option<String>,
}

/// A step of an update as it starts, with what the update has noted for the log since the previous one: for
/// [`Core::firmware_update_progress`], so the log follows the update instead of getting it all at the end.
pub struct UpdateProgress {
    step: UpdateStep,
    log: Vec<(Level, String)>,
}

impl UpdateProgress {
    /// The step that starts.
    pub fn step(&self) -> UpdateStep {
        self.step
    }
}

/// What came out of [`FirmwareUpdate::run`], for [`Core::finish_firmware_update`]. It carries the connector: if it is
/// dropped without finishing, the connector comes back anyway.
pub struct UpdateResult {
    lent: Lent,
    outcome: UpdateOutcome,
    log: Vec<(Level, String)>,
    /// The board updated.
    board: String,
    /// The USB serial number of the controller it started from (`None` from BOOTSEL, or when the system did not say it).
    serial: Option<String>,
    /// The folder of the backup made first (its name), if there was one.
    backup: Option<String>,
    /// The bootrom took at least one of the files.
    copied: bool,
}

impl UpdateResult {
    /// How it ended.
    pub fn outcome(&self) -> &UpdateOutcome {
        &self.outcome
    }
}

/// What the controller is when the update looks at it.
enum Seen {
    /// Its firmware B, which keeps answering.
    Firmware(Hello),
    /// A's rescue mode.
    Rescue(RescueHello),
}

impl FirmwareUpdate {
    /// The step it starts at.
    pub fn first_step(&self) -> UpdateStep {
        if self.has_profiles() {
            return UpdateStep::BackingUp;
        }
        match self.plan.entry {
            Entry::Manual => UpdateStep::WaitingForBootsel,
            Entry::Command => UpdateStep::Restarting,
            Entry::AlreadyThere => self
                .plan
                .copies
                .first()
                .map_or(UpdateStep::WritingImage, |c| c.part.step()),
        }
    }

    /// The session is the controller's firmware (A's rescue holds no profiles).
    fn has_profiles(&self) -> bool {
        self.session.as_ref().is_some_and(|s| s.info().is_some())
    }

    /// Does the update. **Blocks** (up to a minute, more if the user has to hold BOOTSEL) and does not touch the core:
    /// it must be called without its lock. `progress` is told each step as it starts, with the log lines noted until then
    /// (to hand to [`Core::firmware_update_progress`]); the rest come with the result. It does not panic: if what is inside
    /// does, the outcome says so.
    pub fn run(mut self, progress: &mut dyn FnMut(UpdateProgress)) -> UpdateResult {
        let outcome = match catch_unwind(AssertUnwindSafe(|| self.steps(progress))) {
            Ok(o) => o,
            Err(_) => {
                self.note(Level::Error, "the firmware update failed inside the app");
                UpdateOutcome::Failed {
                    failure: UpdateFailure::Internal,
                }
            }
        };
        // Whatever session is left closes here, before the connector goes back.
        drop(self.session.take());
        UpdateResult {
            lent: self.lent,
            outcome,
            log: self.log,
            board: self.plan.board,
            serial: self.serial,
            backup: self.backup,
            copied: self.copied,
        }
    }

    fn note(&mut self, level: Level, text: impl Into<String>) {
        self.log.push((level, text.into()));
    }

    /// Tells `progress` the step that starts, with the log lines noted until now.
    fn report(&mut self, progress: &mut dyn FnMut(UpdateProgress), step: UpdateStep) {
        progress(UpdateProgress {
            step,
            log: std::mem::take(&mut self.log),
        });
    }

    fn steps(&mut self, progress: &mut dyn FnMut(UpdateProgress)) -> UpdateOutcome {
        if self.has_profiles() {
            self.report(progress, UpdateStep::BackingUp);
            if let Err(failure) = self.back_up() {
                return UpdateOutcome::Failed { failure };
            }
        }
        let mut drive = match self.enter_bootsel(progress) {
            Ok(d) => d,
            Err(o) => return o,
        };
        let copies = std::mem::take(&mut self.plan.copies);
        let last = copies.len().saturating_sub(1);
        for (i, copy) in copies.iter().enumerate() {
            self.report(progress, copy.part.step());
            match self.copy_and_wait_gone(&drive, copy.part.file(), &copy.data) {
                Ok(true) => {}
                Ok(false) => {
                    let failure = if copy.part == Part::Table {
                        self.note(Level::Error, "the drive did not take the partition table");
                        UpdateFailure::TableNotTaken
                    } else {
                        self.note(
                            Level::Error,
                            format!(
                                "the drive did not take the {}: it is for another board, or the flash has no partition table that admits it",
                                copy.part.what(copy.version.as_ref())
                            ),
                        );
                        UpdateFailure::ImageRefused
                    };
                    return UpdateOutcome::Failed { failure };
                }
                Err(o) => return o,
            }
            self.copied = true;
            let what = copy.part.what(copy.version.as_ref());
            self.note(
                Level::Info,
                format!("{what} copied to the {}", self.plan.board),
            );
            if i < last {
                drive = match self.back_to_bootsel(progress, &what) {
                    Ok(d) => d,
                    Err(o) => return o,
                };
            }
        }
        self.plan.copies = copies;
        self.report(progress, UpdateStep::Verifying);
        self.verify()
    }

    fn bootrom(&mut self) -> Option<&mut (dyn Bootrom + '_)> {
        self.lent.connector.as_mut()?.bootrom()
    }

    fn drives(&mut self) -> Vec<PathBuf> {
        self.bootrom().map(|b| b.drives()).unwrap_or_default()
    }

    /// Waits up to `limit` for a BOOTSEL drive. With `cancellable`, the user's cancel ends the wait.
    fn wait_drive(&mut self, limit: Duration, cancellable: bool) -> Option<PathBuf> {
        let end = Instant::now() + limit;
        loop {
            if let Some(d) = self.drives().into_iter().next() {
                return Some(d);
            }
            if (cancellable && self.cancel.load(Ordering::Relaxed)) || Instant::now() >= end {
                return None;
            }
            thread::sleep(self.timings.poll);
        }
    }

    /// Copies every file of the controller's flash to `backups/before-firmware-update.<date>/`. Nothing is touched if
    /// it fails.
    fn back_up(&mut self) -> Result<(), UpdateFailure> {
        let Some(session) = self.session.as_ref() else {
            return Ok(());
        };
        let failed = |e: &dyn std::fmt::Display| UpdateFailure::BackupFailed {
            detail: e.to_string(),
        };
        let files = session.list().map_err(|e| failed(&e))?;
        let mut contents = Vec::with_capacity(files.len());
        for f in &files {
            contents.push((
                f.name.clone(),
                read_checked(session, f).map_err(|e| failed(&e))?,
            ));
        }
        if contents.is_empty() {
            self.note(Level::Info, "the controller has no files to back up");
            return Ok(());
        }
        let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let mut folder = self.backups.join(format!("before-firmware-update.{stamp}"));
        let mut n = 2;
        while folder.exists() {
            folder = self
                .backups
                .join(format!("before-firmware-update.{stamp}-{n}"));
            n += 1;
        }
        fs::create_dir_all(&folder).map_err(|e| failed(&e))?;
        for (name, data) in &contents {
            fs::write(folder.join(name), data).map_err(|e| failed(&e))?;
        }
        let name = folder
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        self.note(
            Level::Info,
            format!(
                "the controller's {} files were copied to the backups folder ({name}) before updating its firmware",
                contents.len()
            ),
        );
        self.backup = Some(name);
        Ok(())
    }

    /// Sends the controller into BOOTSEL through `session` (`bootsel`), and the 1200-baud touch if no drive appears.
    /// Gives the drive, if one came.
    fn bootsel_through(&mut self, session: Session) -> Option<PathBuf> {
        match session.bootsel() {
            Ok(()) => self.note(Level::Info, "the controller is rebooting into BOOTSEL"),
            // The reply may go with the port: whether it went is seen in the drive.
            Err(e @ (LinkError::Disconnected | LinkError::Timeout)) => {
                self.note(
                    Level::Info,
                    format!("bootsel: {e}; looking for the drive anyway"),
                );
            }
            Err(e) => self.note(Level::Warn, format!("bootsel failed: {e}")),
        }
        // Dropping the session closes the port.
        drop(session);
        if let Some(d) = self.wait_drive(self.timings.drive, false) {
            return Some(d);
        }
        self.touch_1200();
        self.wait_drive(self.timings.drive, false)
    }

    /// The 1200-baud touch, which the USB stack itself serves (a firmware from 0.2.0, and A's rescue).
    fn touch_1200(&mut self) {
        let touched = self.bootrom().map(|b| b.touch_1200());
        match touched {
            Some(Ok(true)) => self.note(
                Level::Info,
                "no drive appeared: the port was opened at 1200 baud",
            ),
            Some(Ok(false)) => self.note(
                Level::Warn,
                "no drive appeared and the controller's port is not there",
            ),
            Some(Err(e)) => self.note(Level::Warn, format!("the 1200-baud touch failed: {e}")),
            None => {}
        }
    }

    /// Gets the controller into BOOTSEL and gives its drive.
    fn enter_bootsel(
        &mut self,
        progress: &mut dyn FnMut(UpdateProgress),
    ) -> Result<PathBuf, UpdateOutcome> {
        let no_drive = UpdateOutcome::Failed {
            failure: UpdateFailure::NoDrive,
        };
        match self.plan.entry {
            Entry::AlreadyThere => self.wait_drive(self.timings.drive, false).ok_or(no_drive),
            Entry::Manual => {
                drop(self.session.take());
                self.note(
                    Level::Info,
                    "waiting for the controller to be plugged in holding BOOTSEL",
                );
                self.report(progress, UpdateStep::WaitingForBootsel);
                match self.wait_drive(self.timings.manual, true) {
                    Some(d) => Ok(d),
                    None if self.cancel.load(Ordering::Relaxed) => Err(UpdateOutcome::Cancelled),
                    None => Err(no_drive),
                }
            }
            Entry::Command => {
                self.report(progress, UpdateStep::Restarting);
                match self.session.take() {
                    Some(s) => self.bootsel_through(s),
                    None => self.wait_drive(self.timings.drive, false).or_else(|| {
                        self.touch_1200();
                        self.wait_drive(self.timings.drive, false)
                    }),
                }
                .ok_or(no_drive)
            }
        }
    }

    /// After a file that is not the last: gets the controller back to BOOTSEL. The drive comes back by itself when no
    /// image boots; otherwise an image comes up (the old 0.2.x one after the table, A's rescue after A, B on a flash
    /// that already had the new layout) and is sent there with `bootsel`.
    fn back_to_bootsel(
        &mut self,
        progress: &mut dyn FnMut(UpdateProgress),
        what: &str,
    ) -> Result<PathBuf, UpdateOutcome> {
        // The drive went: the bootrom took the file (the table too). Not getting back to BOOTSEL is not a refused file.
        let failure = UpdateOutcome::Failed {
            failure: UpdateFailure::DriveDidNotReturn,
        };
        let end = Instant::now() + self.timings.table_back;
        loop {
            if let Some(d) = self.drives().into_iter().next() {
                return Ok(d);
            }
            if let Some(session) = self.open() {
                let knows = match session.hello() {
                    ControllerHello::Normal(h) => h.bootsel,
                    ControllerHello::Rescue(_) => true,
                };
                if !knows {
                    self.note(
                        Level::Error,
                        format!(
                            "after the {what} the controller came up with a firmware that does not know bootsel"
                        ),
                    );
                    return Err(failure);
                }
                self.report(progress, UpdateStep::Restarting);
                return self.bootsel_through(session).ok_or_else(|| {
                    self.log.push((
                        Level::Error,
                        format!("the controller did not get back to BOOTSEL after the {what}"),
                    ));
                    failure
                });
            }
            if Instant::now() >= end {
                self.note(
                    Level::Error,
                    format!("the controller did not get back to BOOTSEL after the {what}"),
                );
                return Err(failure);
            }
            thread::sleep(self.timings.poll);
        }
    }

    /// A session with whatever controller has a port now (its firmware or A's rescue), if one answers `hello`.
    fn open(&mut self) -> Option<Session> {
        let connector = self.lent.connector.as_mut()?;
        let SearchOutcome::Opened(t) = connector.find() else {
            return None;
        };
        Session::open_with_timeout(t, self.timeout)
            .ok()
            .map(|(s, _events)| s)
    }

    /// Copies a file to the drive and waits for the drive to go. `Ok(true)` if it went (the bootrom took the file and
    /// rebooted); `Ok(false)` if it stayed (the bootrom ignored it).
    fn copy_and_wait_gone(
        &mut self,
        drive: &Path,
        name: &str,
        data: &[u8],
    ) -> Result<bool, UpdateOutcome> {
        let copied = match self.bootrom() {
            Some(b) => b.copy(drive, name, data),
            None => {
                return Err(UpdateOutcome::Failed {
                    failure: UpdateFailure::Internal,
                });
            }
        };
        if let Err(e) = copied {
            // The drive may already have gone with the last block: whether the bootrom took it is seen below.
            if !self.drives().is_empty() {
                self.note(
                    Level::Error,
                    format!("copying {name} to the drive failed: {e}"),
                );
                return Err(UpdateOutcome::Failed {
                    failure: UpdateFailure::CopyFailed {
                        detail: e.to_string(),
                    },
                });
            }
        }
        let end = Instant::now() + self.timings.gone;
        loop {
            if self.drives().is_empty() {
                return Ok(true);
            }
            if Instant::now() >= end {
                return Ok(false);
            }
            thread::sleep(self.timings.poll);
        }
    }

    /// Waits for the controller to come back: its firmware B, A's rescue, or the drive.
    fn verify(&mut self) -> UpdateOutcome {
        let end = Instant::now() + self.timings.verify;
        while Instant::now() < end {
            if !self.drives().is_empty() {
                self.note(
                    Level::Error,
                    "the controller came back as the BOOTSEL drive: no image boots",
                );
                return UpdateOutcome::NoImageBoots;
            }
            match self.look() {
                Some(Seen::Firmware(hello)) => return self.classify(hello),
                Some(Seen::Rescue(r)) => {
                    let reason = RescueReason::from_hello(&r.reason);
                    self.note(
                        Level::Warn,
                        format!(
                            "the new firmware does not start: the controller came back in the rescue mode of the loader A {} (reason {})",
                            r.loader, r.reason
                        ),
                    );
                    return UpdateOutcome::Rescue { reason };
                }
                None => {}
            }
            thread::sleep(self.timings.poll);
        }
        if self.drives().is_empty() {
            self.note(
                Level::Error,
                "the controller did not come back after the update",
            );
            UpdateOutcome::Failed {
                failure: UpdateFailure::ControllerDidNotReturn,
            }
        } else {
            UpdateOutcome::NoImageBoots
        }
    }

    /// One look at the controller: A's rescue, or its firmware B if it keeps answering for [`UpdateTimings::settle`]
    /// (a B that hangs after starting is A's rescue a moment later). `None` if it is not there or stopped answering.
    fn look(&mut self) -> Option<Seen> {
        let session = self.open()?;
        let hello = match session.hello() {
            ControllerHello::Rescue(r) => return Some(Seen::Rescue(r.clone())),
            ControllerHello::Normal(h) => h.clone(),
        };
        let end = Instant::now() + self.timings.settle;
        while Instant::now() < end {
            thread::sleep(self.timings.poll);
            if session.status().is_err() {
                return None;
            }
        }
        Some(Seen::Firmware(hello))
    }

    /// What the firmware B that came back says about the update.
    fn classify(&mut self, hello: Hello) -> UpdateOutcome {
        let expected = self.plan.last_version();
        if self.plan.goal == Goal::Loader {
            let now = hello.loader.as_deref().and_then(FwVersion::parse);
            if now.is_some() && now == expected {
                self.note(
                    Level::Info,
                    format!(
                        "the new rescue firmware stayed: loader A {}",
                        hello.loader.as_deref().unwrap_or_default()
                    ),
                );
            } else {
                self.note(
                    Level::Error,
                    match &hello.loader {
                        None => "the controller runs its firmware B without the loader A: the new A does not start; it can be tried again".to_owned(),
                        Some(v) => format!("the controller still runs the loader A {v}: the new one does not start; it can be tried again"),
                    },
                );
                return UpdateOutcome::Failed {
                    failure: UpdateFailure::LoaderDidNotStart,
                };
            }
        } else if self.plan.goal == Goal::Migration && hello.loader.is_none() {
            // The bootrom booted B itself: the loader A that was copied does not start, and the move is not finished.
            self.note(
                Level::Error,
                format!(
                    "the controller runs its firmware B {} without the loader A: the move to the new flash layout did not finish; it can be tried again",
                    hello.fw
                ),
            );
            return UpdateOutcome::Failed {
                failure: UpdateFailure::LoaderDidNotStart,
            };
        } else {
            if FwVersion::parse(&hello.fw) != expected {
                self.note(
                    Level::Warn,
                    format!(
                        "the controller runs firmware {}, not the {} that was copied",
                        hello.fw,
                        expected.map(|v| v.to_string()).unwrap_or_default()
                    ),
                );
            }
            if hello.loader.is_none() {
                self.note(
                    Level::Warn,
                    "the controller runs its firmware B without the loader A",
                );
            }
            self.note(
                Level::Info,
                format!(
                    "the new firmware stayed: {} (partition {}, loader A {})",
                    hello.fw,
                    hello.part.as_deref().unwrap_or("none"),
                    hello.loader.as_deref().unwrap_or("none")
                ),
            );
        }
        UpdateOutcome::Stayed {
            fw: hello.fw,
            part: hello.part,
            loader: hello.loader,
        }
    }
}

// ----------------------------------------------------------------------------------- the core

impl Core {
    /// The firmware images the app carries: each board's three files are checked ([`FirmwareImages::check`]) and what
    /// does not pass goes to the log.
    #[must_use]
    pub fn with_firmware(mut self, files: Vec<BoardFiles>) -> Self {
        let (images, notices) = FirmwareImages::check(files);
        for notice in notices {
            self.record(Level::Warn, notice);
        }
        self.firmware = images;
        self
    }

    /// How long each wait of the update lasts (by default, [`UpdateTimings::default`]). For the tests.
    #[must_use]
    pub fn with_update_timings(mut self, timings: UpdateTimings) -> Self {
        self.update_timings = timings;
        self
    }

    /// The images the app carries, for the screen of a controller whose board is not known.
    pub fn firmware_images(&self) -> FirmwareImagesView {
        FirmwareImagesView {
            can_update: self.can_update,
            boards: self.firmware.view(),
            last_board: self.last_board.clone(),
        }
    }

    /// How the last update ended, if there was one since the app opened.
    pub fn last_firmware_update(&self) -> Option<UpdateOutcome> {
        self.last_update.clone()
    }

    /// What has happened since the last polling pass (the controller's state, the log), taken now: for whoever changes
    /// the core outside polling and wants it to reach the interface at once (the steps of an update). Polling would
    /// give the same a second later.
    pub fn take_notifications(&mut self) -> Vec<crate::Notification> {
        std::mem::take(&mut self.notices)
    }

    /// What the app can do with the firmware of a controller that said `hello`.
    pub(crate) fn firmware_status(&self, hello: &Hello) -> FirmwareStatus {
        let carried = self.firmware.for_board(&hello.board);
        let image = carried.map(|b| &b.version);
        let loader_image = carried.map(|b| &b.loader_version);
        let migrates = hello.loader.is_none();
        let loader = hello.loader.as_deref().and_then(FwVersion::parse);
        FirmwareStatus {
            can_update: self.can_update,
            automatic: hello.bootsel,
            image: image.map(ToString::to_string),
            newer: self.can_update
                && image.is_some_and(|v| {
                    migrates || FwVersion::parse(&hello.fw).is_none_or(|fw| *v > fw)
                }),
            migrates,
            loader_image: loader_image.map(ToString::to_string),
            loader_newer: self.can_update
                && loader_image.is_some_and(|v| loader.is_some_and(|l| *v > l)),
        }
    }

    /// What the app can do with the firmware of a controller in A's rescue: write B again (through A's `bootsel`).
    pub(crate) fn rescue_firmware_status(&self, r: &RescueHello) -> FirmwareStatus {
        let carried = self.firmware.for_board(&r.board);
        let image = carried.map(|b| &b.version);
        let fw = r.fw.as_deref().and_then(FwVersion::parse);
        FirmwareStatus {
            can_update: self.can_update,
            automatic: true,
            image: image.map(ToString::to_string),
            newer: self.can_update && image.is_some_and(|v| fw.as_ref().is_none_or(|fw| v > fw)),
            migrates: false,
            loader_image: carried.map(|b| b.loader_version.to_string()),
            loader_newer: false,
        }
    }

    /// Starts updating the firmware, with the lock and without waiting for anyone: checks what can be done, takes the
    /// connector and the connected controller (if any) and gives the job, to run without the lock
    /// ([`FirmwareUpdate::run`]) and finish with [`Core::finish_firmware_update`].
    ///
    /// It copies the firmware B, and before it the partition table and the loader A when the controller has no A (its
    /// firmware does not say `hello.loader`, it is the bench firmware or it was found in BOOTSEL); only A, not the
    /// table, for a firmware B of 0.3.0 on without A: see the module.
    ///
    /// - `board`: only for a controller whose board is not known (the bench firmware, a drive in BOOTSEL); a connected
    ///   controller says its own.
    /// - `file`: a firmware B chosen by the user instead of the app's. Its family has to be the board's B; it may be a
    ///   bench test image. A 0.2.x image or a loader A is refused.
    ///
    /// It fails with [`FirmwareReason::SearchInProgress`] while a controller search has the connector: the caller
    /// releases the lock and tries again in a moment.
    pub fn start_firmware_update(
        &mut self,
        board: Option<&str>,
        file: Option<&Path>,
    ) -> Result<FirmwareUpdate, CoreError> {
        let refuse = |r: FirmwareReason| Err(CoreError::Firmware(r));
        if matches!(self.connection, Connection::Updating { .. }) {
            return refuse(FirmwareReason::UpdateInProgress);
        }
        if !self.can_update {
            return refuse(FirmwareReason::NotAvailable);
        }
        // What the controller is, whether it has the loader A and how it gets into BOOTSEL. A firmware B of 0.3.0 on
        // without A runs from the new table (no other table admits its family): the bootrom booted it because A is not
        // valid, so A is put back, but the table is not written again.
        let has_table = matches!(&self.connection, Connection::Connected(m)
            if m.hello.loader.is_none() && FwVersion::parse(&m.hello.fw).is_some_and(|v| v >= FIRST_B));
        let (board, migration, entry) = match &self.connection {
            Connection::Connected(m) => {
                let entry = if m.hello.bootsel {
                    Entry::Command
                } else {
                    Entry::Manual
                };
                (m.hello.board.clone(), m.hello.loader.is_none(), entry)
            }
            // A's rescue knows `bootsel`, and A is there: only B.
            Connection::Rescue(r) => (r.hello.board.clone(), false, Entry::Command),
            Connection::Rejected { state, .. }
                if matches!(state.as_ref(), ControllerState::BenchFirmware) =>
            {
                let Some(b) = board else {
                    return refuse(FirmwareReason::BoardUnknown);
                };
                (b.to_owned(), true, Entry::Manual)
            }
            Connection::Rejected { state, .. }
                if matches!(state.as_ref(), ControllerState::Bootloader { .. }) =>
            {
                let Some(b) = board else {
                    return refuse(FirmwareReason::BoardUnknown);
                };
                // A drive whose board this app knows (it saw that controller before): another board is not written, so
                // a table of the wrong board never ends up on it.
                if let Some(last) = &self.last_board
                    && last != b
                {
                    return refuse(FirmwareReason::WrongBoard {
                        board: last.clone(),
                        image_board: Some(b.to_owned()),
                    });
                }
                // Its flash is not known: the whole layout goes in.
                (b.to_owned(), true, Entry::AlreadyThere)
            }
            _ => return refuse(FirmwareReason::NoController),
        };
        let carried = self.firmware.for_board(&board).cloned();
        let (image, version) = match file {
            Some(path) => {
                let bytes = read_bounded(path).map_err(|e| {
                    CoreError::Firmware(FirmwareReason::FileUnreadable {
                        detail: e.to_string(),
                    })
                })?;
                let version = check_file(&board, &bytes).map_err(CoreError::Firmware)?;
                (bytes, version)
            }
            None => match &carried {
                Some(b) => (b.image.clone(), b.version.clone()),
                None => return refuse(FirmwareReason::NoImage { board }),
            },
        };
        let b = ToCopy {
            part: Part::Firmware,
            data: image,
            version: Some(version.clone()),
        };
        let (goal, copies) = if migration {
            let Some(c) = carried else {
                return refuse(FirmwareReason::NoTable { board });
            };
            let mut copies = Vec::with_capacity(3);
            if !has_table {
                copies.push(ToCopy {
                    part: Part::Table,
                    data: c.table,
                    version: None,
                });
            }
            copies.push(ToCopy {
                part: Part::Loader,
                data: c.loader,
                version: Some(c.loader_version),
            });
            copies.push(b);
            (Goal::Migration, copies)
        } else {
            (Goal::Firmware, vec![b])
        };
        let plan = Plan {
            board: board.clone(),
            goal,
            copies,
            entry,
        };
        let job = self.begin_update(plan)?;
        self.record(
            Level::Info,
            format!(
                "updating the {board}'s firmware to {version}{}{}",
                if file.is_some() { " (from a file)" } else { "" },
                if has_table {
                    ", with its loader A again (it has the flash layout of the loader A)"
                } else if migration {
                    ", moving it to the flash layout of the loader A"
                } else {
                    ""
                }
            ),
        );
        Ok(job)
    }

    /// Starts updating the **loader A** with the app's, like [`Core::start_firmware_update`]: only when the app carries
    /// an A newer than the controller's (`hello.loader`) and the controller runs its firmware B launched by A. It is
    /// never part of updating B: the screen offers it apart ([`FirmwareStatus::loader_newer`]) and calls this when the
    /// user accepts.
    pub fn start_loader_update(&mut self) -> Result<FirmwareUpdate, CoreError> {
        let refuse = |r: FirmwareReason| Err(CoreError::Firmware(r));
        if matches!(self.connection, Connection::Updating { .. }) {
            return refuse(FirmwareReason::UpdateInProgress);
        }
        if !self.can_update {
            return refuse(FirmwareReason::NotAvailable);
        }
        let (board, current, entry) = match &self.connection {
            Connection::Connected(m) if m.hello.loader.is_some() => (
                m.hello.board.clone(),
                m.hello.loader.as_deref().and_then(FwVersion::parse),
                if m.hello.bootsel {
                    Entry::Command
                } else {
                    Entry::Manual
                },
            ),
            Connection::Connected(_) | Connection::Rescue(_) => {
                return refuse(FirmwareReason::LoaderNeedsHealthyB);
            }
            Connection::Rejected { state, .. }
                if matches!(
                    state.as_ref(),
                    ControllerState::BenchFirmware | ControllerState::Bootloader { .. }
                ) =>
            {
                return refuse(FirmwareReason::LoaderNeedsHealthyB);
            }
            _ => return refuse(FirmwareReason::NoController),
        };
        let Some(carried) = self.firmware.for_board(&board).cloned() else {
            return refuse(FirmwareReason::LoaderNotNewer);
        };
        // Only a version the app can read and that is older: an A whose version is not known is not replaced.
        if !current
            .as_ref()
            .is_some_and(|now| carried.loader_version > *now)
        {
            return refuse(FirmwareReason::LoaderNotNewer);
        }
        let version = carried.loader_version.clone();
        let plan = Plan {
            board: board.clone(),
            goal: Goal::Loader,
            copies: vec![ToCopy {
                part: Part::Loader,
                data: carried.loader,
                version: Some(version.clone()),
            }],
            entry,
        };
        let job = self.begin_update(plan)?;
        self.record(
            Level::Info,
            format!("updating the {board}'s loader A to {version}"),
        );
        Ok(job)
    }

    /// Takes the connector and the controller's session for the update of `plan`.
    fn begin_update(&mut self, plan: Plan) -> Result<FirmwareUpdate, CoreError> {
        let Some(lent) = Lent::take_out(&self.connector) else {
            return Err(CoreError::Firmware(FirmwareReason::SearchInProgress));
        };
        let before_state = self.controller_state();
        let serial = match &self.connection {
            Connection::Connected(m) => m.usb_serial.clone(),
            Connection::Rescue(r) => r.usb_serial.clone(),
            _ => None,
        };
        let session = match std::mem::replace(
            &mut self.connection,
            Connection::Updating {
                step: UpdateStep::BackingUp,
            },
        ) {
            Connection::Connected(m) => Some(m.into_session()),
            Connection::Rescue(r) => Some(r.session),
            _ => None,
        };
        let cancel = Arc::new(AtomicBool::new(false));
        self.update_cancel = Some(cancel.clone());
        self.pending_telemetry = None;
        let job = FirmwareUpdate {
            lent,
            session,
            plan,
            backups: self.paths.backups.clone(),
            timings: self.update_timings,
            timeout: self.request_timeout,
            cancel,
            log: Vec::new(),
            backup: None,
            copied: false,
            serial,
        };
        self.connection = Connection::Updating {
            step: job.first_step(),
        };
        self.notify_if_changed(&before_state);
        Ok(job)
    }

    /// The update reports a step (with the lock): what it noted goes to the log and the controller's state says the
    /// step.
    pub fn firmware_update_progress(&mut self, progress: UpdateProgress) {
        for (level, text) in progress.log {
            self.record(level, text);
        }
        self.firmware_update_step(progress.step);
    }

    /// The update is at `step` (with the lock): the controller's state says so.
    pub fn firmware_update_step(&mut self, step: UpdateStep) {
        if matches!(self.connection, Connection::Updating { .. }) {
            let before = self.controller_state();
            self.connection = Connection::Updating { step };
            self.notify_if_changed(&before);
        }
    }

    /// Cancels the update while it waits for the user to hold BOOTSEL. `true` if there was one to cancel. Once a file
    /// is being copied it does not stop.
    pub fn cancel_firmware_update(&mut self) -> bool {
        match &self.update_cancel {
            Some(c)
                if matches!(
                    self.connection,
                    Connection::Updating {
                        step: UpdateStep::WaitingForBootsel
                    }
                ) =>
            {
                c.store(true, Ordering::Relaxed);
                true
            }
            _ => false,
        }
    }

    /// Ends the update (with the lock): the connector goes back, what the job saw goes to the log and the controller is
    /// looked for again on the next poll. Returns how it ended.
    ///
    /// An update that made a backup and got the bootrom to take some file (it may have ended in rescue, or been cut
    /// halfway, and finish with another update) leaves that backup as the controller's ([`crate::restore`], on disk): it
    /// is offered ([`Core::restore_offer`]) once that controller runs its firmware B launched by A with its store empty.
    /// A later update of the same controller that makes another backup replaces it; one that makes none (from BOOTSEL,
    /// from the rescue mode, from an empty store) keeps it.
    pub fn finish_firmware_update(&mut self, result: UpdateResult) -> UpdateOutcome {
        let UpdateResult {
            lent,
            outcome,
            log,
            board,
            serial,
            backup,
            copied,
        } = result;
        drop(lent);
        let before = self.controller_state();
        for (level, text) in log {
            self.record(level, text);
        }
        if matches!(outcome, UpdateOutcome::Cancelled) {
            self.record(Level::Info, "firmware update cancelled: nothing was copied");
        }
        if copied && let Some(dir) = backup {
            self.remember_copy(board, serial, dir);
        }
        self.connection = Connection::Searching;
        self.update_cancel = None;
        self.last_update = Some(outcome.clone());
        self.notify_if_changed(&before);
        outcome
    }
}

/// Reads a file of at most [`uf2::MAX_UF2`] bytes.
fn read_bounded(path: &Path) -> std::io::Result<Vec<u8>> {
    use std::io::Read as _;
    let f = fs::File::open(path)?;
    let mut bytes = Vec::new();
    f.take(uf2::MAX_UF2 as u64 + 1).read_to_end(&mut bytes)?;
    Ok(bytes)
}
