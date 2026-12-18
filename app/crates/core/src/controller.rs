//! The connection to the controller: finding it, opening the session, its events, disconnecting, and live-testing
//! the working copy (PROTOCOL.md §2 and "Switching profile").

use std::any::Any;
use std::cell::RefCell;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::mpsc::{Receiver, TryRecvError};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use link::{LinkError, LinkEvent, Session, Transport};
use profiles::{Slots, normalize};
use protocol::{
    ControllerFile, ControllerHello, FrameError, FrameShape, Hello, PREFS_NAME, RescueHello,
    SLOTS_NAME, StagedStatus, Telemetry, crc32, reserved_name, same_name,
};

use crate::controller_log::LogCache;
use crate::error::{ErrorCause, link_cause};
use crate::log::Level;
use crate::state::OpenProfile;
use crate::{Connector, ControllerState, Core, CoreError, Notification, SearchOutcome};

/// The controller's preferences file (§6).
pub(crate) const PREFS: &str = PREFS_NAME;

/// How many polling passes before a controller that could not be configured is tried again (bench firmware,
/// another version, no answer): about 5 s. This way its port is not opened and closed every second.
const POLLS_BETWEEN_RETRIES: u32 = 5;

/// How many consecutive commands must time out without a response to drop the controller and look for it again.
/// A single one may be a slow controller once; two, at 2 s each,
/// is already a controller that does not answer.
const TIMED_OUT_TO_RELEASE: u32 = 2;

/// What the connection is like.
pub(crate) enum Connection {
    /// No controller: it is looked for on every polling pass.
    Searching,
    /// There is something that cannot be configured: `state` says what. It is tried again when `wait`
    /// reaches 0 (one is subtracted per polling pass). Boxed: [`ControllerState::Connected`] is large, and this is
    /// never one.
    Rejected {
        state: Box<ControllerState>,
        wait: u32,
    },
    /// A v1 controller with its session open.
    Connected(Box<Controller>),
    /// The rescue mode of the loader A, with its session open: nothing to configure, only its log and `bootsel`.
    Rescue(Box<RescueController>),
    /// The firmware is being updated ([`crate::FirmwareUpdate`]): the job has the connector and the controller is not
    /// looked for until [`Core::finish_firmware_update`].
    Updating { step: crate::UpdateStep },
}

/// The profile to be left active on the controller, with its preferences.
#[derive(Debug, Clone)]
pub(crate) struct ProfileToTry {
    pub(crate) file: String,
    pub(crate) profile: String,
    pub(crate) prefs: String,
}

/// Where the profile being tested goes on a controller with slots: its slot, the `slots.csv` that puts it there (if
/// the one the controller holds does not already) and the profiles that leave the controller because their slot now belongs to another.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SlotTarget {
    pub(crate) n: u8,
    /// The `slots.csv` to send, or `None` if the one the controller holds is already this one.
    pub(crate) slots: Option<String>,
    /// The flash profiles that are no longer in any slot: they leave in the same `commit` (`stage_rm`).
    pub(crate) remove: Vec<String>,
    /// Only when the app's slot table is stale (the controller holds another one than the app started from): the
    /// different profile the controller holds in slot `n`, which "Save" asks about before replacing it. An assignment
    /// made in the app against an up-to-date table was already asked about, so it is `None` then.
    pub(crate) replaces: Option<String>,
    /// The destination was computed from the controller's table because the app's was stale: after saving, only this
    /// profile's slot is taken as saved and the app's other slot changes stay pending (and stale).
    pub(crate) from_controller_table: bool,
}

/// What the core wants the controller to have active provisionally (unsaved).
#[derive(Debug, Clone, Default)]
pub(crate) struct Desired {
    /// The open profile with its preferences, if it is being tested.
    pub(crate) profile: Option<ProfileToTry>,
    /// With slots, where that profile goes. `None` without slots (the single-profile flow).
    pub(crate) slot: Option<SlotTarget>,
}

/// What this app has sent to the controller of the open profile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LiveProfile {
    pub(crate) file: String,
    pub(crate) profile_crc: u32,
    pub(crate) prefs_crc: u32,
}

/// What this app has left active on the controller provisionally: with this, each edit sends
/// only what changes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Live {
    pub(crate) profile: Option<LiveProfile>,
    /// With slots: the profile's slot, the CRC of the `slots.csv` sent (`None` if it did not need sending) and the
    /// profiles removed provisionally.
    pub(crate) slot: Option<(u8, Option<u32>, Vec<String>)>,
}

impl Live {
    fn from(d: &Desired) -> Self {
        Self {
            profile: d.profile.as_ref().map(|p| LiveProfile {
                file: p.file.clone(),
                profile_crc: crc32(p.profile.as_bytes()),
                prefs_crc: crc32(p.prefs.as_bytes()),
            }),
            slot: d.slot.as_ref().map(|r| {
                (
                    r.n,
                    r.slots.as_ref().map(|t| crc32(t.as_bytes())),
                    r.remove.clone(),
                )
            }),
        }
    }

    /// One can go from what is there to `new_value` by sending only what changes: it is the same profile (or none) and, with
    /// slots, removes the same profiles and does not stop sending a `slots.csv` that was already sent (neither a `stage_rm` nor
    /// a provisional file can be undone without a `revert`).
    fn by_differences_to(&self, new_value: &Self) -> bool {
        let same_profile = match (&self.profile, &new_value.profile) {
            (Some(a), Some(b)) => same_name(&a.file, &b.file),
            (None, None) => true,
            _ => false,
        };
        let slots = match (&self.slot, &new_value.slot) {
            (Some((_, before, qa)), Some((_, now, qb))) => {
                qa == qb && (before.is_none() || now.is_some())
            }
            (None, None) => true,
            _ => false,
        };
        same_profile && slots
    }

    /// The same, profile by profile (ignoring case in the name) and CRC by CRC.
    fn equal(&self, other: &Self) -> bool {
        let profile = match (&self.profile, &other.profile) {
            (Some(a), Some(b)) => {
                same_name(&a.file, &b.file)
                    && a.profile_crc == b.profile_crc
                    && a.prefs_crc == b.prefs_crc
            }
            (None, None) => true,
            _ => false,
        };
        profile && self.slot == other.slot
    }
}

/// A controller in the rescue mode of the loader A ([`ControllerState::Rescue`]): its session (it answers `hello`, `log`,
/// `bootsel` and `reboot`) and what it said.
pub(crate) struct RescueController {
    pub(crate) session: Session,
    pub(crate) hello: RescueHello,
    /// Its port's USB serial number ([`Transport::usb_serial`]): which controller it is.
    pub(crate) usb_serial: Option<String>,
    events: Receiver<LinkEvent>,
    /// What has been read of its event log ([`Core::save_controller_log`]).
    pub(crate) log_cache: RefCell<LogCache>,
}

/// A connected controller.
pub(crate) struct Controller {
    pub(crate) session: Session,
    /// What its firmware said in `hello` (a `Controller` is only made with a firmware that answers its normal `hello`;
    /// the rescue mode of the loader A is a [`RescueController`]).
    pub(crate) hello: Hello,
    /// Its port's USB serial number ([`Transport::usb_serial`]): the chip's unique id, which tells it from another unit of
    /// the same board (the offer of a backup is that controller's, [`Core::restore_offer`]).
    pub(crate) usb_serial: Option<String>,
    events: Receiver<LinkEvent>,
    /// Its flash according to the last `ls` (or `commit`).
    pub(crate) flash: Vec<ControllerFile>,
    /// The profiles saved in the flash on connecting (or on saving): name and text, every one of them (also without
    /// slots, where a well-behaved controller holds one, but an odd flash may hold more: their text is what is kept in
    /// `backups/` before they are replaced).
    pub(crate) saved_profiles: Vec<(String, String)>,
    /// The provisional content according to the last `status` that was requested.
    pub(crate) staged: StagedStatus,
    pub(crate) live: Option<Live>,
    /// The firmware has slots (`hello.slots`): up to 5 profiles and `slots.csv`.
    pub(crate) has_slots: bool,
    /// The slots **the controller holds**: its `slots.csv` (hence the gesture) with what `status.slots` says without
    /// anything provisional (the controller's filter: a file that is not there leaves the slot empty). `None` without slots.
    pub(crate) slots: Option<Slots>,
    /// The active slot: `status.slot`, the `slot` event and what the app sends with the `slot` command.
    pub(crate) active_slot: Option<u8>,
    /// The LED brightness the controller shows without saving it ([`Core::set_led_brightness`] with `save` false, or a
    /// `commit` that said `busy`): its `prefs.csv` is provisional with that `brightness`. It goes when that `prefs.csv`
    /// stops being provisional: a `revert` (also the one a live test starts with), a `commit` that saves, or the
    /// controller being unplugged (it goes with the `Controller`).
    pub(crate) brightness_preview: Option<u8>,
    /// The app made a slot the active one with the `slot` command ([`Core::activate_slot`]) and it has not been saved:
    /// a `commit` would save it too (`PROTOCOL.md` §3 `slot`). Cleared by a `commit` that saves, a `revert` the app
    /// sends, and unplugging (it goes with the `Controller`). The side-tube gesture saves the slot on the controller, but
    /// the app cannot tell its `slot` event from the one of its own command: the flag stays, which only keeps the LED
    /// brightness from being saved until then.
    pub(crate) slot_unsaved: bool,
    /// What has been read of its event log while connected ([`Core::save_controller_log`]).
    pub(crate) log_cache: RefCell<LogCache>,
}

