//! The commands the UI sends to the core, and the Tauri state that holds them.
//!
//! Each command is the [`Core`] method of the same name: here we only translate (JSON arguments
//! to Rust types, `Result` to `{kind, text}`) and decide which thread it runs on.
//!
//! # Threads
//!
//! [`Core`] is `Send` but not `Sync`: it lives behind **a single `Mutex`** and every command is done with
//! the lock held. Tauri commands without `async` would run on the UI thread, and the
//! `async` ones on the executor, which cannot block either: saving holds the lock for up to ~10 s. That is why
//! **all** of them go through [`AppState::with_lock`], which runs the method on a blocking thread
//! (`spawn_blocking`).
//!
//! # Errors
//!
//! All of them return `Result<T, CoreError>`, which reaches the UI as `{kind, text, cause?}`. If the
//! lock is poisoned (a thread failed with the core in its hands) or a command fails in an
//! unexpected way, the error is an [`CoreError::Internal`]: never a panic.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use std::thread;
use std::time::{Duration, Instant};

use app_core::{
    AdvancedView, AssignOutcome, ControllerState, Core, CoreError, FirmwareImagesView,
    FirmwareReason, FirmwareUpdate, GameView, GestureDirection, InitialLanguage, InternalReason,
    LogEntry, NewProfileDetails, ProfileDetails, ProfilesAfterUpdate, ProfilesFolderView,
    SEARCH_WAIT, SaveOutcome, SlotsView, StandaloneProfileView, UpdateDateStep, UpdateOutcome,
};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use profiles::{
    Format, GamePlatform, GridOp, ImportReport, PrefScope, ProfileDataReason, ProfileError,
    ProfileView, ResetScope, SheetVocabulary,
};
use tauri::{AppHandle, Manager, Runtime, State};

/// How long the window close waits for the core to become free before assuming that
/// there are changes (something long, like a save, holds it).
pub const CLOSE_WAIT: Duration = Duration::from_millis(200);

/// How long the app exit waits for the core to become free to return the controller to what was
/// saved. After that time it exits anyway: when the process ends the port is closed, which on the
/// controller is the same as a `revert`.
pub const EXIT_WAIT: Duration = Duration::from_secs(3);

/// The least time the core is left free between two pages of the controller's log read for
/// [`AppState::firmware_update_date`].
pub const LOG_PAGE_GAP: Duration = Duration::from_millis(2);

/// How many log entries `recent_log` returns if not told (the core keeps 200).
pub const DEFAULT_LOG: usize = 200;

/// The most `recent_log` returns.
pub const MAX_LOG: usize = 500;

/// What happened when trying to use the core without waiting.
#[derive(Debug, PartialEq, Eq)]
pub enum LockAttempt<R> {
    /// The lock was taken and the task was done.
    Done(R),
    /// Another thread holds it: nothing was done.
    Busy,
    /// A thread failed with the core in its hands: its state can no longer be trusted.
    Poisoned,
}

/// How long a `close_requested` may stay unacknowledged before the next close request stops waiting for the
/// UI and lets the window close. A healthy UI acknowledges in milliseconds (it is the first thing its listener does);
/// this is long enough for a slow machine and short enough that a hung window is not a trap.
pub const CLOSE_ACK_TIMEOUT: Duration = Duration::from_secs(5);

/// What the window does with a close request (the X, Alt+F4).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseDecision {
    /// The window closes now (and `RunEvent::Exit` returns the controller to what was saved).
    Allow,
    /// The close is prevented and the UI is asked (`close_requested`).
    Ask,
}

/// The window-close protocol between the shell and the UI (TAU-02, UIS-01).
///
/// Only the UI knows part of what a close could lose (a preference waiting its 150 ms, a typed field not yet
/// applied), so while the UI is alive **every** close request is prevented and handed to it as `close_requested`; the UI
/// flushes, asks the core and either calls `close_and_exit` or shows its dialog. The UI acknowledges each
/// `close_requested` (command `ack_close_request`) as the first thing its listener does, and also calls that command once
/// right after it starts listening, to announce itself. The states:
///
/// - **UI not yet listening** (start-up, or its listener could not be registered): no announcement has arrived
///   (`ui_listening` false), so there is nobody to hand the request to. The Rust predicate decides at once
///   ([`AppState::asks_to_confirm_close`]: unsaved changes, stale PC copy, unsaved slots, core busy): nothing to lose
///   → [`CloseDecision::Allow`]; something → [`CloseDecision::Ask`] and the unacknowledged clock starts, as below.
/// - **UI listening and healthy**: [`CloseDecision::Ask`]; the acknowledgement arrives within milliseconds and clears
///   the clock. This includes **a second X while the dialog is open**: the previous request was acknowledged, so it is
///   asked again (the UI just re-runs its check) and never forced.
/// - **Core busy** (a save holds the lock): the acknowledgement does not need the core lock, so it still arrives at
///   once; the UI then waits for the core before deciding. Never forced.
/// - **UI crashed** (the error screen of the error boundary): the listener survives the boundary and acknowledges, so
///   this is the healthy case.
/// - **Renderer hung, or the page reloaded and not listening again yet**: the request stays unacknowledged. Further
///   requests within [`CLOSE_ACK_TIMEOUT`] of the **first** unacknowledged one are still [`CloseDecision::Ask`]; the
///   first one after it is [`CloseDecision::Allow`], whatever is pending (the only alternative would be the Task
///   Manager; `RunEvent::Exit` still reverts the controller). An acknowledgement at any point resets the clock.
#[derive(Debug, Default)]
pub struct CloseProtocol {
    /// The UI has announced (or acknowledged) at least once: close requests go to it.
    ui_listening: bool,
    /// When the oldest close request not yet acknowledged was emitted.
    unacked_since: Option<Instant>,
}

impl CloseProtocol {
    /// Decides a close request made at `now`. `something_to_lose` is the Rust predicate; it is only called while the
    /// UI is not listening (when it is, the UI decides).
    pub fn decides(
        &mut self,
        now: Instant,
        something_to_lose: impl FnOnce() -> bool,
    ) -> CloseDecision {
        if !self.ui_listening && !something_to_lose() {
            return CloseDecision::Allow;
        }
        match self.unacked_since {
            Some(since) if now.saturating_duration_since(since) >= CLOSE_ACK_TIMEOUT => {
                CloseDecision::Allow
            }
            Some(_) => CloseDecision::Ask,
            None => {
                self.unacked_since = Some(now);
                CloseDecision::Ask
            }
        }
    }

    /// The UI is listening and has seen the last `close_requested` (or announces itself after registering its listener).
    pub fn ack(&mut self) {
        self.ui_listening = true;
        self.unacked_since = None;
    }
}

/// The Tauri state: the core behind its lock, whether the app is exiting and the window-close protocol.
///
/// It clones cheaply (three `Arc`s): each app thread has its own.
#[derive(Clone)]
pub struct AppState {
    core: Arc<Mutex<Core>>,
    exiting: Arc<AtomicBool>,
    /// Its own small lock, never held while waiting for the core: the acknowledgement must not wait for a save.
    close: Arc<Mutex<CloseProtocol>>,
}

/// The error of a poisoned lock.
fn lock_error() -> CoreError {
    CoreError::Internal(InternalReason::ThreadFailed)
}

impl AppState {
    pub fn new(core: Core) -> Self {
        Self {
            core: Arc::new(Mutex::new(core)),
            exiting: Arc::new(AtomicBool::new(false)),
            close: Arc::new(Mutex::new(CloseProtocol::default())),
        }
    }

    fn close_protocol(&self) -> MutexGuard<'_, CloseProtocol> {
        // Two plain fields: a poisoned lock leaves them consistent.
        self.close.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// What the window does with a close request at `now` ([`CloseProtocol`]). The Rust predicate is evaluated outside
    /// the protocol's lock (it may wait [`CLOSE_WAIT`] for the core), and only while the UI is not listening.
    pub fn decides_close(&self, now: Instant) -> CloseDecision {
        let predicate = if self.close_protocol().ui_listening {
            None
        } else {
            Some(self.asks_to_confirm_close(CLOSE_WAIT))
        };
        // If the UI announced itself in between, the closure is not called; `true` is the safe value anyway.
        self.close_protocol()
            .decides(now, || predicate.unwrap_or(true))
    }

    /// The UI acknowledges a `close_requested`, or announces that it is listening ([`CloseProtocol::ack`]).
    pub fn ack_close_request(&self) {
        self.close_protocol().ack();
    }

    /// Takes the lock, waiting as long as needed. Only for threads that can wait (never the
    /// UI one).
    pub fn lock(&self) -> Result<MutexGuard<'_, Core>, CoreError> {
        self.core.lock().map_err(|_| lock_error())
    }

    /// Does `task` with the core if the lock is free right now.
    pub fn if_free<R>(&self, task: impl FnOnce(&mut Core) -> R) -> LockAttempt<R> {
        match self.core.try_lock() {
            Ok(mut n) => LockAttempt::Done(task(&mut n)),
            Err(TryLockError::WouldBlock) => LockAttempt::Busy,
            Err(TryLockError::Poisoned(_)) => LockAttempt::Poisoned,
        }
    }

    /// Like [`AppState::if_free`], but retrying up to `wait` if it is busy.
    pub fn with_wait<R>(
        &self,
        wait: Duration,
        mut task: impl FnMut(&mut Core) -> R,
    ) -> LockAttempt<R> {
        let limit = Instant::now() + wait;
        loop {
            match self.if_free(&mut task) {
                LockAttempt::Busy if Instant::now() < limit => {
                    thread::sleep(Duration::from_millis(5));
                }
                other => return other,
            }
        }
    }

    /// Runs `task` with the core on a blocking thread. The calling thread (the UI or the
    /// executor) never blocks.
    pub async fn with_lock<T, F>(&self, task: F) -> Result<T, CoreError>
    where
        F: FnOnce(&mut Core) -> Result<T, CoreError> + Send + 'static,
        T: Send + 'static,
    {
        let this = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut n = this.lock()?;
            task(&mut n)
        })
        .await
        .map_err(|e| {
            // The detail (from tokio, in English) is for whoever debugs, not for the user.
            eprintln!("an app command failed unexpectedly: {e}");
            CoreError::Internal(InternalReason::CommandFailed {
                detail: e.to_string(),
            })
        })?
    }

    /// [`Core::firmware_update_date`], taking the core for **one page of the log at a time**
    /// ([`Core::firmware_update_date_step`]). After each page the core is left free for at least as long as that page
    /// held it, and [`LOG_PAGE_GAP`] at least: a command that was waiting gets it at once, and the telemetry's turns
    /// (`if_free`, 30 Hz) find it free at least half the time. A `busy` controller is waited for without the core too.
    /// A full log the first time on a connection is some seconds; afterwards only what is new, one page.
    ///
    /// On a blocking thread: it waits.
    pub fn firmware_update_date(&self) -> Result<Option<i64>, CoreError> {
        loop {
            let (step, held) = {
                let n = self.lock()?;
                let start = Instant::now();
                let step = n.firmware_update_date_step()?;
                (step, start.elapsed())
            };
            match step {
                UpdateDateStep::Done(date) => return Ok(date),
                UpdateDateStep::Reading { wait } => {
                    thread::sleep(wait.max(held).max(LOG_PAGE_GAP));
                }
            }
        }
    }

    /// The app is exiting: the background threads stop working.
    pub fn exiting(&self) -> bool {
        self.exiting.load(Ordering::Relaxed)
    }

    /// The window close has to ask the user: there are unsaved changes, the controller stores something the
    /// PC copy does not have yet (the last thing saved is only on the controller), or there are unsaved slot changes. If the core is still busy
    /// after `wait` it cannot be known, and the user is asked (the safe choice); if it is poisoned there is nothing to protect, and
    /// closing is allowed. It is the fallback of [`AppState::decides_close`] while the UI is not listening; with the UI
    /// listening, the UI decides (it also knows what only it holds).
    pub fn asks_to_confirm_close(&self, wait: Duration) -> bool {
        match self.with_wait(wait, |n| {
            n.has_changes() || n.pc_copy_stale() || n.unsaved_slots()
        }) {
            LockAttempt::Done(present) => present,
            LockAttempt::Busy => true,
            LockAttempt::Poisoned => false,
        }
    }

    /// The last thing before exiting: the background threads stop and the controller returns to what was saved
    /// (`Core::close`).
    pub async fn close_for_exit(&self) -> Result<(), CoreError> {
        self.exiting.store(true, Ordering::Relaxed);
        self.with_lock(Core::close).await
    }

    /// The same, for `RunEvent::Exit`, where there is no executor any more: waits [`EXIT_WAIT`] at
    /// most for the lock and, if it does not arrive in time, exits anyway.
    pub fn close_on_exit(&self) {
        self.close_on_exit_in(EXIT_WAIT);
    }

    /// [`AppState::close_on_exit`] with the wait given. Returns `Busy` if it could not close the
    /// core; a failure of `Core::close` has no remedy (the port is closed on exit).
    pub fn close_on_exit_in(&self, wait: Duration) -> LockAttempt<()> {
        self.exiting.store(true, Ordering::Relaxed);
        self.with_wait(wait, |n| {
            let _ = n.close();
        })
    }
}

/// `data:image/…;base64,…` of a cover art, or `None` if it is neither a JPEG nor a PNG (detected by
/// the first bytes, not by the extension: Steam stores `.jpg` and sometimes they are not).
pub fn data_url(bytes: &[u8]) -> Option<String> {
    let kind = if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else {
        return None;
    };
    Some(format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
}

/// `path` is a file whose extension is `expected` (case-insensitive). A name with `:`
/// is not valid: on Windows `file.exe:stream.csv` would write to an alternate stream of `file.exe`.
fn has_extension(path: &Path, expected: &str) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    !name.contains(':')
        && path
            .extension()
            .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(expected))
}

/// A file name that is not valid for this command. It is a file error (`Io`, type `io`): the
/// text says which extension is needed.
fn invalid_extension(text: String) -> CoreError {
    CoreError::Io(io::Error::new(io::ErrorKind::InvalidInput, text))
}

/// `export_profile` only writes to a file whose extension is that of the format (`.csv` or `.xlsx`,
/// case-insensitive): the UI uses the save dialog, and this stops an arbitrary command
/// from writing the profile to an `.exe` or a `.bat`.
fn check_export(path: &Path, format: Format) -> Result<(), CoreError> {
    let expected = match format {
        Format::Csv => "csv",
        Format::Xlsx => "xlsx",
    };
    if has_extension(path, expected) {
        Ok(())
    } else {
        Err(invalid_extension(format!(
            "a profile exported as {expected} has to be saved to a .{expected} file"
        )))
    }
}

/// A firmware image is only read from a `.uf2` (the UI uses the open dialog with that filter).
fn check_uf2(path: &Path) -> Result<(), CoreError> {
    if has_extension(path, "uf2") {
        Ok(())
    } else {
        Err(invalid_extension(
            "a firmware image has to be a .uf2 file".to_owned(),
        ))
    }
}

/// The diagnostics report is only written to a `.txt`.
fn check_diagnostics(path: &Path) -> Result<(), CoreError> {
    if has_extension(path, "txt") {
        Ok(())
    } else {
        Err(invalid_extension(
            "the diagnostics report has to be saved to a .txt file".to_owned(),
        ))
    }
}

/// The controller's event log is only written to a `.txt`.
fn check_controller_log(path: &Path) -> Result<(), CoreError> {
    if has_extension(path, "txt") {
        Ok(())
    } else {
        Err(invalid_extension(
            "the controller's event log has to be saved to a .txt file".to_owned(),
        ))
    }
}

/// How many log entries are given: the requested ones, with a cap.
fn log_limit(max: Option<usize>) -> usize {
    max.unwrap_or(DEFAULT_LOG).min(MAX_LOG)
}

// ------------------------------------------------------------------------------ queries

/// The open profile's advanced settings (sensors, joystick and auto-zero) with the own value, the effective one and
/// where each comes from. They are rows of the profile's `Preferences` sheet: with no open profile, an empty view
/// with `open_profile` false.
#[tauri::command]
pub async fn advanced(state: State<'_, AppState>) -> Result<AdvancedView, CoreError> {
    state.with_lock(|n| Ok(n.advanced())).await
}

/// How the controller is doing.
#[tauri::command]
pub async fn controller_state(state: State<'_, AppState>) -> Result<ControllerState, CoreError> {
    state.with_lock(|n| Ok(n.controller_state())).await
}

/// The installed Steam games.
#[tauri::command]
pub async fn games(state: State<'_, AppState>) -> Result<Vec<GameView>, CoreError> {
    state.with_lock(|n| Ok(n.games())).await
}

/// The game's cover art as a `data:` URL, or `None` if there is none (or it is not an image).
#[tauri::command]
pub async fn cover(state: State<'_, AppState>, appid: u32) -> Result<Option<String>, CoreError> {
    let bytes = state.with_lock(move |n| Ok(n.cover(appid))).await?;
    Ok(bytes.as_deref().and_then(data_url))
}

/// The open profile's view, if there is one (to paint it again, for example when reloading the
/// UI).
#[tauri::command]
pub async fn view(state: State<'_, AppState>) -> Result<Option<ProfileView>, CoreError> {
    state.with_lock(|n| Ok(n.view())).await
}

/// The open profile's file (`Okami_HD.csv`), if there is one.
#[tauri::command]
pub async fn open_profile(state: State<'_, AppState>) -> Result<Option<String>, CoreError> {
    state.with_lock(|n| Ok(n.open_profile())).await
}

/// The latest log entries (`max`, 200 if not given, 500 at most), from oldest to
/// newest. The UI asks for it at start-up: the `log` events from before it was
/// listening were lost.
#[tauri::command]
pub async fn recent_log(
    state: State<'_, AppState>,
    max: Option<usize>,
) -> Result<Vec<LogEntry>, CoreError> {
    let max = log_limit(max);
    state.with_lock(move |n| Ok(n.recent_log(max))).await
}

/// There are unsaved changes.
#[tauri::command]
pub async fn has_changes(state: State<'_, AppState>) -> Result<bool, CoreError> {
    state.with_lock(|n| Ok(n.has_changes())).await
}

/// The profiles with no game in the profiles folder.
#[tauri::command]
pub async fn standalone_profiles(
    state: State<'_, AppState>,
) -> Result<Vec<StandaloneProfileView>, CoreError> {
    state.with_lock(|n| Ok(n.standalone_profiles())).await
}

/// The folder where the profiles are stored: the full path, where it comes from (the default, the one
/// chosen, or the one set by `--profiles` or `CONFIGURATOR_PROFILES`) and whether it can be changed from the
/// screen.
#[tauri::command]
pub async fn profiles_folder(state: State<'_, AppState>) -> Result<ProfilesFolderView, CoreError> {
    state.with_lock(|n| Ok(n.profiles_folder())).await
}

// ----------------------------------------------------------------------------------- open

/// Opens a game's profile (creates it if it has none).
#[tauri::command]
pub async fn open_game(state: State<'_, AppState>, appid: u32) -> Result<ProfileView, CoreError> {
    state.with_lock(move |n| n.open_game(appid)).await
}

/// Opens a profile with no game that is already in the profiles folder.
#[tauri::command]
pub async fn open_standalone_profile(
    state: State<'_, AppState>,
    file: String,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.open_standalone_profile(&file))
        .await
}

