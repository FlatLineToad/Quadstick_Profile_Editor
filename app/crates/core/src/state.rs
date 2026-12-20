//! The core and the open profile: open, edit, discard, import, export and reload.
//!
//! The connection to the controller is in `controller.rs`, "Save" in `save.rs` and the diagnostics
//! report in `diagnostics.rs`: all four are `impl Core` over the same state.

use std::cell::RefCell;
use std::fs;
use std::io;
use std::path::Path;
use std::time::{Duration, Instant};

use games::{Game, installed_games, read_cover};
use profiles::covers::read_cover_source;
use profiles::{
    Editing, Format, GamePlatform, GridOp, ImportReport, PrefScope, ProfileError, ProfileOnDisk,
    ProfileStore, ProfileView, Renumbered, SheetVocabulary, set_internal_name,
};
use protocol::{Capabilities, Fitted, Telemetry, is_profile, same_name};

use crate::controller::Connection;
use crate::folder::{SettingsRead, read_settings, update_settings};
use crate::history::History;
use crate::log::{Level, Log};
use crate::on_controller::plain_name;
use crate::revision::{Names, Revisions};
use crate::save::PendingSave;
use crate::{
    Connector, CoreError, CoverChange, GameView, NewProfileDetails, Notification, Paths,
    ProfileDetails, StandaloneProfileView,
};

/// What is assumed mounted while no controller has been seen: everything. This way the view does not say
/// "sensor 3 not mounted" of a controller that is not known.
const ALL_FITTED: Fitted = Fitted {
    ps: [true; 4],
    lip: true,
    joy: true,
    in_jack: true,
};

/// The most [`Core::close`] waits to be able to write the PC copy that was left behind. It covers
/// locks that go away by themselves (OneDrive, antivirus, indexer); an open Excel does not go away: the log says so.
pub const PC_COPY_WAIT_ON_CLOSE: Duration = Duration::from_secs(4);

/// The profile open in the editor.
pub(crate) struct OpenProfile {
    /// The file in the profiles folder as it is (or was when read or saved).
    pub(crate) disk: ProfileOnDisk,
    /// The working copy: the profile and the controller's preferences.
    pub(crate) editing: Editing,
    /// The working copy came from importing a file: it counts as an unsaved change even if
    /// [`Editing::is_dirty`] says it does not.
    pub(crate) imported: bool,
    /// It was already reported that the file changed outside the app, so as not to repeat it on every
    /// [`Core::reload_if_changed`].
    pub(crate) external_notice: bool,
    /// The last thing said in the log on not live-testing the working copy because the controller would discard it
    /// entirely ([`profiles::Editing::format_problems`]): so as not to repeat it on every edit.
    pub(crate) format_notice: Option<String>,
    /// The edits that can be undone and redone ([`Core::undo`], [`Core::redo`]); it starts empty with each profile opened.
    pub(crate) history: History,
}

impl OpenProfile {
    pub(crate) fn new(disk: ProfileOnDisk, editing: Editing) -> Self {
        Self {
            disk,
            editing,
            imported: false,
            external_notice: false,
            format_notice: None,
            history: History::default(),
        }
    }

    /// There are changes in the app that are not saved.
    pub(crate) fn local_changes(&self) -> bool {
        self.imported || self.editing.is_dirty()
    }
}