/// Six hexadecimal digits as a colour (the `color` of `status.slots`).
fn color_hex(t: &str) -> Option<[u8; 3]> {
    if t.len() != 6 || !t.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let v = |i: usize| u8::from_str_radix(&t[i..i + 2], 16).ok();
    Some([v(0)?, v(2)?, v(4)?])
}

impl Controller {
    /// The controller says it has something provisional, **not counting the LED brightness preview** (its `prefs.csv`
    /// alone, [`Controller::brightness_preview`]): that one is not a profile being tested, nor a change to save or
    /// discard, and it stays until a save or until a `revert` throws it away (closing the app or any reconnection, trying
    /// a profile, "Save slots", "Discard"), or until unplugging. A `commit` would save it all the same:
    /// [`Controller::has_provisional`].
    pub(crate) fn has_staged(&self) -> bool {
        self.has_provisional() && !self.only_brightness_preview()
    }

    /// The controller says it has something provisional, whatever it is: what a `commit` would save.
    pub(crate) fn has_provisional(&self) -> bool {
        !self.staged.staged.is_empty() || !self.staged.removed.is_empty()
    }

    /// All the controller has provisionally is the LED brightness preview.
    fn only_brightness_preview(&self) -> bool {
        self.brightness_preview.is_some()
            && self.staged.removed.is_empty()
            && self.staged.staged.iter().all(|f| same_name(f, PREFS))
    }

    /// The controller holds `file` the way the app would write it (`crc_app`, the CRC of the app's text), even if the bytes
    /// of its copy differ: an advanced-settings row that an earlier version saved without normalising (`0,4`)
    /// is the same version of the profile, just written differently.
    pub(crate) fn saves_like_app(&self, file: &str, crc_app: u32) -> bool {
        self.saved_profile(file)
            .is_some_and(|text| crc32(profiles::canonical_profile(text).as_bytes()) == crc_app)
    }

    /// The text the flash holds for that profile (read on connecting or written on saving).
    pub(crate) fn saved_profile(&self, file: &str) -> Option<&str> {
        self.saved_profiles
            .iter()
            .find(|(n, _)| same_name(n, file))
            .map(|(_, t)| t.as_str())
    }

    /// Records what the flash now holds of `file` (after a `commit`).
    pub(crate) fn note_saved(&mut self, file: &str, text: &str) {
        self.saved_profiles.retain(|(n, _)| !same_name(n, file));
        self.saved_profiles.push((file.to_owned(), text.to_owned()));
    }

    /// Adopts what a `status` says: the provisional content, the active slot and, if there is nothing provisional, the
    /// saved slots (`status.slots`, with the controller's filter). A `prefs.csv` that is no longer provisional takes the
    /// LED brightness preview with it (another `revert`, such as the one of "Save slots", threw it away).
    pub(crate) fn adopt_state(&mut self, p: StagedStatus) {
        if !p.staged.iter().any(|f| same_name(f, PREFS)) {
            self.brightness_preview = None;
        }
        if self.has_slots {
            self.active_slot = p.slot;
            if p.staged.is_empty()
                && p.removed.is_empty()
                && let (Some(table), Some(r)) = (&p.slots, self.slots.as_mut())
            {
                for dto in table {
                    let Some(i) = usize::from(dto.n)
                        .checked_sub(1)
                        .filter(|&i| i < profiles::N_SLOTS)
                    else {
                        continue;
                    };
                    // Like `slots_from_text`: a file that is not in the flash leaves the slot empty.
                    r.slots[i].file = dto
                        .file
                        .clone()
                        .filter(|f| self.flash.iter().any(|g| same_name(&g.name, f)));
                    if let Some(c) = color_hex(&dto.color) {
                        r.slots[i].color = c;
                    }
                }
            }
        }
        self.staged = p;
    }

    /// The controller's slots from the text of its saved `slots.csv`: what names a file that is not in
    /// the flash counts as empty (as the controller does).
    pub(crate) fn slots_from_text(&self, text: Option<&str>) -> Slots {
        let mut r = text.map_or_else(Slots::with_defaults, |t| Slots::read(t).0);
        for s in &mut r.slots {
            if s.file
                .as_deref()
                .is_some_and(|f| !self.flash.iter().any(|g| same_name(&g.name, f)))
            {
                s.file = None;
            }
        }
        r
    }

    /// The profile the controller runs according to what is known: with slots, that of the active slot; without them, the
    /// one saved in the flash.
    ///
    /// With slots and **none active** the firmware runs, without `slots.csv`, the first profile in the flash
    /// (`v1_profile`), and with a `slots.csv` with no valid slot, the factory one: that is what `status.profile` says
    /// (except with `factory`).
    pub(crate) fn active_profile(&self) -> Option<String> {
        if self.has_slots {
            let Some(n) = self.active_slot else {
                return self.staged.profile.clone().filter(|_| !self.staged.factory);
            };
            let n = usize::from(n);
            return self
                .slots
                .as_ref()?
                .slots
                .get(n.checked_sub(1)?)?
                .file
                .clone();
        }
        self.profile_in_flash().map(|f| f.name.clone())
    }

    /// The controller runs the built-in factory profile (the `factory` of the last `status`).
    pub(crate) fn at_factory(&self) -> bool {
        self.staged.factory
    }

    /// The profile saved in the flash (in v1, at most one). `prefs.csv` is a reserved name: it never
    /// counts as a profile. Any other file does (a `perfil_avanzado.csv` left by an earlier version
    /// of the app is just any file: it counts as the profile and saving another profile replaces it).
    pub(crate) fn profile_in_flash(&self) -> Option<&ControllerFile> {
        self.flash.iter().find(|f| !reserved_name(&f.name))
    }

    /// The flash profiles that are not `file`: those of another game, which must be removed in order to
    /// test or save this one on a controller **without slots** (it only admits one). With slots, none.
    pub(crate) fn other_profiles(&self, file: &str) -> Vec<String> {
        if self.has_slots {
            return Vec::new();
        }
        self.flash
            .iter()
            .filter(|f| !reserved_name(&f.name) && !same_name(&f.name, file))
            .map(|f| f.name.clone())
            .collect()
    }

    /// Its session, for the firmware update (which sends `bootsel` and backs up the files with it). The rest goes.
    pub(crate) fn into_session(self: Box<Self>) -> Session {
        self.session
    }

    fn state(&self) -> ControllerState {
        let info = &self.hello;
        ControllerState::Connected {
            fw: info.fw.clone(),
            board: info.board.clone(),
            chip_id: self.usb_serial.clone(),
            built: info.built.clone(),
            part: info.part.clone(),
            loader: info.loader.clone(),
            trial: info.trial,
            // Set by `Core::controller_state`, which has the app's images.
            firmware: crate::FirmwareStatus::default(),
            fitted: info.fitted,
            profile: self.active_profile(),
            // The game name is set by `Core::controller_state`, which has the games index.
            profile_name: None,
            at_factory: self.at_factory(),
            active_slot: self.active_slot,
            slots: self.slots.clone().map(Box::new),
            // Set by `Core::controller_state`, which has the controller's `prefs.csv`.
            led_brightness: crate::LedBrightness::default(),
        }
    }