/// Creates a profile with no game with the details of the "Profile details" dialog (its name, its platform and the
/// image chosen as its own cover, if any) and opens it. A name or an image that is refused creates nothing: the error
/// is `profile` with the cause `profile_data` (or `io` if the image cannot be read).
///
/// With no image chosen, its cover is that of the Steam game its name names, if there is one: among the installed games
/// or, over the network, on the Steam store (`core::cover_search`, the app's one network request). The store is waited
/// for **without the core's lock**, so the poll and the other commands go on meanwhile; finding nothing, or no network,
/// creates the profile without a cover, as before.
#[tauri::command]
pub async fn new_standalone_profile(
    state: State<'_, AppState>,
    details: NewProfileDetails,
) -> Result<ProfileView, CoreError> {
    let wanted = details.clone();
    let search = state.with_lock(move |n| n.cover_search(&wanted)).await?;
    let found = tauri::async_runtime::spawn_blocking(move || search.run())
        .await
        .unwrap_or_else(|e| {
            // The cover is a bonus: the profile is created without it.
            eprintln!("looking for a new profile's cover failed unexpectedly: {e}");
            None
        });
    state
        .with_lock(move |n| n.new_standalone_profile_with(details, found))
        .await
}

/// Changes the name the profile `file` shows, its platform and its own cover (`details.cover`: `{"kind":"keep"}`,
/// `{"kind":"set","path":…}` with the path from the open-image dialog, or `{"kind":"remove"}`). They live in the
/// profiles folder's index, not in the CSV: it is allowed with unsaved changes and sends nothing to the controller.
/// What is refused (`profile_data`, or a `file` that is not a profile in the folder) changes nothing; only a disk failure
/// copying the image leaves the name and the platform saved without it, so the UI reads the lists again after an error too.
#[tauri::command]
pub async fn set_profile_details(
    state: State<'_, AppState>,
    file: String,
    details: ProfileDetails,
) -> Result<(), CoreError> {
    state
        .with_lock(move |n| n.set_profile_details(&file, details))
        .await
}

/// Deletes the profile `file` of the folder: its CSV, its entry in the index and its own cover. A copy is left in the backups
/// folder, and its path is the answer (`None` if the CSV was already gone). What the controller holds is not touched.
/// If it is the open profile it is closed; with unsaved changes, only with `discard_changes` (`pending_changes` otherwise).
#[tauri::command]
pub async fn delete_profile(
    state: State<'_, AppState>,
    file: String,
    discard_changes: bool,
) -> Result<Option<String>, CoreError> {
    state
        .with_lock(move |n| n.delete_profile(&file, discard_changes))
        .await
}

/// The cover of the profile `file` as a `data:` URL: its own one, otherwise its game's on Steam. `None` if it has
/// neither (or there is no such profile).
#[tauri::command]
pub async fn profile_cover(
    state: State<'_, AppState>,
    file: String,
) -> Result<Option<String>, CoreError> {
    let bytes = state.with_lock(move |n| Ok(n.profile_cover(&file))).await?;
    Ok(bytes.as_deref().and_then(data_url))
}

/// The platform chosen last in the "Profile details" dialog, for the next one to start from it. `None` if none
/// was chosen yet.
#[tauri::command]
pub async fn last_platform(state: State<'_, AppState>) -> Result<Option<GamePlatform>, CoreError> {
    state.with_lock(|n| Ok(n.last_platform())).await
}

/// The image at `path` (from the open-image dialog) as a `data:` URL, as it would become a profile's own cover, for the
/// dialog to show it before saving. Refused with the cause `profile_data` if it is not a JPEG or a PNG or is too
/// large, and `io` if it cannot be read. Writes nothing.
#[tauri::command]
pub async fn cover_preview(state: State<'_, AppState>, path: PathBuf) -> Result<String, CoreError> {
    let bytes = state.with_lock(move |n| n.cover_preview(&path)).await?;
    // The core has already checked it is a JPEG or a PNG by the same first bytes: this is never `None`.
    data_url(&bytes).ok_or(CoreError::Profile(ProfileError::ProfileData(
        ProfileDataReason::CoverNotImage,
    )))
}

// ---------------------------------------------------------------------------------- edit
//
// The edits that name a row or a mode by its number take first `revision`, that of the view they were computed from
// (`ProfileView::revision`): if rows or modes changed their numbers since, they fail with `profile` / `grid` / `stale`
// and change nothing.

/// Assigns an output to an input (with the action name) and tests it on the controller.
#[tauri::command]
pub async fn assign(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    input: String,
    output: String,
    action: Option<String>,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.assign(revision, mode, &input, &output, action.as_deref()))
        .await
}

/// Sets what a button does in the game (its action name) in a mode, or removes it, and tests the profile on the controller.
#[tauri::command]
pub async fn set_action(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    output: String,
    action: Option<String>,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.set_action(revision, mode, &output, action.as_deref()))
        .await
}

/// Undoes the last edit of the open profile and tests it on the controller; `null` if there is nothing to undo.
#[tauri::command]
pub async fn undo(state: State<'_, AppState>) -> Result<Option<ProfileView>, CoreError> {
    state.with_lock(Core::undo).await
}

/// Redoes what the last `undo` undid and tests it on the controller; `null` if there is nothing to redo.
#[tauri::command]
pub async fn redo(state: State<'_, AppState>) -> Result<Option<ProfileView>, CoreError> {
    state.with_lock(Core::redo).await
}

/// Sets the output and the action name of row `row` of a mode, the row of gesture `input`, and tests it on the
/// controller.
#[tauri::command]
pub async fn set_output_at(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    row: u32,
    input: String,
    output: String,
    action: Option<String>,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| {
            n.set_output_at(revision, mode, row, &input, &output, action.as_deref())
        })
        .await
}

/// Sets the output function of row `row` of a mode, the row of gesture `input`, and tests it on the controller.
#[tauri::command]
pub async fn set_function_at(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    row: u32,
    input: String,
    function: String,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.set_function_at(revision, mode, row, &input, &function))
        .await
}

/// Sets the note of row `row` of a mode, the row of gesture `input`, or removes it, and tests the profile on the
/// controller.
#[tauri::command]
pub async fn set_note_at(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    row: u32,
    input: String,
    note: Option<String>,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.set_note_at(revision, mode, row, &input, note.as_deref()))
        .await
}

/// Removes row `row` of a mode, the row of gesture `input`, and tests the profile on the controller.
#[tauri::command]
pub async fn remove_row(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    row: u32,
    input: String,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.remove_row(revision, mode, row, &input))
        .await
}

/// Adds one more output to gesture `input` of a mode and tests the profile on the controller.
#[tauri::command]
pub async fn add_output(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    input: String,
    output: String,
    action: Option<String>,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.add_output(revision, mode, &input, &output, action.as_deref()))
        .await
}

/// Moves row `row` of a mode, the row of gesture `input`, to gesture `to`, and tests the profile on the controller.
#[tauri::command]
pub async fn move_row(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    row: u32,
    input: String,
    to: String,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.move_row(revision, mode, row, &input, &to))
        .await
}

/// Sets a preference that a mode changes while it is active and tests the profile on the controller.
#[tauri::command]
pub async fn set_mode_setting(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    name: String,
    value: i64,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.set_mode_setting(revision, mode, &name, value))
        .await
}

/// Removes a preference that a mode changes and tests the profile on the controller.
#[tauri::command]
pub async fn remove_mode_setting(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    name: String,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.remove_mode_setting(revision, mode, &name))
        .await
}

/// Applies an edit of the sheet view (a cell, a paste, rows inserted, deleted or moved), whole or not at all, and tests
/// the profile on the controller.
#[tauri::command]
pub async fn edit_sheet(
    state: State<'_, AppState>,
    revision: u64,
    op: GridOp,
) -> Result<ProfileView, CoreError> {
    state.with_lock(move |n| n.edit_sheet(revision, &op)).await
}

/// The words each column of the sheet view offers while typing.
#[tauri::command]
pub async fn sheet_vocabulary(state: State<'_, AppState>) -> Result<SheetVocabulary, CoreError> {
    state.with_lock(|n| Ok(n.sheet_vocabulary())).await
}

/// Adds a mode with that name after the last one.
#[tauri::command]
pub async fn add_mode(state: State<'_, AppState>, name: String) -> Result<ProfileView, CoreError> {
    state.with_lock(move |n| n.add_mode(&name)).await
}

/// Adds a copy of mode `mode` with that name after the last one.
#[tauri::command]
pub async fn duplicate_mode(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    name: String,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.duplicate_mode(revision, mode, &name))
        .await
}

/// Renames mode `mode`.
#[tauri::command]
pub async fn rename_mode(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
    name: String,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.rename_mode(revision, mode, &name))
        .await
}

/// Removes mode `mode`.
#[tauri::command]
pub async fn remove_mode(
    state: State<'_, AppState>,
    revision: u64,
    mode: u32,
) -> Result<ProfileView, CoreError> {
    state
        .with_lock(move |n| n.remove_mode(revision, mode))
        .await
}

/// Changes a sensitivity preference. **Sensitivity is per game**: `scope` is `"game"` (the
/// default: a row of the open profile's `Preferences` sheet) or `"controller"` (the controller's default value,
/// `prefs.csv`). Both need an open profile (`no_open_profile`). Returns `profile` if the name is not one of
/// those the app edits, the value is out of its range or leaves this profile's thresholds badly ordered
/// (with the effective values). Returns the new view, with the effective value and where each preference comes from.
#[tauri::command]
pub async fn set_pref(
    state: State<'_, AppState>,
    name: String,
    value: i64,
    scope: Option<PrefScope>,
) -> Result<ProfileView, CoreError> {
    let scope = scope.unwrap_or_default();
    state
        .with_lock(move |n| n.set_pref(&name, value, scope))
        .await
}

/// Resets a sensitivity preference: with `scope` `"game"` (the default) it removes the open
/// profile's row and the game inherits the controller's value again; with `"controller"`, the controller's default value
/// goes back to the factory one. The same order checks as [`set_pref`]. Returns the new view.
#[tauri::command]
pub async fn reset_pref(
    state: State<'_, AppState>,
    name: String,
    scope: Option<PrefScope>,
) -> Result<ProfileView, CoreError> {
    let scope = scope.unwrap_or_default();
    state.with_lock(move |n| n.reset_pref(&name, scope)).await
}

/// «Keep the controller's values»: the controller's default values that were changed here and that the controller has different (the
/// ones the save dialog shows with «the controller has other default values…») go back to what the controller has, and
/// the conflict is considered resolved. **It saves nothing** nor confirms replacing the profile the controller stores: after it, the
/// UI goes on with `save`. With no conflicts it changes nothing. With no open profile it returns `no_open_profile`. Returns the new
/// view.
#[tauri::command]
pub async fn keep_controller_values(state: State<'_, AppState>) -> Result<ProfileView, CoreError> {
    state.with_lock(Core::keep_controller_values).await
}

/// Changes the own value of an advanced setting of the open profile (`key`: `ps1.puff.soft`, `joy.dz`…) and tests it
/// on the controller. `value` is **a required number**: without it, or with `null` (what JavaScript sends for
/// a `NaN` or an infinity), the command fails before reaching the core and nothing is reset. To go back to the
/// general value of `prefs.csv` or to the factory one there is [`reset_advanced`]. Returns the new view. With no open profile
/// it returns the error `no_open_profile` (like the other advanced-settings commands).
#[tauri::command]
pub async fn set_advanced(
    state: State<'_, AppState>,
    key: String,
    value: f64,
) -> Result<AdvancedView, CoreError> {
    state.with_lock(move |n| n.set_advanced(&key, value)).await
}

/// The preset for sensor 1's proportional triggers (puff and sip): release 3 %, soft 6 %,
/// hard 12 % and maximum 60 %. It is all or nothing and is tested on the controller with a single
/// synchronisation. It takes no arguments. Returns the new view. (The factory values are those of the preferences and are the
/// same on all four sensors: this is a preset that is requested on purpose.)
#[tauri::command]
pub async fn ps1_trigger_preset(state: State<'_, AppState>) -> Result<AdvancedView, CoreError> {
    state.with_lock(Core::ps1_trigger_preset).await
}

/// Resets advanced settings and tests it on the controller. `scope` carries a single key:
/// `{"group": {"kind":"sensor","n":2}}` (or `joystick`, `auto_zero`), `{"key": "ps1.puff.soft"}` for one
/// value, or `{"all": true}` for everything (rows left with no value are removed from the profile; the other
/// preferences of its `Preferences` sheet are not touched). Returns the new view.
#[tauri::command]
pub async fn reset_advanced(
    state: State<'_, AppState>,
    scope: ResetScope,
) -> Result<AdvancedView, CoreError> {
    state.with_lock(move |n| n.reset_advanced(scope)).await
}

/// Converts the profile's PlayStation outputs to Xbox.
#[tauri::command]
pub async fn convert_to_xbox(state: State<'_, AppState>) -> Result<ProfileView, CoreError> {
    state.with_lock(Core::convert_to_xbox).await
}

/// Saves the profile (with its advanced settings) on the controller and on the PC. `confirm_replace` (in
/// JavaScript, `confirmReplace`) authorises replacing another game's profile that the controller stores.
#[tauri::command]
pub async fn save(
    state: State<'_, AppState>,
    confirm_replace: bool,
) -> Result<SaveOutcome, CoreError> {
    state.with_lock(move |n| n.save(confirm_replace)).await
}

/// Saves the open profile **on the PC only** (the profiles folder), without the controller: the way out of a `save` that
/// returned `no_controller`. The controller's default values changed here stay unsaved. With a controller connected it is
/// `save`. `confirm_replace` (in JavaScript, `confirmReplace`) answers the question about a file changed outside the app.
#[tauri::command]
pub async fn save_on_pc(
    state: State<'_, AppState>,
    confirm_replace: bool,
) -> Result<SaveOutcome, CoreError> {
    state
        .with_lock(move |n| n.save_on_pc(confirm_replace))
        .await
}

/// Writes again to the PC's profiles folder the copy that was left behind in a save: the
/// controller already had it and the PC did not. **It saves nothing on the controller, does not touch unsaved changes or what is
/// being tested** and needs neither an open profile nor a controller. Returns `{"kind":"Done"}` if there was nothing pending or it was already
/// written, and `SavedWithoutPcCopy` (with `reason` and `text`) if it still cannot be done: it is not an error.
#[tauri::command]
pub async fn retry_pc_copy(state: State<'_, AppState>) -> Result<SaveOutcome, CoreError> {
    state.with_lock(Core::retry_pc_copy).await
}

/// Throws away **all** unsaved changes (the profile with its advanced settings, and the preferences): the controller
/// returns to what was saved. Returns the open profile's view, or `null` if there is none.
#[tauri::command]
pub async fn discard(state: State<'_, AppState>) -> Result<Option<ProfileView>, CoreError> {
    state.with_lock(Core::discard).await
}

/// Tests the open profile on the controller without saving it (like the first edit): the controller starts
/// running what is shown (the profile carries its advanced settings). Afterwards there are unsaved changes;
/// «Discard» returns the controller to what it had. It does nothing if it is already being tested; **if the controller already
/// stores this profile, it sends it again** (the UI does not offer the button in that case). Returns the new view,
/// with `on_controller`.
#[tauri::command]
pub async fn try_on_controller(state: State<'_, AppState>) -> Result<ProfileView, CoreError> {
    state.with_lock(Core::try_on_controller).await
}

/// Changes the folder where the profiles are stored (and remembers it for next time). `path` comes
/// from the choose-folder dialog. The profiles in the previous folder stay where they were. No
/// new permission is needed: the open dialog already covers it (`dialog:allow-open`), and the
/// folder is checked by the core (that it is writable, that it is not a network one or the backups…).
#[tauri::command]
pub async fn change_profiles_folder(
    state: State<'_, AppState>,
    path: PathBuf,
) -> Result<ProfilesFolderView, CoreError> {
    state
        .with_lock(move |n| n.change_profiles_folder(&path))
        .await
}

// ------------------------------------------------------------- import, export and reload

/// Imports a QuadStick `.csv` or `.xlsx`. The path comes from the open-file dialog. With no profile open, a new one
/// is created with `details` (those of the "Profile details" dialog) or, with `null`, with the file's name, no platform
/// and no cover. With a profile open, `details` is not used: the profile keeps its own.
#[tauri::command]
pub async fn import_profile(
    state: State<'_, AppState>,
    path: PathBuf,
    details: Option<NewProfileDetails>,
) -> Result<ImportReport, CoreError> {
    state
        .with_lock(move |n| n.import_profile(&path, details))
        .await
}

/// Writes the open profile to `path` (that of the save-file dialog), as `"csv"` or
/// `"xlsx"`.
#[tauri::command]
pub async fn export_profile(
    state: State<'_, AppState>,
    path: PathBuf,
    format: Format,
) -> Result<(), CoreError> {
    check_export(&path, format)?;
    state
        .with_lock(move |n| n.export_profile(&path, format))
        .await
}

/// If the open profile's file changed outside the app (Excel) and it can be done, reads it again and
/// returns the new view.
#[tauri::command]
pub async fn reload_if_changed(
    state: State<'_, AppState>,
) -> Result<Option<ProfileView>, CoreError> {
    state.with_lock(|n| Ok(n.reload_if_changed())).await
}

/// Writes the diagnostics report to `path`. It is not sent anywhere.
#[tauri::command]
pub async fn diagnostics(state: State<'_, AppState>, path: PathBuf) -> Result<(), CoreError> {
    check_diagnostics(&path)?;
    state
        .with_lock(move |n| n.diagnostics(&path).map_err(CoreError::from))
        .await
}

/// Reads the connected controller's event log whole (its firmware B or the rescue mode of the loader A) and writes it to
/// `path` (a `.txt` the save dialog chose), one line per entry. Gives how many entries it wrote. It asks the controller
/// for the log, with the core held: a few seconds for a full log the first time, only what is new afterwards.
#[tauri::command]
pub async fn save_controller_log(
    state: State<'_, AppState>,
    path: PathBuf,
) -> Result<usize, CoreError> {
    check_controller_log(&path)?;
    state.with_lock(move |n| n.save_controller_log(&path)).await
}

/// When the firmware B the controller runs was installed (milliseconds since 1970), from its event log: its last
/// `B_UPDATED` to that version, dated by the `CLOCK` of that boot. `null` when it is not known (no such entry, no
/// `CLOCK` in that boot, a firmware without a log). `no_controller` without a controller running its firmware B. The log
/// is read a page at a time, the core taken for one page only ([`AppState::firmware_update_date`]): the other commands
/// and the telemetry go on meanwhile, and what was read stays for `save_controller_log`.
#[tauri::command]
pub async fn firmware_update_date(state: State<'_, AppState>) -> Result<Option<i64>, CoreError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.firmware_update_date())
        .await
        .map_err(|e| {
            eprintln!("reading the firmware's update date failed unexpectedly: {e}");
            CoreError::Internal(InternalReason::CommandFailed {
                detail: e.to_string(),
            })
        })?
}

// ------------------------------------------------------------------------------- the controller

/// Asks the controller to recompute the zero of the pressure sensors.
#[tauri::command]
pub async fn zero(state: State<'_, AppState>) -> Result<(), CoreError> {
    state.with_lock(Core::zero).await
}