/// The app's logic: the controller, the profiles folder and the Steam games, without Tauri.
///
/// The interface layer holds it inside a `Mutex`, does polling every second
/// ([`Core::start_polling`], [`Core::finish_polling`]) and calls [`Core::telemetry`] for the
/// live pressure. Everything else is commands from the interface.
///
/// Rules (PROTOCOL.md "Switching profile"):
/// - **opening or looking sends nothing to the controller**;
/// - **each edit is live-tested**: the first sends `prefs.csv` and the profile (and provisionally removes
///   another game's, because the controller only admits one); the following ones, only what changes;
/// - **"Save" writes to the controller and then to the PC**, only if the controller confirms. "Discard",
///   closing or unplugging return the controller to the last saved state;
/// - **"Test on the controller"** ([`Core::try_on_controller`]) sends the open profile without waiting to
///   edit. Each [`ProfileView`] says what the controller runs relative to that profile ([`profiles::OnController`]);
/// - **the advanced settings** ([`Core::advanced`]) belong to the profile: they are edited, tested, discarded
///   and saved with it (a single `commit`) and need an open profile.
///
/// # Threads and locks (Tauri layer)
///
/// - `Core` is `Send` but **not `Sync`**: it lives behind **a single `Mutex`**.
/// - Commands that talk to the controller **block** (`save` up to ~10 s; a live test, several
///   requests of up to 2 s), so they run in `spawn_blocking`, never on the interface thread.
/// - **Opening the controller does not hold the lock**: polling runs in three steps, [`Core::start_polling`]
///   (with the lock), [`crate::ConnectionAttempt::run`] (the wait, **without the lock**) and
///   [`Core::finish_polling`] (with the lock). [`Core::poll`] joins them for the tests.
/// - The 30 Hz telemetry loop uses **`try_lock`**: if a save is in progress it skips the sample, and
///   [`Core::telemetry`] gives the last one that arrived.
pub struct Core {
    pub(crate) paths: Paths,
    /// Whoever finds the controller. The slot is empty while a [`crate::ConnectionAttempt`] has it
    /// in its hands (the attempt is made without the core's lock): until it comes back no other is
    /// started. It always comes back, also if the attempt is lost.
    pub(crate) connector: crate::controller::ConnectorHolder,
    /// How long to wait for the answer to each request to the controller.
    pub(crate) request_timeout: Duration,
    /// The profiles folder. `None` if it could not be opened: it is retried on use.
    pub(crate) store: Option<ProfileStore>,
    /// The Steam games from the last read. [`Core::games`] redoes it every time the interface
    /// asks for the list; [`Core::cover`] looks here instead of walking all the
    /// manifests again for every cover. `RefCell` because `games` is read-only for the caller.
    games_read: RefCell<Option<Vec<Game>>>,
    /// Which state of the working copy each view shows, and from which one rows and modes keep their numbers
    /// ([`crate::revision`]). `RefCell` because [`Core::view`] takes note of changes made outside an edit.
    revisions: RefCell<Revisions>,
    pub(crate) caps: Capabilities,
    pub(crate) connection: Connection,
    pub(crate) open_profile: Option<OpenProfile>,
    /// The `prefs.csv` of the last controller seen (normalised), or `None` if it had none: then the
    /// editor starts from the default values.
    pub(crate) controller_prefs: Option<String>,
    /// The app's slots: the controller's with the unsaved changes (`crate::slots`). `None` without a controller with
    /// slots.
    pub(crate) app_slots: Option<crate::slots::AppSlots>,
    /// The profile question the last [`Core::save`] asked (what it replaces and why), so that the confirmation
    /// that arrives answers **that** question: if by then the question would be another one (the controller was swapped
    /// and holds another profile), it is asked again instead of replacing something never shown. It also tells the
    /// two questions apart (replacing the profile, then overwriting the controller's `prefs.csv`). It is taken when
    /// any save starts; a `save(true)` with nothing stored confirms everything, as always.
    pub(crate) profile_asked: Option<(String, crate::ConfirmReason)>,
    /// What is mounted on the last controller seen ([`ALL_FITTED`] if none has been seen).
    pub(crate) fitted: Fitted,
    /// A "Save" that was cut off without knowing whether the controller managed to save: it is checked on reconnecting.
    pub(crate) pending: Option<PendingSave>,
    /// What the controller already holds and could not be written to the profiles folder: the PC copy is
    /// stale. It is retried on saving, on reconnecting and on closing.
    pub(crate) pending_pc_copy: Option<PendingSave>,
    /// How long [`Core::close`] waits for the file to be released when the PC copy is still behind (OneDrive, the
    /// antivirus or the indexer have it for a moment): by default [`PC_COPY_WAIT_ON_CLOSE`].
    pub(crate) pc_copy_wait_on_close: Duration,
    /// [`Core::close`] already waited as long as it had to for that copy: the second close of an exit (the interface
    /// command and then the end of the process) does not wait again.
    pub(crate) pc_copy_on_close_exhausted: bool,
    pub(crate) log: Log,
    /// What comes out in the next [`Core::poll`].
    pub(crate) notices: Vec<Notification>,
    /// The last telemetry sample that [`Core::poll`] drained, so that
    /// [`Core::telemetry`] does not lose it.
    pub(crate) pending_telemetry: Option<Telemetry>,
    /// The firmware images the app carries ([`Core::with_firmware`]).
    pub(crate) firmware: crate::FirmwareImages,
    /// The connector can update the firmware ([`crate::Connector::bootrom`]): the real port and the simulated
    /// controller, not the test transport.
    pub(crate) can_update: bool,
    /// How long each wait of an update lasts.
    pub(crate) update_timings: crate::UpdateTimings,
    /// The cancel of the update in progress (only while it waits for BOOTSEL).
    pub(crate) update_cancel: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    /// How the last update ended.
    pub(crate) last_update: Option<crate::UpdateOutcome>,
    /// The board of the last controller seen connected: proposed for a controller found in BOOTSEL.
    pub(crate) last_board: Option<String>,
    /// The copy the last update of this run of the app made, and of which controller: what can be said of its profiles
    /// while no session says which controller it is (BOOTSEL, an update running). Each controller's copy is on disk
    /// ([`crate::restore`]).
    pub(crate) last_update_copy: Option<crate::restore::ControllerCopy>,
    /// The client that asks the Steam store for a new profile's cover, if the app gave one ([`Core::with_store_covers`]).
    pub(crate) store_covers: Option<std::sync::Arc<dyn games::Fetch>>,
    /// How long the store is waited for ([`crate::cover_search::STORE_DEADLINE`] by default).
    pub(crate) store_deadline: Duration,
}

impl Core {
    /// A core with no controller yet: the first [`Core::poll`] looks for one. It opens the
    /// profiles folder and checks whether there is Steam; whatever fails goes to the log (it appears in the first polling pass) and the
    /// app keeps working.
    pub fn new(r: Paths, mut c: Box<dyn Connector>) -> Self {
        let can_update = c.bootrom().is_some();
        let mut n = Self {
            paths: r,
            connector: crate::controller::holder(c),
            request_timeout: link::REQUEST_TIMEOUT,
            store: None,
            games_read: RefCell::new(None),
            revisions: RefCell::default(),
            caps: Capabilities::v1(),
            connection: Connection::Searching,
            open_profile: None,
            controller_prefs: None,
            app_slots: None,
            profile_asked: None,
            fitted: ALL_FITTED,
            pending: None,
            pending_pc_copy: None,
            pc_copy_wait_on_close: PC_COPY_WAIT_ON_CLOSE,
            pc_copy_on_close_exhausted: false,
            log: Log::default(),
            notices: Vec::new(),
            pending_telemetry: None,
            firmware: crate::FirmwareImages::default(),
            can_update,
            update_timings: crate::UpdateTimings::default(),
            update_cancel: None,
            last_update: None,
            last_board: None,
            last_update_copy: None,
            store_covers: None,
            store_deadline: crate::cover_search::STORE_DEADLINE,
        };
        for notice in std::mem::take(&mut n.paths.notices) {
            n.record(Level::Warn, notice);
        }
        // The window shows the log and it is copied when asking for help: it says what the folder is called, never its
        // path (it carries the Windows user name). The full path is only shown by the "Profiles folder"
        // section, which is where it is chosen.
        n.record(
            Level::Info,
            format!(
                "profiles folder: {} ({})",
                crate::folder::folder_name(&n.paths.profiles),
                n.paths.profiles_origin.text()
            ),
        );
        if let Err(e) = n.store_mut() {
            n.record(
                Level::Error,
                format!("could not open the profiles folder: {e}"),
            );
        }
        match &n.paths.steam {
            None => n.record(
                Level::Info,
                "Steam was not found: a profile without a game can be created or imported",
            ),
            Some(root) => {
                if let Err(e) = installed_games(root) {
                    n.record(Level::Warn, format!("{e}"));
                }
            }
        }
        n
    }

    /// How long [`Core::close`] waits to be able to write the PC copy that was left behind (by default,
    /// [`PC_COPY_WAIT_ON_CLOSE`]). For the tests, which do not want to wait four seconds for a file that is not released.
    #[must_use]
    pub fn with_pc_copy_wait_on_close(mut self, wait: Duration) -> Self {
        self.pc_copy_wait_on_close = wait;
        self
    }

    /// Records an entry in the log and leaves it for the next polling pass.
    ///
    /// Safety net: no log entry carries the path of the app's folders, which have the
    /// Windows user name ([`Core::without_pc_paths`]).
    pub(crate) fn record(&mut self, level: Level, text: impl Into<String>) {
        let text = self.without_pc_paths(&text.into());
        let e = self.log.record(level, text);
        self.notices.push(Notification::Log(e));
    }