    /// Leaves active on the controller, provisionally, what `d` says: the profile (with its advanced
    /// settings, which are its rows) and the preferences.
    ///
    /// The first time (or if what was there was left half done, or something has to be undone) it starts from what is saved:
    /// `revert`, `stage_rm` of the other games' profiles (with slots, only those that lose their slot),
    /// `prefs.csv`, the profile and, with slots, the `slots.csv` that puts it in its slot and the `slot` command that
    /// activates it. Afterwards it sends only what has changed, and nothing if nothing has changed.
    pub(crate) fn sync(&mut self, d: &Desired) -> Result<(), LinkError> {
        let new_value = Live::from(d);
        match self.live.take() {
            Some(v) if v.by_differences_to(&new_value) => {
                if v.equal(&new_value) {
                    self.live = Some(v);
                    return Ok(());
                }
                if let (Some(vp), Some(np), Some(p)) = (&v.profile, &new_value.profile, &d.profile)
                {
                    if vp.prefs_crc != np.prefs_crc {
                        self.session.stage(PREFS, p.prefs.as_bytes())?;
                    }
                    if vp.profile_crc != np.profile_crc {
                        self.session.stage(&p.file, p.profile.as_bytes())?;
                    }
                }
                if let Some(r) = &d.slot {
                    let before = v.slot.as_ref().and_then(|(_, crc, _)| *crc);
                    let now = r.slots.as_ref().map(|t| crc32(t.as_bytes()));
                    if now != before
                        && let Some(t) = &r.slots
                    {
                        self.session.stage(SLOTS_NAME, t.as_bytes())?;
                    }
                    // The `slot` command is only sent if the app has chosen another slot since the last time. If not, it is not sent:
                    // a change made with the gesture (`slot` event) is not undone by an edit. It is not compared with
                    // `active_slot`: events are only read during polling and it may lag behind; a `slot n` to the
                    // slot that is already active does nothing on the controller.
                    let chosen_before = v.slot.as_ref().map(|(n, _, _)| *n);
                    if chosen_before != Some(r.n) {
                        self.session.activate_slot(r.n)?;
                    }
                }
            }
            _ => {
                self.session.revert()?;
                // The `revert` also threw away the LED brightness being shown without saving, and a slot activated
                // without saving.
                self.brightness_preview = None;
                self.slot_unsaved = false;
                if let Some(p) = &d.profile {
                    for other in self.other_profiles(&p.file) {
                        self.session.stage_remove(&other)?;
                    }
                    if let Some(r) = &d.slot {
                        for other in &r.remove {
                            self.session.stage_remove(other)?;
                        }
                    }
                    self.session.stage(PREFS, p.prefs.as_bytes())?;
                    self.session.stage(&p.file, p.profile.as_bytes())?;
                    if let Some(r) = &d.slot {
                        if let Some(t) = &r.slots {
                            self.session.stage(SLOTS_NAME, t.as_bytes())?;
                        }
                        // After the `revert` the controller goes back to the saved slot: the profile's is activated.
                        self.session.activate_slot(r.n)?;
                    }
                }
            }
        }
        self.live = Some(new_value);
        let st = self.session.status()?;
        self.adopt_state(st);
        Ok(())
    }
}

/// What is read from the controller on connecting.
struct ControllerContents {
    prefs: Option<Vec<u8>>,
    /// The saved profiles, all of them.
    profiles: Vec<(String, Vec<u8>)>,
    /// How `clock` went: taken, not known by this firmware (`false`, which is fine), or an error. `None`: not sent, the
    /// PC's clock gave no real time ([`clock_time`]).
    clock: Option<Result<bool, LinkError>>,
}

/// What answered on opening a port.
enum Opened {
    /// A controller's firmware, with what was read from it.
    Controller(Box<Controller>, ControllerContents),
    /// The rescue mode of the loader A.
    Rescue(Box<RescueController>),
}

/// The PC's time `now` in unix seconds, for `clock`: `None` when it is no real time, so that `clock` is not sent. That is
/// 1970 itself (0, which the firmware would log as 1970-01-01, and the first second), before it, or past 2106 (it does
/// not fit in the command's 32 bits).
fn clock_time(now: SystemTime) -> Option<u32> {
    now.duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u32::try_from(d.as_secs()).ok())
        .filter(|&s| s > 0)
}

/// Reads `f` whole and checks it against what `ls` declared: exactly `size` bytes with that CRC. A read that does not
/// match (a firmware read bug: an early `eof`, a wrong offset) is tried once more; if it still does not match it is a
/// frame error. A truncated profile must never be taken as what the controller holds: it would be edited and saved
/// back, losing the rest for good.
pub(crate) fn read_checked(session: &Session, f: &ControllerFile) -> Result<Vec<u8>, LinkError> {
    let mut attempts = 0;
    loop {
        attempts += 1;
        let read_back = session.read_with_size(&f.name, f.size);
        let matches = match &read_back {
            Ok(data) => data.len() == f.size as usize && crc32(data) == f.crc,
            // More bytes than `ls` declared: the same kind of bad read.
            Err(LinkError::Frame(_)) => false,
            Err(_) => return read_back,
        };
        if matches {
            return read_back;
        }
        if attempts >= 2 {
            return match read_back {
                Err(e) => Err(e),
                Ok(data) => Err(LinkError::Frame(FrameError::Shape(FrameShape::Malformed(
                    format!(
                        "read of {:?} returned {} bytes with crc {:08x}, and `ls` declared {} bytes with crc {:08x}",
                        f.name,
                        data.len(),
                        crc32(&data),
                        f.size,
                        f.crc
                    ),
                )))),
            };
        }
    }
}

/// Opens the session and reads what is needed: `hello`, the PC's time (`clock`), `ls`, the saved `prefs.csv` and
/// profile, telemetry on and `status`. The rescue mode of the loader A only says its `hello`: there is nothing more to
/// read from it. Each request waits at most `timeout`.
///
/// It does not touch the core: it is what waits for the controller, and is done without the lock
/// ([`ConnectionAttempt::run`]).
fn open_controller(t: Box<dyn Transport>, timeout: Duration) -> Result<Opened, LinkError> {
    // Which controller it is (the chip's unique id, the same for the firmware B and A's rescue), before the session
    // takes the port.
    let usb_serial = t.usb_serial();
    let (session, events) = Session::open_with_timeout(t, timeout)?;
    let hello = match session.hello() {
        ControllerHello::Rescue(r) => {
            let hello = r.clone();
            return Ok(Opened::Rescue(Box::new(RescueController {
                session,
                hello,
                usb_serial,
                events,
                log_cache: RefCell::default(),
            })));
        }
        ControllerHello::Normal(h) => h.clone(),
    };
    // The time, so that the firmware B dates the entries of this boot in its log. One without a log answers `cmd`
    // (`Ok(false)`), which is fine; only the port going stops the connection. With no real time on the PC, nothing.
    let clock = clock_time(SystemTime::now()).map(|t| session.clock(t));
    if matches!(clock, Some(Err(LinkError::Disconnected))) {
        return Err(LinkError::Disconnected);
    }
    let flash = session.list()?;
    let prefs = match flash.iter().find(|f| same_name(&f.name, PREFS)) {
        Some(f) => Some(read_checked(&session, f)?),
        None => None,
    };
    let has_slots = hello.slots.is_some();
    // Every profile, also without slots: one that "Save" replaces is first kept in `backups/` if the PC lacks it.
    let mut profiles = Vec::new();
    for f in flash.iter().filter(|f| !reserved_name(&f.name)) {
        profiles.push((f.name.clone(), read_checked(&session, f)?));
    }
    let slots = match flash
        .iter()
        .find(|f| has_slots && same_name(&f.name, SLOTS_NAME))
    {
        Some(f) => Some(String::from_utf8_lossy(&read_checked(&session, f)?).into_owned()),
        None => None,
    };
    session.set_stream(true)?;
    let staged = session.status()?;
    let saved_profiles = profiles
        .iter()
        .map(|(n, d)| (n.clone(), String::from_utf8_lossy(d).into_owned()))
        .collect();
    let mut m = Controller {
        session,
        hello,
        usb_serial,
        events,
        flash,
        saved_profiles,
        staged: staged.clone(),
        live: None,
        has_slots,
        slots: None,
        active_slot: None,
        brightness_preview: None,
        slot_unsaved: false,
        log_cache: RefCell::default(),
    };
    if has_slots {
        m.slots = Some(m.slots_from_text(slots.as_deref()));
    }
    m.adopt_state(staged);
    Ok(Opened::Controller(
        Box::new(m),
        ControllerContents {
            prefs,
            profiles,
            clock,
        },
    ))
}

// ------------------------------------------------------------ trying to connect without the lock

/// Where the [`Connector`] is while nobody is using it. It is a shared slot, not a loose field of the
/// core, so that the connector **always comes back**: an attempt lost in any way (a panic,
/// an app that closes midway) returns it on being dropped ([`Lent`]), without going through the core's
/// lock.
pub(crate) type ConnectorHolder = Arc<Mutex<Option<Box<dyn Connector>>>>;

pub(crate) fn holder(c: Box<dyn Connector>) -> ConnectorHolder {
    Arc::new(Mutex::new(Some(c)))
}