/// Asks the controller to calibrate the joystick centre.
#[tauri::command]
pub async fn calibrate_joystick(state: State<'_, AppState>) -> Result<(), CoreError> {
    state.with_lock(Core::calibrate_joystick).await
}

/// The controller's general LED brightness (`brightness` of its `prefs.csv`, 0 to 100 %), with or without an open profile:
/// with `save` false the controller only shows it (provisional); with `save` true it is also saved (`commit`). What it is
/// now travels in `controller_state` (`led_brightness`). Errors: `no_controller`; `under_test` while a profile is being
/// tested without saving (nothing is sent); `profile` for a value out of range or a controller `prefs.csv` the app cannot
/// use; `link` with `busy` if the controller was not at rest, and then the brightness stays shown, unsaved.
#[tauri::command]
pub async fn set_led_brightness(
    state: State<'_, AppState>,
    value: i64,
    save: bool,
) -> Result<(), CoreError> {
    state
        .with_lock(move |n| n.set_led_brightness(value, save))
        .await
}

// ----------------------------------------------------------------------------- the slots

/// The profile slots **of the app** (the controller's with the unsaved changes) and whether there are unsaved
/// changes. `null` with no controller or with a controller without slots (previous firmware): the UI does not show them. What
/// the controller stores travels in `controller_state` (`slots`, `active_slot`).
#[tauri::command]
pub async fn slots(state: State<'_, AppState>) -> Result<Option<SlotsView>, CoreError> {
    state.with_lock(|n| Ok(n.slots_view())).await
}

/// Puts the profile `file` in slot `n` (1 to 5), unsaved. If another profile occupies it and it is not confirmed,
/// returns `{"kind":"NeedsConfirmation","occupied_by":…}` without changing anything; with `confirm`, that profile leaves the controller
/// on saving (it stays on the PC).
#[tauri::command]
pub async fn assign_slot(
    state: State<'_, AppState>,
    file: String,
    n: u8,
    confirm: bool,
) -> Result<AssignOutcome, CoreError> {
    state
        .with_lock(move |nu| nu.assign_slot(&file, n, confirm))
        .await
}

/// Changes the side-tube gesture (`holdMs` from 500 to 5000 and `direction` `"Puff"` or `"Sip"`), unsaved.
#[tauri::command]
pub async fn set_gesture(
    state: State<'_, AppState>,
    hold_ms: u16,
    direction: GestureDirection,
) -> Result<(), CoreError> {
    state
        .with_lock(move |nu| nu.set_gesture(hold_ms, direction))
        .await
}

/// Writes only `slots.csv` with the app's slots to the controller (one `commit`). `confirm` authorises overwriting
/// controller slots that differ from those there were when the change began.
#[tauri::command]
pub async fn save_slots(
    state: State<'_, AppState>,
    confirm: bool,
) -> Result<SaveOutcome, CoreError> {
    state.with_lock(move |nu| nu.save_slots(confirm)).await
}

/// Throws away the unsaved slot changes.
#[tauri::command]
pub async fn discard_slots(state: State<'_, AppState>) -> Result<(), CoreError> {
    state.with_lock(Core::discard_slots).await
}

/// Makes slot `n` the active one on the controller (`slot` command), unsaved: on unplugging it goes back to the
/// saved one.
#[tauri::command]
pub async fn activate_slot(state: State<'_, AppState>, n: u8) -> Result<(), CoreError> {
    state.with_lock(move |nu| nu.activate_slot(n)).await
}

// ---------------------------------------------------------------------------- firmware

/// The firmware images the app carries, for a controller whose board is not known (the bench firmware, a drive in
/// BOOTSEL): the screen lets the user choose the board.
#[tauri::command]
pub async fn firmware_images(state: State<'_, AppState>) -> Result<FirmwareImagesView, CoreError> {
    state.with_lock(|n| Ok(n.firmware_images())).await
}

/// How the last firmware update ended, if there was one since the app opened (for a window that reloads).
#[tauri::command]
pub async fn last_firmware_update(
    state: State<'_, AppState>,
) -> Result<Option<UpdateOutcome>, CoreError> {
    state.with_lock(|n| Ok(n.last_firmware_update())).await
}

/// Cancels a firmware update that waits for the user to hold BOOTSEL. `true` if there was one.
#[tauri::command]
pub async fn cancel_firmware_update(state: State<'_, AppState>) -> Result<bool, CoreError> {
    state.with_lock(|n| Ok(n.cancel_firmware_update())).await
}

/// Updates the controller's firmware without buttons (`app_core::FirmwareUpdate`). It returns when the update ends
/// (up to a minute, or the user's time when they have to hold BOOTSEL); meanwhile each step goes out as the
/// `controller` event (`ControllerState::Updating`). It never holds the core while waiting for the controller.
///
/// - `board`: only for a controller whose board is not known (the bench firmware, a drive in BOOTSEL).
/// - `file`: a `.uf2` the user chose (the open dialog) instead of the image the app carries.
#[tauri::command]
pub async fn update_firmware<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    board: Option<String>,
    file: Option<PathBuf>,
) -> Result<UpdateOutcome, CoreError> {
    if let Some(f) = &file {
        check_uf2(f)?;
    }
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        run_update(&app, &state, board.as_deref(), file.as_deref())
    })
    .await
    .map_err(|e| {
        eprintln!("the firmware update failed unexpectedly: {e}");
        CoreError::Internal(InternalReason::CommandFailed {
            detail: e.to_string(),
        })
    })?
}

/// Updates the controller's **loader A** with the app's (`app_core::Core::start_loader_update`): only when the UI offers
/// it (`firmware.loader_newer`) and the user accepts, never with the firmware B. Like `update_firmware`, it returns when
/// the update ends and each step goes out as the `controller` event.
#[tauri::command]
pub async fn update_loader<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<UpdateOutcome, CoreError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || run_loader_update(&app, &state))
        .await
        .map_err(|e| {
            eprintln!("the update of the loader A failed unexpectedly: {e}");
            CoreError::Internal(InternalReason::CommandFailed {
                detail: e.to_string(),
            })
        })?
}

/// What the app can say of the controller's profiles after its last firmware update: kept (it holds the copy's files),
/// the copy offered back (its store came back empty), copied (the app has the copy, and the controller cannot be read
/// now) or unknown. The UI asks for it whenever the controller changes and after an update, and asks the user before
/// calling `restore_profiles` with the offer.
#[tauri::command]
pub async fn profiles_after_update(
    state: State<'_, AppState>,
) -> Result<ProfilesAfterUpdate, CoreError> {
    state.with_lock(|n| Ok(n.profiles_after_update())).await
}

/// Sends the offered backup (`backup_dir`, as `profiles_after_update` gave it in its offer) back to the controller and saves it. Gives how
/// many files were saved (0 if that is not the backup offered: nothing is sent). A `busy` controller is the `link`
/// error, and the offer stays.
#[tauri::command]
pub async fn restore_profiles(
    state: State<'_, AppState>,
    backup_dir: String,
) -> Result<usize, CoreError> {
    state
        .with_lock(move |n| n.restore_profiles(&backup_dir))
        .await
}

/// The whole update, on a blocking thread: it starts with the lock (retried while a controller search has the
/// connector, which it gives back on its own in a moment), runs **without** it and ends with it. Each step is sent at
/// once.
pub fn run_update<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    board: Option<&str>,
    file: Option<&Path>,
) -> Result<UpdateOutcome, CoreError> {
    run_job(app, state, |n| n.start_firmware_update(board, file))
}

/// The update of the loader A, like [`run_update`].
pub fn run_loader_update<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
) -> Result<UpdateOutcome, CoreError> {
    run_job(app, state, Core::start_loader_update)
}

/// Starts an update with `start`, runs it and finishes it (see [`run_update`]).
fn run_job<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    mut start: impl FnMut(&mut Core) -> Result<FirmwareUpdate, CoreError>,
) -> Result<UpdateOutcome, CoreError> {
    let limit = Instant::now() + SEARCH_WAIT;
    let job = loop {
        // The lock is released before waiting: the search needs it to give the connector back.
        let started = start(&mut *state.lock()?);
        match started {
            Err(CoreError::Firmware(FirmwareReason::SearchInProgress))
                if Instant::now() < limit =>
            {
                thread::sleep(Duration::from_millis(100));
            }
            other => break other?,
        }
    };
    crate::threads::emit_now(app, state);
    let result = job.run(&mut |progress| {
        if let Ok(mut n) = state.lock() {
            n.firmware_update_progress(progress);
        }
        crate::threads::emit_now(app, state);
    });
    let outcome = state.lock()?.finish_firmware_update(result);
    crate::threads::emit_now(app, state);
    Ok(outcome)
}

// -------------------------------------------------------------------------------- exit

/// Closes the app throwing away unsaved changes: the controller returns to what was saved and the app exits. The
/// UI calls it on confirming the `close_requested` notice. It exits even if the core fails: the
/// user asked to close.
#[tauri::command]
pub async fn close_and_exit<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<(), CoreError> {
    let r = state.close_for_exit().await;
    app.exit(0);
    r
}

/// The UI has seen a `close_requested` (the first thing its listener does), or announces, right after registering that
/// listener, that it is listening. It never waits for the core: see [`CloseProtocol`].
#[tauri::command]
pub async fn ack_close_request(state: State<'_, AppState>) -> Result<(), CoreError> {
    state.ack_close_request();
    Ok(())
}

/// All the commands, for `Builder::invoke_handler`. Kept apart from `main` so that the tests
/// register exactly the same ones.
pub fn handler<R: Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        controller_state,
        games,
        cover,
        recent_log,
        view,
        open_profile,
        has_changes,
        standalone_profiles,
        profiles_folder,
        advanced,
        open_game,
        open_standalone_profile,
        new_standalone_profile,
        set_profile_details,
        delete_profile,
        profile_cover,
        last_platform,
        cover_preview,
        assign,
        set_action,
        set_output_at,
        set_function_at,
        set_note_at,
        remove_row,
        add_output,
        move_row,
        set_mode_setting,
        remove_mode_setting,
        edit_sheet,
        sheet_vocabulary,
        undo,
        redo,
        add_mode,
        duplicate_mode,
        rename_mode,
        remove_mode,
        set_pref,
        reset_pref,
        keep_controller_values,
        set_advanced,
        ps1_trigger_preset,
        reset_advanced,
        convert_to_xbox,
        save,
        save_on_pc,
        retry_pc_copy,
        discard,
        try_on_controller,
        import_profile,
        export_profile,
        change_profiles_folder,
        reload_if_changed,
        diagnostics,
        zero,
        calibrate_joystick,
        set_led_brightness,
        slots,
        assign_slot,
        set_gesture,
        save_slots,
        discard_slots,
        activate_slot,
        firmware_images,
        last_firmware_update,
        cancel_firmware_update,
        update_firmware,
        update_loader,
        profiles_after_update,
        restore_profiles,
        save_controller_log,
        firmware_update_date,
        close_and_exit,
        ack_close_request,
        controller_mode,
        initial_language,
        set_language,
    ]
}

/// Which controller this run talks to (`--simulated`, the silent test one, or a real one): the window title says so,
/// so a simulated controller is not mistaken for a real one. `main` manages it at startup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControllerMode {
    Real,
    Simulated,
    Silent,
}

impl ControllerMode {
    /// Its code for the interface (`real`, `simulated` or `silent`), which writes the title in its language.
    pub fn code(self) -> &'static str {
        match self {
            Self::Real => "real",
            Self::Simulated => "simulated",
            Self::Silent => "silent",
        }
    }
}

/// Which controller this run talks to ([`ControllerMode::code`]), for the window title that the interface writes
/// (translations plan R7). Without one managed (the tests), `real`.
#[tauri::command]
pub async fn controller_mode<R: Runtime>(app: AppHandle<R>) -> Result<&'static str, CoreError> {
    Ok(app
        .try_state::<ControllerMode>()
        .map_or(ControllerMode::Real, |m| *m)
        .code())
}

/// The interface language the launch asked for (`--language`, otherwise `CONFIGURATOR_LANGUAGE`), already cleaned:
/// `main` manages it at startup. Without one managed (the tests), none.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StartupLanguage(pub Option<String>);

/// What the interface needs to choose its language before painting (translations plan §3.1): what the launch asked
/// for and what `settings.json` holds. The interface applies the order (argument, saved, system, `en`).
#[tauri::command]
pub async fn initial_language<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<InitialLanguage, CoreError> {
    let argument = app.try_state::<StartupLanguage>().and_then(|i| i.0.clone());
    let saved = state.with_lock(|n| Ok(n.saved_language())).await?;
    Ok(InitialLanguage { argument, saved })
}

/// Remembers the interface language for next time (`code` `null`: follow the system's). The rest of
/// `settings.json` stays as it was.
#[tauri::command]
pub async fn set_language(
    state: State<'_, AppState>,
    code: Option<String>,
) -> Result<(), CoreError> {
    state
        .with_lock(move |n| n.set_language(code.as_deref()))
        .await
}

#[cfg(test)]
mod tests {
    use std::fs;

    use app_core::{CoreErrorKind, Paths, SimConnector};
    use serde_json::{Value, json};
    use simulator::{SimConfig, Simulator};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{
        INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
    };
    use tauri::webview::InvokeRequest;
    use tauri::{App, WebviewWindow, WebviewWindowBuilder};
    use tempfile::TempDir;

    use super::*;

    const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F'];
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    /// A PC profile without a cover: what the tests that only need some profile open create.
    fn pc(name: &str) -> NewProfileDetails {
        NewProfileDetails {
            name: name.into(),
            platform: GamePlatform::Pc,
            cover: None,
        }
    }

    /// The same as the UI sends it to `new_standalone_profile` or `import_profile` (`details`).
    fn pc_json(name: &str) -> Value {
        json!({"name": name, "platform": "pc", "cover": null})
    }

    // ------------------------------------------------------------------------- data_url

    #[test]
    fn data_url_of_a_jpeg() {
        let u = data_url(JPEG).unwrap();
        assert_eq!(
            u,
            format!("data:image/jpeg;base64,{}", STANDARD.encode(JPEG))
        );
        assert!(u.starts_with("data:image/jpeg;base64,/9j/"), "{u}");
    }

    #[test]
    fn data_url_of_a_png() {
        let u = data_url(PNG).unwrap();
        assert!(u.starts_with("data:image/png;base64,iVBORw0KGgo"), "{u}");
    }

    #[test]
    fn data_url_gives_nothing_if_it_is_not_a_known_image() {
        assert_eq!(data_url(b""), None);
        assert_eq!(data_url(b"<html>I am not an image</html>"), None);
        assert_eq!(data_url(&[0xFF, 0xD8]), None, "short: not a whole JPEG");
        assert_eq!(data_url(b"RIFF\0\0\0\0WEBP"), None);
    }

    // ---------------------------------------------------------------- the lock and the threads

    /// A state with the core connected to a simulated controller (rev04b), without Steam.
    struct Bench {
        state: AppState,
        sim: Arc<Mutex<Simulator>>,
        tmp: TempDir,
    }

    impl Bench {
        /// A controller with the firmware prior to slots (a single profile): the flow that almost all of this
        /// module tests. Slots have their [`Bench::with_slots_connected`].
        fn new() -> Self {
            Self::with_paths(|r| r)
        }

        /// Same, with the folders that come out of tweaking the usual ones.
        fn with_paths(touch_up: impl FnOnce(Paths) -> Paths) -> Self {
            Self::with_config(
                SimConfig {
                    slots: false,
                    ..SimConfig::default()
                },
                touch_up,
            )
        }

        /// A controller with slots (the current firmware), already connected.
        fn with_slots_connected() -> Self {
            let b = Self::with_config(SimConfig::default(), |r| r);
            b.state.lock().unwrap().poll();
            b
        }

        fn with_config(cfg: SimConfig, touch_up: impl FnOnce(Paths) -> Paths) -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let sim = Arc::new(Mutex::new(Simulator::new(cfg)));
            let core = Core::new(
                touch_up(Paths::new(
                    tmp.path().join("Profiles"),
                    tmp.path().join("backups"),
                    None,
                )),
                Box::new(SimConnector::new(sim.clone())),
            );
            Self {
                state: AppState::new(core),
                sim,
                tmp,
            }
        }

        /// Same, with the controller already connected (the first poll connects it).
        fn connected() -> Self {
            let b = Self::new();
            b.state.lock().unwrap().poll();
            b
        }

        fn poison(&self) {
            let e = self.state.clone();
            let _ = thread::spawn(move || {
                let _guard = e.lock().unwrap();
                panic!("the lock is poisoned on purpose");
            })
            .join();
        }