    /// The profiles folder, opening it if needed.
    pub(crate) fn store_mut(&mut self) -> Result<&mut ProfileStore, CoreError> {
        let store = match self.store.take() {
            Some(a) => a,
            None => ProfileStore::open(&self.paths.profiles, &self.paths.backups)?,
        };
        Ok(self.store.insert(store))
    }

    pub(crate) fn open_profile_mut(&mut self) -> Result<&mut OpenProfile, CoreError> {
        self.open_profile.as_mut().ok_or(CoreError::NoOpenProfile)
    }

    /// A working copy of that profile with the controller's preferences. If it is the preferences
    /// that cannot be used (a controller `prefs.csv` without the "Preferences" sheet, or that the controller does not read like the app:
    /// [`profiles::usable_prefs`]), it starts from the default values and warns once: on saving they will be replaced,
    /// and confirmation is asked first ([`Core::save`]).
    pub(crate) fn editing_of(&mut self, text: &str) -> Result<Editing, CoreError> {
        match Editing::new(text, self.controller_prefs.as_deref()) {
            Ok(e) => Ok(e),
            Err(e) if self.controller_prefs.is_some() => {
                let Ok(without_prefs) = Editing::new(text, None) else {
                    return Err(e.into());
                };
                self.controller_prefs = None;
                self.record(
                    Level::Warn,
                    format!(
                        "the controller's prefs.csv cannot be used ({e}): it starts from the default values, and saving will replace it with a well-formed one with them (confirmation is asked first)"
                    ),
                );
                Ok(without_prefs)
            }
            Err(e) => Err(e.into()),
        }
    }

    // ------------------------------------------------------------------------- queries

    /// The installed Steam games (empty if there is no Steam or it cannot be read), with whether they already have a
    /// profile. A game with a profile shows what the index says of it: the name it was given, its platform and whether
    /// it has an own cover.
    pub fn games(&self) -> Vec<GameView> {
        let read_items = self.read_games();
        let views = read_items
            .iter()
            .map(|j| {
                let profile = self.store.as_ref().and_then(|a| a.game_profile(j.appid));
                match profile {
                    Some(e) => GameView {
                        appid: j.appid,
                        name: e.name,
                        has_profile: true,
                        file: Some(e.file),
                        platform: e.platform,
                        own_cover: e.cover.is_some(),
                    },
                    None => GameView {
                        appid: j.appid,
                        name: j.name.clone(),
                        has_profile: false,
                        file: None,
                        platform: None,
                        own_cover: false,
                    },
                }
            })
            .collect();
        *self.games_read.borrow_mut() = Some(read_items);
        views
    }

    /// The game's cover (image from Steam's cache), if there is one. Looks the game up in the last
    /// list read; only reads it if none has been read yet.
    pub fn cover(&self, appid: u32) -> Option<Vec<u8>> {
        let mut saved = self.games_read.borrow_mut();
        let games = saved.get_or_insert_with(|| self.read_games());
        read_cover(games.iter().find(|j| j.appid == appid)?)
    }

    /// The cover of the profile `file` (ignoring case): its own one if it has one that can still be read, otherwise its
    /// game's on Steam ([`Core::cover`]) if it belongs to one. `None` if it has neither, or if there is no such profile.
    pub fn profile_cover(&self, file: &str) -> Option<Vec<u8>> {
        let store = self.store.as_ref()?;
        store
            .own_cover(file)
            .or_else(|| self.cover(store.entry(file)?.appid?))
    }

    /// A game, read again from Steam (on creating its profile it matters that it is installed now).
    fn find_game(&self, appid: u32) -> Option<Game> {
        self.read_games().into_iter().find(|j| j.appid == appid)
    }

    /// The installed games as last read for the game list, or read now if the list was never asked for.
    pub(crate) fn installed_games(&self) -> Vec<Game> {
        if let Some(games) = self.games_read.borrow().as_ref() {
            return games.clone();
        }
        self.read_games()
    }

    /// Walks the Steam libraries (empty if there is no Steam or it cannot be read).
    fn read_games(&self) -> Vec<Game> {
        self.paths
            .steam
            .as_ref()
            .and_then(|root| installed_games(root).ok())
            .unwrap_or_default()
    }

    /// The open profile's editor view, with what is mounted on the controller and where the profile stands
    /// relative to it ([`profiles::OnController`]). Used to repaint it when the controller changes (another
    /// board, other preferences, another saved profile). Does not talk to the controller.
    ///
    /// It also carries **what is unsaved** (`profile_dirty` and `controller_dirty`). Together they say the
    /// same as [`Core::has_changes`] with an open profile: the working copy's changes, split between the
    /// profile and `prefs.csv`; an imported, unsaved profile counts as the profile's; and if the controller is testing something
    /// unsaved with no changes of its own in `prefs.csv`, what is not saved is the profile.
    pub fn view(&self) -> Option<ProfileView> {
        let a = self.open_profile.as_ref()?;
        let v = a.editing.view(&self.caps, &self.fitted);
        let unsaved = a.imported
            || (!v.controller_dirty
                && self
                    .controller()
                    .is_some_and(crate::controller::Controller::has_staged));
        Some(
            v.with_unsaved_profile(unsaved)
                .with_on_controller(self.on_controller_of(a))
                .with_controller_runs_factory_profile(self.controller_runs_factory_profile())
                .with_pc_copy_stale(self.pc_copy_stale())
                .with_revision(self.revision()),
        )
    }

    /// Which state of the working copy the next view shows ([`ProfileView::revision`]): it grows with every change to the
    /// open profile, edits or not, and never goes back. An edit that names a row or a mode carries the one of the view it
    /// was computed from.
    pub fn revision(&self) -> u64 {
        let mut revisions = self.revisions.borrow_mut();
        revisions.observe(self.open_profile.as_ref());
        revisions.current()
    }

    /// Refuses an edit computed from a view of revision `revision` if what it `names` changed its number since
    /// ([`profiles::GridReason::Stale`]), or if there is no open profile ([`CoreError::NoOpenProfile`]).
    fn check_revision(&self, revision: u64, names: Names) -> Result<(), CoreError> {
        let open = self.open_profile.as_ref().ok_or(CoreError::NoOpenProfile)?;
        let mut revisions = self.revisions.borrow_mut();
        revisions.observe(Some(open));
        revisions
            .check(revision, names)
            .map_err(|reason| ProfileError::Grid(reason).into())
    }

    /// The last `max` log entries, from oldest to newest (the core
    /// keeps 200). So that the interface paints what happened before it started listening to events
    /// (startup, the controller's connection). It empties nothing.
    pub fn recent_log(&self, max: usize) -> Vec<crate::LogEntry> {
        self.log.latest(max)
    }