fn lock_holder(r: &ConnectorHolder) -> std::sync::MutexGuard<'_, Option<Box<dyn Connector>>> {
    // Only an `Option` is moved: a thread that died holding the slot does not leave it half done.
    r.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The connector taken out of its slot. **On being dropped it returns it**, whatever happens: this way the core
/// cannot be left without a connector, neither through a panic nor through an attempt that nobody gets to run or
/// adopt. Dropping it only takes the slot (never the core's lock): it can be dropped with the lock held
/// or not, and at the same time as the app exits, with no risk of them blocking each other.
pub(crate) struct Lent {
    pub(crate) connector: Option<Box<dyn Connector>>,
    holder: ConnectorHolder,
}

impl Lent {
    /// Takes the connector out of the slot, if it is there.
    pub(crate) fn take_out(holder: &ConnectorHolder) -> Option<Self> {
        let connector = lock_holder(holder).take()?;
        Some(Self {
            connector: Some(connector),
            holder: holder.clone(),
        })
    }
}

impl Drop for Lent {
    fn drop(&mut self) {
        if let Some(c) = self.connector.take() {
            *lock_holder(&self.holder) = Some(c);
        }
    }
}

/// An attempt to open the controller made **without the core's lock**.
///
/// Finding the port, opening it and waiting for the `hello`, the `ls` and the files from something that has the
/// controller's USB identifier and does not answer is up to several seconds per attempt, and they repeat.
/// If that were done with the core held, every interface command would wait the same and the window
/// would look hung. So [`Core::start_polling`] takes the [`Connector`] out of its place and
/// hands it over here: [`ConnectionAttempt::run`] does the waiting without touching the core, and
/// [`Core::finish_polling`] adopts what came out.
///
/// Until the connector comes back no other attempt is started. **It always comes back**: on adopting the
/// result, and also if the attempt or its result are dropped without more ado (the app closes midway). And
/// if the connector or the transport panic during [`ConnectionAttempt::run`], the panic is
/// caught and comes out as a normal error ("the controller search failed; it will be retried"): the
/// thread running it does not die.
pub struct ConnectionAttempt {
    lent: Lent,
    timeout: Duration,
}

impl ConnectionAttempt {
    /// Finds the controller, opens it and reads its state. **Blocks** (up to several seconds with something that does not
    /// answer) and does not touch the core: it must be called without its lock. It does not panic: if what is
    /// inside does, the result says so.
    pub fn run(mut self) -> ConnectionOutcome {
        let timeout = self.timeout;
        let what = match self.lent.connector.as_mut() {
            None => Attempted::NoController,
            Some(connector) => {
                // The connector and the transport belong to whoever wrote them (and to tests): a panic
                // there is a failure of this search, not of the thread doing it.
                match catch_unwind(AssertUnwindSafe(|| match connector.find() {
                    // No port: a controller may be waiting in BOOTSEL (its drive is there).
                    SearchOutcome::NoController
                        if connector.bootrom().is_some_and(|b| !b.drives().is_empty()) =>
                    {
                        Attempted::Bootloader
                    }
                    SearchOutcome::NoController => Attempted::NoController,
                    SearchOutcome::Busy { port } => Attempted::Busy(port),
                    SearchOutcome::OriginalQuadStick { vid, pid } => {
                        Attempted::OriginalQuadStick { vid, pid }
                    }
                    SearchOutcome::Opened(t) => match open_controller(t, timeout) {
                        Ok(Opened::Controller(m, read_back)) => Attempted::Opened(m, read_back),
                        Ok(Opened::Rescue(r)) => Attempted::Rescue(r),
                        Err(e) => Attempted::Failed(e),
                    },
                })) {
                    Ok(what) => what,
                    Err(cause) => Attempted::Panicked(panic_text(cause.as_ref())),
                }
            }
        };
        ConnectionOutcome {
            lent: self.lent,
            what,
        }
    }
}

/// The text a panic carried (`panic!("…")`), for the log.
fn panic_text(cause: &(dyn Any + Send)) -> String {
    cause
        .downcast_ref::<&str>()
        .map(|s| (*s).to_owned())
        .or_else(|| cause.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "no further detail".to_owned())
}

/// What came out of an [`ConnectionAttempt`], for [`Core::finish_polling`]. It carries the connector:
/// if it is dropped without adopting it, the connector comes back anyway.
pub struct ConnectionOutcome {
    lent: Lent,
    what: Attempted,
}

enum Attempted {
    /// The connector found no controller.
    NoController,
    /// There is a controller plugged into this port, but it could not be opened (another program has it).
    Busy(String),
    /// None of ours, but an original QuadStick (its USB vendor and product ids).
    OriginalQuadStick { vid: u16, pid: u16 },
    /// No controller port, but a BOOTSEL drive: a controller waiting for its firmware.
    Bootloader,
    /// A version 1 controller, with the session open and what was read from it.
    Opened(Box<Controller>, ControllerContents),
    /// The rescue mode of the loader A, with its session open.
    Rescue(Box<RescueController>),
    /// There was something and it could not be configured (bench firmware, another version, no answer…).
    Failed(LinkError),
    /// The connector or the transport panicked (the text, for the log).
    Panicked(String),
}

impl Core {
    pub(crate) fn controller(&self) -> Option<&Controller> {
        match &self.connection {
            Connection::Connected(m) => Some(m),
            _ => None,
        }
    }

    pub(crate) fn controller_mut(&mut self) -> Option<&mut Controller> {
        match &mut self.connection {
            Connection::Connected(m) => Some(m),
            _ => None,
        }
    }

    /// The controller is running the built-in factory profile (`status.factory` of the last `status`,
    /// `PROTOCOL.md` §6): the flash holds no profile or the saved one cannot be used. `false` with no
    /// controller. It is what [`profiles::ProfileView::controller_runs_factory_profile`] carries.
    pub fn controller_runs_factory_profile(&self) -> bool {
        self.controller().is_some_and(Controller::at_factory)
    }

    /// What the controller is like.
    pub fn controller_state(&self) -> ControllerState {
        match &self.connection {
            Connection::Searching => ControllerState::Searching,
            Connection::Rejected { state, .. } => state.as_ref().clone(),
            Connection::Updating { step } => ControllerState::Updating { step: *step },
            Connection::Rescue(r) => ControllerState::Rescue {
                board: r.hello.board.clone(),
                chip_id: r.usb_serial.clone(),
                loader: r.hello.loader.clone(),
                fw: r.hello.fw.clone(),
                reason: crate::RescueReason::from_hello(&r.hello.reason),
                firmware: self.rescue_firmware_status(&r.hello),
            },
            Connection::Connected(m) => {
                let mut state = m.state();
                if let ControllerState::Connected {
                    profile,
                    profile_name,
                    firmware,
                    led_brightness,
                    ..
                } = &mut state
                {
                    if let Some(file) = profile {
                        *profile_name = Some(self.profile_name(file));
                    }
                    *firmware = self.firmware_status(&m.hello);
                    *led_brightness = self.led_brightness_of(m);
                }
                state
            }
        }
    }

    /// How long to wait for the answer to each request to the controller (by default, 2 s). For the tests,
    /// which do not want to wait two seconds for a controller that does not answer.
    #[must_use]
    pub fn with_request_timeout(mut self, timeout: Duration) -> Self {
        self.request_timeout = timeout;
        self
    }

    /// The whole polling pass at once, for whoever holds the core exclusively (the tests): it handles
    /// the controller's events, looks for it if there is none, and returns what has happened since the
    /// last time (also what the interface commands left in the log).
    ///
    /// **It waits for the controller with `&mut self`**, that is, with the core held. The interface layer does not
    /// call it: it does the three steps ([`Core::start_polling`], [`ConnectionAttempt::run`]
    /// and [`Core::finish_polling`]) and waits for the controller outside the lock.
    ///
    /// On connecting it reads the flash, `prefs.csv` and the saved profile, turns telemetry on, checks whether
    /// an interrupted "Save" was completed ([`crate::AfterReconnect`]) and live-tests the unsaved
    /// changes again.
    pub fn poll(&mut self) -> Vec<Notification> {
        let (mut notices, attempt) = self.start_polling();
        if let Some(attempt) = attempt {
            notices.extend(self.finish_polling(attempt.run()));
        }
        notices
    }