        fn path(&self, name: &str) -> PathBuf {
            self.tmp.path().join(name)
        }
    }

    fn in_one_command<T: Send + 'static>(
        e: &AppState,
        f: impl FnOnce(&mut Core) -> Result<T, CoreError> + Send + 'static,
    ) -> Result<T, CoreError> {
        tauri::async_runtime::block_on(e.with_lock(f))
    }

    #[test]
    fn a_poisoned_lock_gives_a_readable_error_not_a_panic() {
        let b = Bench::new();
        b.poison();

        let Err(e) = b.state.lock() else {
            panic!("the lock is poisoned: it should give an error");
        };
        assert_eq!(e.kind(), CoreErrorKind::Internal);
        let text = e.to_string();
        assert!(text.contains("Close the app and open it again"), "{text}");
        // The screen writes its message from the cause (D-10); the text is for the log.
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            json!({"kind": "internal", "text": text, "cause": {"kind": "internal", "reason": {"code": "thread_failed"}}})
        );

        // And a command with the poisoned lock does not do its job: it returns the same error.
        let done = Arc::new(AtomicBool::new(false));
        let h = done.clone();
        let r = in_one_command(&b.state, move |_| {
            h.store(true, Ordering::Relaxed);
            Ok(())
        });
        assert_eq!(r.unwrap_err().kind(), CoreErrorKind::Internal);
        assert!(!done.load(Ordering::Relaxed));
    }

    #[test]
    fn a_command_that_panics_gives_an_internal_error() {
        let b = Bench::new();
        let r: Result<(), _> = in_one_command(&b.state, |_| panic!("failure on purpose"));
        let e = r.unwrap_err();
        assert_eq!(e.kind(), CoreErrorKind::Internal);
        assert!(e.to_string().contains("Close the app"), "{e}");
        // The thread failed with the lock held: what follows already returns the lock error.
        assert_eq!(
            b.state.lock().err().map(|e| e.kind()),
            Some(CoreErrorKind::Internal)
        );
    }

    #[test]
    fn with_lock_returns_what_the_core_says() {
        let b = Bench::connected();
        let state = in_one_command(&b.state, |n| Ok(n.controller_state())).unwrap();
        assert!(
            matches!(state, ControllerState::Connected { .. }),
            "{state:?}"
        );
        // The core's errors pass through as they are, with their type.
        let e = in_one_command(&b.state, |n| {
            let revision = n.revision();
            n.remove_row(revision, 1, 4, "mp_left_puff")
        })
        .unwrap_err();
        assert_eq!(e.kind(), CoreErrorKind::NoOpenProfile);
    }

    #[test]
    fn if_free_does_not_wait() {
        let b = Bench::new();
        assert_eq!(
            b.state.if_free(|n| n.has_changes()),
            LockAttempt::Done(false)
        );

        let guard = b.state.lock().unwrap();
        let t = Instant::now();
        assert_eq!(b.state.if_free(|n| n.has_changes()), LockAttempt::Busy);
        assert!(t.elapsed() < Duration::from_millis(100));
        drop(guard);

        b.poison();
        assert_eq!(b.state.if_free(|n| n.has_changes()), LockAttempt::Poisoned);
    }

    // --------------------------------------------------------------------- closing the window

    const SHORT_WAIT: Duration = Duration::from_millis(30);

    #[test]
    fn closing_without_changes_does_not_ask() {
        let b = Bench::connected();
        assert!(!b.state.asks_to_confirm_close(SHORT_WAIT));
        // With a profile open but untouched, neither.
        b.state
            .lock()
            .unwrap()
            .new_standalone_profile(pc("Untouched"))
            .unwrap();
        assert!(!b.state.asks_to_confirm_close(SHORT_WAIT));
    }

    #[test]
    fn closing_with_unsaved_changes_asks() {
        let b = Bench::connected();
        {
            let mut n = b.state.lock().unwrap();
            n.new_standalone_profile(pc("Touched")).unwrap();
            let revision = n.revision();
            n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
                .unwrap();
        }
        assert!(b.state.asks_to_confirm_close(SHORT_WAIT));
    }

    /// The controller stores and the PC copy was left behind. There are no unsaved changes, but closing the window
    /// **asks**: the last thing saved is only on the controller. With the copy up to date, it no longer does.
    #[test]
    fn closing_with_the_pc_copy_stale_asks() {
        let b = Bench::connected();
        let path = b.tmp.path().join("Profiles").join("Outdated.csv");
        {
            let mut n = b.state.lock().unwrap();
            n.new_standalone_profile(pc("Outdated")).unwrap();
            let revision = n.revision();
            n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
                .unwrap();
            // The PC fails: there is a folder where the file should be.
            fs::remove_file(&path).unwrap();
            fs::create_dir(&path).unwrap();
            assert!(matches!(
                n.save(false).unwrap(),
                SaveOutcome::SavedWithoutPcCopy { .. }
            ));
            assert!(!n.has_changes());
            assert!(n.pc_copy_stale());
        }
        assert!(b.state.asks_to_confirm_close(SHORT_WAIT));
        // With the disk fixed and the copy brought up to date, closing does not ask.
        fs::remove_dir(&path).unwrap();
        {
            let mut n = b.state.lock().unwrap();
            assert_eq!(n.retry_pc_copy().unwrap(), SaveOutcome::Done);
        }
        assert!(!b.state.asks_to_confirm_close(SHORT_WAIT));
    }

    /// If the core is busy (a save) and it cannot be known, the user is asked: it is the safe choice.
    #[test]
    fn closing_with_the_core_busy_asks_after_waiting_a_little() {
        let b = Bench::new();
        let guard = b.state.lock().unwrap();
        let t = Instant::now();
        assert!(b.state.asks_to_confirm_close(SHORT_WAIT));
        assert!(
            t.elapsed() >= SHORT_WAIT,
            "it has to wait to see if it is freed"
        );
        assert!(t.elapsed() < Duration::from_secs(2));
        drop(guard);
    }

    /// A lock busy for an instant (the polling, the telemetry) does not make it ask for anything.
    #[test]
    fn closing_waits_if_the_core_is_freed_at_once() {
        let b = Bench::new();
        let e = b.state.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let occupant = thread::spawn(move || {
            let _guard = e.lock().unwrap();
            tx.send(()).unwrap();
            thread::sleep(Duration::from_millis(40));
        });
        rx.recv().unwrap();
        assert!(!b.state.asks_to_confirm_close(Duration::from_secs(2)));
        occupant.join().unwrap();
    }

    #[test]
    fn closing_with_the_lock_poisoned_lets_close() {
        let b = Bench::new();
        b.poison();
        assert!(!b.state.asks_to_confirm_close(SHORT_WAIT));
    }

    /// Unsaved slot changes are something to lose too (UIS-01): the predicate asks.
    #[test]
    fn closing_with_unsaved_slots_asks() {
        let b = Bench::with_slots_connected();
        assert!(!b.state.asks_to_confirm_close(SHORT_WAIT));
        {
            let mut n = b.state.lock().unwrap();
            n.set_gesture(1500, GestureDirection::Sip).unwrap();
            assert!(n.unsaved_slots());
            assert!(!n.has_changes() && !n.pc_copy_stale());
        }
        assert!(b.state.asks_to_confirm_close(SHORT_WAIT));
        b.state.lock().unwrap().discard_slots().unwrap();
        assert!(!b.state.asks_to_confirm_close(SHORT_WAIT));
    }

    // ------------------------------------------------------------- the close protocol (TAU-02)

    fn decides(p: &mut CloseProtocol, now: Instant, something: bool) -> CloseDecision {
        p.decides(now, || something)
    }

    /// Before the UI announces itself the predicate decides at once: nothing to lose closes.
    #[test]
    fn before_the_ui_listens_nothing_to_lose_closes_at_once() {
        let mut p = CloseProtocol::default();
        let t = Instant::now();
        assert_eq!(decides(&mut p, t, false), CloseDecision::Allow);
        assert_eq!(decides(&mut p, t, false), CloseDecision::Allow);
    }

    /// Before the UI announces itself, with something to lose it asks, and a press after the timeout closes (nobody
    /// can answer). If the core frees up and nothing is left, the next press closes at once.
    #[test]
    fn before_the_ui_listens_something_to_lose_asks_then_lets_close_after_the_timeout() {
        let mut p = CloseProtocol::default();
        let t = Instant::now();
        assert_eq!(decides(&mut p, t, true), CloseDecision::Ask);
        assert_eq!(
            decides(&mut p, t + Duration::from_secs(1), true),
            CloseDecision::Ask
        );
        assert_eq!(
            decides(&mut p, t + CLOSE_ACK_TIMEOUT, true),
            CloseDecision::Allow
        );

        let mut p = CloseProtocol::default();
        assert_eq!(decides(&mut p, t, true), CloseDecision::Ask);
        assert_eq!(
            decides(&mut p, t + Duration::from_millis(300), false),
            CloseDecision::Allow
        );
    }

    /// With the UI listening every request is asked, even with nothing the core knows of (a preference waiting its
    /// 150 ms, a typed field): the predicate is not even consulted.
    #[test]
    fn with_the_ui_listening_every_request_asks_and_the_predicate_is_not_used() {
        let mut p = CloseProtocol::default();
        p.ack();
        let t = Instant::now();
        assert_eq!(
            p.decides(t, || panic!("the UI decides, not the predicate")),
            CloseDecision::Ask
        );
    }

    /// The UI acknowledged the previous request (its dialog is open): a second X asks again, however late. Never
    /// forced while acknowledged.
    #[test]
    fn an_acknowledged_request_is_never_forced() {
        let mut p = CloseProtocol::default();
        p.ack();
        let t = Instant::now();
        assert_eq!(decides(&mut p, t, true), CloseDecision::Ask);
        p.ack();
        for later in [1, 10, 600] {
            assert_eq!(
                decides(&mut p, t + Duration::from_secs(later), true),
                CloseDecision::Ask
            );
            p.ack();
        }
    }

    /// The UI stops answering (renderer hung): presses within the timeout of the FIRST unacknowledged one still ask
    /// (pressing again does not extend it); the first one after it closes, whatever is pending.
    #[test]
    fn an_unacknowledged_request_lets_close_after_the_timeout() {
        let mut p = CloseProtocol::default();
        p.ack();
        let t = Instant::now();
        assert_eq!(decides(&mut p, t, true), CloseDecision::Ask);
        assert_eq!(
            decides(&mut p, t + Duration::from_secs(2), true),
            CloseDecision::Ask
        );
        assert_eq!(
            decides(&mut p, t + Duration::from_secs(4), true),
            CloseDecision::Ask
        );
        assert_eq!(
            decides(&mut p, t + CLOSE_ACK_TIMEOUT, true),
            CloseDecision::Allow
        );
        assert_eq!(
            decides(&mut p, t + CLOSE_ACK_TIMEOUT, false),
            CloseDecision::Allow
        );
    }

    /// A late acknowledgement (the UI came back, or a reloaded page announced itself) resets the clock.
    #[test]
    fn an_acknowledgement_resets_the_clock() {
        let mut p = CloseProtocol::default();
        p.ack();
        let t = Instant::now();
        assert_eq!(decides(&mut p, t, true), CloseDecision::Ask);
        p.ack();
        let t2 = t + CLOSE_ACK_TIMEOUT + Duration::from_secs(1);
        assert_eq!(decides(&mut p, t2, true), CloseDecision::Ask);
        assert_eq!(
            decides(&mut p, t2 + Duration::from_secs(1), true),
            CloseDecision::Ask
        );
    }

    /// The same through `AppState`, with the real predicate: before the announcement an untouched core closes and unsaved
    /// changes ask; after it, it always asks; and the acknowledgement does not wait for a busy core.
    #[test]
    fn app_state_close_decision_uses_the_predicate_only_until_the_ui_listens() {
        let b = Bench::connected();
        let t = Instant::now();
        assert_eq!(b.state.decides_close(t), CloseDecision::Allow);
        {
            let mut n = b.state.lock().unwrap();
            n.new_standalone_profile(pc("Touched")).unwrap();
            let revision = n.revision();
            n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
                .unwrap();
        }
        assert_eq!(b.state.decides_close(t), CloseDecision::Ask);
        assert_eq!(
            b.state.decides_close(t + CLOSE_ACK_TIMEOUT),
            CloseDecision::Allow
        );

        let b = Bench::connected();
        b.state.ack_close_request();
        // The UI is listening: even with nothing the core knows of, it asks. With the core busy, the decision does not
        // wait for it and neither does the acknowledgement.
        let guard = b.state.lock().unwrap();
        let before = Instant::now();
        assert_eq!(b.state.decides_close(t), CloseDecision::Ask);
        b.state.ack_close_request();
        assert!(before.elapsed() < CLOSE_WAIT, "{:?}", before.elapsed());
        drop(guard);
        assert_eq!(
            b.state.decides_close(t + CLOSE_ACK_TIMEOUT * 2),
            CloseDecision::Ask
        );
    }

    #[test]
    fn exiting_returns_the_controller_to_what_is_saved() {
        let b = Bench::connected();
        {
            let mut n = b.state.lock().unwrap();
            n.new_standalone_profile(pc("Touched")).unwrap();
            let revision = n.revision();
            n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
                .unwrap();
            assert!(n.has_changes());
        }
        assert!(
            !b.sim.lock().unwrap().staged().written.is_empty(),
            "the change is being tried on the controller"
        );
        assert!(!b.state.exiting());

        tauri::async_runtime::block_on(b.state.close_for_exit()).unwrap();

        assert!(b.state.exiting(), "the background threads have to stop");
        assert!(!b.state.lock().unwrap().has_changes());
        let p = b.sim.lock().unwrap().staged();
        assert!(p.written.is_empty() && p.deleted.is_empty(), "{p:?}");
    }

    #[test]
    fn on_exit_the_poisoned_lock_does_not_panic() {
        let b = Bench::new();
        b.state.close_on_exit();
        assert!(b.state.exiting());

        let b = Bench::new();
        b.poison();
        b.state.close_on_exit();
        assert!(b.state.exiting());
        // The exit command returns the error, but marks that the app is exiting (the app exits anyway).
        let r = tauri::async_runtime::block_on(b.state.close_for_exit());
        assert_eq!(r.unwrap_err().kind(), CoreErrorKind::Internal);
    }

    // ----------------------------------------------- the contract with the UI (over IPC)

    struct Ipc {
        // The app has to stay alive while it is invoked.
        _app: App<MockRuntime>,
        window: WebviewWindow<MockRuntime>,
        b: Bench,
    }

    impl Ipc {
        fn new() -> Self {
            Self::with(Bench::connected())
        }

        fn with(b: Bench) -> Self {
            Self::with_language(b, StartupLanguage(None))
        }

        /// Same, with what the launch asked for the language (`--language` or `CONFIGURATOR_LANGUAGE`).
        fn with_language(b: Bench, language: StartupLanguage) -> Self {
            let app = mock_builder()
                .manage(b.state.clone())
                .manage(language)
                .invoke_handler(handler())
                .build(mock_context(noop_assets()))
                .unwrap();
            let window = WebviewWindowBuilder::new(&app, "main", Default::default())
                .build()
                .unwrap();
            Self {
                _app: app,
                window,
                b,
            }
        }

        /// Invokes a command the way the UI's `invoke()` would, with the arguments in JSON. An edit that names a row or a
        /// mode and does not say which `revision` it comes from gets the current view's, as the UI sends it; the tests
        /// of a stale revision give theirs.
        fn invoke(&self, command: &str, mut args: Value) -> Result<Value, Value> {
            if NAMES_ROWS_OR_MODES.contains(&command)
                && let Some(fields) = args.as_object_mut()
                && !fields.contains_key("revision")
            {
                let revision = self.invoke("view", json!({}))?["revision"].clone();
                fields.insert("revision".into(), revision.as_u64().unwrap_or(0).into());
            }
            let url = if cfg!(any(windows, target_os = "android")) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            };
            get_ipc_response(
                &self.window,
                InvokeRequest {
                    cmd: command.into(),
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: url.parse().unwrap(),
                    body: InvokeBody::Json(args),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_string(),
                },
            )
            .map(|body| body.deserialize::<Value>().unwrap())
        }

        fn ok(&self, command: &str, args: Value) -> Value {
            self.invoke(command, args)
                .unwrap_or_else(|e| panic!("{command} failed: {e}"))
        }

        fn err(&self, command: &str, args: Value) -> Value {
            self.invoke(command, args)
                .expect_err(&format!("{command} should fail"))
        }
    }

    /// The commands that name a row or a mode by its number, and so take the `revision` of the view they come from.
    const NAMES_ROWS_OR_MODES: [&str; 14] = [
        "assign",
        "set_action",
        "set_output_at",
        "set_function_at",
        "set_note_at",
        "remove_row",
        "add_output",
        "move_row",
        "set_mode_setting",
        "remove_mode_setting",
        "edit_sheet",
        "duplicate_mode",
        "rename_mode",
        "remove_mode",
    ];

    /// A core error reaches the UI as `{kind, text}`, and with `cause` (an object with its `kind`) when the UI can explain it.
    fn is_error_with_kind(e: &Value, kind: &str) {
        assert_eq!(e["kind"], kind, "{e}");
        assert!(e["text"].as_str().is_some_and(|t| !t.is_empty()), "{e}");
        let fields = e.as_object().unwrap();
        match fields.get("cause") {
            None => assert_eq!(fields.len(), 2, "{e}"),
            Some(cause) => {
                assert_eq!(fields.len(), 3, "{e}");
                assert!(cause["kind"].as_str().is_some_and(|c| !c.is_empty()), "{e}");
            }
        }
    }

    #[test]
    fn ipc_queries() {
        let i = Ipc::new();
        let m = i.ok("controller_state", json!({}));
        assert_eq!(m["kind"], "connected");
        assert_eq!(m["board"], "rev04b");
        assert_eq!(i.ok("has_changes", json!({})), false);
        assert_eq!(i.ok("view", json!({})), Value::Null);
        assert_eq!(i.ok("open_profile", json!({})), Value::Null);
        assert_eq!(i.ok("standalone_profiles", json!({})), json!([]));
        // Without Steam: neither games nor cover art.
        assert_eq!(i.ok("games", json!({})), json!([]));
        assert_eq!(i.ok("cover", json!({"appid": 42})), Value::Null);
        assert_eq!(i.ok("reload_if_changed", json!({})), Value::Null);
    }

    #[test]
    fn ipc_errors_with_kind_and_text() {
        let i = Ipc::new();
        is_error_with_kind(
            &i.err(
                "remove_row",
                json!({"mode": 1, "row": 4, "input": "mp_left_puff"}),
            ),
            "no_open_profile",
        );
        is_error_with_kind(
            &i.err("save", json!({"confirmReplace": false})),
            "no_open_profile",
        );
        is_error_with_kind(&i.err("open_game", json!({"appid": 7})), "game_not_found");
        is_error_with_kind(
            &i.err("export_profile", json!({"path": "x.csv", "format": "csv"})),
            "no_open_profile",
        );
        is_error_with_kind(
            &i.err("open_standalone_profile", json!({"file": "..\\bad.csv"})),
            "profile",
        );
    }

    #[test]
    fn ipc_edit_try_and_save() {
        let i = Ipc::new();

        let v = i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("My profile")}),
        );
        assert!(
            v["modes"][0]["rows"]
                .as_array()
                .is_some_and(|f| !f.is_empty()),
            "{v}"
        );
        assert_eq!(i.ok("open_profile", json!({})), "My_profile.csv");
        assert_eq!(i.ok("view", json!({})), v);
        assert_eq!(i.ok("has_changes", json!({})), false);

        // Edit: the new view comes back, the changes stay unsaved and the controller tests them.
        let v = i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N", "action": "jump"}),
        );
        let left = v["modes"][0]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["inputs"] == json!(["mp_left_puff"]))
            .unwrap()["row"]
            .clone();
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N", "action": null}),
        );
        let v = i.ok(
            "set_pref",
            json!({"name": "sip_puff_threshold", "value": 45}),
        );
        let pref = v["prefs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["name"] == "sip_puff_threshold")
            .unwrap();
        assert_eq!(pref["value"], 45);
        i.ok(
            "remove_row",
            json!({"mode": 1, "row": left, "input": "mp_left_puff"}),
        );
        i.ok("convert_to_xbox", json!({}));
        assert_eq!(i.ok("has_changes", json!({})), true);
        assert!(!i.b.sim.lock().unwrap().staged().written.is_empty());

        // Discard: the controller returns to what was saved.
        i.ok("discard", json!({}));
        assert_eq!(i.ok("has_changes", json!({})), false);
        assert!(i.b.sim.lock().unwrap().staged().written.is_empty());

        // Save: `confirmReplace` in camelCase, as the UI sends it.
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N"}),
        );
        assert_eq!(
            i.ok("save", json!({"confirmReplace": false})),
            json!({"kind": "done"})
        );
        assert_eq!(i.ok("has_changes", json!({})), false);
        assert!(
            i.b.sim
                .lock()
                .unwrap()
                .flash()
                .contains_key("My_profile.csv")
        );
        assert!(
            i.b.tmp
                .path()
                .join("Profiles")
                .join("My_profile.csv")
                .is_file()
        );

        // Reopen the profile with no game from the list. The command creates it for PC and without its own cover.
        let free = i.ok("standalone_profiles", json!({}));
        assert_eq!(
            free,
            json!([{"file": "My_profile.csv", "name": "My profile", "platform": "pc", "own_cover": false}])
        );
        i.ok("open_standalone_profile", json!({"file": "My_profile.csv"}));
        assert_eq!(
            i.ok("controller_state", json!({}))["profile"],
            "My_profile.csv"
        );
    }

    // ------------------------------------------------ the profile's details (name, platform and own cover)

    /// A profile created, edited and read back through the commands, as the "Profile details" dialog does it.
    #[test]
    fn profile_details_through_the_commands() {
        let (b, _) = bench_with_settings();
        let png = b.path("cover.png");
        fs::write(&png, PNG).unwrap();
        let text = b.path("not_an_image.png");
        fs::write(&text, b"I am not an image").unwrap();
        let i = Ipc::with(b);
        assert_eq!(i.ok("last_platform", json!({})), Value::Null);

        i.ok(
            "new_standalone_profile",
            json!({"details": {"name": "Mario", "platform": "switch", "cover": null}}),
        );
        assert_eq!(i.ok("open_profile", json!({})), "Mario.csv");
        assert_eq!(
            i.ok("standalone_profiles", json!({})),
            json!([{"file": "Mario.csv", "name": "Mario", "platform": "switch", "own_cover": false}])
        );
        assert_eq!(i.ok("last_platform", json!({})), "switch");

        // The details are edited with the profile open; the cover is kept (it has none).
        assert_eq!(
            i.ok(
                "set_profile_details",
                json!({"file": "Mario.csv", "details": {"name": "Mario Kart", "platform": "switch", "cover": {"kind": "keep"}}}),
            ),
            Value::Null
        );
        assert_eq!(
            i.ok("standalone_profiles", json!({}))[0]["name"],
            "Mario Kart"
        );
        assert_eq!(
            i.ok("profile_cover", json!({"file": "Mario.csv"})),
            Value::Null
        );
        assert_eq!(i.ok("last_platform", json!({})), "switch");

        // The preview and the own cover arrive as `data:` URLs.
        let preview = i.ok("cover_preview", json!({"path": png}));
        assert_eq!(
            preview,
            format!("data:image/png;base64,{}", STANDARD.encode(PNG))
        );
        i.ok(
            "set_profile_details",
            json!({"file": "Mario.csv", "details": {"name": "Mario Kart", "platform": "xbox", "cover": {"kind": "set", "path": png}}}),
        );
        assert_eq!(i.ok("profile_cover", json!({"file": "Mario.csv"})), preview);
        assert_eq!(
            i.ok("standalone_profiles", json!({}))[0],
            json!({"file": "Mario.csv", "name": "Mario Kart", "platform": "xbox", "own_cover": true})
        );
        assert_eq!(i.ok("last_platform", json!({})), "xbox");
        i.ok(
            "set_profile_details",
            json!({"file": "Mario.csv", "details": {"name": "Mario Kart", "platform": "xbox", "cover": {"kind": "remove"}}}),
        );
        assert_eq!(
            i.ok("profile_cover", json!({"file": "Mario.csv"})),
            Value::Null
        );

        // What is refused arrives with its reason as data, and changes nothing.
        let refused = |e: Value, reason: Value| {
            is_error_with_kind(&e, "profile");
            assert_eq!(
                e["cause"],
                json!({"kind": "profile_data", "reason": reason}),
                "{e}"
            );
        };
        refused(
            i.err("cover_preview", json!({"path": text})),
            json!({"code": "cover_not_image"}),
        );
        refused(
            i.err(
                "set_profile_details",
                json!({"file": "Mario.csv", "details": {"name": " ", "platform": "xbox", "cover": {"kind": "keep"}}}),
            ),
            json!({"code": "empty_name"}),
        );
        refused(
            i.err(
                "set_profile_details",
                json!({"file": "Mario.csv", "details": {"name": "Mario Kart", "platform": null, "cover": {"kind": "keep"}}}),
            ),
            json!({"code": "platform_removed"}),
        );
        refused(
            i.err(
                "new_standalone_profile",
                json!({"details": {"name": "x".repeat(101), "platform": "pc", "cover": null}}),
            ),
            json!({"code": "name_too_long", "max": 100}),
        );
        assert_eq!(
            i.ok("standalone_profiles", json!({})),
            json!([{"file": "Mario.csv", "name": "Mario Kart", "platform": "xbox", "own_cover": false}])
        );
        // Deleting the open profile closes it and answers with its copy's path; one that is not there is the disk's error.
        let copy = i.ok(
            "delete_profile",
            json!({"file": "Mario.csv", "discardChanges": false}),
        );
        assert!(
            copy.as_str().is_some_and(|c| c.contains("Mario.deleted.")),
            "{copy}"
        );
        assert_eq!(i.ok("open_profile", json!({})), Value::Null);
        assert_eq!(i.ok("standalone_profiles", json!({})), json!([]));
        is_error_with_kind(
            &i.err(
                "delete_profile",
                json!({"file": "Mario.csv", "discardChanges": true}),
            ),
            "io",
        );
        // Without its details a profile cannot be created, and a platform that does not exist does not reach the core.
        assert!(
            i.invoke("new_standalone_profile", json!({"name": "Old"}))
                .is_err()
        );
        assert!(
            i.invoke(
                "new_standalone_profile",
                json!({"details": {"name": "Old", "platform": "ps6", "cover": null}})
            )
            .is_err()
        );
    }

    /// Importing with nothing open creates the profile with the dialog's details; without them (`null`), as before, with
    /// the file's name and no platform.
    #[test]
    fn importing_with_and_without_details() {
        // A QuadStick file to import, exported by another app (with nothing of its own open afterwards).
        let text = {
            let i = Ipc::new();
            i.ok(
                "new_standalone_profile",
                json!({"details": pc_json("Source")}),
            );
            let csv = i.b.path("source.csv");
            i.ok("export_profile", json!({"path": csv, "format": "csv"}));
            fs::read(&csv).unwrap()
        };
        let imports = || {
            let i = Ipc::new();
            let csv = i.b.path("Racing_PS4.csv");
            fs::write(&csv, &text).unwrap();
            (i, csv)
        };

        let (i, csv) = imports();
        let report = i.ok(
            "import_profile",
            json!({"path": csv, "details": {"name": "Racing", "platform": "ps5", "cover": null}}),
        );
        assert!(report["modes"].is_array(), "{report}");
        assert_eq!(i.ok("open_profile", json!({})), "Racing.csv");
        assert_eq!(
            i.ok("standalone_profiles", json!({})),
            json!([{"file": "Racing.csv", "name": "Racing", "platform": "ps5", "own_cover": false}])
        );

        let (i, csv) = imports();
        i.ok("import_profile", json!({"path": csv, "details": null}));
        assert_eq!(i.ok("open_profile", json!({})), "Racing_PS4.csv");
        assert_eq!(
            i.ok("standalone_profiles", json!({})),
            json!([{"file": "Racing_PS4.csv", "name": "Racing PS4", "platform": null, "own_cover": false}])
        );

        // With a profile open the details are not used: it keeps its own.
        let (i, csv) = imports();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Mine")}),
        );
        i.ok(
            "import_profile",
            json!({"path": csv, "details": {"name": "Racing", "platform": "ps5", "cover": null}}),
        );
        assert_eq!(i.ok("open_profile", json!({})), "Mine.csv");
        assert_eq!(
            i.ok("standalone_profiles", json!({})),
            json!([{"file": "Mine.csv", "name": "Mine", "platform": "pc", "own_cover": false}])
        );
    }

    // ------------------------------------------------ the profiles folder

    #[test]
    fn ipc_the_profiles_folder_is_queried_and_changed() {
        let i = Ipc::new();
        let old = i.b.path("Profiles");
        assert_eq!(
            i.ok("profiles_folder", json!({})),
            json!({"path": old, "origin": "default", "can_change": true, "notice": null})
        );

        let another = i.b.path("Another folder");
        let new_one = i.ok("change_profiles_folder", json!({"path": another}));
        assert_eq!(
            new_one,
            json!({"path": another, "origin": "setting", "can_change": true, "notice": null})
        );
        assert_eq!(i.ok("profiles_folder", json!({})), new_one);
        assert!(another.is_dir());

        // What is created from now on goes to the new folder; the old stays where it was.
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("In the other")}),
        );
        assert!(another.join("In_the_other.csv").is_file());
        assert!(!old.join("In_the_other.csv").exists());
    }

    /// The notice about the saved choice (damaged settings, a path that is not valid…) travels in the folder
    /// view, and goes away on choosing another.
    #[test]
    fn ipc_the_folder_notice_travels_in_the_view_and_goes_away_on_changing_it() {
        let b = Bench::with_paths(|mut r| {
            r.folder_notice = Some(app_core::FolderNotice::Unreadable { default_used: true });
            r
        });
        let i = Ipc::with(b);
        assert_eq!(
            i.ok("profiles_folder", json!({}))["notice"],
            json!({"code": "unreadable", "default_used": true})
        );
        let another = i.b.path("Another folder");
        let new_one = i.ok("change_profiles_folder", json!({"path": another}));
        assert_eq!(new_one["notice"], serde_json::Value::Null);
        assert_eq!(
            i.ok("profiles_folder", json!({}))["notice"],
            serde_json::Value::Null
        );
    }

    #[test]
    fn ipc_the_chosen_folder_is_saved_in_settings() {
        let b = Bench::with_paths(|mut r| {
            r.settings = Some(r.backups.with_file_name("data").join("settings.json"));
            r
        });
        let settings = b.path("data").join("settings.json");
        let i = Ipc::with(b);
        let another = i.b.path("Saved");
        i.ok("change_profiles_folder", json!({"path": another}));
        let v: Value = serde_json::from_slice(&fs::read(&settings).unwrap()).unwrap();
        assert_eq!(
            v,
            json!({"version": 1, "profiles_folder": another.to_string_lossy()})
        );
    }

    // ------------------------------------------- the interface language (translations plan P2)

    fn bench_with_settings() -> (Bench, PathBuf) {
        let b = Bench::with_paths(|mut r| {
            r.settings = Some(r.backups.with_file_name("data").join("settings.json"));
            r
        });
        let settings = b.path("data").join("settings.json");
        (b, settings)
    }

    #[test]
    fn ipc_the_initial_language_carries_the_argument_and_the_saved_one() {
        let (b, settings) = bench_with_settings();
        let i = Ipc::with_language(b, StartupLanguage(Some("es".into())));
        assert_eq!(
            i.ok("initial_language", json!({})),
            json!({"argument": "es", "saved": null})
        );
        i.ok("set_language", json!({"code": "en"}));
        assert_eq!(
            i.ok("initial_language", json!({})),
            json!({"argument": "es", "saved": "en"})
        );
        let v: Value = serde_json::from_slice(&fs::read(&settings).unwrap()).unwrap();
        assert_eq!(
            v,
            json!({"version": 1, "profiles_folder": null, "language": "en"})
        );
        // `null` is «follow the system»: the field goes.
        i.ok("set_language", json!({"code": null}));
        assert_eq!(
            i.ok("initial_language", json!({})),
            json!({"argument": "es", "saved": null})
        );
        let v: Value = serde_json::from_slice(&fs::read(&settings).unwrap()).unwrap();
        assert_eq!(v, json!({"version": 1, "profiles_folder": null}));
    }

    #[test]
    fn ipc_without_an_argument_the_initial_language_carries_nothing() {
        let i = Ipc::new();
        assert_eq!(
            i.ok("initial_language", json!({})),
            json!({"argument": null, "saved": null})
        );
    }

    #[test]
    fn ipc_the_language_and_the_folder_do_not_overwrite_each_other_in_settings() {
        let (b, settings) = bench_with_settings();
        let i = Ipc::with(b);
        i.ok("set_language", json!({"code": "es"}));
        let another = i.b.path("Saved");
        i.ok("change_profiles_folder", json!({"path": another}));
        let v: Value = serde_json::from_slice(&fs::read(&settings).unwrap()).unwrap();
        assert_eq!(
            v,
            json!({"version": 1, "profiles_folder": another.to_string_lossy(), "language": "es"})
        );
    }

    #[test]
    fn ipc_setting_a_language_without_code_shape_fails_without_writing() {
        let (b, settings) = bench_with_settings();
        let i = Ipc::with(b);
        is_error_with_kind(&i.err("set_language", json!({"code": "../x"})), "io");
        assert!(!settings.exists());
        // Something that is not text, or no argument at all: Tauri rejects it before it reaches the core.
        assert!(i.invoke("set_language", json!({"code": 5})).is_err());
    }

    #[test]
    fn ipc_changing_the_folder_with_unsaved_changes_fails_without_touching_anything() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("With changes")}),
        );
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N"}),
        );
        let another = i.b.path("Other");
        is_error_with_kind(
            &i.err("change_profiles_folder", json!({"path": another})),
            "pending_changes",
        );
        assert!(!another.exists());
        assert_eq!(i.ok("open_profile", json!({})), "With_changes.csv");
        assert_eq!(i.ok("profiles_folder", json!({}))["origin"], "default");
    }

    #[test]
    fn ipc_a_folder_locked_at_start_up_is_shown_and_not_changed() {
        let b = Bench::with_paths(|mut r| {
            r.profiles_origin = app_core::FolderOrigin::Argument;
            r
        });
        let i = Ipc::with(b);
        let v = i.ok("profiles_folder", json!({}));
        assert_eq!(v["origin"], "argument");
        assert_eq!(v["can_change"], false);
        let another = i.b.path("Other");
        is_error_with_kind(
            &i.err("change_profiles_folder", json!({"path": another})),
            "folder",
        );
        assert!(!another.exists());
    }

    #[test]
    fn ipc_changing_the_folder_with_a_path_that_is_not_valid() {
        let i = Ipc::new();
        // With no path, or with something that is not a path: Tauri rejects it before it reaches the core.
        assert!(i.invoke("change_profiles_folder", json!({})).is_err());
        assert!(
            i.invoke("change_profiles_folder", json!({"path": 5}))
                .is_err()
        );
        assert!(
            i.invoke("change_profiles_folder", json!({"path": null}))
                .is_err()
        );
        // A path that arrives but is not valid is rejected by the core, with its text.
        for path in ["relative", "", "  ", "\\\\server\\folder"] {
            is_error_with_kind(
                &i.err("change_profiles_folder", json!({"path": path})),
                "folder",
            );
        }
        assert_eq!(i.ok("profiles_folder", json!({}))["origin"], "default");
    }

    #[test]
    fn ipc_without_a_controller_saving_says_no_controller() {
        let b = Bench::new();
        b.sim.lock().unwrap().unplug();
        let i = Ipc::with(b);
        i.b.state.lock().unwrap().poll();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Alone")}),
        );
        assert_eq!(
            i.ok("save", json!({"confirmReplace": false})),
            json!({"kind": "no_controller"})
        );
        is_error_with_kind(&i.err("zero", json!({})), "no_controller");
        is_error_with_kind(&i.err("calibrate_joystick", json!({})), "no_controller");
        is_error_with_kind(
            &i.err("set_led_brightness", json!({"value": 30, "save": true})),
            "no_controller",
        );
    }

    /// «Save on the PC»: without a controller, `save_on_pc` (with `confirmReplace` in camelCase, as the UI sends it) writes
    /// the profile to the PC alone and leaves nothing unsaved.
    #[test]
    fn ipc_without_a_controller_save_on_pc_writes_the_profile() {
        let b = Bench::new();
        b.sim.lock().unwrap().unplug();
        let i = Ipc::with(b);
        i.b.state.lock().unwrap().poll();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Alone")}),
        );
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N"}),
        );
        assert_eq!(
            i.ok("save", json!({"confirmReplace": false})),
            json!({"kind": "no_controller"})
        );
        assert_eq!(
            i.ok("save_on_pc", json!({"confirmReplace": false})),
            json!({"kind": "saved_on_pc"})
        );
        assert_eq!(i.ok("has_changes", json!({})), false);
    }

    /// The LED brightness from the "Controller" screen: with no open profile it is shown and saved, `controller_state`
    /// says it, and with a profile under test it is refused.
    #[test]
    fn ipc_led_brightness() {
        let i = Ipc::new();
        assert_eq!(
            i.ok("set_led_brightness", json!({"value": 30, "save": false})),
            Value::Null
        );
        assert_eq!(
            i.ok("controller_state", json!({}))["led_brightness"],
            json!({"value": 30, "own": null, "blocked": null})
        );
        i.ok("set_led_brightness", json!({"value": 40, "save": true}));
        assert!(i.b.sim.lock().unwrap().flash().contains_key("prefs.csv"));
        // Both arguments are required: Tauri rejects the call before it reaches the core.
        assert!(
            i.invoke("set_led_brightness", json!({"value": 30}))
                .is_err()
        );
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Tested")}),
        );
        i.ok("try_on_controller", json!({}));
        assert_eq!(
            i.ok("controller_state", json!({}))["led_brightness"]["blocked"],
            "under_test"
        );
        is_error_with_kind(
            &i.err("set_led_brightness", json!({"value": 30, "save": true})),
            "under_test",
        );
    }

    #[test]
    fn ipc_files_import_export_and_diagnostics() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Round trip")}),
        );
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N"}),
        );

        let csv = i.b.path("round.csv");
        let xlsx = i.b.path("round.xlsx");
        i.ok("export_profile", json!({"path": csv, "format": "csv"}));
        i.ok("export_profile", json!({"path": xlsx, "format": "xlsx"}));
        assert!(
            fs::read_to_string(&csv)
                .unwrap()
                .contains("QuadStick Configuration")
        );
        assert!(fs::metadata(&xlsx).unwrap().len() > 0);
        // A format that is neither `csv` nor `xlsx` does not reach the core.
        assert!(
            i.invoke("export_profile", json!({"path": csv, "format": "pdf"}))
                .is_err()
        );

        i.ok("discard", json!({}));
        let report = i.ok("import_profile", json!({"path": csv}));
        for key in ["modes", "problems"] {
            assert!(report[key].is_array(), "{key} is missing: {report}");
        }
        assert_eq!(
            i.ok("has_changes", json!({})),
            true,
            "importing leaves unsaved changes"
        );
        is_error_with_kind(
            &i.err("import_profile", json!({"path": csv})),
            "pending_changes",
        );

        let diag = i.b.path("diagnostics.txt");
        i.ok("diagnostics", json!({"path": diag}));
        assert!(
            fs::read_to_string(&diag)
                .unwrap()
                .contains("Diagnostics report")
        );
        is_error_with_kind(
            &i.err(
                "diagnostics",
                json!({"path": i.b.path("does_not_exist").join("d.txt")}),
            ),
            "io",
        );

        i.ok("zero", json!({}));
        i.ok("calibrate_joystick", json!({}));
    }

    /// «Try on the controller»: the view carries where the profile stands, and the command sends it to the
    /// controller without saving it.
    #[test]
    fn ipc_try_on_controller_tries_the_profile_without_saving_it() {
        let i = Ipc::new();
        // With no open profile there is nothing to test.
        is_error_with_kind(&i.err("try_on_controller", json!({})), "no_open_profile");

        // The controller stores another file's profile: opening sends nothing, and the view says so.
        i.ok("new_standalone_profile", json!({"details": pc_json("old")}));
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N"}),
        );
        i.ok("save", json!({"confirmReplace": false}));
        assert!(i.b.sim.lock().unwrap().flash().contains_key("old.csv"));
        let v = i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("My profile")}),
        );
        assert_eq!(
            v["on_controller"],
            json!({"kind": "other", "file": "old.csv", "name": "old"})
        );
        assert_eq!(i.ok("view", json!({}))["on_controller"], v["on_controller"]);
        assert_eq!(i.ok("has_changes", json!({})), false);
        assert!(i.b.sim.lock().unwrap().staged().written.is_empty());

        // The command takes no arguments, tests it on the controller and saves nothing.
        let v = i.ok("try_on_controller", json!({}));
        assert_eq!(v["on_controller"], json!({"kind": "trying"}));
        assert_eq!(i.ok("has_changes", json!({})), true);
        let p = i.b.sim.lock().unwrap().staged();
        assert_eq!(p.written, ["My_profile.csv", "prefs.csv"]);
        assert_eq!(p.deleted, ["old.csv"]);
        assert!(
            !i.b.sim
                .lock()
                .unwrap()
                .flash()
                .contains_key("My_profile.csv")
        );

        // Discard returns the controller to what it had, and the view to «another profile».
        let v = i.ok("discard", json!({}));
        assert_eq!(v["on_controller"]["kind"], "other");
        assert_eq!(i.ok("has_changes", json!({})), false);

        // Test and save (the controller stores another game's profile: confirmation is needed).
        i.ok("try_on_controller", json!({}));
        assert_eq!(
            i.ok("save", json!({"confirmReplace": true})),
            json!({"kind": "done"})
        );
        assert_eq!(
            i.ok("view", json!({}))["on_controller"],
            json!({"kind": "saved"})
        );
    }

    // ------------- the profile's advanced settings: rows of the profile's Preferences sheet

    /// The parameter `key` of the JSON view of the advanced settings.
    fn param_json(v: &Value, key: &str) -> Value {
        v["groups"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|g| g["params"].as_array().unwrap())
            .find(|p| p["key"] == key)
            .unwrap_or_else(|| panic!("there is no {key} in {v}"))
            .clone()
    }

    /// Opens a profile with no game (the advanced settings belong to the open profile).
    fn with_profile(i: &Ipc) {
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("My profile")}),
        );
    }

    #[test]
    fn ipc_advanced_without_an_open_profile_says_there_is_nothing_and_the_edit_commands_fail() {
        let i = Ipc::new();
        let v = i.ok("advanced", json!({}));
        assert_eq!(v["open_profile"], false);
        assert_eq!(v["groups"], json!([]));
        assert_eq!(v["has_own_values"], false);
        assert_eq!(v["saved"], true);
        assert_eq!(v["warnings"], json!([]));
        for (command, args) in [
            ("set_advanced", json!({"key": "joy.dz", "value": 0.1})),
            ("ps1_trigger_preset", json!({})),
            ("reset_advanced", json!({"scope": {"all": true}})),
        ] {
            is_error_with_kind(&i.err(command, args), "no_open_profile");
        }
        assert_eq!(i.ok("has_changes", json!({})), false);
    }

    /// The preference `name` of the view a command returns.
    fn pref_of<'a>(view: &'a Value, name: &str) -> &'a Value {
        view["prefs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["name"] == name)
            .unwrap_or_else(|| panic!("there is no {name}"))
    }

    #[test]
    fn ipc_the_sensitivity_is_the_games_by_default_and_the_controllers_can_be_requested() {
        let i = Ipc::new();
        // With no open profile nothing is edited in any scope.
        for args in [
            json!({"name": "sip_puff_threshold", "value": 50}),
            json!({"name": "sip_puff_threshold", "value": 50, "scope": "game"}),
            json!({"name": "sip_puff_threshold", "value": 50, "scope": "controller"}),
        ] {
            is_error_with_kind(&i.err("set_pref", args), "no_open_profile");
        }
        is_error_with_kind(
            &i.err("reset_pref", json!({"name": "sip_puff_threshold"})),
            "no_open_profile",
        );
        with_profile(&i);
        // By default it is the game's: a row of the profile.
        let v = i.ok(
            "set_pref",
            json!({"name": "sip_puff_threshold", "value": 50}),
        );
        let p = pref_of(&v, "sip_puff_threshold");
        assert_eq!(
            (p["value"].clone(), p["origin"].clone()),
            (json!(50), json!("game"))
        );
        assert_eq!(p["controller_value"], 40);
        assert_eq!(p["default_value"], 40);
        assert_eq!(p["controller_factory_value"], true);
        // In the controller scope the default value changes, not this game's effective one (which has a row).
        let v = i.ok(
            "set_pref",
            json!({"name": "sip_puff_threshold", "value": 55, "scope": "controller"}),
        );
        let p = pref_of(&v, "sip_puff_threshold");
        assert_eq!(
            (p["value"].clone(), p["controller_value"].clone()),
            (json!(50), json!(55))
        );
        assert_eq!(p["controller_factory_value"], false);
        // Resetting in the game removes the row and inherits the controller's; on the controller, it goes back to factory.
        let v = i.ok(
            "reset_pref",
            json!({"name": "sip_puff_threshold", "scope": "game"}),
        );
        let p = pref_of(&v, "sip_puff_threshold");
        assert_eq!(
            (p["value"].clone(), p["origin"].clone()),
            (json!(55), json!("controller"))
        );
        let v = i.ok(
            "reset_pref",
            json!({"name": "sip_puff_threshold", "scope": "controller"}),
        );
        assert_eq!(pref_of(&v, "sip_puff_threshold")["controller_value"], 40);
        // Errors arrive with their type, and a scope that does not exist fails without touching anything.
        is_error_with_kind(
            &i.err(
                "set_pref",
                json!({"name": "sip_puff_threshold_soft", "value": 39}),
            ),
            "profile",
        );
        assert!(
            i.invoke(
                "set_pref",
                json!({"name": "sip_puff_threshold", "value": 50, "scope": "other"})
            )
            .is_err()
        );
    }

    #[test]
    fn ipc_keep_controller_values_requires_a_profile_and_without_conflicts_gives_the_view_as_is() {
        let i = Ipc::new();
        is_error_with_kind(
            &i.err("keep_controller_values", json!({})),
            "no_open_profile",
        );
        with_profile(&i);
        let before = i.ok("view", json!({}));
        let v = i.ok("keep_controller_values", json!({}));
        assert_eq!(v, before);
        assert_eq!(v["controller_dirty"], false);
        // A change to the controller's values that conflicts with nothing stays as it was.
        i.ok(
            "set_pref",
            json!({"name": "sip_puff_maximum", "value": 90, "scope": "controller"}),
        );
        let with_change = i.ok("view", json!({}));
        assert_eq!(i.ok("keep_controller_values", json!({})), with_change);
        assert_eq!(with_change["controller_dirty"], true);
    }

    #[test]
    fn ipc_advanced_with_a_profile_is_queried_edited_and_saved_with_the_profile() {
        let i = Ipc::new();
        with_profile(&i);
        let v = i.ok("advanced", json!({}));
        assert_eq!(v["open_profile"], true);
        assert_eq!(v["groups"].as_array().unwrap().len(), 6);
        assert_eq!(v["has_own_values"], false);
        assert_eq!(v["saved"], true);
        assert_eq!(v["warnings"], json!([]));
        assert_eq!(v["groups"][0]["group"], json!({"kind": "sensor", "n": 1}));
        // No title: the screen writes it from its catalog by the group (phase 5 R1).
        assert!(v["groups"][0].get("title").is_none());
        assert_eq!(v["groups"][4]["group"], json!({"kind": "joystick"}));
        assert_eq!(v["groups"][5]["group"], json!({"kind": "auto_zero"}));
        let p = param_json(&v, "ps2.puff.soft");
        assert_eq!(
            (
                p["own"].clone(),
                p["effective"].clone(),
                p["origin"].clone()
            ),
            (Value::Null, json!(8.0), json!("factory"))
        );
        assert_eq!(p["unit"], "%");
        assert_eq!(p["kind"], "decimal");
        assert_eq!(p["direction"], "puff");
        assert_eq!(p["kpa"], 0.16);

        // Edit: the new view comes back, and the controller tests the profile (with its row) unsaved.
        let v = i.ok("set_advanced", json!({"key": "ps2.puff.soft", "value": 20}));
        let p = param_json(&v, "ps2.puff.soft");
        assert_eq!(
            (p["own"].clone(), p["origin"].clone()),
            (json!(20.0), json!("own"))
        );
        assert_eq!(v["has_own_values"], true);
        assert_eq!(v["saved"], false);
        assert_eq!(i.ok("has_changes", json!({})), true);
        assert_eq!(
            i.b.sim.lock().unwrap().staged().written,
            ["My_profile.csv", "prefs.csv"]
        );
        // Reset a value: with `scope.key` (with `value: null` or without it nothing is reset: it is an
        // argument error).
        let v = i.ok("reset_advanced", json!({"scope": {"key": "ps2.puff.soft"}}));
        assert_eq!(param_json(&v, "ps2.puff.soft")["own"], Value::Null);
        assert_eq!(v["has_own_values"], false);

        // Reset a group.
        i.ok("set_advanced", json!({"key": "ps2.puff.soft", "value": 20}));
        i.ok("set_advanced", json!({"key": "joy.dz", "value": 0.1}));
        let v = i.ok(
            "reset_advanced",
            json!({"scope": {"group": {"kind": "sensor", "n": 2}}}),
        );
        assert_eq!(param_json(&v, "ps2.puff.soft")["own"], Value::Null);
        assert_eq!(param_json(&v, "joy.dz")["own"], 0.1);
        let v = i.ok(
            "reset_advanced",
            json!({"scope": {"group": {"kind": "joystick"}}}),
        );
        assert_eq!(v["has_own_values"], false);

        // Reset everything.
        i.ok("set_advanced", json!({"key": "joy.dz", "value": 0.1}));
        i.ok("set_advanced", json!({"key": "az.n", "value": 300}));
        let v = i.ok("reset_advanced", json!({"scope": {"all": true}}));
        assert_eq!(v["has_own_values"], false);

        // Save: a single file, the profile, with its row, on the controller and on the PC.
        i.ok("set_advanced", json!({"key": "joy.invx", "value": 1}));
        assert_eq!(
            i.ok("save", json!({"confirmReplace": false})),
            json!({"kind": "done"})
        );
        let on_controller =
            String::from_utf8(i.b.sim.lock().unwrap().flash()["My_profile.csv"].clone()).unwrap();
        assert!(on_controller.contains("joy.invx,1"), "{on_controller}");
        let on_pc =
            fs::read_to_string(i.b.tmp.path().join("Profiles").join("My_profile.csv")).unwrap();
        assert_eq!(on_pc, on_controller);
        assert!(
            !i.b.sim
                .lock()
                .unwrap()
                .flash()
                .contains_key("perfil_avanzado.csv"),
            "there is no separate file"
        );
        assert_eq!(i.ok("has_changes", json!({})), false);
        assert_eq!(i.ok("advanced", json!({}))["saved"], true);
    }

    #[test]
    fn ipc_advanced_errors_arrive_with_kind_and_text() {
        let i = Ipc::new();
        with_profile(&i);
        // Out of range, not an integer, badly ordered and a key that is not the app's: profile error.
        for args in [
            json!({"key": "ps1.puff.soft", "value": 120}),
            json!({"key": "az.n", "value": 1.5}),
            json!({"key": "ps1.puff.soft", "value": 45}),
            json!({"key": "led0.on", "value": 1}),
        ] {
            is_error_with_kind(&i.err("set_advanced", args), "profile");
        }
        assert_eq!(i.ok("has_changes", json!({})), false, "nothing has changed");
        // Scopes that are not valid: profile error.
        is_error_with_kind(
            &i.err("reset_advanced", json!({"scope": {"all": false}})),
            "profile",
        );
        is_error_with_kind(
            &i.err(
                "reset_advanced",
                json!({"scope": {"group": {"kind": "sensor", "n": 9}}}),
            ),
            "profile",
        );
        is_error_with_kind(
            &i.err("reset_advanced", json!({"scope": {"key": "led0.on"}})),
            "profile",
        );
        // Arguments that are not the command's fail before reaching the core. The value is a required
        // number: neither `null` (what JavaScript sends for a NaN or an infinity) nor anything resets.
        assert!(i.invoke("set_advanced", json!({"value": 1})).is_err());
        assert!(
            i.invoke("set_advanced", json!({"key": "joy.dz", "value": null}))
                .is_err()
        );
        assert!(i.invoke("set_advanced", json!({"key": "joy.dz"})).is_err());
        assert!(
            i.invoke("set_advanced", json!({"key": "joy.dz", "value": "a lot"}))
                .is_err()
        );
        // What is not a scope (the loose group from before, another key, two at once, nothing).
        for bad in [
            json!({"group": {"kind": "joystick"}}),
            json!({"scope": {"group": "joystick"}}),
            json!({"scope": {"group": {"kind": "led"}}}),
            json!({"scope": {"other": 1}}),
            json!({"scope": {}}),
            json!({"scope": {"all": 1}}),
            json!({}),
        ] {
            assert!(i.invoke("reset_advanced", bad.clone()).is_err(), "{bad}");
        }
        assert_eq!(i.ok("has_changes", json!({})), false);
    }

    /// The «Adjust several thresholds» mode was removed from the UI (2026-11-12), and its command with it.
    #[test]
    fn ipc_the_several_thresholds_command_no_longer_exists() {
        let i = Ipc::new();
        with_profile(&i);
        assert!(
            i.invoke(
                "set_advanced_thresholds",
                json!({"sensor": 2, "direction": "puff", "values": {"hard": 45}})
            )
            .is_err()
        );
        assert_eq!(i.ok("advanced", json!({}))["has_own_values"], false);
    }

    /// The acknowledgement takes no arguments, returns nothing and never waits for the core.
    #[test]
    fn ipc_ack_close_request_does_not_wait_for_the_core() {
        let i = Ipc::new();
        assert_eq!(i.ok("ack_close_request", json!({})), Value::Null);
        let guard = i.b.state.lock().unwrap();
        let t = Instant::now();
        assert_eq!(i.ok("ack_close_request", json!({})), Value::Null);
        assert!(t.elapsed() < Duration::from_secs(1), "{:?}", t.elapsed());
        drop(guard);
    }

    #[test]
    fn ipc_the_separate_advanced_settings_commands_no_longer_exist() {
        // The 2026-10-26 design change: the advanced settings go with the profile. They are exported and
        // imported with it (`export_profile` / `import_profile`), there are no commands of their own.
        let i = Ipc::new();
        with_profile(&i);
        for command in ["export_advanced", "import_advanced"] {
            assert!(
                i.invoke(command, json!({"path": i.b.path("a.csv")}))
                    .is_err(),
                "{command}"
            );
        }
    }

    #[test]
    fn ipc_saving_with_the_controller_fine_and_the_pc_failing_is_not_an_error_and_is_retried_on_request()
     {
        // The controller stores and the PC copy fails (there is a folder where the file should be).
        let i = Ipc::new();
        with_profile(&i);
        i.ok("set_advanced", json!({"key": "joy.dz", "value": 0.1}));
        let path = i.b.tmp.path().join("Profiles").join("My_profile.csv");
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        let r = i.ok("save", json!({"confirmReplace": false}));
        assert_eq!(r["kind"], "saved_without_pc_copy", "{r}");
        // The cause, as data (D-10): the system's text in `detail`, without the user's path. No ready sentence (D-12).
        assert_eq!(r["cause"]["kind"], "io", "{r}");
        assert!(r.get("text").is_none(), "{r}");
        let detail = r["cause"]["detail"].as_str().unwrap();
        assert!(!detail.is_empty(), "{r}");
        let tmp = i.b.tmp.path().to_string_lossy().into_owned();
        assert!(!detail.contains(&tmp), "{r}");
        // The controller has it and the views say the PC one is missing.
        assert!(
            i.b.sim
                .lock()
                .unwrap()
                .flash()
                .contains_key("My_profile.csv")
        );
        assert_eq!(i.ok("has_changes", json!({})), false);
        let v = i.ok("advanced", json!({}));
        assert_eq!(
            (v["saved"].clone(), v["pc_copy_stale"].clone()),
            (json!(true), json!(true))
        );
        assert_eq!(i.ok("view", json!({}))["pc_copy_stale"], true);
        // «Retry the copy» saves nothing on the controller and says the same while it stays broken.
        let before = i.b.sim.lock().unwrap().flash().clone();
        let r = i.ok("retry_pc_copy", json!({}));
        assert_eq!(r["kind"], "saved_without_pc_copy", "{r}");
        assert_eq!(r["cause"]["kind"], "io", "{r}");
        assert_eq!(*i.b.sim.lock().unwrap().flash(), before);
        // With the copy unwritten the folder is not changed (the retry would go to the new one).
        let e = i.err(
            "change_profiles_folder",
            json!({"path": i.b.path("OtherFolder")}),
        );
        is_error_with_kind(&e, "folder");
        assert!(!e["text"].as_str().unwrap().contains(&tmp), "{e}");
        // With the disk fixed, the new command brings it up to date; and with nothing pending it does nothing.
        fs::remove_dir(&path).unwrap();
        assert_eq!(i.ok("retry_pc_copy", json!({})), json!({"kind": "done"}));
        assert!(path.is_file());
        assert_eq!(i.ok("advanced", json!({}))["pc_copy_stale"], false);
        assert_eq!(i.ok("retry_pc_copy", json!({})), json!({"kind": "done"}));
    }

    #[test]
    fn ipc_sensor_1_triggers_preset() {
        let i = Ipc::new();
        with_profile(&i);
        let v = i.ok("ps1_trigger_preset", json!({}));
        for direction in ["puff", "sip"] {
            for (k, value) in [
                ("release", 3.0),
                ("soft", 6.0),
                ("hard", 12.0),
                ("max", 60.0),
            ] {
                let p = param_json(&v, &format!("ps1.{direction}.{k}"));
                assert_eq!(
                    (p["own"].clone(), p["origin"].clone()),
                    (json!(value), json!("own")),
                    "{direction} {k}"
                );
            }
        }
        assert_eq!(param_json(&v, "ps2.puff.hard")["own"], Value::Null);
        assert_eq!(
            (v["has_own_values"].clone(), v["saved"].clone()),
            (json!(true), json!(false))
        );
        assert_eq!(
            i.b.sim.lock().unwrap().staged().written,
            ["My_profile.csv", "prefs.csv"]
        );
        // Arguments are surplus for a command that takes none; asking again changes nothing.
        assert_eq!(i.ok("ps1_trigger_preset", json!({})), v);
        // And it is saved like the rest.
        assert_eq!(
            i.ok("save", json!({"confirmReplace": false})),
            json!({"kind": "done"})
        );
    }

    #[test]
    fn ipc_discard_drops_the_profile_with_its_advanced_settings_and_without_a_profile_gives_null() {
        let i = Ipc::new();
        // With no open profile there is nothing to throw away or view to return: `null`.
        assert_eq!(i.ok("discard", json!({})), Value::Null);
        // With one open it returns its view, and also throws away the advanced settings.
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("With settings")}),
        );
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N"}),
        );
        i.ok("set_advanced", json!({"key": "joy.dz", "value": 0.1}));
        let v = i.ok("discard", json!({}));
        assert!(v["modes"][0]["rows"].is_array(), "{v}");
        assert_eq!(i.ok("has_changes", json!({})), false);
        let v = i.ok("advanced", json!({}));
        assert_eq!(v["has_own_values"], false);
        assert_eq!(v["saved"], true);
    }

    #[test]
    fn ipc_advanced_with_the_lock_poisoned_gives_the_internal_error() {
        let i = Ipc::new();
        i.b.poison();
        for (command, args) in [
            ("advanced", json!({})),
            ("set_advanced", json!({"key": "joy.dz", "value": 0.1})),
            ("ps1_trigger_preset", json!({})),
            (
                "reset_advanced",
                json!({"scope": {"group": {"kind": "auto_zero"}}}),
            ),
            ("retry_pc_copy", json!({})),
        ] {
            is_error_with_kind(&i.err(command, args), "internal");
        }
    }

    #[test]
    fn ipc_exporting_and_importing_the_profile_carries_its_advanced_settings() {
        let i = Ipc::new();
        with_profile(&i);
        i.ok("set_advanced", json!({"key": "ps2.puff.soft", "value": 20}));
        i.ok("set_advanced", json!({"key": "az.n", "value": 300}));
        let csv = i.b.path("profile.csv");
        i.ok("export_profile", json!({"path": csv, "format": "csv"}));
        let text = fs::read_to_string(&csv).unwrap();
        assert!(text.contains("ps2.puff.soft,20"), "{text}");
        assert!(text.contains("az.n,300"), "{text}");
        let xlsx = i.b.path("profile.xlsx");
        i.ok("export_profile", json!({"path": xlsx, "format": "xlsx"}));

        // Import into another profile: the rows come in as own values, unsaved, and the import
        // report counts what was not valid (a bad row of our settings, an error in its row).
        i.ok("save", json!({"confirmReplace": false}));
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Second")}),
        );
        let source = i.b.path("input.csv");
        fs::write(&source, text.replace("az.n,300", "az.n,0") + "ps2.fs,9\n").unwrap();
        let report = i.ok("import_profile", json!({"path": source}));
        let problems = report["problems"].as_array().unwrap();
        assert!(
            problems.iter().any(|p| p["is_error"] == true
                && p["code"] == "advanced_row"
                && p["key"] == "az.n"),
            "{report}"
        );
        assert!(
            problems.iter().any(|p| p["is_error"] == true
                && p["code"] == "advanced_row"
                && p["key"] == "ps2.fs"),
            "{report}"
        );
        let v = i.ok("advanced", json!({}));
        assert_eq!(param_json(&v, "ps2.puff.soft")["own"], 20.0);
        assert_eq!(param_json(&v, "az.n")["own"], Value::Null);
        assert_eq!(v["saved"], false, "what was imported is not saved");
        assert_eq!(i.ok("has_changes", json!({})), true);
    }

    #[test]
    fn ipc_try_on_controller_without_a_controller_says_no_controller() {
        let b = Bench::new();
        b.sim.lock().unwrap().unplug();
        let i = Ipc::with(b);
        i.b.state.lock().unwrap().poll();
        let v = i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Alone")}),
        );
        assert_eq!(v["on_controller"], json!({"kind": "no_controller"}));
        is_error_with_kind(&i.err("try_on_controller", json!({})), "no_controller");
        assert_eq!(i.ok("has_changes", json!({})), false);
    }

    #[test]
    fn ipc_with_the_lock_poisoned_gives_the_internal_error() {
        let i = Ipc::new();
        i.b.poison();
        for (command, args) in [
            ("controller_state", json!({})),
            ("games", json!({})),
            ("has_changes", json!({})),
            ("save", json!({"confirmReplace": true})),
            ("try_on_controller", json!({})),
            ("cover", json!({"appid": 1})),
        ] {
            is_error_with_kind(&i.err(command, args), "internal");
        }
    }

    #[test]
    fn ipc_set_note_at_with_the_ui_argument_names() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Notes")}),
        );
        let v = i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_sip", "output": "B", "action": null}),
        );
        let sip = |v: &serde_json::Value| {
            v["modes"][0]["rows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["inputs"] == json!(["mp_left_sip"]))
                .unwrap()
                .clone()
        };
        let row = sip(&v)["row"].clone();
        let v = i.ok(
            "set_note_at",
            json!({"mode": 1, "row": row, "input": "mp_left_sip", "note": "dodge, then jump"}),
        );
        assert_eq!(sip(&v)["note"], "dodge, then jump", "{v}");
        let v = i.ok(
            "set_note_at",
            json!({"mode": 1, "row": row, "input": "mp_left_sip", "note": null}),
        );
        assert_eq!(sip(&v)["note"], serde_json::Value::Null, "{v}");
        let e = i.err(
            "set_note_at",
            json!({"mode": 1, "row": row, "input": "mp_left_sip", "note": "one\ntwo"}),
        );
        assert_eq!(
            e["cause"],
            json!({"kind": "note", "reason": {"code": "line_break"}}),
            "{e}"
        );
    }

    #[test]
    fn ipc_the_row_mode_setting_and_sheet_commands_with_the_ui_argument_names() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Rows")}),
        );
        // A row is addressed by its number in the CSV, with the gesture it carries.
        let rows = |v: &Value| v["modes"][0]["rows"].as_array().unwrap().clone();
        let row_at = |v: &Value, row: u64| -> Value {
            rows(v)
                .into_iter()
                .find(|r| r["row"] == row)
                .unwrap_or_else(|| panic!("no row {row}: {v}"))
        };
        // The template already gives the left sip a row: this is a second one.
        let v = i.ok(
            "add_output",
            json!({"mode": 1, "input": "mp_left_sip", "output": "dpad_N", "action": null}),
        );
        let sip = |v: &Value| -> Vec<Value> {
            rows(v)
                .into_iter()
                .filter(|r| r["inputs"] == json!(["mp_left_sip"]) && r["row"].is_number())
                .collect()
        };
        assert_eq!(sip(&v).len(), 2, "{v}");
        let row = sip(&v)
            .iter()
            .find(|r| r["output"] == "dpad_N")
            .unwrap_or_else(|| panic!("no new row: {v}"))["row"]
            .as_u64()
            .unwrap();
        let v = i.ok(
            "set_output_at",
            json!({"mode": 1, "row": row, "input": "mp_left_sip", "output": "dpad_S", "action": "Block"}),
        );
        assert_eq!(row_at(&v, row)["output"], "dpad_S", "{v}");
        assert_eq!(row_at(&v, row)["action"], "Block", "{v}");
        let v = i.ok(
            "set_function_at",
            json!({"mode": 1, "row": row, "input": "mp_left_sip", "function": "toggle"}),
        );
        assert_eq!(row_at(&v, row)["function"], "toggle", "{v}");
        let v = i.ok(
            "set_note_at",
            json!({"mode": 1, "row": row, "input": "mp_left_sip", "note": "second"}),
        );
        assert_eq!(row_at(&v, row)["note"], "second", "{v}");
        let v = i.ok(
            "move_row",
            json!({"mode": 1, "row": row, "input": "mp_left_sip", "to": "mp_right_puff"}),
        );
        assert_eq!(row_at(&v, row)["inputs"], json!(["mp_right_puff"]), "{v}");
        // The row is no longer that gesture's: refused, with its cause.
        let e = i.err(
            "remove_row",
            json!({"mode": 1, "row": row, "input": "mp_left_sip"}),
        );
        assert_eq!(
            e["cause"],
            json!({"kind": "grid", "reason": {"code": "row_moved", "row": row}}),
            "{e}"
        );
        let v = i.ok(
            "remove_row",
            json!({"mode": 1, "row": row, "input": "mp_right_puff"}),
        );
        assert!(rows(&v).iter().all(|r| r["output"] != "dpad_S"), "{v}");

        // A mode's own setting.
        let v = i.ok(
            "set_mode_setting",
            json!({"mode": 1, "name": "mouse_speed", "value": 200}),
        );
        let settings = v["modes"][0]["settings"].as_array().unwrap().clone();
        assert!(
            settings
                .iter()
                .any(|s| s["name"] == "mouse_speed" && s["value"] == "200"),
            "{v}"
        );
        let v = i.ok(
            "remove_mode_setting",
            json!({"mode": 1, "name": "mouse_speed"}),
        );
        assert!(
            v["modes"][0]["settings"]
                .as_array()
                .unwrap()
                .iter()
                .all(|s| s["name"] != "mouse_speed"),
            "{v}"
        );

        // The sheet: an edit travels as the tagged object; the file-name cell is refused.
        let first = v["modes"][0]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|r| r["row"].as_u64())
            .min()
            .unwrap();
        let v = i.ok(
            "edit_sheet",
            json!({"op": {"type": "set_cell", "row": first, "col": 10, "value": "typed"}}),
        );
        let cells = v["sheets"][0]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["row"] == first)
            .unwrap()["cells"]
            .clone();
        assert_eq!(cells[10], "typed", "{v}");
        let file_name = v["sheets"][0]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["file_name_row"] == true)
            .unwrap()["row"]
            .clone();
        let e = i.err(
            "edit_sheet",
            json!({"op": {"type": "delete_rows", "rows": [file_name]}}),
        );
        assert_eq!(
            e["cause"],
            json!({"kind": "grid", "reason": {"code": "protected_cell", "row": file_name, "col": 0}}),
            "{e}"
        );
        let vocabulary = i.ok("sheet_vocabulary", json!({}));
        assert_eq!(
            vocabulary["by_column"].as_array().unwrap().len(),
            12,
            "{vocabulary}"
        );
        assert!(
            vocabulary["by_column"][0]
                .as_array()
                .unwrap()
                .iter()
                .any(|w| w["word"] == "right_trigger" && w["runs"] == true)
        );
    }

    #[test]
    fn ipc_the_row_edits_the_core_refuses_say_why() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Refused")}),
        );
        // The same output on two gestures: the row of one cannot go to the other.
        for input in ["mp_left_sip", "mp_right_puff"] {
            i.ok(
                "add_output",
                json!({"mode": 1, "input": input, "output": "dpad_N", "action": null}),
            );
        }
        let v = i.ok("view", json!({}));
        let row_of = |input: &str| {
            v["modes"][0]["rows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["inputs"] == json!([input]) && r["output"] == "dpad_N")
                .unwrap_or_else(|| panic!("no row of {input}: {v}"))["row"]
                .as_u64()
                .unwrap()
        };
        let (from, twin) = (row_of("mp_left_sip"), row_of("mp_right_puff"));
        let e = i.err(
            "move_row",
            json!({"mode": 1, "row": from, "input": "mp_left_sip", "to": "mp_right_puff"}),
        );
        assert_eq!(
            e["cause"],
            json!({"kind": "grid", "reason": {"code": "already_there", "row": twin}}),
            "{e}"
        );
        // A row left without its output in the sheet has nothing to put a note on.
        i.ok(
            "edit_sheet",
            json!({"op": {"type": "set_cell", "row": from, "col": 0, "value": ""}}),
        );
        let e = i.err(
            "set_note_at",
            json!({"mode": 1, "row": from, "input": "mp_left_sip", "note": "lost"}),
        );
        assert_eq!(
            e["cause"],
            json!({"kind": "note", "reason": {"code": "no_row"}}),
            "{e}"
        );
    }

    #[test]
    fn ipc_an_edit_from_a_view_older_than_a_renumbering_is_refused_as_stale() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Stale")}),
        );
        i.ok("add_mode", json!({"name": "Second"}));
        let v = i.ok("view", json!({}));
        let revision = v["revision"].as_u64().unwrap_or_else(|| panic!("{v}"));
        // The same edit sent twice from that view (a double activation): the second one would remove another mode.
        let removed = i.ok("remove_mode", json!({"revision": revision, "mode": 1}));
        assert!(
            removed["revision"].as_u64().unwrap() > revision,
            "{removed}"
        );
        let e = i.err("remove_mode", json!({"revision": revision, "mode": 1}));
        assert_eq!(e["kind"], "profile", "{e}");
        assert_eq!(
            e["cause"],
            json!({"kind": "grid", "reason": {"code": "stale"}}),
            "{e}"
        );
        assert_eq!(
            i.ok("view", json!({}))["modes"].as_array().unwrap().len(),
            1
        );
    }

    #[test]
    fn ipc_the_mode_commands_with_the_ui_argument_names() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Modes")}),
        );
        let v = i.ok("add_mode", json!({"name": "Menus"}));
        assert_eq!(v["modes"].as_array().unwrap().len(), 2, "{v}");
        let v = i.ok("add_mode", json!({"name": "Third"}));
        assert_eq!(v["modes"].as_array().unwrap().len(), 3, "{v}");
        let v = i.ok("rename_mode", json!({"mode": 3, "name": "Ōkami"}));
        assert_eq!(v["modes"][2]["name"], "Ōkami", "{v}");
        let v = i.ok("duplicate_mode", json!({"mode": 3, "name": "Copy"}));
        assert_eq!(v["modes"].as_array().unwrap().len(), 4, "{v}");
        assert_eq!(v["modes"][3]["name"], "Copy", "{v}");
        let v = i.ok(
            "assign",
            json!({"mode": 3, "input": "mp_left_sip", "output": "B", "action": null}),
        );
        let row = v["modes"][2]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["inputs"] == json!(["mp_left_sip"]))
            .unwrap();
        assert_eq!(row["output"], "B", "{v}");
        // The row commands take the CSV row, which in mode 3 is past modes 1 and 2.
        let sip = row["row"].clone();
        let v = i.ok(
            "set_function_at",
            json!({"mode": 3, "row": sip, "input": "mp_left_sip", "function": "normal"}),
        );
        assert_eq!(v["modes"].as_array().unwrap().len(), 4, "{v}");
        let action_of_b = |v: &serde_json::Value| {
            v["modes"][2]["rows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["inputs"] == json!(["mp_left_sip"]))
                .unwrap()["action"]
                .clone()
        };
        let v = i.ok(
            "set_action",
            json!({"mode": 3, "output": "B", "action": "Attack"}),
        );
        assert_eq!(action_of_b(&v), "Attack", "{v}");
        let v = i.ok(
            "set_action",
            json!({"mode": 3, "output": "B", "action": null}),
        );
        assert_eq!(action_of_b(&v), serde_json::Value::Null, "{v}");
        let e = i.err(
            "set_action",
            json!({"mode": 3, "output": "Y", "action": "Jump"}),
        );
        assert_eq!(
            e["cause"],
            json!({"kind": "action", "reason": {"code": "no_gesture", "name": "Jump"}}),
            "{e}"
        );
        let v = i.ok(
            "move_row",
            json!({"mode": 3, "row": sip, "input": "mp_left_sip", "to": "mp_left_puff"}),
        );
        let moved = v["modes"][2]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["inputs"] == json!(["mp_left_puff"]))
            .unwrap();
        assert_eq!(moved["output"], "B", "{v}");
        let v = i.ok(
            "remove_row",
            json!({"mode": 3, "row": sip, "input": "mp_left_puff"}),
        );
        assert_eq!(v["modes"].as_array().unwrap().len(), 4, "{v}");
        assert!(
            v["modes"][2]["rows"]
                .as_array()
                .unwrap()
                .iter()
                .all(|r| r["output"] != "B"),
            "{v}"
        );
        let v = i.ok("remove_mode", json!({"mode": 4}));
        assert_eq!(v["modes"].as_array().unwrap().len(), 3, "{v}");

        let e = i.err("remove_mode", json!({"mode": 9}));
        assert_eq!(e["kind"], "profile", "{e}");
        assert_eq!(
            e["cause"],
            json!({"kind": "mode", "reason": {"code": "not_found", "mode": 9}}),
            "{e}"
        );
    }

    #[test]
    fn ipc_arguments_that_are_not_the_commands_fail_without_touching_the_core() {
        let i = Ipc::new();
        assert!(
            i.invoke("open_game", json!({"appid": "not a number"}))
                .is_err()
        );
        assert!(i.invoke("open_game", json!({})).is_err());
        assert!(i.invoke("does_not_exist", json!({})).is_err());
        assert_eq!(i.ok("has_changes", json!({})), false);
    }

    // ------------------------------------------- path extensions (hardening)

    fn is_extension_error(r: Result<(), CoreError>, must_name: &str) {
        let e = r.expect_err("the extension is not valid: it should give an error");
        assert_eq!(e.kind(), CoreErrorKind::Io, "{e}");
        let text = e.to_string();
        assert!(text.contains(must_name), "{text}");
    }

    #[test]
    fn export_requires_the_formats_extension_case_insensitively() {
        for ok in ["a.csv", "a.CSV", "dir/a.Csv", "a.b.csv"] {
            assert!(check_export(Path::new(ok), Format::Csv).is_ok(), "{ok}");
        }
        for ok in ["a.xlsx", "A.XLSX", "a.XlSx"] {
            assert!(check_export(Path::new(ok), Format::Xlsx).is_ok(), "{ok}");
        }
        for bad in [
            "a.xlsx",
            "a.exe",
            "a",
            "a.csv.exe",
            ".csv",
            "a.",
            "a.lnk",
            "a.csv ",
            "a.exe:stream.csv",
            "a.csv:stream.exe",
            "",
        ] {
            is_extension_error(check_export(Path::new(bad), Format::Csv), ".csv");
        }
        for bad in ["a.csv", "a.bat", "a", "a.xlsx.dll", ".xlsx", "a.xls"] {
            is_extension_error(check_export(Path::new(bad), Format::Xlsx), ".xlsx");
        }
    }

    #[test]
    fn the_diagnostics_are_only_written_to_a_txt() {
        for ok in ["d.txt", "d.TXT", "report.final.Txt"] {
            assert!(check_diagnostics(Path::new(ok)).is_ok(), "{ok}");
        }
        for bad in [
            "d.csv",
            "d.exe",
            "d",
            "d.txt.bat",
            ".txt",
            "d.log",
            "d.html",
            "d.exe:stream.txt",
        ] {
            is_extension_error(check_diagnostics(Path::new(bad)), ".txt");
        }
    }

    #[test]
    fn the_requested_log_has_a_limit() {
        assert_eq!(log_limit(None), 200);
        assert_eq!(log_limit(Some(0)), 0);
        assert_eq!(log_limit(Some(10)), 10);
        assert_eq!(log_limit(Some(500)), 500);
        assert_eq!(log_limit(Some(501)), 500);
        assert_eq!(log_limit(Some(usize::MAX)), 500);
    }

    #[test]
    fn the_message_of_an_unexpected_failure_does_not_carry_the_tasks_internal_text() {
        let b = Bench::new();
        let r: Result<(), _> = in_one_command(&b.state, |_| panic!("failure on purpose"));
        let text = r.unwrap_err().to_string();
        // The log text says what happened to the person who reads it, without the internals of the task runner
        // (its own wording, which is not for them): the detail goes to the error's `detail` and to stderr.
        for internal in ["panicked", "task", "join", "Join", "cancelled"] {
            assert!(!text.contains(internal), "{text}");
        }
        assert!(text.contains("Close the app"), "{text}");
    }

    // -------------------------------------------------------------- exiting without always waiting

    #[test]
    fn on_exit_a_busy_core_is_not_waited_for_forever() {
        let b = Bench::connected();
        {
            let mut n = b.state.lock().unwrap();
            n.new_standalone_profile(pc("Touched")).unwrap();
            let revision = n.revision();
            n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
                .unwrap();
        }
        let e = b.state.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let (end, end_wait) = std::sync::mpsc::channel::<()>();
        let occupant = thread::spawn(move || {
            let _guard = e.lock().unwrap();
            tx.send(()).unwrap();
            // Holds the lock until the test says so: it is a save that never ends.
            let _ = end_wait.recv();
        });
        rx.recv().unwrap();

        let t = Instant::now();
        let r = b.state.close_on_exit_in(Duration::from_millis(80));
        assert_eq!(r, LockAttempt::Busy, "it could not close the core");
        assert!(t.elapsed() >= Duration::from_millis(80));
        assert!(
            t.elapsed() < Duration::from_secs(2),
            "it has to keep exiting"
        );
        assert!(
            b.state.exiting(),
            "the background threads stop even if it did not close"
        );

        // With the lock free, it does close and the controller returns to what was saved.
        end.send(()).unwrap();
        occupant.join().unwrap();
        assert!(matches!(
            b.state.close_on_exit_in(Duration::from_secs(2)),
            LockAttempt::Done(())
        ));
        let p = b.sim.lock().unwrap().staged();
        assert!(p.written.is_empty() && p.deleted.is_empty(), "{p:?}");
    }

    #[test]
    fn the_wait_on_exit_is_a_few_seconds() {
        assert!(EXIT_WAIT >= Duration::from_secs(1));
        assert!(EXIT_WAIT <= Duration::from_secs(5));
    }

    // --------------------------------------------- more of the IPC contract

    #[test]
    fn ipc_recent_log() {
        let i = Ipc::new();
        let all = i.ok("recent_log", json!({}));
        let all = all.as_array().unwrap();
        assert!(!all.is_empty());
        assert!(
            all.iter()
                .any(|e| e["text"].as_str().unwrap().contains("controller connected")),
            "{all:?}"
        );
        for e in all {
            assert!(e["time"].is_string() && e["level"].is_string() && e["text"].is_string());
        }
        // `max` in the command, and the newest last.
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Recent")}),
        );
        let two = i.ok("recent_log", json!({"max": 2}));
        let two = two.as_array().unwrap();
        assert_eq!(two.len(), 2);
        assert!(
            two[1]["text"]
                .as_str()
                .unwrap()
                .contains("opened profile Recent.csv")
        );
        assert_eq!(i.ok("recent_log", json!({"max": 0})), json!([]));
        // Asking for too much does not fail: the core keeps 200 and the command returns 500 at most.
        let many = i.ok("recent_log", json!({"max": 1_000_000}));
        assert!(many.as_array().unwrap().len() <= 500);
    }

    #[test]
    fn ipc_export_requires_the_formats_extension() {
        let i = Ipc::new();
        i.ok("new_standalone_profile", json!({"details": pc_json("Ext")}));

        let bad = i.b.path("bad.exe");
        is_error_with_kind(
            &i.err("export_profile", json!({"path": bad, "format": "csv"})),
            "io",
        );
        assert!(!bad.exists(), "nothing has been written");
        let crossed = i.b.path("crossed.csv");
        is_error_with_kind(
            &i.err("export_profile", json!({"path": crossed, "format": "xlsx"})),
            "io",
        );
        assert!(!crossed.exists());

        // Upper/lower case does not matter.
        let uppercase = i.b.path("GOOD.CSV");
        i.ok(
            "export_profile",
            json!({"path": uppercase, "format": "csv"}),
        );
        assert!(uppercase.is_file());
        let uppercase = i.b.path("GOOD.XLSX");
        i.ok(
            "export_profile",
            json!({"path": uppercase, "format": "xlsx"}),
        );
        assert!(uppercase.is_file());
    }

    #[test]
    fn ipc_diagnostics_only_txt() {
        let i = Ipc::new();
        for bad in ["d.exe", "d.csv", "d", "d.log"] {
            let path = i.b.path(bad);
            is_error_with_kind(&i.err("diagnostics", json!({"path": path})), "io");
            assert!(!path.exists(), "{bad}");
        }
        let good = i.b.path("D.TXT");
        i.ok("diagnostics", json!({"path": good}));
        assert!(good.is_file());
    }

    /// `import_profile` already required `.csv` or `.xlsx` in the core (case-insensitive): here it is
    /// pinned down, and what is rejected is not read.
    #[test]
    fn ipc_import_only_csv_or_xlsx() {
        let i = Ipc::new();
        i.ok("new_standalone_profile", json!({"details": pc_json("Imp")}));
        let csv = i.b.path("source.csv");
        i.ok("export_profile", json!({"path": csv, "format": "csv"}));
        i.ok("discard", json!({}));

        for bad in ["source.txt", "source.pdf", "origin"] {
            let path = i.b.path(bad);
            fs::copy(&csv, &path).unwrap();
            let e = i.err("import_profile", json!({"path": path}));
            is_error_with_kind(&e, "profile");
            assert!(e["text"].as_str().unwrap().contains(".csv or .xlsx"), "{e}");
        }
        assert_eq!(
            i.ok("has_changes", json!({})),
            false,
            "nothing was imported"
        );

        let uppercase = i.b.path("COPY.CSV");
        fs::copy(&csv, &uppercase).unwrap();
        i.ok("import_profile", json!({"path": uppercase}));
        assert_eq!(i.ok("has_changes", json!({})), true);
    }

    /// With a controller without slots (previous firmware) there are no slots to show or change.
    #[test]
    fn ipc_a_controller_without_slots_has_none() {
        let i = Ipc::new();
        assert_eq!(i.ok("slots", json!({})), Value::Null);
        let state = i.ok("controller_state", json!({}));
        assert_eq!(state["slots"], Value::Null, "{state}");
        assert_eq!(state["active_slot"], Value::Null, "{state}");
        is_error_with_kind(
            &i.err(
                "assign_slot",
                json!({"file": "One.csv", "n": 1, "confirm": false}),
            ),
            "no_slots",
        );
    }

    /// The slot commands, over IPC: with the argument names the UI sends.
    #[test]
    fn ipc_slots_assign_gesture_save_and_activate() {
        let i = Ipc::with(Bench::with_slots_connected());
        let v = i.ok("slots", json!({}));
        assert_eq!(v["unsaved"], false, "{v}");
        assert_eq!(v["slots"]["hold_ms"], 2000, "{v}");
        i.ok("new_standalone_profile", json!({"details": pc_json("One")}));
        assert_eq!(
            i.ok("save", json!({"confirmReplace": false}))["kind"],
            "done"
        );
        let state = i.ok("controller_state", json!({}));
        assert_eq!(state["active_slot"], 1, "{state}");
        assert_eq!(state["slots"]["slots"][0]["file"], "One.csv", "{state}");
        let r = i.ok(
            "assign_slot",
            json!({"file": "Two.csv", "n": 1, "confirm": false}),
        );
        assert_eq!(r["kind"], "needs_confirmation", "{r}");
        assert_eq!(r["occupied_by"], "One.csv", "{r}");
        i.ok("set_gesture", json!({"holdMs": 3000, "direction": "sip"}));
        assert_eq!(i.ok("slots", json!({}))["unsaved"], true);
        assert_eq!(
            i.ok("save_slots", json!({"confirm": false}))["kind"],
            "done"
        );
        assert_eq!(i.ok("slots", json!({}))["unsaved"], false);
        is_error_with_kind(
            &i.err("set_gesture", json!({"holdMs": 100, "direction": "puff"})),
            "slots",
        );
        i.ok("activate_slot", json!({"n": 1}));
        is_error_with_kind(&i.err("activate_slot", json!({"n": 3})), "link");
        i.ok("discard_slots", json!({}));
    }

    /// `close_and_exit` has to be among the registered commands: it is the exit of the
    /// `close_requested` notice. Tauri's mock does not know how to exit (`request_exit` is `unimplemented!`), so the
    /// command panics in its last step, **after** doing its work: what is checked is
    /// that work. If the command were not registered, invoking it would give a normal error and the
    /// background threads would not be stopped.
    #[test]
    fn ipc_close_and_exit_is_registered_and_leaves_the_controller_at_what_is_saved() {
        let i = Ipc::new();
        i.ok(
            "new_standalone_profile",
            json!({"details": pc_json("Exit")}),
        );
        i.ok(
            "assign",
            json!({"mode": 1, "input": "mp_left_puff", "output": "dpad_N"}),
        );
        assert!(!i.b.state.exiting());

        let invoked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            i.invoke("close_and_exit", json!({}))
        }));

        assert!(
            i.b.state.exiting(),
            "close_and_exit has not run: is it missing from handler()? ({invoked:?})"
        );
        assert!(!i.b.state.lock().unwrap().has_changes());
        let p = i.b.sim.lock().unwrap().staged();
        assert!(p.written.is_empty() && p.deleted.is_empty(), "{p:?}");
    }

    // ------------------------------------------------------------------------------ firmware

    /// Short waits: the simulated controller answers at once.
    fn fast_update() -> app_core::UpdateTimings {
        app_core::UpdateTimings {
            drive: Duration::from_secs(2),
            manual: Duration::from_secs(3),
            gone: Duration::from_millis(300),
            table_back: Duration::from_secs(2),
            verify: Duration::from_secs(5),
            settle: Duration::from_millis(30),
            poll: Duration::from_millis(5),
        }
    }

    /// A controller (rev04b) with the loader A 0.1.0 and the firmware B 0.3.0 connected, and the app carrying B 0.3.1 and
    /// A 0.1.1 for its board.
    fn firmware_bench() -> Bench {
        use protocol::uf2::{self, FwVersion};
        let tmp = tempfile::tempdir().unwrap();
        let sim = Arc::new(Mutex::new(Simulator::new(SimConfig {
            fw: "0.3.0".into(),
            loader: Some("0.1.0".into()),
            ..SimConfig::default()
        })));
        let image =
            |family: u32, v: &str| uf2::synthetic_image(family, &FwVersion::parse(v).unwrap());
        let files = app_core::BoardFiles {
            board: "rev04b".into(),
            table: simulator::new_layout_table("rev04b").unwrap(),
            loader: image(uf2::board_loader_family("rev04b").unwrap(), "0.1.1"),
            image: image(uf2::board_family("rev04b").unwrap(), "0.3.1"),
        };
        let core = Core::new(
            Paths::new(
                tmp.path().join("Profiles"),
                tmp.path().join("backups"),
                None,
            ),
            Box::new(SimConnector::new(sim.clone())),
        )
        .with_request_timeout(Duration::from_millis(500))
        .with_update_timings(fast_update())
        .with_firmware(vec![files]);
        let b = Bench {
            state: AppState::new(core),
            sim,
            tmp,
        };
        b.state.lock().unwrap().poll();
        b
    }

    /// The update runs without holding the core (the UI's commands keep answering) and each step goes out as the
    /// `controller` event as it starts; at the end the controller is looked for again.
    #[test]
    fn the_firmware_update_sends_each_step_and_does_not_hold_the_core() {
        use std::sync::mpsc;
        use tauri::Listener;

        let b = firmware_bench();
        let app = tauri::test::mock_app();
        let (tx, rx) = mpsc::channel();
        app.handle()
            .listen(crate::events::EVENT_CONTROLLER, move |e| {
                let _ = tx.send(e.payload().to_owned());
            });
        let (state, handle) = (b.state.clone(), app.handle().clone());
        let worker = thread::spawn(move || run_update(&handle, &state, None, None));
        let mut answered = 0;
        while !worker.is_finished() {
            if matches!(
                b.state
                    .with_wait(Duration::from_millis(500), |n| n.has_changes()),
                LockAttempt::Done(_)
            ) {
                answered += 1;
            }
            thread::sleep(Duration::from_millis(2));
        }
        let outcome = worker.join().unwrap().unwrap();
        assert_eq!(
            outcome,
            UpdateOutcome::Stayed {
                fw: "0.3.1".into(),
                part: Some("B".into()),
                loader: Some("0.1.0".into()),
            }
        );
        assert!(answered > 0, "the core did not answer while updating");
        let events: Vec<Value> = rx
            .try_iter()
            .map(|t| serde_json::from_str(&t).unwrap())
            .collect();
        let steps: Vec<&str> = events
            .iter()
            .filter(|e| e["kind"] == "updating")
            .map(|e| e["step"].as_str().unwrap())
            .collect();
        assert_eq!(
            steps,
            ["backing_up", "restarting", "writing_image", "verifying"],
            "{events:?}"
        );
        assert_eq!(events.last().unwrap()["kind"], "searching", "{events:?}");
        // The next poll connects it with its new firmware.
        b.state.lock().unwrap().poll();
        assert!(matches!(
            b.state.lock().unwrap().controller_state(),
            ControllerState::Connected { fw, .. } if fw == "0.3.1"
        ));
        assert_eq!(b.sim.lock().unwrap().flash().len(), 0);
    }

    /// A log almost full (~4000 entries, ~400 pages) is read for the update date while the other commands and the
    /// telemetry's turns keep getting the core: a command waits for one page at most, never for the whole read, and the
    /// telemetry finds it free often (review focus 1 of the plan of 2026-11-30).
    #[test]
    fn the_update_date_read_does_not_hold_the_core() {
        let b = firmware_bench();
        {
            let mut s = b.sim.lock().unwrap();
            for i in 0..4000u32 {
                s.handle(&format!(
                    "{{\"id\":{},\"cmd\":\"clock\",\"time\":{}}}\n",
                    10_000 + i,
                    1_764_324_000 + i
                ));
            }
        }
        let entries = b.sim.lock().unwrap().event_log().len();
        assert!(entries > 3500, "{entries}");

        let state = b.state.clone();
        let started = Instant::now();
        let worker = thread::spawn(move || state.firmware_update_date());
        let (mut commands, mut longest, mut turns, mut free) = (0u32, Duration::ZERO, 0u32, 0u32);
        while !worker.is_finished() {
            thread::sleep(Duration::from_millis(3));
            // A turn of the telemetry: only if the core is free right now.
            turns += 1;
            if matches!(b.state.if_free(Core::telemetry), LockAttempt::Done(_)) {
                free += 1;
            }
            thread::sleep(Duration::from_millis(3));
            // A command: it waits for the core.
            let asked = Instant::now();
            let n = b.state.lock().unwrap();
            let _ = n.controller_state();
            drop(n);
            longest = longest.max(asked.elapsed());
            commands += 1;
        }
        let read = started.elapsed();
        let date = worker.join().unwrap().unwrap();
        assert!(date.is_some(), "the date of its first boot");
        eprintln!(
            "{entries} entries read in {read:?}: {commands} commands in between (the longest waited {longest:?}), the telemetry found the core free {free} of {turns} turns"
        );
        // ~400 pages, each followed by at least 2 ms without the core.
        assert!(read >= Duration::from_millis(800), "{read:?}");
        assert!(commands >= 20, "{commands} commands in {read:?}");
        assert!(
            longest < read / 4,
            "a command waited {longest:?} of {read:?}"
        );
        assert!(free * 5 >= turns, "free {free} of {turns} turns");
        // What was read stays: saving the log now asks for one page.
        let path = b.path("controller-log.txt");
        let saving = Instant::now();
        let n = b.state.lock().unwrap().save_controller_log(&path).unwrap();
        assert_eq!(n, b.sim.lock().unwrap().event_log().len());
        assert!(saving.elapsed() < read / 4, "{:?}", saving.elapsed());
    }

    /// The firmware commands as the UI calls them.
    #[test]
    fn the_firmware_commands_over_ipc() {
        let i = Ipc::with(firmware_bench());
        let state = i.ok("controller_state", json!({}));
        assert_eq!(
            state["firmware"],
            json!({
                "can_update": true, "automatic": true, "image": "0.3.1", "newer": true, "migrates": false,
                "loader_image": "0.1.1", "loader_newer": true
            })
        );
        assert_eq!(
            (
                state["part"].clone(),
                state["loader"].clone(),
                state["trial"].clone()
            ),
            (json!("B"), json!("0.1.0"), json!(false))
        );
        assert_eq!(
            i.ok("firmware_images", json!({})),
            json!({"can_update": true, "boards": [{"board": "rev04b", "image": "0.3.1", "loader": "0.1.1"}], "last_board": "rev04b"})
        );
        assert_eq!(i.ok("last_firmware_update", json!({})), Value::Null);
        assert_eq!(i.ok("cancel_firmware_update", json!({})), json!(false));
        // Only a `.uf2` is read.
        is_error_with_kind(
            &i.err("update_firmware", json!({"file": i.b.path("firmware.exe")})),
            "io",
        );
        // Another board's image is refused with its reason, before touching anything.
        let other = i.b.path("other.uf2");
        fs::write(
            &other,
            protocol::uf2::synthetic_image(
                protocol::uf2::board_family("rev05b").unwrap(),
                &protocol::uf2::FwVersion::parse("0.3.1").unwrap(),
            ),
        )
        .unwrap();
        let e = i.err("update_firmware", json!({"file": other}));
        is_error_with_kind(&e, "firmware");
        assert_eq!(
            e["cause"],
            json!({"kind": "firmware", "reason": {"code": "wrong_board", "board": "rev04b", "image_board": "rev05b"}})
        );
        // When its firmware B was installed, from its log: the last CLOCK of that boot dates it.
        let t: i64 = 1_764_324_000;
        i.b.sim
            .lock()
            .unwrap()
            .handle(&format!("{{\"id\":901,\"cmd\":\"clock\",\"time\":{t}}}\n"));
        let d = i.ok("firmware_update_date", json!({}));
        let d = d.as_i64().unwrap_or_else(|| panic!("a date: {d}"));
        assert!((d - t * 1000).abs() < 60_000, "{d}");
        // The whole update.
        let o = i.ok("update_firmware", json!({}));
        assert_eq!(
            o,
            json!({"kind": "stayed", "fw": "0.3.1", "part": "B", "loader": "0.1.0"})
        );
        assert_eq!(i.ok("last_firmware_update", json!({})), o);
        i.b.state.lock().unwrap().poll();
        // Its new firmware B was installed now: this boot's CLOCK, the one the app gave it on connecting.
        let now = i64::try_from(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis(),
        )
        .unwrap();
        let d = i.ok("firmware_update_date", json!({}));
        let d = d.as_i64().unwrap_or_else(|| panic!("a date: {d}"));
        assert!((d - now).abs() < 60_000, "{d} / {now}");
        // The loader A, only when asked.
        let o = i.ok("update_loader", json!({}));
        assert_eq!(
            o,
            json!({"kind": "stayed", "fw": "0.3.1", "part": "B", "loader": "0.1.1"})
        );
        i.b.state.lock().unwrap().poll();
        let e = i.err("update_loader", json!({}));
        assert_eq!(
            e["cause"],
            json!({"kind": "firmware", "reason": {"code": "loader_not_newer"}})
        );
        // The update kept the controller's files (the bench saved none: nothing was copied to the PC, so nothing to say),
        // and there is nothing to restore.
        assert_eq!(
            i.ok("profiles_after_update", json!({})),
            json!({"kind": "unknown"})
        );
        assert_eq!(
            i.ok(
                "restore_profiles",
                json!({"backupDir": "before-firmware-update.x"})
            ),
            json!(0)
        );
        // The controller's event log, to a `.txt` only.
        is_error_with_kind(
            &i.err(
                "save_controller_log",
                json!({"path": i.b.path("controller-log.csv")}),
            ),
            "io",
        );
        let path = i.b.path("controller-log.txt");
        let n = i.ok("save_controller_log", json!({"path": path}));
        assert!(n.as_u64().is_some_and(|n| n > 0), "{n}");
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains(" LAUNCH_B version=0.3.1"), "{text}");
    }
}