    /// The open profile's file (`Okami_HD.csv`).
    pub fn open_profile(&self) -> Option<String> {
        self.open_profile.as_ref().map(|a| a.disk.file.clone())
    }

    /// There are unsaved changes: in the profile's working copy (with its advanced settings) or being tested
    /// on the controller. The LED brightness the controller shows without saving ([`Core::set_led_brightness`]) is not
    /// one: it stays until a save or until a `revert` throws it away (closing the app or any reconnection, trying a
    /// profile, "Save slots", "Discard"), or until the controller is unplugged.
    pub fn has_changes(&self) -> bool {
        self.open_profile
            .as_ref()
            .is_some_and(OpenProfile::local_changes)
            || self
                .controller()
                .is_some_and(crate::controller::Controller::has_staged)
    }

    // ----------------------------------------------------------------------------- open

    /// Opens the game's profile, creating it from the template if it has none. **Sends nothing to the
    /// controller.** If the controller holds another version of that same profile, it sends the PC's and the log
    /// says so.
    pub fn open_game(&mut self, appid: u32) -> Result<ProfileView, CoreError> {
        if self.has_changes() {
            return Err(CoreError::PendingChanges);
        }
        // What the controller holds and the PC does not, before reading the disk.
        let _ = self.retry_pending_copy();
        let disk = match self.store_mut()?.game_profile(appid) {
            Some(e) => match self.store_mut()?.load(&e.file) {
                Err(ProfileError::Io(err)) if err.kind() == io::ErrorKind::NotFound => {
                    let disk = self.store_mut()?.recreate_game_profile(appid)?;
                    self.record(
                        Level::Warn,
                        format!(
                            "{}: this game's profile had been deleted; a new one was created",
                            disk.file
                        ),
                    );
                    disk
                }
                read_back => read_back?,
            },
            None => {
                let game = self
                    .find_game(appid)
                    .ok_or(CoreError::GameNotFound(appid))?;
                let disk = self.store_mut()?.create_for_game(&game)?;
                self.record(
                    Level::Info,
                    format!("created profile {} for \"{}\"", disk.file, game.name),
                );
                disk
            }
        };
        self.open(disk)
    }

    /// The profiles without a game in the folder (those of "Profile without a game", imports made with nothing
    /// open and those copied by hand), to open them again, with what the index says of each (the name it was given,
    /// its platform and whether it has an own cover); one without an entry shows its file's name (without `.csv` and
    /// with spaces instead of `_`) and no platform. Sorted by the displayed name, case-insensitively. Empty if the
    /// folder cannot be read.
    pub fn standalone_profiles(&self) -> Vec<StandaloneProfileView> {
        let Some(store) = &self.store else {
            return Vec::new();
        };
        let mut v: Vec<StandaloneProfileView> = store
            .profiles_without_game()
            .unwrap_or_default()
            .into_iter()
            .map(|file| match store.entry(&file) {
                Some(e) => StandaloneProfileView {
                    name: e.name.clone(),
                    platform: e.platform,
                    own_cover: e.cover.is_some(),
                    file,
                },
                None => StandaloneProfileView {
                    name: plain_name(&file),
                    platform: None,
                    own_cover: false,
                    file,
                },
            })
            .collect();
        v.sort_by_cached_key(|p| (p.name.to_lowercase(), p.file.clone()));
        v
    }

    /// Opens a profile without a game from the folder ([`Core::standalone_profiles`]). Like opening a game:
    /// it sends nothing to the controller and cannot be done with unsaved changes. The name has to be valid
    /// for the controller (no paths: `..\x.csv` is not valid).
    pub fn open_standalone_profile(&mut self, file: &str) -> Result<ProfileView, CoreError> {
        if self.has_changes() {
            return Err(CoreError::PendingChanges);
        }
        let _ = self.retry_pending_copy();
        if !is_profile(file) {
            return Err(ProfileError::InvalidName(file.to_owned()).into());
        }
        let disk = self.store_mut()?.load(file)?;
        self.open(disk)
    }

    /// Creates a profile without a game (without Steam, or standalone) with the details chosen in the "Profile
    /// details" dialog and opens it (§8.5). The platform is remembered for the next dialog ([`Core::last_platform`]).
    ///
    /// A name that is not valid, or a cover that cannot be used or copied, creates nothing. It looks for no cover: that is
    /// [`Core::cover_search`] and [`Core::new_standalone_profile_with`], which the app's command uses.
    pub fn new_standalone_profile(
        &mut self,
        details: NewProfileDetails,
    ) -> Result<ProfileView, CoreError> {
        self.new_standalone_profile_with(details, None)
    }

    /// Creates a profile without a game with `details`: its file from the template, its entry in the index and its own
    /// cover, if one was chosen. The platform is remembered for the next dialog.
    ///
    /// The cover is read and checked **before** anything is created, so an image that cannot be used leaves nothing
    /// behind. If its copy then cannot be written (a disk failure), the profile just created is removed again.
    pub(crate) fn create_with_details(
        &mut self,
        details: &NewProfileDetails,
    ) -> Result<ProfileOnDisk, CoreError> {
        let cover = details
            .cover
            .as_deref()
            .map(read_cover_source)
            .transpose()
            .map_err(file_error)?;
        let store = self.store_mut()?;
        let disk = store
            .create_standalone(&details.name, Some(details.platform))
            .map_err(file_error)?;
        if let Some((bytes, kind)) = cover
            && let Err(e) = store.set_cover_bytes(&disk.file, &bytes, kind)
        {
            // Without it, it would not be the profile that was asked for. Its entry, left without a file, is dropped
            // from the index on its next write; meanwhile it is not shown anywhere.
            let csv = store.root().join(&disk.file);
            if let Err(removal) = fs::remove_file(&csv) {
                self.record(
                    Level::Warn,
                    format!(
                        "{}: its cover could not be copied and the profile could not be removed again: {removal}",
                        disk.file
                    ),
                );
            }
            return Err(file_error(e));
        }
        self.record(
            Level::Info,
            format!("created profile without a game {}", disk.file),
        );
        self.remember_platform(details.platform);
        Ok(disk)
    }