    /// The first step of polling, **with the lock and without waiting for anyone**: it handles the controller's
    /// events (log, disconnection), decides whether it is time to look for the controller and returns what has
    /// happened so far.
    ///
    /// If it is time to look (there is no controller, or the wait for a rejected controller has passed) and there is no other
    /// attempt in progress, it gives the [`ConnectionAttempt`]: the caller releases the lock, runs it
    /// ([`ConnectionAttempt::run`]) and returns the result to [`Core::finish_polling`]. A
    /// rejected controller is tried again every five polling passes (about 5 s), as always.
    pub fn start_polling(&mut self) -> (Vec<Notification>, Option<ConnectionAttempt>) {
        if let Some(t) = self.handle_events() {
            self.pending_telemetry = Some(t);
        }
        let find = match &mut self.connection {
            Connection::Connected(_) | Connection::Rescue(_) | Connection::Updating { .. } => false,
            Connection::Searching => true,
            Connection::Rejected { wait, .. } => {
                if *wait == 0 {
                    true
                } else {
                    *wait -= 1;
                    false
                }
            }
        };
        let timeout = self.request_timeout;
        let attempt = find
            .then(|| Lent::take_out(&self.connector))
            .flatten()
            .map(|lent| ConnectionAttempt { lent, timeout });
        (std::mem::take(&mut self.notices), attempt)
    }

    /// The third step of polling, **with the lock**: it adopts what came out of
    /// [`ConnectionAttempt::run`] and returns what has happened since [`Core::start_polling`]
    /// (the controller connected or rejected, the log, an interrupted save that was resolved).
    ///
    /// With an open controller, what is left to do is pure bookkeeping on what was already read
    /// (resolving the interrupted "Save", the preferences) plus live-testing the unsaved changes again,
    /// which are a few requests to a controller that has just answered. If that fails:
    /// the controller answers "no" → it stays connected, what it said is recorded and the change stays unsaved
    /// (as elsewhere); it is unplugged → `Searching` and it is looked for again right away; it does not answer in
    /// time or answers something unreadable → the session is left in doubt and dropped right there (an error, and it is
    /// retried a few seconds later) instead of continuing to ask it things with the lock held.
    pub fn finish_polling(&mut self, result: ConnectionOutcome) -> Vec<Notification> {
        let ConnectionOutcome { lent, what } = result;
        // The connector goes back to its slot (it would also come back on being dropped without more ado).
        drop(lent);
        let before = self.controller_state();
        match what {
            Attempted::NoController => {
                // If something was rejected, it no longer is.
                self.connection = Connection::Searching;
                self.notify_if_changed(&before);
            }
            Attempted::Opened(m, read_back) => {
                self.connection = Connection::Connected(m);
                self.after_connect(&before, read_back);
            }
            Attempted::Rescue(r) => {
                self.connection = Connection::Rescue(r);
                self.after_rescue(&before);
            }
            Attempted::Failed(e) => self.reject(&before, &e),
            Attempted::Busy(port) => self.port_busy(&before, &port),
            Attempted::OriginalQuadStick { vid, pid } => self.original_quadstick(&before, vid, pid),
            Attempted::Bootloader => self.bootloader(&before),
            Attempted::Panicked(cause) => self.search_failure(&before, &cause),
        }
        std::mem::take(&mut self.notices)
    }

    /// The most recent telemetry sample that has arrived since the last call, or `None` if none
    /// has arrived. It drains the controller's events (the log and the disconnection are handled
    /// the same as in [`Core::poll`]).
    pub fn telemetry(&mut self) -> Option<Telemetry> {
        let new_one = self.handle_events();
        let pending = self.pending_telemetry.take();
        new_one.or(pending)
    }

    /// Asks the controller to recompute the zero of the pressure sensors.
    pub fn zero(&mut self) -> Result<(), CoreError> {
        let r = self
            .controller()
            .ok_or(CoreError::NoController)?
            .session
            .zero();
        self.requested(r, "tube zero requested")
    }

    /// Asks the controller to calibrate the joystick centre.
    pub fn calibrate_joystick(&mut self) -> Result<(), CoreError> {
        let r = self
            .controller()
            .ok_or(CoreError::NoController)?
            .session
            .calibrate_joystick();
        self.requested(r, "joystick calibration requested")
    }

    fn requested(&mut self, r: Result<(), LinkError>, done: &str) -> Result<(), CoreError> {
        match r {
            Ok(()) => {
                self.record(Level::Info, done);
                Ok(())
            }
            Err(e) => {
                self.controller_failure("the controller did not do it", &e);
                Err(e.into())
            }
        }
    }

    /// Drains the controller's events: records its log, handles the disconnection and returns the last
    /// telemetry sample.
    fn handle_events(&mut self) -> Option<Telemetry> {
        // A's rescue sends nothing but the port going: then the controller is looked for again, whatever it is now.
        if let Connection::Rescue(r) = &self.connection {
            let gone = loop {
                match r.events.try_recv() {
                    Ok(LinkEvent::Disconnected) | Err(TryRecvError::Disconnected) => break true,
                    Ok(_) => {}
                    Err(TryRecvError::Empty) => break false,
                }
            };
            if gone {
                self.disconnect();
            }
            return None;
        }
        let Connection::Connected(m) = &self.connection else {
            return None;
        };
        let mut last = None;
        let mut logs = Vec::new();
        let mut dropped = false;
        let mut slot = None;
        loop {
            match m.events.try_recv() {
                Ok(LinkEvent::Telemetry(t)) => last = Some(t),
                Ok(LinkEvent::Log(r)) => logs.push(r),
                Ok(LinkEvent::Slot(n)) => slot = Some(n),
                Ok(LinkEvent::Disconnected) | Err(TryRecvError::Disconnected) => {
                    dropped = true;
                    break;
                }
                Err(TryRecvError::Empty) => break,
            }
        }
        for r in logs {
            self.record(
                Level::from_controller(&r.level),
                format!("controller: {}", r.msg),
            );
        }
        if let Some(n) = slot {
            let before = self.controller_state();
            if let Some(m) = self.controller_mut()
                && m.has_slots
            {
                m.active_slot = (n != 0).then_some(n);
            }
            self.notify_if_changed(&before);
        }
        if dropped {
            self.disconnect();
        }
        last
    }

    /// Tells the interface that the controller's state is no longer `before`. It does not repeat what is already in the queue:
    /// if an operation already announced this same state (e.g. `controller_failure` inside another that also
    /// compares), it is not announced twice.
    pub(crate) fn notify_if_changed(&mut self, before: &ControllerState) {
        let now = self.controller_state();
        if now == *before {
            return;
        }
        let already_warned = self.notices.iter().rev().find_map(|a| match a {
            Notification::Controller(e) => Some(e == &now),
            _ => None,
        });
        if already_warned != Some(true) {
            self.notices.push(Notification::Controller(now));
        }
    }

    /// The connector or the transport panicked while looking for the controller: this is reported (in the log with
    /// the detail, on screen without it) and it is retried in a few seconds, as with any
    /// other error. The connector is already back.
    fn search_failure(&mut self, before: &ControllerState, cause: &str) {
        let text = "controller search failed; it will be retried";
        let state = ControllerState::Error {
            cause: ErrorCause::SearchFailedRetrying,
        };
        if state != *before {
            self.record(Level::Error, format!("{text} ({cause})"));
        }
        self.connection = Connection::Rejected {
            state: Box::new(state),
            wait: POLLS_BETWEEN_RETRIES - 1,
        };
        self.notify_if_changed(before);
    }

    /// The controller is plugged in and another program has its port: it is not that there is no controller, and
    /// this is said. It is retried in a few seconds, and the log records it once, not on every
    /// attempt.
    fn port_busy(&mut self, before: &ControllerState, port: &str) {
        let text = format!(
            "the controller is plugged in ({port}), but another program has its port open: close the bench web page, the serial monitor or whatever program uses it"
        );
        let state = ControllerState::Error {
            cause: ErrorCause::PortBusy {
                port: port.to_owned(),
            },
        };
        if state != *before {
            self.record(Level::Warn, text);
        }
        self.connection = Connection::Rejected {
            state: Box::new(state),
            wait: POLLS_BETWEEN_RETRIES - 1,
        };
        self.notify_if_changed(before);
    }

    /// An original QuadStick is plugged in and none of ours: it is said (in the log, once) and nothing is
    /// sent to it. Ours is looked for again on the very next poll (`wait: 0`), so plugging it in does not
    /// wait the few seconds of a rejected controller.
    fn original_quadstick(&mut self, before: &ControllerState, vid: u16, pid: u16) {
        let state = ControllerState::OriginalQuadStick { vid, pid };
        if state != *before {
            self.record(
                Level::Info,
                format!("an original QuadStick is plugged in (USB {vid:04X}:{pid:04X}): this app does not configure it"),
            );
        }
        self.connection = Connection::Rejected {
            state: Box::new(state),
            wait: 0,
        };
        self.notify_if_changed(before);
    }

    /// No controller port, but a BOOTSEL drive: a controller waits for its firmware (after an update that did not boot,
    /// three crashes in a row, or held while plugging in). It is said once and looked at again on every poll: when the
    /// drive goes, or a controller comes up, the state changes at once.
    fn bootloader(&mut self, before: &ControllerState) {
        let state = ControllerState::Bootloader {
            board: self.last_board.clone(),
        };
        if state != *before {
            self.record(
                Level::Info,
                "a controller is waiting in BOOTSEL (its drive is there): its firmware can be installed",
            );
        }
        self.connection = Connection::Rejected {
            state: Box::new(state),
            wait: 0,
        };
        self.notify_if_changed(before);
    }

    /// There is something and it could not be configured: what is said, and it is retried in a few seconds.
    fn reject(&mut self, before: &ControllerState, e: &LinkError) {
        let (state, level) = match e {
            LinkError::BenchFirmware => (ControllerState::BenchFirmware, Level::Warn),
            LinkError::IncompatibleProtocol(proto) => {
                (ControllerState::Incompatible { proto: *proto }, Level::Warn)
            }
            other => (
                ControllerState::Error {
                    cause: link_cause(other),
                },
                Level::Error,
            ),
        };
        if state != *before {
            self.record(level, e.to_string());
        }
        self.connection = Connection::Rejected {
            state: Box::new(state),
            wait: POLLS_BETWEEN_RETRIES - 1,
        };
        self.notify_if_changed(before);
    }

    /// The rescue mode of the loader A answered: it is said once, with why, and the board is remembered (for a drive in
    /// BOOTSEL later).
    fn after_rescue(&mut self, before: &ControllerState) {
        if let Connection::Rescue(r) = &self.connection {
            let h = &r.hello;
            let text = format!(
                "the controller is in the rescue mode of the loader A {} (board {}, reason {}, firmware B {}): its firmware can be written again",
                h.loader,
                h.board,
                h.reason,
                h.fw.as_deref().unwrap_or("none")
            );
            let board = h.board.clone();
            if self.controller_state() != *before {
                self.record(Level::Warn, text);
            }
            self.last_board = Some(board);
        }
        self.notify_if_changed(before);
    }

    fn after_connect(&mut self, before: &ControllerState, read_back: ControllerContents) {
        if let ControllerState::Connected {
            fw,
            board,
            fitted,
            loader,
            ..
        } = self.controller_state()
        {
            self.fitted = fitted;
            self.record(
                Level::Info,
                match loader {
                    Some(a) => {
                        format!("controller connected: board {board}, firmware {fw}, loader A {a}")
                    }
                    None => format!("controller connected: board {board}, firmware {fw}"),
                },
            );
            self.last_board = Some(board);
        }
        // `clock` not known (a firmware without a log) is fine; another failure only costs the dates of this boot.
        match &read_back.clock {
            Some(Err(e)) => self.record(
                Level::Warn,
                format!(
                    "the controller did not take the time of the PC ({e}): the entries of its event log for this boot have no date"
                ),
            ),
            None => self.record(
                Level::Warn,
                "the PC's clock gives no valid time, so the controller was not sent one: the entries of its event log for this boot have no date",
            ),
            Some(Ok(_)) => {}
        }
        self.note_restore_offer();
        // A `prefs.csv` that cannot be read is not the same as having none: the latter has no values to overwrite.
        let prefs_unreadable = read_back
            .prefs
            .as_ref()
            .is_some_and(|bytes| normalize(bytes).is_err());
        let prefs = read_back.prefs.and_then(|bytes| match normalize(&bytes) {
            Ok(t) => Some(t),
            Err(e) => {
                self.record(
                    Level::Warn,
                    format!(
                        "the controller's prefs.csv cannot be read ({e}): it starts from the factory values, and saving will replace it with a well-formed one (confirmation is asked first)"
                    ),
                );
                None
            }
        });
        for (name, bytes) in &read_back.profiles {
            if let Err(e) = normalize(bytes) {
                self.record(
                    Level::Warn,
                    format!("the controller's profile {name} cannot be read: {e}"),
                );
            }
        }
        self.adopt_controller_slots();
        let prefs_change = prefs != self.controller_prefs;
        self.controller_prefs = prefs;
        self.notify_if_changed(before);

        self.resolve_pending();
        // A PC copy that was left behind in an earlier save: it is retried.
        let _ = self.retry_pending_copy();

        // The open profile, with this controller's preferences if there are no changes to lose.
        if prefs_change {
            self.controller_prefs_changed(prefs_unreadable);
        }
        // The open profile's advanced settings may not be in order with this controller's preferences:
        // it is not saved until fixed.
        if let Some(problem) = self.open_profile.as_ref().and_then(|a| {
            a.editing
                .advanced()
                .order_problems(&a.editing.general_prefs())
                .into_iter()
                .next()
        }) {
            self.record(
                Level::Warn,
                format!(
                    "the advanced settings are not in order with this controller's preferences ({problem}): they cannot be saved until this is fixed"
                ),
            );
        }

        // This controller's preferences may leave the open profile's sensitivity unmet.
        if prefs_change
            && let Some((file, problems)) = self
                .open_profile
                .as_ref()
                .map(|a| (a.disk.file.clone(), a.editing.chain_problems()))
        {
            for text in problems {
                self.record(Level::Warn, format!("{file}: {text}"));
            }
        }

        self.warn_if_other_version();
        // The unsaved changes are live-tested again: on unplugging, the controller threw them away. It is the
        // only thing in adopting the connection that talks to the controller (with the lock held).
        match self.attempt_live_try() {
            None => {}
            Some(Ok(())) => self.record(
                Level::Info,
                "unsaved changes tested on the controller again",
            ),
            // The same as elsewhere: the controller answered "no" (the link is fine: it stays
            // connected, what it said is recorded and the change stays unsaved) or it was unplugged (it
            // disconnects, and is looked for again right away).
            Some(Err(e @ (LinkError::Controller(_) | LinkError::Disconnected))) => {
                self.controller_failure("could not test the change on the controller", &e);
            }
            // Not answering in time or answering something unreadable, right after having answered,
            // leaves the session in doubt: nothing more is asked of it with the lock held, it is dropped with an
            // error and tried again with the usual wait (otherwise it would be one attempt per second).
            Some(Err(e)) => {
                self.record(
                    Level::Error,
                    format!("could not test the changes on the controller again: {e}"),
                );
                self.release_controller(Connection::Rejected {
                    state: Box::new(ControllerState::Error {
                        cause: link_cause(&e),
                    }),
                    wait: POLLS_BETWEEN_RETRIES - 1,
                });
            }
        }
    }

    /// Warns in the log about the advanced-settings rows of a freshly read profile that are invalid
    /// (out of range, not a number…): the controller ignores them **row by row**, just like the
    /// import (`PROTOCOL.md` §6.1), and the app shows the general or factory value for those settings.
    /// The file is not touched until that setting is changed or reset.
    pub(crate) fn warn_about_advanced_rows(&mut self, file: &str, editing: &profiles::Editing) {
        let report = editing.advanced_report();
        // Rows that were put into their canonical form on opening. The file on disk does not change until saving.
        if let Some(first) = editing.normalizations().first() {
            // A row may carry two notes (it is normalised and it could also be a thousand): the rows are counted.
            let n = editing
                .normalizations()
                .iter()
                .map(|f| f.row)
                .collect::<std::collections::BTreeSet<_>>()
                .len();
            self.record(
                Level::Info,
                format!(
                    "{file}: {n} advanced-settings {} {} in canonical form (the first, \"{}\": {}); the file does not change until the profile is saved",
                    if n == 1 { "row was" } else { "rows were" },
                    "put",
                    first.key,
                    first.reason()
                ),
            );
        }
        // Sensitivity rows that are read as they are sent (without a U+00A0 at an edge, which the
        // writer removes and so never reaches the controller). The file on disk does not change until saving either.
        if let Some(first) = editing.sensitivity_normalizations().first() {
            let n = editing.sensitivity_normalizations().len();
            self.record(
                Level::Info,
                format!(
                    "{file}: {n} sensitivity {} {} as it is sent to the controller (the first, \"{}\": {}); the file does not change until the profile is saved",
                    if n == 1 { "row is" } else { "rows are" },
                    "read",
                    first.key,
                    first.reason()
                ),
            );
        }
        // The same in the controller's `prefs.csv`, which the app sends it with every profile on testing and on saving.
        if let Some(first) = editing.prefs_normalizations().first() {
            let n = editing.prefs_normalizations().len();
            self.record(
                Level::Info,
                format!(
                    "controller prefs.csv: {n} sensitivity {} {} as it is sent to the controller (the first, \"{}\": {}); the controller receives it like this when testing or saving a profile",
                    if n == 1 { "row is" } else { "rows are" },
                    "read",
                    first.key,
                    first.reason()
                ),
            );
        }
        if let Some(first) = report.errors.first() {
            let n = report.errors.len();
            self.record(
                Level::Warn,
                format!(
                    "{file} has {n} advanced-settings {} with an invalid value (the first, \"{}\": {}): the controller ignores them and the general or factory value is used; the file is not touched until that setting is changed",
                    if n == 1 { "row" } else { "rows" },
                    first.key,
                    first.reason()
                ),
            );
        }
        // The effective sensitivity the controller cannot honour (through inheritance, an import or a stray
        // row): it would throw it all away and use the factory one.
        for text in editing.chain_problems() {
            self.record(Level::Warn, format!("{file}: {text}"));
        }
        // The format the controller does not recognise: it would discard the whole profile and run the factory one. It is neither saved nor
        // sent to it until fixed in the file.
        for p in editing.format_problems() {
            self.record(Level::Warn, format!("{file}: {}", p.text()));
        }
    }