    /// Changes the name the profile `file` shows, its platform and its own cover (the "Profile details" dialog). They
    /// live in the profiles folder's index, not in the CSV: **neither the file nor the open working copy are touched**,
    /// so it is allowed with unsaved changes, and nothing is sent to the controller. The controller's slots name the file,
    /// which keeps its name: they do not change either.
    ///
    /// What can be refused (a name that is not valid, taking the platform away, an image that cannot be a cover, a file
    /// that is not a profile in the folder) is checked before anything is written: then nothing changes. Only a disk
    /// failure on copying the cover leaves the name and the platform saved without the new cover; saving the same
    /// details again finishes it. A platform the edit changed is remembered for the next dialog
    /// ([`Core::last_platform`]); keeping the one the profile had (fixing a typo in its name) leaves the one chosen last.
    pub fn set_profile_details(
        &mut self,
        file: &str,
        details: ProfileDetails,
    ) -> Result<(), CoreError> {
        let new_cover = match &details.cover {
            CoverChange::Set { path } => Some(read_cover_source(path).map_err(file_error)?),
            CoverChange::Keep | CoverChange::Remove => None,
        };
        let store = self.store_mut()?;
        let previous = store.entry(file).and_then(|e| e.platform);
        store
            .set_profile_data(file, &details.name, details.platform)
            .map_err(file_error)?;
        if let Some((bytes, kind)) = new_cover {
            store.set_cover_bytes(file, &bytes, kind)
        } else if details.cover == CoverChange::Remove {
            store.remove_cover(file)
        } else {
            Ok(())
        }
        .map_err(file_error)?;
        self.record(
            Level::Info,
            format!("changed the details of profile {file}"),
        );
        if let Some(platform) = details.platform.filter(|&p| previous != Some(p)) {
            self.remember_platform(platform);
        }
        Ok(())
    }

    /// Deletes the profile `file` of the folder (the "Profile details" dialog, once confirmed): its CSV, its entry in the
    /// index and its own cover, leaving a copy in the backups folder ([`ProfileStore::delete_profile`]). Gives the path of that
    /// copy, or `None` if the CSV was already gone. **What the controller holds is not touched**: if the profile is in one of
    /// its slots, it stays there.
    ///
    /// If it is the open profile, it is closed: with unsaved changes only if `discard_changes` says that losing them was
    /// confirmed ([`CoreError::PendingChanges`] otherwise, and nothing is deleted), and then the controller stops trying
    /// them. The unsaved changes of **another** open profile neither matter nor change.
    ///
    /// If what the controller holds of it could not be written to the PC yet ([`Core::pc_copy_stale`]), it is written
    /// first, so that the copy has it; if it still cannot be, its error is given and nothing is deleted. A save of it that
    /// was interrupted is forgotten: on reconnecting, it would bring the deleted profile back.
    pub fn delete_profile(
        &mut self,
        file: &str,
        discard_changes: bool,
    ) -> Result<Option<String>, CoreError> {
        let is_open = self
            .open_profile
            .as_ref()
            .is_some_and(|a| same_name(&a.disk.file, file));
        if is_open && !discard_changes && self.has_changes() {
            return Err(CoreError::PendingChanges);
        }
        if self
            .pending_pc_copy
            .as_ref()
            .is_some_and(|p| same_name(&p.file, file))
        {
            self.retry_pending_copy()?;
        }
        let backup = self.store_mut()?.delete_profile(file).map_err(file_error)?;
        if self
            .pending
            .as_ref()
            .is_some_and(|p| same_name(&p.file, file))
        {
            self.pending = None;
        }
        if is_open {
            if self.has_changes()
                && let Err(e) = self.revert_controller()
            {
                // As on closing the app: closing the port is the same thing for the controller.
                self.record(
                    Level::Error,
                    format!("{e}: the port is closed so the controller goes back to what is saved"),
                );
                self.disconnect();
            }
            self.open_profile = None;
            self.forget_live();
        }
        let copy = backup
            .as_deref()
            .and_then(Path::file_name)
            .map(|n| n.to_string_lossy().into_owned());
        self.record(
            Level::Info,
            match copy {
                Some(copy) => {
                    format!("deleted profile {file}; there is a copy in the backups folder: {copy}")
                }
                None => format!("deleted profile {file}, whose file was already gone"),
            },
        );
        Ok(backup.map(|p| p.to_string_lossy().into_owned()))
    }

    /// The image at `path` as it would become a profile's own cover, for the "Profile details" dialog to show it, or
    /// why it cannot be one (too large, not a JPEG or a PNG, cannot be read). Writes nothing.
    pub fn cover_preview(&self, path: &Path) -> Result<Vec<u8>, CoreError> {
        let (bytes, _) = read_cover_source(path).map_err(file_error)?;
        Ok(bytes)
    }

    /// Remembers `platform` in `settings.json` as the one the next "Profile details" dialog starts from. It is only a
    /// hint: if it cannot be written the log says so and nothing else fails, and a `settings.json` this app cannot read
    /// (a newer app's, a broken one: that is already in the log) is not overwritten for it. Without settings (the tests),
    /// nothing.
    fn remember_platform(&mut self, platform: GamePlatform) {
        let Some(path) = self.paths.settings.clone() else {
            return;
        };
        match read_settings(&path) {
            SettingsRead::Loaded(s) if s.last_platform == Some(platform) => return,
            SettingsRead::Ignored(_) => return,
            SettingsRead::Loaded(_) | SettingsRead::Absent => {}
        }
        if let Err(e) = update_settings(&path, |s| s.last_platform = Some(platform)) {
            self.record(
                Level::Warn,
                format!("the platform chosen could not be remembered for next time: {e}"),
            );
        }
    }

    pub(crate) fn open(&mut self, disk: ProfileOnDisk) -> Result<ProfileView, CoreError> {
        let editing = self.editing_of(&disk.text)?;
        self.record(Level::Info, format!("opened profile {}", disk.file));
        self.warn_about_advanced_rows(&disk.file, &editing);
        self.open_profile = Some(OpenProfile::new(disk, editing));
        self.forget_live();
        self.warn_if_other_version();
        self.view().ok_or(CoreError::NoOpenProfile)
    }

    // ----------------------------------------------------------------------------- edit
    //
    // The edits that name a row or a mode by its number take first the `revision` of the view they were computed from,
    // and are refused with `GridReason::Stale` if the numbers they name changed since (`crate::revision`). Those that name
    // neither (adding a mode, the preferences, undo) take none.

    /// Assigns an output to an input in mode `mode` (from 1; with the action's name) and live-tests it.
    pub fn assign(
        &mut self,
        revision: u64,
        mode: u32,
        input: &str,
        output: &str,
        action: Option<&str>,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        self.edit(|e| e.assign(mode, input, output, action))?;
        self.after_edit()
    }

    /// Sets what a button does in the game (its action name) in mode `mode`, or removes it with `None`, and live-tests the
    /// profile (the controller does not run the name, but it holds the same file as the app).
    pub fn set_action(
        &mut self,
        revision: u64,
        mode: u32,
        output: &str,
        action: Option<&str>,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        self.edit(|e| e.set_action(mode, output, action))?;
        self.after_edit()
    }