    /// The controller's `prefs.csv` (`controller_prefs`) is no longer the one the open profile started from: on connecting
    /// a controller, or after saving its LED brightness from the "Controller" screen. The open profile takes it: if it has no
    /// changes to lose, its working copy is made again on top of it; if it has, they are kept
    /// ([`Core::adopt_controller_prefs`], where `unreadable` is explained).
    pub(crate) fn controller_prefs_changed(&mut self, unreadable: bool) {
        let Some(a) = &self.open_profile else {
            return;
        };
        if a.local_changes() {
            self.adopt_controller_prefs(unreadable);
        } else {
            let disk = a.disk.clone();
            match self.editing_of(&disk.text) {
                Ok(e) => self.open_profile = Some(OpenProfile::new(disk, e)),
                Err(e) => self.record(Level::Error, e.to_string()),
            }
        }
    }

    /// The open profile has unsaved changes and this controller's preferences arrive.
    ///
    /// The controller's default sensitivity (`prefs.csv`) belongs to all games: saving with the one the app invented
    /// without a controller, or with another controller's, would reset it without anyone having touched it. The controller's is adopted
    /// **keeping what was changed here** ([`profiles::Editing::adopt_prefs`]); only if the same value was changed
    /// that the controller has different is there a conflict, which is stated clearly and [`Core::save`] asks to confirm before
    /// overwriting it. A pending conflict survives the controller coming back with the same `prefs.csv` or one that cannot be
    /// read (`unreadable`); it is only considered seen if the controller that arrives has no `prefs.csv`: there are no values of its own to
    /// overwrite.
    fn adopt_controller_prefs(&mut self, unreadable: bool) {
        let result = match (self.open_profile.as_mut(), self.controller_prefs.as_deref()) {
            // What the working copy is based on changes: a step from before would bring the old base back.
            (Some(a), Some(prefs)) => {
                a.history.clear();
                Some(a.editing.adopt_prefs(prefs))
            }
            (Some(a), None) => {
                if !unreadable {
                    a.history.clear();
                    a.editing.forget_conflicts();
                }
                None
            }
            _ => None,
        };
        match result {
            // The controller has no `prefs.csv` (or it cannot be read): the app's will be saved.
            None => self.record(
                Level::Warn,
                "the controller's preferences are not the ones in the app: saving will use the app's",
            ),
            Some(Err(e)) => self.record(
                Level::Warn,
                format!(
                    "the controller's prefs.csv cannot be used ({e}): saving will replace it with a well-formed one with the app's preferences (confirmation is asked first)"
                ),
            ),
            Some(Ok(adoption)) => {
                if let Some(conflicts) = crate::save::conflicts_text(&adoption.conflicts) {
                    self.record(
                        Level::Warn,
                        format!(
                            "the controller's preferences are not the ones in the app ({conflicts}): saving will use the app's, and confirmation is asked first"
                        ),
                    );
                }
                if !adoption.kept.is_empty() {
                    self.record(
                        Level::Info,
                        format!(
                            "the controller's preferences (its sensitivity) are used for the open profile, except the changes made here to the controller's values ({}), which will be saved with the other controller values",
                            adoption.kept.join(", ")
                        ),
                    );
                } else if adoption.conflicts.is_empty() {
                    self.record(
                        Level::Info,
                        "the controller's preferences (its sensitivity) are used for the open profile",
                    );
                }
            }
        }
    }

    /// Drops the controller (closes the port, which on the controller is a `revert`) and looks for it again.
    pub(crate) fn disconnect(&mut self) {
        self.release_controller(Connection::Searching);
    }

    /// Closes the connected controller's session on purpose, so that the next poll opens it again and reads everything
    /// it holds (after sending back a backup, [`Core::restore_profiles`]). Nothing is staged then: closing the port, a
    /// `revert`, throws nothing away.
    pub(crate) fn read_controller_again(&mut self) {
        let before = self.controller_state();
        if matches!(self.connection, Connection::Connected(_)) {
            self.connection = Connection::Searching;
            self.pending_telemetry = None;
        }
        self.notify_if_changed(&before);
    }

    /// Drops the connected controller and leaves the connection as `after`. With no controller connected it does
    /// nothing.
    fn release_controller(&mut self, after: Connection) {
        let before = self.controller_state();
        if matches!(self.connection, Connection::Rescue(_)) {
            self.connection = after;
            self.record(
                Level::Info,
                "the controller left the rescue mode (unplugged, or rebooting): it is looked for again",
            );
        } else if matches!(self.connection, Connection::Connected(_)) {
            self.connection = after;
            self.pending_telemetry = None;
            self.record(
                Level::Info,
                "controller disconnected: it goes back to what was last saved",
            );
            if self
                .open_profile
                .as_ref()
                .is_some_and(OpenProfile::local_changes)
            {
                self.record(Level::Info, "the changes stay in the app, unsaved");
            }
        }
        self.notify_if_changed(&before);
    }

    /// Something asked of the controller failed: it is recorded and, if the link dropped, it disconnects. What was
    /// live-tested is left in doubt: next time everything is sent.
    ///
    /// If the link answers (a "no" from the controller, or a response that is not understood) it is asked what it
    /// has provisionally. After a timeout nothing more is asked of it with the lock held (it would be another whole timeout waiting for
    /// a controller that does not answer), and with [`TIMED_OUT_TO_RELEASE`] in a row it is dropped and looked for
    /// again: the port is still open, but the controller has stopped answering.
    pub(crate) fn controller_failure(&mut self, what: &str, e: &LinkError) {
        self.record(Level::Error, format!("{what}: {e}"));
        let release = *e == LinkError::Disconnected
            || (*e == LinkError::Timeout
                && self
                    .controller()
                    .is_some_and(|m| m.session.consecutive_timeouts() >= TIMED_OUT_TO_RELEASE));
        if release {
            self.disconnect();
        } else {
            let before = self.controller_state();
            if let Some(m) = self.controller_mut() {
                m.live = None;
                if !matches!(e, LinkError::Timeout)
                    && let Ok(p) = m.session.status()
                {
                    m.adopt_state(p);
                }
            }
            self.notify_if_changed(&before);
        }
    }

    /// The controller no longer has anything live-tested for the open profile (another is opened).
    pub(crate) fn forget_live(&mut self) {
        if let Some(m) = self.controller_mut() {
            m.live = None;
        }
    }

    /// Live-tests the working copy, if it has changes and there is a controller. A failure does not undo the
    /// edit: it is recorded in the log, and "Save" sends it all again. Returns whether the controller
    /// now has the working copy (false if there was nothing to test, or no controller, or it failed).
    pub(crate) fn try_live(&mut self) -> bool {
        match self.attempt_live_try() {
            None => false,
            Some(Ok(())) => true,
            Some(Err(e)) => {
                self.controller_failure("could not test the change on the controller", &e);
                false
            }
        }
    }

    /// After a `commit` that had to stop what was being tested (otherwise it would have saved it): tests it again.
    /// `forced` is a "Test on the controller" without edits, which [`Core::try_live`] alone does not resend
    /// (it only sends changes, or what is still being tested, and the `commit` ended the test). A profile whose format
    /// the controller would discard is not sent, as in [`Core::format_prevents_trying`].
    pub(crate) fn test_again(&mut self, forced: bool) {
        if !forced {
            self.try_live();
            return;
        }
        let sendable = self
            .open_profile
            .as_ref()
            .is_some_and(|a| a.editing.format_problems().is_empty());
        if sendable && let Some(Err(e)) = self.sync_desired(true) {
            self.controller_failure("could not test the profile on the controller again", &e);
        }
    }

    /// What [`Core::try_live`] does without handling the failure: `None` if there was nothing to
    /// test (no changes, or no controller) or if it cannot be sent ([`Core::format_prevents_trying`]).
    fn attempt_live_try(&mut self) -> Option<Result<(), LinkError>> {
        if self.format_prevents_trying() {
            return None;
        }
        self.sync_desired(false)
    }

    /// There is a controller, something to live-test, and the working copy as it would be sent to it would make the controller
    /// **discard it entirely and run the factory profile** ([`profiles::Editing::format_problems`]): it is not
    /// sent. Whatever the controller already had provisionally stays as it was (what it was before that edit). The log says so
    /// once per problem, not on every edit; "Save" and "Test on the controller" refuse with the full error.
    fn format_prevents_trying(&mut self) -> bool {
        if self.controller().is_none() || self.desired(false).profile.is_none() {
            return false;
        }
        let Some(a) = self.open_profile.as_mut() else {
            return false;
        };
        let Some(first) = a.editing.format_problems().into_iter().next() else {
            a.format_notice = None;
            return false;
        };
        let text = format!(
            "{}: not tested on the controller, which would replace it with the factory profile: {}",
            a.disk.file,
            first.text()
        );
        if a.format_notice.as_deref() != Some(text.as_str()) {
            a.format_notice = Some(text.clone());
            self.record(Level::Warn, text);
        }
        true
    }

    /// Leaves active on the controller, provisionally, what the core wants ([`Core::desired`]):
    /// the open profile with its preferences (if it has changes, is already being tested or is requested with
    /// `force_profile`). "Test on the controller" ([`Core::try_on_controller`]) forces the profile; edits
    /// only when there are changes.
    ///
    /// `None` if there is no controller, if the profile is requested and none is open, or if there is nothing to send
    /// or to undo.
    pub(crate) fn sync_desired(&mut self, force_profile: bool) -> Option<Result<(), LinkError>> {
        if force_profile {
            self.open_profile.as_ref()?;
        }
        let d = self.desired(force_profile);
        d.profile.as_ref()?;
        // Testing something on the controller changes what it runs (the factory profile stops being it, or becomes
        // it again): the controller's state is announced if it changes.
        let before = self.controller_state();
        let m = self.controller_mut()?;
        let r = m.sync(&d);
        self.notify_if_changed(&before);
        Some(r)
    }

    /// `revert`: the controller goes back to what is saved. If the controller is no longer there, too (unplugging is a
    /// `revert`).
    pub(crate) fn revert_controller(&mut self) -> Result<(), CoreError> {
        let before = self.controller_state();
        let Some(m) = self.controller_mut() else {
            return Ok(());
        };
        let r = m.session.revert().and_then(|()| m.session.status());
        match r {
            Ok(p) => {
                m.adopt_state(p);
                m.live = None;
                m.brightness_preview = None;
                m.slot_unsaved = false;
                self.notify_if_changed(&before);
                Ok(())
            }
            Err(LinkError::Disconnected) => {
                self.disconnect();
                Ok(())
            }
            Err(e) => {
                self.controller_failure("the controller did not go back to what was saved", &e);
                Err(e.into())
            }
        }
    }

    /// The controller holds another version (another CRC) of the profile that was just opened. It sends the
    /// PC's; a warning is given that saving will replace the controller's.
    pub(crate) fn warn_if_other_version(&mut self) {
        let (Some(a), Some(m)) = (&self.open_profile, self.controller()) else {
            return;
        };
        if a.local_changes() {
            return;
        }
        let crc = crc32(a.editing.profile_csv().as_bytes());
        let another = m.flash.iter().any(|f| {
            same_name(&f.name, &a.disk.file) && f.crc != crc && !m.saves_like_app(&f.name, crc)
        });
        if another {
            let file = a.disk.file.clone();
            self.record(
                Level::Warn,
                format!(
                    "{file}: the controller has another version of this profile; saving will replace it"
                ),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Paths, SilentConnector};

    fn core() -> (tempfile::TempDir, Core) {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::new(
            dir.path().join("profiles"),
            dir.path().join("backups"),
            None,
        );
        (dir, Core::new(paths, Box::new(SilentConnector)))
    }

    /// `clock` is sent only with a time the PC really has: 0 would be logged by the firmware as 1970-01-01, and a time
    /// that does not fit in 32 bits (past 2106) cannot be sent.
    #[test]
    fn clock_time_is_never_zero() {
        use std::time::{Duration, UNIX_EPOCH};
        assert_eq!(clock_time(UNIX_EPOCH), None);
        assert_eq!(clock_time(UNIX_EPOCH - Duration::from_secs(5)), None);
        assert_eq!(clock_time(UNIX_EPOCH + Duration::from_millis(999)), None);
        assert_eq!(
            clock_time(UNIX_EPOCH + Duration::from_secs(1_795_824_000)),
            Some(1_795_824_000)
        );
        assert_eq!(
            clock_time(UNIX_EPOCH + Duration::from_secs(u64::from(u32::MAX))),
            Some(u32::MAX)
        );
        assert_eq!(
            clock_time(UNIX_EPOCH + Duration::from_secs(u64::from(u32::MAX) + 1)),
            None
        );
    }

    /// Safety net: what is recorded in the log, which the window shows and is copied when asking for help, does not carry the path of
    /// the app's folders, which have the user name.
    #[test]
    fn record_never_leaves_the_folder_paths_in_the_log() {
        let (dir, mut n) = core();
        let path = dir.path().join("profiles");
        let backups = dir.path().join("backups");
        n.record(
            Level::Error,
            format!(
                "could not write {}{}new.csv (and copies in {})",
                path.display(),
                std::path::MAIN_SEPARATOR,
                backups.display()
            ),
        );
        let text = n.recent_log(1)[0].text.clone();
        assert_eq!(
            text,
            "could not write new.csv (and copies in the backups folder)"
        );
        assert!(!text.contains(&dir.path().to_string_lossy().into_owned()));
    }

    /// After a failure that is not a timeout the link answers, so the controller is asked again what it has
    /// provisionally; after a timeout, it is not (it would be another whole wait). With
    /// `Frame` (the controller answers, but is not understood) it is also re-read, as it was before.
    #[test]
    fn a_controller_failure_rereads_the_staged_state_unless_it_timed_out() {
        use protocol::{FrameError, ProtoError};
        use simulator::{SimConfig, Simulator};

        let cases = [
            (LinkError::Frame(FrameError::LineTooLong), true),
            (
                LinkError::Controller(ProtoError {
                    code: "busy".into(),
                    msg: "busy".into(),
                }),
                true,
            ),
            (LinkError::Timeout, false),
        ];
        for (e, rereads) in cases {
            let dir = tempfile::tempdir().unwrap();
            let paths = Paths::new(
                dir.path().join("profiles"),
                dir.path().join("backups"),
                None,
            );
            let sim = Arc::new(Mutex::new(Simulator::new(SimConfig::default())));
            let mut n = Core::new(paths, Box::new(crate::SimConnector::new(sim)));
            let _ = n.poll();
            let fake = vec!["missing.csv".to_owned()];
            n.controller_mut().expect("connected").staged.staged = fake.clone();
            n.controller_failure("test", &e);
            let staged = &n.controller().expect("still connected").staged.staged;
            if rereads {
                assert!(staged.is_empty(), "{e:?}: the staged state was not reread");
            } else {
                assert_eq!(*staged, fake, "{e:?}: after a timeout it is not reread");
            }
        }
    }

    /// `save` and `controller_failure` compare the two against their own "before" and sometimes announce the same
    /// change: the interface receives it only once.
    #[test]
    fn notify_if_changed_does_not_repeat_the_state_already_in_the_queue() {
        let (_dir, mut n) = core();
        n.notices.clear();
        let other = ControllerState::Error {
            cause: ErrorCause::SearchFailedRetrying,
        };
        // No change, no announcement.
        let now = n.controller_state();
        n.notify_if_changed(&now);
        assert!(n.notices.is_empty());
        // With a change it announces once, and a second comparison against the same "before" does not repeat.
        n.notify_if_changed(&other);
        n.notify_if_changed(&other);
        assert_eq!(n.notices, [Notification::Controller(now.clone())]);
        // If in between it announced another state, the first becomes news again.
        n.notices.push(Notification::Controller(other.clone()));
        n.notify_if_changed(&other);
        assert_eq!(
            n.notices,
            [
                Notification::Controller(now.clone()),
                Notification::Controller(other),
                Notification::Controller(now)
            ]
        );
    }
}