    /// Sets the output (column A) and the action name of row `row` of mode `mode`, the row of gesture `input` alone, and
    /// live-tests the profile. The row number is the one of the view ([`profiles::RowView::row`]): one gesture can have
    /// several rows.
    pub fn set_output_at(
        &mut self,
        revision: u64,
        mode: u32,
        row: u32,
        input: &str,
        output: &str,
        action: Option<&str>,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Row)?;
        self.edit(|e| e.set_output_at(mode, row, input, output, action))?;
        self.after_edit()
    }

    /// Sets the output function (column B: `toggle`, `pulse 100 3`…) of row `row` of mode `mode`, the row of gesture
    /// `input`, and live-tests it.
    pub fn set_function_at(
        &mut self,
        revision: u64,
        mode: u32,
        row: u32,
        input: &str,
        function: &str,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Row)?;
        self.edit(|e| e.set_function_at(mode, row, input, function))?;
        self.after_edit()
    }

    /// Sets the note (column K) of row `row` of mode `mode`, the row of gesture `input`, or clears it with `None`, and
    /// live-tests the profile (the controller does not run the note, but it holds the same file as the app).
    pub fn set_note_at(
        &mut self,
        revision: u64,
        mode: u32,
        row: u32,
        input: &str,
        note: Option<&str>,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Row)?;
        self.edit(|e| e.set_note_at(mode, row, input, note))?;
        self.after_edit()
    }

    /// Removes row `row` of mode `mode`, the row of gesture `input` (its other rows stay), and live-tests the profile.
    pub fn remove_row(
        &mut self,
        revision: u64,
        mode: u32,
        row: u32,
        input: &str,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Row)?;
        self.edit(|e| e.remove_row(mode, row, input))?;
        self.after_edit()
    }

    /// Adds one more output to gesture `input` of mode `mode` (a new row after its last one) and live-tests the profile.
    pub fn add_output(
        &mut self,
        revision: u64,
        mode: u32,
        input: &str,
        output: &str,
        action: Option<&str>,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        self.edit(|e| e.add_output(mode, input, output, action))?;
        self.after_edit()
    }

    /// Moves row `row` of mode `mode`, the row of gesture `input`, to gesture `to`, and live-tests the profile.
    pub fn move_row(
        &mut self,
        revision: u64,
        mode: u32,
        row: u32,
        input: &str,
        to: &str,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Row)?;
        self.edit(|e| e.move_row(mode, row, input, to))?;
        self.after_edit()
    }

    /// Sets a preference that mode `mode` changes while it is active (`mouse_speed`, a threshold…) and live-tests the
    /// profile. Refused, changing nothing, if the value is out of range or leaves the mode's thresholds out of order
    /// ([`ProfileError::ModeOrder`]).
    pub fn set_mode_setting(
        &mut self,
        revision: u64,
        mode: u32,
        name: &str,
        value: i64,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        self.edit(|e| e.set_mode_setting(mode, name, value))?;
        self.after_edit()
    }

    /// Removes a preference that mode `mode` changes (the mode runs the profile's again) and live-tests the profile.
    pub fn remove_mode_setting(
        &mut self,
        revision: u64,
        mode: u32,
        name: &str,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        self.edit(|e| e.remove_mode_setting(mode, name))?;
        self.after_edit()
    }

    /// Applies an edit of the sheet view ([`GridOp`]: a cell, a paste, rows inserted, deleted or moved), whole or not at
    /// all, and live-tests the profile. It is one step of the history: a paste is undone at once.
    pub fn edit_sheet(&mut self, revision: u64, op: &GridOp) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Row)?;
        self.edit_with(op.reorders(), |e| e.edit_sheet(op))?;
        self.after_edit()
    }

    /// The words each column of the sheet view offers while typing, marking what this controller does not run.
    pub fn sheet_vocabulary(&self) -> SheetVocabulary {
        profiles::sheet::vocabulary(&self.caps)
    }

    /// Adds an empty mode called `name` after the last one and live-tests the profile.
    pub fn add_mode(&mut self, name: &str) -> Result<ProfileView, CoreError> {
        let n = self.edit(|e| e.add_mode(name))?;
        self.record(Level::Info, format!("added mode {n}"));
        self.after_edit()
    }

    /// Adds a copy of mode `mode` called `name` after the last mode and live-tests the profile.
    pub fn duplicate_mode(
        &mut self,
        revision: u64,
        mode: u32,
        name: &str,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        let n = self.edit(|e| e.duplicate_mode(mode, name))?;
        self.record(Level::Info, format!("duplicated mode {mode} as mode {n}"));
        self.after_edit()
    }

    /// Renames mode `mode` and live-tests the profile.
    pub fn rename_mode(
        &mut self,
        revision: u64,
        mode: u32,
        name: &str,
    ) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        let before = self.open_profile_mut()?.editing.profile_csv();
        self.edit(|e| e.rename_mode(mode, name))?;
        // Asking for the name it already has changes nothing, so it leaves no trace in the log.
        if self.open_profile_mut()?.editing.profile_csv() != before {
            self.record(Level::Info, format!("renamed mode {mode}"));
        }
        self.after_edit()
    }

    /// Removes mode `mode` and live-tests the profile.
    pub fn remove_mode(&mut self, revision: u64, mode: u32) -> Result<ProfileView, CoreError> {
        self.check_revision(revision, Names::Mode)?;
        self.edit(|e| e.remove_mode(mode))?;
        self.record(Level::Info, format!("removed mode {mode}"));
        self.after_edit()
    }

    /// Changes a sensitivity preference and live-tests it. **Sensitivity belongs to each game**:
    /// with [`PrefScope::Game`] it is written to the open profile's `Preferences` sheet and with
    /// [`PrefScope::Controller`] to the controller's default value (`prefs.csv`). Both need an open
    /// profile ([`CoreError::NoOpenProfile`]): both travel with it when testing and saving.
    ///
    /// The order of the thresholds is checked with the **effective values of this profile**, and also that of the
    /// advanced settings that depend on them: if the change leaves them badly ordered, it gives an error and changes nothing
    /// ([`profiles::Editing::set_pref`]). When changing the controller's default value the other games cannot be
    /// checked (only this one is open): on opening them a warning is given in the log and in the preferences involved, and
    /// `save` refuses with one whose sensitivity the controller cannot honour ([`profiles::Editing::chain_problems`]).
    pub fn set_pref(
        &mut self,
        name: &str,
        value: i64,
        scope: PrefScope,
    ) -> Result<ProfileView, CoreError> {
        self.edit(|e| e.set_pref(name, value, scope))?;
        self.after_edit()
    }

    /// Resets a sensitivity preference and live-tests it: with [`PrefScope::Game`] it removes the
    /// profile's row and the game inherits the controller's value again; with [`PrefScope::Controller`], the controller's default
    /// value goes back to the factory one. The same order checks as [`Core::set_pref`].
    pub fn reset_pref(&mut self, name: &str, scope: PrefScope) -> Result<ProfileView, CoreError> {
        self.edit(|e| e.reset_pref(name, scope))?;
        self.after_edit()
    }

    /// "Keep the controller's": the controller's default values that were changed here
    /// and that the controller has different ([`profiles::Editing::conflicts_with_controller`]) go back to what the controller has, and
    /// the conflicts are considered resolved. It is the opposite exit to that of [`Core::save`] with `true` after the
    /// `prefs.csv` dialog ("Use these ones"), which overwrites them. **It saves nothing and does not confirm replacing a
    /// controller profile**: afterwards, `save` goes on its way (and asks about the profile again if it was not yet
    /// confirmed). Everything else changed here stays. With no conflicts nothing changes. Gives the new view; with no open profile
    /// it gives [`CoreError::NoOpenProfile`].
    pub fn keep_controller_values(&mut self) -> Result<ProfileView, CoreError> {
        let resolved = self.edit(|e| Ok::<_, CoreError>(e.keep_controller_values()))?;
        if let Some(values) = crate::save::conflicts_text(&resolved) {
            self.record(
                Level::Info,
                format!(
                    "the controller's default values are kept and the ones changed here are discarded ({values})"
                ),
            );
        }
        self.after_edit()
    }

    /// Converts the profile's PlayStation outputs to Xbox and live-tests it.
    pub fn convert_to_xbox(&mut self) -> Result<ProfileView, CoreError> {
        let changed = self.edit(|e| Ok::<_, CoreError>(e.convert_to_xbox()))?;
        if changed > 0 {
            self.record(
                Level::Info,
                format!("{changed} PlayStation outputs converted to their Xbox names"),
            );
        }
        self.after_edit()
    }

    /// Runs an edit `f` on the working copy of the open profile and notes it in its history, so it can be undone. An edit
    /// that fails changes nothing and notes nothing; one that changes nothing is not noted either.
    pub(crate) fn edit<T, E: Into<CoreError>>(
        &mut self,
        f: impl FnOnce(&mut Editing) -> Result<T, E>,
    ) -> Result<T, CoreError> {
        self.edit_with(false, f)
    }

    /// [`Core::edit`] for an edit that may reorder rows (`reorders`): then every row and mode may have another number,
    /// whatever the layout says ([`GridOp::reorders`]). It takes note of the new revision and of what the edit renumbered
    /// ([`crate::revision`]).
    fn edit_with<T, E: Into<CoreError>>(
        &mut self,
        reorders: bool,
        f: impl FnOnce(&mut Editing) -> Result<T, E>,
    ) -> Result<T, CoreError> {
        let revisions = self.revisions.get_mut();
        let open = self.open_profile.as_mut().ok_or(CoreError::NoOpenProfile)?;
        revisions.observe(Some(open));
        let before = open.editing.clone();
        let layout = before.layout();
        let out = f(&mut open.editing).map_err(Into::into)?;
        let renumbered = if reorders {
            Renumbered::ALL
        } else {
            layout.renumbered(&open.editing.layout())
        };
        open.history.record(before, &open.editing);
        revisions.edited(Some(open), renumbered);
        Ok(out)
    }

    /// Undoes the last edit of the open profile (in any of its modes, its sensitivity or its advanced settings: everything
    /// the history notes) and live-tests the profile as it is left. `None` if there is nothing to undo: no edit since opening,
    /// saving or discarding, or the working copy changed afterwards by something that is not an edit. With no open profile,
    /// [`CoreError::NoOpenProfile`].
    pub fn undo(&mut self) -> Result<Option<ProfileView>, CoreError> {
        let open = self.open_profile_mut()?;
        if !open.history.undo(&mut open.editing) {
            return Ok(None);
        }
        self.record(Level::Info, "the last change was undone".to_owned());
        self.after_edit().map(Some)
    }

    /// Redoes what the last [`Core::undo`] undid, if no other edit came after it, and live-tests the profile. `None` if there
    /// is nothing to redo.
    pub fn redo(&mut self) -> Result<Option<ProfileView>, CoreError> {
        let open = self.open_profile_mut()?;
        if !open.history.redo(&mut open.editing) {
            return Ok(None);
        }
        self.record(Level::Info, "the undone change was redone".to_owned());
        self.after_edit().map(Some)
    }

    fn after_edit(&mut self) -> Result<ProfileView, CoreError> {
        self.try_live();
        self.view().ok_or(CoreError::NoOpenProfile)
    }

    /// Throws away **all** unsaved changes: the profile (with its advanced settings) and its preferences
    /// go back to what is on disk, and the controller stops testing anything (`revert`). With no open profile it only does the controller
    /// part and gives `None`; with one, it gives its view again.
    ///
    /// If the `revert` does not arrive, nothing of the app is thrown away and the error is given.
    pub fn discard(&mut self) -> Result<Option<ProfileView>, CoreError> {
        let file = self.open_profile.as_ref().map(|a| a.disk.file.clone());
        if file.is_some() || self.has_changes() {
            self.revert_controller()?;
        }
        let Some(file) = file else {
            return Ok(None);
        };
        // What the controller holds and the PC does not have is brought up to date before reading the disk again.
        let _ = self.retry_pending_copy();
        let disk = self.store_mut()?.load(&file)?;
        let editing = self.editing_of(&disk.text)?;
        self.open_profile = Some(OpenProfile::new(disk, editing));
        self.record(
            Level::Info,
            format!("changes to {file} discarded: the controller goes back to what is saved"),
        );
        Ok(self.view())
    }

    /// To close the app: if there are changes, the controller goes back to what is saved (`revert`), and the
    /// profile is closed. Afterwards [`Core::has_changes`] is false.
    ///
    /// If the `revert` does not arrive, the port is closed, which on the controller is the same thing (a DTR
    /// edge, PROTOCOL.md §1): so it does not fail.
    pub fn close(&mut self) -> Result<(), CoreError> {
        if self.has_changes() {
            if let Err(e) = self.revert_controller() {
                self.record(
                    Level::Error,
                    format!("{e}: the port is closed so the controller goes back to what is saved"),
                );
                self.disconnect();
            }
            if let Some(file) = self.open_profile() {
                self.record(
                    Level::Info,
                    format!("closed {file} without saving the changes"),
                );
            }
        }
        // Last chance for the PC to have what the controller holds (the log says if it fails). Before
        // closing the open profile: if it is that copy's, it starts from its file in memory.
        self.retry_pending_copy_on_close();
        self.open_profile = None;
        Ok(())
    }

    /// Like [`Core::retry_pending_copy`], but waiting up to `pc_copy_wait_on_close` for the file to be
    /// released, with ever longer pauses. Only the first close waits: if it could not be done, the next one tries once
    /// and leaves. The log records the result only once.
    fn retry_pending_copy_on_close(&mut self) {
        if self.pending_pc_copy.is_none() {
            return;
        }
        let wait = if self.pc_copy_on_close_exhausted {
            Duration::ZERO
        } else {
            self.pc_copy_wait_on_close
        };
        let limit = Instant::now() + wait;
        let mut pause = Duration::from_millis(100);
        loop {
            let remaining = limit.saturating_duration_since(Instant::now());
            let last = remaining <= pause;
            if self.retry_copy(last).is_ok() || last {
                break;
            }
            std::thread::sleep(pause.min(remaining));
            pause = (pause * 2).min(Duration::from_secs(1));
        }
        if self.pending_pc_copy.is_some() {
            self.pc_copy_on_close_exhausted = true;
        }
    }

    // ------------------------------------------------------------- import and export

    /// Imports a QuadStick `.csv` or `.xlsx` as the working copy of the open profile
    /// (with the internal name of its file), or of a new profile without a game if none is open. It is left unsaved
    /// and is live-tested.
    ///
    /// The new profile is created with `details` (those of the "Profile details" dialog: the platform is remembered for
    /// the next one, and a name or cover that is refused imports nothing) or, with `None`, with the file's name, no
    /// platform and no cover. With a profile open, `details` is not used: the profile keeps its own.
    pub fn import_profile(
        &mut self,
        path: &Path,
        details: Option<NewProfileDetails>,
    ) -> Result<ImportReport, CoreError> {
        if self.has_changes() {
            return Err(CoreError::PendingChanges);
        }
        let (text, report) = profiles::import_profile(path, &self.caps, &self.fitted)?;
        let disk = if let Some(a) = &self.open_profile {
            a.disk.clone()
        } else if let Some(details) = details {
            self.create_with_details(&details)?
        } else {
            let name = path
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            let disk = self
                .store_mut()?
                .create_standalone(&name, None)
                .map_err(file_error)?;
            self.record(
                Level::Info,
                format!("created profile without a game {}", disk.file),
            );
            disk
        };
        let mut editing = self.editing_of(&set_internal_name(&text, &disk.file))?;
        // What was imported is not saved, nor are its advanced settings: what is saved is what is on disk.
        editing.set_saved_advanced(&disk.text);
        self.warn_about_advanced_rows(&disk.file, &editing);
        let other_file = self
            .open_profile
            .as_ref()
            .is_none_or(|a| a.disk.file != disk.file);
        let file = disk.file.clone();
        let mut open_profile = OpenProfile::new(disk, editing);
        open_profile.imported = true;
        self.open_profile = Some(open_profile);
        if other_file {
            self.forget_live();
        }
        let origin = path
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        self.record(
            Level::Info,
            format!(
                "imported {origin} into {file}, unsaved: {} rows this controller supports and {} it does not",
                report.modes.iter().map(|m| m.supported.len()).sum::<usize>(),
                report.modes.iter().map(|m| m.unsupported.len()).sum::<usize>()
            ),
        );
        self.try_live();
        Ok(report)
    }

    /// Writes the profile's working copy to `path`, as `.csv` or as an Excel workbook.
    pub fn export_profile(&self, path: &Path, f: Format) -> Result<(), CoreError> {
        let a = self.open_profile.as_ref().ok_or(CoreError::NoOpenProfile)?;
        profiles::export_profile(&a.editing.profile_csv(), path, f)?;
        Ok(())
    }

    /// If the open profile's file changed outside the app (Excel), it reads it again, but
    /// only if there are no unsaved changes. Returns the new view if it reloaded.
    pub fn reload_if_changed(&mut self) -> Option<ProfileView> {
        let a = self.open_profile.as_ref()?;
        if !self.store.as_ref()?.external_change(&a.disk) {
            return None;
        }
        let file = a.disk.file.clone();
        let already_warned = a.external_notice;
        // What protects against outside changes is the **own edits**: the controller testing an unedited copy
        // (the "Test on the controller" button) is not a change to lose, and Excel's has to be seen.
        if a.local_changes() {
            if !already_warned {
                self.mark_external_notice();
                self.record(
                    Level::Warn,
                    format!(
                        "{file} changed outside the app; it is not reloaded because there are unsaved changes"
                    ),
                );
            }
            return None;
        }
        // The controller tests the earlier content: after reloading, either the new one is tested or it goes back to what is saved.
        let was_being_tried = self
            .controller()
            .is_some_and(crate::controller::Controller::has_staged);
        let read_back = match self.store.as_ref()?.load(&file) {
            Ok(disk) => self.editing_of(&disk.text).map(|e| (e, disk)),
            Err(e) => Err(e.into()),
        };
        match read_back {
            Ok((editing, disk)) => {
                self.open_profile = Some(OpenProfile::new(disk, editing));
                self.record(
                    Level::Info,
                    format!("{file} changed outside the app: it was read again"),
                );
                if was_being_tried && self.try_on_controller().is_err() {
                    // The new content cannot be tested (the controller would discard it, or does not answer): the controller goes back to what is saved.
                    let _ = self.revert_controller();
                }
                self.view()
            }
            Err(e) => {
                if !already_warned {
                    self.mark_external_notice();
                    self.record(
                        Level::Error,
                        format!("{file} changed outside the app and cannot be read: {e}"),
                    );
                }
                None
            }
        }
    }

    fn mark_external_notice(&mut self) {
        if let Some(a) = self.open_profile.as_mut() {
            a.external_notice = true;
        }
    }
}

/// An error of the profiles folder on creating a profile or changing its details: a disk failure is a [`CoreError::Io`],
/// as creating a profile gave before the store returned a [`ProfileError`]; anything else (a name, platform or cover
/// that is refused) is a [`CoreError::Profile`].
fn file_error(e: ProfileError) -> CoreError {
    match e {
        ProfileError::Io(e) => CoreError::Io(e),
        other => other.into(),
    }
}
