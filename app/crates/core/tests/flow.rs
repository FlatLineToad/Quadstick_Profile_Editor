//! The app core against the simulated controller, with Steam and the profiles folder in a
//! temporary directory.
//!
//! The controller is connected through a test `Connector` that hands out a new `SimTransport` every time
//! the simulator is plugged in and records every line the app sends, to check what
//! is sent and what is not.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use app_core::{
    AdvancedView, AfterReconnect, AssignOutcome, ConfirmReason, Connector, ControllerState, Core,
    CoreError, CoreErrorKind, CoverChange, ErrorCause, FolderOrigin, FolderReason, GameView,
    GestureDirection, InternalReason, NewProfileDetails, Notification, Paths, ProfileDetails,
    SETTINGS_FILE, SaveOutcome, Settings, SettingsRead, SimConnector, Slots, StandaloneProfileView,
    read_settings, update_settings,
};
use games::CoverKind;
use link::{Session, SimTransport, Transport};
use profiles::{
    AdvancedThresholds, Direction, Format, GamePlatform, GridOp, GridReason, Group, OnController,
    Origin, ParamView, PrefOrigin, PrefScope, ProfileDataReason, ProfileError, ProfileStore,
    ProfileView, ResetScope,
};
use protocol::{crc_to_hex, crc32};
use simulator::{SimConfig, Simulator, Staged};

// ---------------------------------------------------------------------------- helpers

type Sim = Arc<Mutex<Simulator>>;
type Lines = Arc<Mutex<Vec<String>>>;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The game whose profile will be called `new.csv`, and another one.
const NEW: u32 = 1001;
const OTHER: u32 = 1002;

/// The profile of another game that is already stored on the controller.
const OLD: &str = "QuadStick Configuration,Version 1.5,,Old\n\
Profile Name,,Mode one\n\
old.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n";

/// A `prefs.csv` with the hard threshold at 50.
const PREFS_50: &str = "QuadStick Configuration,Version 1.1\n\
Preferences,,,,\n\
prefs.csv,,,,\n\
Preference,Value,Units,Description,\n\
sip_puff_threshold,50,percent,,\n";

/// A fake Steam with a library and these games.
fn steam(dir: &Path, games: &[(u32, &str)]) -> PathBuf {
    let root = dir.join("steam");
    let apps = root.join("steamapps");
    fs::create_dir_all(&apps).unwrap();
    let path = root.to_str().unwrap().replace('\\', "\\\\");
    fs::write(
        apps.join("libraryfolders.vdf"),
        format!(
            "\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{path}\"\n\t\t\"label\"\t\t\"\"\n\t\t\"apps\"\n\t\t{{\n\t\t}}\n\t}}\n}}\n"
        ),
    )
    .unwrap();
    for (appid, name) in games {
        fs::write(
            apps.join(format!("appmanifest_{appid}.acf")),
            format!(
                "\"AppState\"\n{{\n\t\"appid\"\t\t\"{appid}\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"{name}\"\n}}\n"
            ),
        )
        .unwrap();
    }
    root
}

/// Faults that can be provoked on the next `commit` (each one, once).
#[derive(Default)]
struct Faults {
    /// The `commit` reaches the controller (which saves) and it is unplugged right after: the reply is
    /// lost.
    cut_after_commit: AtomicBool,
    /// The `commit` reaches the controller (which saves), but its reply arrives unreadable: a failure that
    /// is neither a "no" from the controller nor a disconnection (like an expired timeout, without waiting 10 s).
    break_commit_reply: AtomicBool,
    /// The controller says "no" (`space`) to the next `stage_begin`, without getting to serve it: a live
    /// test that fails, with the link in perfect condition.
    reject_stage_begin: AtomicBool,
    /// The controller says "no" (`space`) to the next `status`, without getting to serve it: what it is asked
    /// after a `revert` that did arrive, with the link in perfect condition.
    reject_status: AtomicBool,
    /// Lines the controller "sends" without being asked (the `slot` event from the side-tube gesture, which the
    /// simulator returns to whoever triggers it): they come out through the next `receive`.
    inject: Mutex<Vec<String>>,
    /// The next `n` replies to a `read` of this file lose their last byte and say `eof` (a firmware read bug):
    /// `(file, n)`.
    shorten_reads: Mutex<Option<(String, u32)>>,
}

/// A simulator transport that records what is sent and provokes the [`Faults`].
struct Recorded {
    inside: SimTransport,
    sim: Sim,
    lines: Lines,
    faults: Arc<Faults>,
    /// The `id` of the `commit` whose reply must be broken.
    break_id: Option<String>,
    /// An invented reply that is delivered in place of the controller's.
    fake_reply: Option<String>,
    /// The `id`s of the `read` requests whose reply must come back one byte short.
    short_read_ids: Vec<String>,
}

/// The `id` of a request line.
fn id_of(line: &str) -> String {
    let after = line.split("\"id\":").nth(1).unwrap();
    after.chars().take_while(char::is_ascii_digit).collect()
}

/// A `read` reply with its last byte dropped and `eof` set.
fn shortened_read_reply(line: &str) -> String {
    let mut m: serde_json::Map<String, serde_json::Value> = serde_json::from_str(line).unwrap();
    let mut chunk = protocol::ReadChunk::from(&m).unwrap();
    chunk.data.pop();
    chunk.eof = true;
    if let serde_json::Value::Object(new_value) = serde_json::to_value(&chunk).unwrap() {
        m.extend(new_value);
    }
    serde_json::Value::Object(m).to_string()
}

impl Transport for Recorded {
    fn send(&mut self, line: &str) -> io::Result<()> {
        lock(&self.lines).push(line.trim_end().to_owned());
        if line.contains("\"cmd\":\"read\"") {
            let mut shorten = lock(&self.faults.shorten_reads);
            if let Some((file, n)) = shorten.as_mut()
                && *n > 0
                && line.contains(&format!("\"name\":\"{file}\""))
            {
                *n -= 1;
                self.short_read_ids.push(id_of(line));
            }
        }
        if line.contains("\"cmd\":\"stage_begin\"")
            && self.faults.reject_stage_begin.swap(false, Ordering::SeqCst)
        {
            let after = line.split("\"id\":").nth(1).unwrap();
            let id: String = after.chars().take_while(char::is_ascii_digit).collect();
            self.fake_reply = Some(format!(
                "{{\"id\":{id},\"ok\":false,\"err\":\"space\",\"msg\":\"does not fit\"}}"
            ));
            return Ok(());
        }
        if line.contains("\"cmd\":\"status\"")
            && self.faults.reject_status.swap(false, Ordering::SeqCst)
        {
            let after = line.split("\"id\":").nth(1).unwrap();
            let id: String = after.chars().take_while(char::is_ascii_digit).collect();
            self.fake_reply = Some(format!(
                "{{\"id\":{id},\"ok\":false,\"err\":\"space\",\"msg\":\"no\"}}"
            ));
            return Ok(());
        }
        let r = self.inside.send(line);
        if line.contains("\"cmd\":\"commit\"") {
            if self.faults.cut_after_commit.swap(false, Ordering::SeqCst) {
                lock(&self.sim).unplug();
            }
            if self.faults.break_commit_reply.swap(false, Ordering::SeqCst) {
                let after = line.split("\"id\":").nth(1).unwrap();
                let id: String = after.chars().take_while(char::is_ascii_digit).collect();
                self.break_id = Some(id);
            }
        }
        r
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if let Some(fake) = self.fake_reply.take() {
            return Ok(Some(fake));
        }
        {
            let mut queue = lock(&self.faults.inject);
            if !queue.is_empty() {
                return Ok(Some(queue.remove(0).trim_end().to_owned()));
            }
        }
        let l = self.inside.receive(wait)?;
        if let Some(line) = &l
            && let Some(i) = self
                .short_read_ids
                .iter()
                .position(|id| line.starts_with(&format!("{{\"id\":{id},")))
        {
            self.short_read_ids.remove(i);
            return Ok(Some(shortened_read_reply(line)));
        }
        if let (Some(line), Some(id)) = (&l, &self.break_id)
            && line.starts_with(&format!("{{\"id\":{id},"))
        {
            let broken = format!("{{\"id\":{id},\"ok\":true,\"files\":\"broken\"}}");
            self.break_id = None;
            return Ok(Some(broken));
        }
        Ok(l)
    }
}

/// Hands out a new transport every time the simulator is plugged in.
struct ProbeConnector {
    sim: Sim,
    lines: Lines,
    faults: Arc<Faults>,
}

impl Connector for ProbeConnector {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        if !lock(&self.sim).plugged_in() {
            return None;
        }
        Some(Box::new(Recorded {
            inside: SimTransport::new(self.sim.clone()),
            sim: self.sim.clone(),
            lines: self.lines.clone(),
            faults: self.faults.clone(),
            break_id: None,
            fake_reply: None,
            short_read_ids: Vec::new(),
        }))
    }
}

/// Never with a controller plugged in.
struct NoController;

impl Connector for NoController {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        None
    }
}

/// A test bench: temporary folders, Steam with two games and a simulated controller.
struct Bench {
    tmp: tempfile::TempDir,
    paths: Paths,
    sim: Sim,
    lines: Lines,
    faults: Arc<Faults>,
}

impl Bench {
    /// A controller with the **pre-slots firmware** (a single profile): the usual flow, which is what
    /// almost all of this file tests. Slots have their own [`Bench::has_slots`].
    fn new() -> Self {
        Self::no_slots()
    }

    /// A controller with slots (the current firmware: up to 5 profiles and `slots.csv`).
    fn has_slots() -> Self {
        Self::with(SimConfig::default())
    }

    fn with(cfg: SimConfig) -> Self {
        Self::with_games(cfg, &[(NEW, "new"), (OTHER, "other")])
    }

    /// A controller with the pre-slots firmware: it stores a single profile.
    fn no_slots() -> Self {
        Self::with(SimConfig {
            slots: false,
            ..SimConfig::default()
        })
    }

    /// The `slots.csv` stored in the simulator's flash, read.
    fn slots_in_flash(&self) -> Slots {
        let sim = self.sim();
        let text = sim
            .flash()
            .get("slots.csv")
            .map(|b| String::from_utf8_lossy(b).into_owned())
            .unwrap_or_default();
        Slots::read(&text).0
    }

    /// How many `cmd` commands the app has sent since line `from`.
    fn command_count(&self, from: usize, cmd: &str) -> usize {
        self.sent_from(from)
            .iter()
            .filter(|l| l.contains(&format!("\"cmd\":\"{cmd}\"")))
            .count()
    }

    fn with_games(cfg: SimConfig, games: &[(u32, &str)]) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::new(
            tmp.path().join("Profiles"),
            tmp.path().join("backups"),
            Some(steam(tmp.path(), games)),
        );
        Self {
            tmp,
            paths,
            sim: Arc::new(Mutex::new(Simulator::new(cfg))),
            lines: Arc::new(Mutex::new(Vec::new())),
            faults: Arc::new(Faults::default()),
        }
    }

    fn core(&self) -> Core {
        Core::new(
            self.paths.clone(),
            Box::new(ProbeConnector {
                sim: self.sim.clone(),
                lines: self.lines.clone(),
                faults: self.faults.clone(),
            }),
        )
    }

    /// A core already connected to the controller.
    fn connected(&self) -> Core {
        let mut n = self.core();
        n.poll();
        assert!(
            matches!(n.controller_state(), ControllerState::Connected { .. }),
            "{:?}",
            n.controller_state()
        );
        n
    }

    fn sim(&self) -> MutexGuard<'_, Simulator> {
        lock(&self.sim)
    }

    fn staged(&self) -> Staged {
        self.sim().staged()
    }

    /// The names in the controller's flash.
    fn flash(&self) -> Vec<String> {
        self.sim().flash().keys().cloned().collect()
    }

    /// Stores these files in the flash, as another session would before opening the app.
    fn in_flash(&self, files: &[(&str, &str)]) {
        let (s, _ev) = Session::open(Box::new(SimTransport::new(self.sim.clone()))).unwrap();
        for (name, text) in files {
            s.stage(name, text.as_bytes()).unwrap();
        }
        s.commit().unwrap();
    }

    /// The lines sent by the app since number `from`.
    fn sent_from(&self, from: usize) -> Vec<String> {
        lock(&self.lines)[from..].to_vec()
    }

    fn sent_count(&self) -> usize {
        lock(&self.lines).len()
    }

    fn on_disk(&self, file: &str) -> Vec<u8> {
        fs::read(self.paths.profiles.join(file)).unwrap()
    }
}

fn has_command(lines: &[String], cmd: &str) -> bool {
    lines
        .iter()
        .any(|l| l.contains(&format!("\"cmd\":\"{cmd}\"")))
}

/// The `stage_begin` commands sent, by file name.
fn written(lines: &[String]) -> Vec<String> {
    lines
        .iter()
        .filter(|l| l.contains("\"cmd\":\"stage_begin\""))
        .map(|l| {
            let after = l.split("\"name\":\"").nth(1).unwrap();
            after[..after.find('"').unwrap()].to_owned()
        })
        .collect()
}

fn logs(notifications: &[Notification]) -> Vec<(String, String)> {
    notifications
        .iter()
        .filter_map(|n| match n {
            Notification::Log(e) => Some((e.level.clone(), e.text.clone())),
            _ => None,
        })
        .collect()
}

// --------------------------------------------------------------------- open and edit

#[test]
fn opening_does_not_touch_the_controller() {
    let b = Bench::new();
    let mut n = b.connected();
    let before = b.sent_count();
    let v = n.open_game(NEW).unwrap();
    // 23 inputs + 16 tube combinations.
    assert_eq!(v.modes[0].rows.len(), 39);
    assert_eq!(b.staged(), Staged::default());
    assert_eq!(b.sent_count(), before, "{:?}", b.sent_from(before));
    assert!(!n.has_changes());
    // The new profile is already in the folder, with the name that comes from the game.
    assert!(b.paths.profiles.join("new.csv").is_file());
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));
}

#[test]
fn editing_tries_live() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();

    let before = b.sent_count();
    let v = n
        .assign(n.revision(), 1, "mp_left_puff", "dpad_N", Some("jump"))
        .unwrap();
    let row = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_puff"])
        .unwrap();
    assert_eq!(row.output.as_deref(), Some("dpad_N"));
    assert_eq!(row.action.as_deref(), Some("jump"));
    // The first edit sends the preferences and the profile.
    assert_eq!(
        b.staged().written,
        ["new.csv".to_owned(), "prefs.csv".to_owned()]
    );
    let first = b.sent_from(before);
    assert_eq!(written(&first), ["prefs.csv", "new.csv"]);
    assert!(!has_command(&first, "commit"), "trying does not save");
    assert!(n.has_changes());
    assert!(b.flash().is_empty(), "nothing saved to the flash");

    // The following ones, only what changes.
    let before = b.sent_count();
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    assert_eq!(written(&b.sent_from(before)), ["new.csv"]);
    let before = b.sent_count();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv"]);
    // What changes nothing sends nothing.
    let before = b.sent_count();
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    assert!(written(&b.sent_from(before)).is_empty());
}

#[test]
fn core_closing_with_changes_reverts() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(!b.staged().written.is_empty());
    let flash_before = b.sim().flash().clone();

    let before = b.sent_count();
    n.close().unwrap();
    // The `revert` is sent by the app: the port stays open (the core lives).
    assert!(has_command(&b.sent_from(before), "revert"));
    assert_eq!(b.staged(), Staged::default());
    assert_eq!(b.sim().flash(), &flash_before);
    assert!(!n.has_changes());
}

#[test]
fn closing_without_changes_sends_nothing() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    n.close().unwrap();
    assert_eq!(b.sent_count(), before);
}

#[test]
fn switching_game_with_changes() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(matches!(n.open_game(OTHER), Err(CoreError::PendingChanges)));
    assert!(matches!(
        n.new_standalone_profile(pc("Standalone")),
        Err(CoreError::PendingChanges)
    ));
    let path = b.tmp.path().join("outside.csv");
    fs::write(&path, OLD).unwrap();
    assert!(matches!(
        n.import_profile(&path, None),
        Err(CoreError::PendingChanges)
    ));
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));

    // Discarding returns the controller to what was saved and to the profile on disk; changes can be made again.
    let before = b.sent_count();
    let v = n.discard().unwrap().unwrap();
    assert!(has_command(&b.sent_from(before), "revert"));
    assert_eq!(b.staged(), Staged::default());
    assert!(!n.has_changes());
    let row = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_puff"])
        .unwrap();
    assert_ne!(row.output.as_deref(), Some("dpad_N"));
    n.open_game(OTHER).unwrap();
    assert_eq!(n.open_profile().as_deref(), Some("other.csv"));
}

// -------------------------------------------------------------------------- save

#[test]
fn saving_writes_to_the_controller_and_to_the_disk() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", Some("jump"))
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert_eq!(b.sim().flash()["new.csv"], b.on_disk("new.csv"));
    assert_eq!(b.staged(), Staged::default());
    assert!(!n.has_changes());
    // The app does not take its own save for a change made outside.
    assert!(n.reload_if_changed().is_none());
    // And the controller's state says which profile it holds.
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { profile: Some(p), .. } if p == "new.csv"
    ));
}

#[test]
fn core_saving_asks_to_confirm_the_replacement() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    // The first edit removes the old one provisionally and tries the new one.
    let p = b.staged();
    assert_eq!(p.deleted, ["old.csv"]);
    assert_eq!(p.written, ["new.csv", "prefs.csv"]);

    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "old.csv".into(),
            reason: ConfirmReason::OtherProfile { name: "old".into() },
        }
    );
    assert_eq!(
        b.flash(),
        ["old.csv"],
        "without confirming nothing is saved"
    );
    assert!(n.has_changes());

    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert!(!n.has_changes());
    // There is no other profile on the controller now: it is not asked again.
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
}

#[test]
fn discarding_a_profile_change_brings_back_the_old_one() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.discard().unwrap();
    assert_eq!(b.staged(), Staged::default());
    assert_eq!(b.flash(), ["old.csv"]);
}

#[test]
fn core_interrupted_save() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let disk_before = b.on_disk("new.csv");

    {
        let mut s = b.sim();
        s.fail_next_commit();
        s.unplug();
    }
    assert!(n.save(true).is_err());
    assert_eq!(b.on_disk("new.csv"), disk_before);
    assert!(n.has_changes(), "what was edited is still in the app");

    b.sim().plug_in();
    let notices = n.poll();
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidNotSave)),
        "{notices:?}"
    );
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert_eq!(b.on_disk("new.csv"), disk_before);
    assert!(b.flash().is_empty());
    assert!(n.has_changes());
}

#[test]
fn an_interrupted_save_that_did_get_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let disk_before = b.on_disk("new.csv");

    // The commit reaches the controller, which saves, and the cable is cut before the reply.
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert_eq!(
        b.on_disk("new.csv"),
        disk_before,
        "without confirming, the disk does not change"
    );

    b.sim().plug_in();
    let notices = n.poll();
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)),
        "{notices:?}"
    );
    // Confirmed by the controller: now the disk is written, and no changes remain.
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    assert_ne!(b.on_disk("new.csv"), disk_before);
    assert!(!n.has_changes());
}

#[test]
fn saving_with_the_controller_busy_changes_nothing() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let disk_before = b.on_disk("new.csv");
    b.sim().fail_next_commit();
    assert!(matches!(n.save(true), Err(CoreError::Link(_))));
    assert_eq!(b.on_disk("new.csv"), disk_before);
    assert!(b.flash().is_empty());
    assert!(n.has_changes());
    // It can be retried.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
}

// ------------------------------------------------------------------- controller and connection

#[test]
fn core_bench_firmware() {
    let b = Bench::with(SimConfig {
        legacy: true,
        ..SimConfig::default()
    });
    let mut n = b.core();
    let notices = n.poll();
    assert_eq!(n.controller_state(), ControllerState::BenchFirmware);
    assert!(notices.contains(&Notification::Controller(ControllerState::BenchFirmware)));
    assert!(
        logs(&notices)
            .iter()
            .any(|(level, text)| level == "warn" && text.contains("old bench firmware")),
        "{notices:?}"
    );

    // The editor works the same, and nothing is written.
    n.open_game(NEW).unwrap();
    let disk_before = b.on_disk("new.csv");
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(true).unwrap(), SaveOutcome::NoController);
    let lines = b.sent_from(0);
    assert!(
        lines
            .iter()
            .all(|l| l.contains("\"cmd\":\"hello\"") || l.contains("\"cmd\":\"ping\"")),
        "{lines:?}"
    );
    assert!(b.flash().is_empty());
    assert_eq!(b.on_disk("new.csv"), disk_before);

    // The port is not reopened on every poll.
    let before = b.sent_count();
    n.poll();
    assert_eq!(b.sent_count(), before);
}

#[test]
fn without_a_controller_editing_works_the_same() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.poll();
    assert_eq!(n.controller_state(), ControllerState::Searching);
    n.open_game(NEW).unwrap();
    let disk_before = b.on_disk("new.csv");
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert!(n.has_changes());
    assert_eq!(n.save(true).unwrap(), SaveOutcome::NoController);
    assert_eq!(b.on_disk("new.csv"), disk_before);
    assert!(n.has_changes());
    assert!(matches!(n.zero(), Err(CoreError::NoController)));
}

#[test]
fn unplug_and_plug_back_in() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();

    b.sim().unplug();
    let end = Instant::now() + Duration::from_secs(3);
    let mut notices = Vec::new();
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        notices.extend(n.poll());
        thread::sleep(Duration::from_millis(10));
    }
    assert!(notices.contains(&Notification::Controller(ControllerState::Searching)));
    assert!(n.has_changes(), "what was edited is still in the app");

    // On return, the unsaved changes are tried again on the controller.
    b.sim().plug_in();
    let notices = n.poll();
    assert!(notices.iter().any(|a| matches!(
        a,
        Notification::Controller(ControllerState::Connected { .. })
    )));
    assert!(
        !notices
            .iter()
            .any(|a| matches!(a, Notification::AfterReconnect(_))),
        "without a half-done save there is nothing to say: {notices:?}"
    );
    assert_eq!(
        b.staged().written,
        ["new.csv".to_owned(), "prefs.csv".to_owned()]
    );
    assert!(
        logs(&notices)
            .iter()
            .any(|(_, t)| t.contains("unsaved changes tested on the controller again")),
        "{notices:?}"
    );
}

#[test]
fn preferences_come_from_the_controller() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    let v = n.open_game(NEW).unwrap();
    let threshold = v
        .prefs
        .iter()
        .find(|p| p.name == "sip_puff_threshold")
        .unwrap();
    assert_eq!(threshold.value, 50);
    // The mounted ones are the controller's: the rev04b has no sensor 3.
    let row = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_right_sip"])
        .unwrap();
    assert_eq!(
        row.reason.clone(),
        Some(profiles::RowReason::SensorNotFitted { sensor: 3 })
    );
}

#[test]
fn opening_warns_if_the_controller_has_another_version() {
    let b = Bench::new();
    // The controller stores a `new.csv` that is not the one the PC has.
    b.in_flash(&[("new.csv", OLD)]);
    let mut n = b.connected();
    n.poll();
    n.open_game(NEW).unwrap();
    let notices = n.poll();
    assert!(
        logs(&notices).iter().any(|(level, text)| level == "warn"
            && text.contains(
                "the controller has another version of this profile; saving will replace it"
            )),
        "{notices:?}"
    );
    // Saving would replace a controller version that the PC does not have: it asks first (with the profile file in
    // `replaces` and `controller` in `name`) and changes nothing.
    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "new.csv".to_owned(),
            reason: ConfirmReason::VersionOnController,
        }
    );
    assert_eq!(b.sim().flash()["new.csv"], OLD.as_bytes());
    // Confirmed, the PC copy is sent and what the controller held ends up in `backups/`.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.sim().flash()["new.csv"], b.on_disk("new.csv"));
    let backups: Vec<String> = fs::read_dir(&b.paths.backups)
        .unwrap()
        .map(|e| fs::read_to_string(e.unwrap().path()).unwrap())
        .collect();
    assert!(backups.iter().any(|c| c == OLD), "{backups:?}");
    // With the two equal, there is no longer a prompt.
    n.open_game(OTHER).unwrap();
    n.open_game(NEW).unwrap();
    assert!(
        logs(&n.poll())
            .iter()
            .all(|(_, text)| !text.contains("another version"))
    );
}

#[test]
fn saving_with_nothing_to_save_does_not_write_the_flash() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let before = b.sent_count();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(!has_command(&b.sent_from(before), "commit"));
}

// (`save.rs`, `after_confirm` → `NotConfirmed`): the controller answers `ok` to the `commit` but its flash does not hold what was sent
// (the simulator's "mute commit"). "Save" cannot say "saved": without this test the guard could be removed (`if false &&`) and
// the whole suite stayed green, and it is the button's most important promise.
#[test]
fn a_commit_the_controller_answers_without_having_saved_is_not_taken_as_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(n.has_changes());
    let on_disk_before = b.on_disk("new.csv");

    b.sim().fake_next_commit();
    let e = n.save(true).unwrap_err();
    assert!(matches!(e, CoreError::NotConfirmed), "{e:?}");

    // It is not taken as saved: there are still changes, the controller's flash does not hold the profile and the PC does not have the new one either.
    assert!(n.has_changes(), "what was dirty is still dirty");
    assert!(
        !b.flash().contains(&"new.csv".to_owned()),
        "{:?}",
        b.flash()
    );
    assert_eq!(
        b.on_disk("new.csv"),
        on_disk_before,
        "the PC is not touched"
    );
    assert!(!n.pc_copy_stale(), "nothing is pending to copy to the PC");
    // And the log says so, as an error.
    let text = CoreError::NotConfirmed.to_string();
    assert!(
        n.recent_log(50)
            .iter()
            .any(|r| r.level == "error" && r.text == text),
        "{:?}",
        n.recent_log(50)
    );

    // The controller cannot be trusted any more: the connection is dropped and everything is read again on
    // reconnecting (NUC-02).
    assert!(
        matches!(n.controller_state(), ControllerState::Searching),
        "{:?}",
        n.controller_state()
    );
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    // The controller was not lying on purpose: on saving again, this time it does save.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(!n.has_changes());
    assert!(b.flash().contains(&"new.csv".to_owned()), "{:?}", b.flash());
    assert!(
        String::from_utf8(b.on_disk("new.csv"))
            .unwrap()
            .contains("mp_left_puff")
    );
}

// (`save.rs`, the "other profile" guard): with the PC copy of a profile behind and unable to catch up, saving
// ANOTHER profile is rejected without touching the controller: the controller holds a single profile, and replacing it would erase the only place where the
// latest edits of the one still to be copied are. Without this test the guard could be removed and the whole suite stayed green.
#[test]
fn with_the_pc_copy_outdated_no_other_profile_is_saved_to_the_controller() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    // The PC file cannot be written (a directory in its place): the controller saves and the copy stays behind.
    let path = b.paths.profiles.join("new.csv");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    assert!(n.pc_copy_stale());
    n.open_game(OTHER).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let before = b.sent_count();

    let err = n.save(false).unwrap_err();
    // The screen gets it as its own cause (before, an `io` one that hid the instruction).
    assert!(
        matches!(err.cause(), Some(ErrorCause::PcCopyOutdated { file, .. }) if file == "new.csv"),
        "{err:?}"
    );
    let e = err.to_string();
    assert!(
        e.contains("the PC does not have the latest version of new.csv"),
        "{e}"
    );
    // The error carries the action: what to do to be able to go on.
    assert!(e.contains("Retry the copy"), "{e}");
    assert!(
        !e.contains(b.tmp.path().to_string_lossy().as_ref()),
        "without user paths: {e}"
    );
    // Nothing is sent to the controller, what is dirty stays dirty and the controller keeps the profile of the stale copy.
    assert!(
        !has_command(&b.sent_from(before), "commit"),
        "it saves nothing"
    );
    assert!(n.has_changes(), "what was dirty is still dirty");
    assert!(n.pc_copy_stale(), "the copy is still pending");
    assert!(
        b.flash().contains(&"new.csv".to_owned()) && !b.flash().contains(&"other.csv".to_owned()),
        "the controller does not receive the other profile: {:?}",
        b.flash()
    );

    // With the PC fixed, "Retry the copy" brings it up to date, and the other profile can now replace (with confirmation) the controller's.
    fs::remove_dir(&path).unwrap();
    assert_eq!(n.retry_pc_copy().unwrap(), SaveOutcome::Done);
    assert!(!n.pc_copy_stale());
    assert!(
        String::from_utf8(b.on_disk("new.csv"))
            .unwrap()
            .contains("joy.dz,0.4")
    );
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation { .. }
    ));
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(b.flash().contains(&"other.csv".to_owned()));
    assert!(!b.flash().contains(&"new.csv".to_owned()));
}

#[test]
fn telemetry_drained_by_the_poll_is_not_lost() {
    let b = Bench::new();
    let mut n = b.connected();
    b.sim().set_pressure(2, -0.5);
    thread::sleep(Duration::from_millis(100));
    n.poll();
    // The poll emptied it, but `telemetry` still gives it (or a newer one).
    let t = n.telemetry().expect("there is a sample");
    assert!((t.kpa[1] + 0.5).abs() < 1e-3, "{t:?}");
}

#[test]
fn telemetry_gives_the_last_sample() {
    let b = Bench::new();
    let mut n = b.connected();
    b.sim().set_pressure(1, 1.0);
    let end = Instant::now() + Duration::from_secs(3);
    loop {
        if let Some(t) = n.telemetry()
            && (t.kpa[0] - 1.0).abs() < 1e-3
        {
            break;
        }
        assert!(Instant::now() < end, "the telemetry did not arrive");
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn the_simulator_connector_connects() {
    let tmp = tempfile::tempdir().unwrap();
    let sim = Arc::new(Mutex::new(Simulator::new(SimConfig::default())));
    let mut n = Core::new(
        Paths::new(
            tmp.path().join("Profiles"),
            tmp.path().join("backups"),
            None,
        ),
        Box::new(SimConnector::new(sim.clone())),
    );
    n.poll();
    assert_eq!(
        n.controller_state(),
        ControllerState::Connected {
            fw: "sim".into(),
            board: "rev04b".into(),
            // The USB serial number of the simulated port: the chip's id.
            chip_id: Some(simulator::SIM_SERIAL.into()),
            built: None,
            part: Some("A".into()),
            // The layout of the 0.2.x images: no loader A.
            loader: None,
            trial: false,
            // The simulated controller can be updated (and it would be moved to the layout of the loader A), but this
            // core carries no image.
            firmware: app_core::FirmwareStatus {
                can_update: true,
                automatic: true,
                image: None,
                newer: false,
                migrates: true,
                loader_image: None,
                loader_newer: false,
            },
            fitted: SimConfig::default().fitted,
            profile: None,
            profile_name: None,
            at_factory: true,
            // A controller with slots and no `slots.csv`: all 5 empty and none active.
            active_slot: None,
            slots: Some(Box::new(Slots::with_defaults())),
            // No `prefs.csv`: the factory brightness, and nothing under test.
            led_brightness: app_core::LedBrightness {
                value: 75,
                own: None,
                blocked: None,
            },
        }
    );
    n.zero().unwrap();
    n.calibrate_joystick().unwrap();
}

#[test]
fn the_controller_state_carries_the_build_date_if_the_firmware_sends_it() {
    let b = Bench::with(SimConfig {
        built: Some("2026-11-05 14:14".into()),
        ..SimConfig::default()
    });
    let mut n = b.core();
    n.poll();
    match n.controller_state() {
        ControllerState::Connected { built, .. } => {
            assert_eq!(built.as_deref(), Some("2026-11-05 14:14"))
        }
        other => panic!("not connected: {other:?}"),
    }
}

/// «Mando» shows when the firmware B was installed (from the controller's log), not when it was built: the build date
/// (`hello.built`) is said in the diagnostics report, right after the firmware, or that it is not known.
#[test]
fn the_diagnostics_say_when_the_firmware_was_built() {
    let report = |b: &Bench| {
        let n = b.connected();
        let path = b.tmp.path().join("diagnostics.txt");
        n.diagnostics(&path).unwrap();
        fs::read_to_string(&path).unwrap()
    };
    let text = report(&Bench::with(SimConfig {
        built: Some("2026-11-05 14:14".into()),
        ..SimConfig::default()
    }));
    assert!(
        text.contains("Firmware: sim\nBuilt: 2026-11-05 14:14\n"),
        "{text}"
    );

    let text = report(&Bench::new());
    assert!(
        text.contains("Firmware: sim\nBuilt: unknown (the firmware does not say)\n"),
        "{text}"
    );
}

// ---------------------------------------------------------------- without Steam and import

#[test]
fn without_steam_a_profile_can_be_created() {
    let b = Bench::new();
    let mut paths = b.paths.clone();
    paths.steam = None;
    let mut n = Core::new(paths, Box::new(NoController));
    assert!(n.games().is_empty());
    let v = n.new_standalone_profile(pc("Test")).unwrap();
    // The v1 rows over the template (sheetfile): 23 inputs + 16 tube combinations.
    assert_eq!(v.modes[0].rows.len(), 39);
    // The 11 gestures the template assigns: the firmware's built-in profile and the side tube changing mode.
    assert_eq!(
        v.modes[0]
            .rows
            .iter()
            .filter(|f| f.output.is_some())
            .count(),
        11
    );
    // All of them run: the template only has outputs the controller runs.
    assert_eq!(
        v.modes[0]
            .rows
            .iter()
            .filter(|f| f.output.is_some() && f.supported)
            .count(),
        11
    );
    // Nothing is left fixed.
    assert_eq!(v.modes[0].rows.iter().filter(|f| !f.editable).count(), 0);
    assert!(b.paths.profiles.join("Test.csv").is_file());
    assert_eq!(n.open_profile().as_deref(), Some("Test.csv"));
}

#[test]
fn cover_uses_the_last_list_and_games_rebuilds_it() {
    let b = Bench::new();
    let n = Core::new(b.paths.clone(), Box::new(NoController));
    let steam_root = b.paths.steam.clone().unwrap();
    let cache = steam_root
        .join("appcache")
        .join("librarycache")
        .join(NEW.to_string());
    fs::create_dir_all(&cache).unwrap();
    // Without vertical, the header will do.
    fs::write(cache.join("library_header.jpg"), b"\xff\xd8\xffCAB").unwrap();
    // Without reading the list first, the cover art reads it by itself.
    assert_eq!(n.cover(NEW).as_deref(), Some(&b"\xff\xd8\xffCAB"[..]));
    assert_eq!(n.cover(OTHER), None);
    // A game installed later is not seen until `games` reads again...
    let apps = steam_root.join("steamapps");
    fs::write(
        apps.join("appmanifest_777.acf"),
        "\"AppState\"
{
	\"appid\"		\"777\"
	\"name\"		\"fresh\"
	\"installdir\"		\"fresh\"
}
",
    )
    .unwrap();
    let c777 = steam_root.join("appcache").join("librarycache").join("777");
    fs::create_dir_all(&c777).unwrap();
    fs::write(c777.join("library_600x900.jpg"), b"\xff\xd8\xffV777").unwrap();
    assert_eq!(n.cover(777), None);
    // ...and then its cover art is available.
    assert!(n.games().iter().any(|j| j.appid == 777));
    assert_eq!(n.cover(777).as_deref(), Some(&b"\xff\xd8\xffV777"[..]));
}

#[test]
fn games_says_which_have_a_profile() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    let j = n.games();
    assert_eq!(
        j.iter().map(|j| j.name.as_str()).collect::<Vec<_>>(),
        ["new", "other"]
    );
    assert!(j.iter().all(|j| !j.has_profile));
    n.open_game(NEW).unwrap();
    let j = n.games();
    assert!(j.iter().find(|j| j.appid == NEW).unwrap().has_profile);
    assert!(!j.iter().find(|j| j.appid == OTHER).unwrap().has_profile);
    // And its profile file, to put it in a controller slot.
    let file = j.iter().find(|j| j.appid == NEW).unwrap().file.clone();
    assert!(
        file.as_deref().is_some_and(|f| f.ends_with(".csv")),
        "{file:?}"
    );
    assert_eq!(j.iter().find(|j| j.appid == OTHER).unwrap().file, None);
    assert!(j.iter().all(|j| j.has_profile == j.file.is_some()));
    assert!(matches!(
        n.open_game(4242),
        Err(CoreError::GameNotFound(4242))
    ));
}

/// The first bytes of a PNG: enough for the store to take them as an own cover.
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nOWN";
/// The Steam cover of game [`NEW`] that [`steam_cover_for_new`] leaves in Steam's cache.
const STEAM_COVER: &[u8] = b"\xff\xd8\xffCAB";

/// Leaves [`STEAM_COVER`] in Steam's cache as the cover of game [`NEW`].
fn steam_cover_for_new(b: &Bench) {
    let cache = b
        .paths
        .steam
        .as_ref()
        .unwrap()
        .join("appcache")
        .join("librarycache")
        .join(NEW.to_string());
    fs::create_dir_all(&cache).unwrap();
    fs::write(cache.join("library_header.jpg"), STEAM_COVER).unwrap();
}

/// The profiles folder's store, opened apart from any core: what it changes is seen by a core created afterwards.
fn store_of(b: &Bench) -> ProfileStore {
    ProfileStore::open(&b.paths.profiles, &b.paths.backups).unwrap()
}

/// The cards show what the index says of each profile: the name it was given (not Steam's nor the file's), its platform
/// and whether it has an own cover. A game without a profile and a profile without an entry show what they showed
/// before.
#[test]
fn views_carry_the_display_name_and_the_platform() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.open_game(NEW).unwrap();
    n.close().unwrap();
    // Copied by hand: it has no entry in the index.
    fs::write(b.paths.profiles.join("Old_One.csv"), OLD).unwrap();
    let mut store = store_of(&b);
    store
        .set_profile_data("new.csv", "Renamed", Some(GamePlatform::Ps5))
        .unwrap();
    store
        .create_standalone("Mario Kart", Some(GamePlatform::Switch))
        .unwrap();
    store
        .set_cover_bytes("Mario_Kart.csv", PNG, CoverKind::Png)
        .unwrap();
    drop(store);

    let n = Core::new(b.paths.clone(), Box::new(NoController));
    assert_eq!(
        n.games(),
        [
            GameView {
                appid: NEW,
                name: "Renamed".into(),
                has_profile: true,
                file: Some("new.csv".into()),
                platform: Some(GamePlatform::Ps5),
                own_cover: false,
            },
            GameView {
                appid: OTHER,
                name: "other".into(),
                has_profile: false,
                file: None,
                platform: None,
                own_cover: false,
            },
        ]
    );
    assert_eq!(
        n.standalone_profiles(),
        [
            StandaloneProfileView {
                file: "Mario_Kart.csv".into(),
                name: "Mario Kart".into(),
                platform: Some(GamePlatform::Switch),
                own_cover: true,
            },
            StandaloneProfileView {
                file: "Old_One.csv".into(),
                name: "Old One".into(),
                platform: None,
                own_cover: false,
            },
        ]
    );
}

/// A standalone profile is sorted by the name it shows, also when that name came from the index.
#[test]
fn standalone_profiles_are_sorted_by_the_name_they_show() {
    let b = Bench::new();
    // Opening the store creates the folder.
    let mut store = store_of(&b);
    fs::write(b.paths.profiles.join("a.csv"), OLD).unwrap();
    fs::write(b.paths.profiles.join("b.csv"), OLD).unwrap();
    store
        .set_profile_data("a.csv", "Zelda", Some(GamePlatform::Switch))
        .unwrap();
    drop(store);
    let n = Core::new(b.paths.clone(), Box::new(NoController));
    let names: Vec<String> = n
        .standalone_profiles()
        .into_iter()
        .map(|p| p.name)
        .collect();
    assert_eq!(names, ["b", "Zelda"]);
}

/// A profile's cover is its own one if it has one, and otherwise its game's on Steam. Without either, there is none.
#[test]
fn profile_cover_prefers_the_own_one() {
    let b = Bench::new();
    steam_cover_for_new(&b);
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.open_game(NEW).unwrap();
    n.close().unwrap();
    // Without an own cover, the game's.
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(STEAM_COVER));

    let mut store = store_of(&b);
    store
        .set_cover_bytes("new.csv", PNG, CoverKind::Png)
        .unwrap();
    store
        .create_standalone("Solo", Some(GamePlatform::Pc))
        .unwrap();
    drop(store);
    fs::write(b.paths.profiles.join("Old_One.csv"), OLD).unwrap();
    let n = Core::new(b.paths.clone(), Box::new(NoController));
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(PNG));
    // The file is found ignoring case, like the rest of a profile's names.
    assert_eq!(n.profile_cover("NEW.csv").as_deref(), Some(PNG));
    // Without a game and without an own cover, in the index or not, or with no such profile: none.
    assert_eq!(n.profile_cover("Solo.csv"), None);
    assert_eq!(n.profile_cover("Old_One.csv"), None);
    assert_eq!(n.profile_cover("missing.csv"), None);

    // Its own copy deleted by hand: as if it had none.
    fs::remove_file(b.paths.profiles.join("covers").join("new.png")).unwrap();
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(STEAM_COVER));

    // Removed: the game's again.
    store_of(&b)
        .set_cover_bytes("new.csv", PNG, CoverKind::Png)
        .unwrap();
    store_of(&b).remove_cover("new.csv").unwrap();
    let n = Core::new(b.paths.clone(), Box::new(NoController));
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(STEAM_COVER));
}

// ------------------------------------------------------------------------ profile details

/// What the "Profile details" dialog sends to create a profile.
fn details(name: &str, platform: GamePlatform, cover: Option<PathBuf>) -> NewProfileDetails {
    NewProfileDetails {
        name: name.into(),
        platform,
        cover,
    }
}

/// A PC profile without a cover: what the tests that only need some profile open create.
fn pc(name: &str) -> NewProfileDetails {
    details(name, GamePlatform::Pc, None)
}

/// An image file `name` with these bytes, outside the profiles folder, as the open-image dialog gives it.
fn image(b: &Bench, name: &str, bytes: &[u8]) -> PathBuf {
    let path = b.tmp.path().join(name);
    fs::write(&path, bytes).unwrap();
    path
}

/// The files in the profiles folder and in its `covers/`, sorted: to see that a refused order wrote nothing.
fn folder_files(b: &Bench) -> Vec<String> {
    let mut files = Vec::new();
    for dir in [b.paths.profiles.clone(), b.paths.profiles.join("covers")] {
        if let Ok(entries) = fs::read_dir(&dir) {
            for e in entries.flatten() {
                files.push(e.file_name().to_string_lossy().into_owned());
            }
        }
    }
    files.sort();
    files
}

/// Why the profile's details were refused, if that is the error.
fn profile_data_error(e: &CoreError) -> Option<ProfileDataReason> {
    match e {
        CoreError::Profile(ProfileError::ProfileData(r)) => Some(r.clone()),
        _ => None,
    }
}

/// A profile created from the dialog has the name, the platform and the cover chosen in it, and the platform is
/// remembered for the next one.
#[test]
fn create_with_details() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    let cover = image(&b, "mario.jpg", PNG);
    n.new_standalone_profile(details(
        "  Mario Kart 8 Deluxe ",
        GamePlatform::Switch,
        Some(cover),
    ))
    .unwrap();
    assert_eq!(n.open_profile().as_deref(), Some("Mario_Kart_8_Deluxe.csv"));
    assert!(!n.has_changes(), "a new profile is saved as it is");
    assert_eq!(
        n.standalone_profiles(),
        [StandaloneProfileView {
            file: "Mario_Kart_8_Deluxe.csv".into(),
            name: "Mario Kart 8 Deluxe".into(),
            platform: Some(GamePlatform::Switch),
            own_cover: true,
        }]
    );
    // The copy is named after the profile and by what the image is, not by the name it had.
    assert_eq!(
        n.profile_cover("Mario_Kart_8_Deluxe.csv").as_deref(),
        Some(PNG)
    );
    assert!(
        b.paths
            .profiles
            .join("covers")
            .join("Mario_Kart_8_Deluxe.png")
            .is_file()
    );
    assert_eq!(n.last_platform(), Some(GamePlatform::Switch));

    // Without a cover, none: the file icon.
    n.close().unwrap();
    n.new_standalone_profile(details("Halo", GamePlatform::Xbox, None))
        .unwrap();
    let halo = n
        .standalone_profiles()
        .into_iter()
        .find(|p| p.file == "Halo.csv")
        .unwrap();
    assert_eq!(halo.platform, Some(GamePlatform::Xbox));
    assert!(!halo.own_cover);
    assert_eq!(n.profile_cover("Halo.csv"), None);
    assert_eq!(n.last_platform(), Some(GamePlatform::Xbox));
    assert_eq!(
        read_settings(b.paths.settings.as_ref().unwrap()),
        SettingsRead::Loaded(Settings {
            last_platform: Some(GamePlatform::Xbox),
            ..Settings::default()
        })
    );
}

/// A cover that cannot be used, or a name that is not valid, creates nothing: no file, no entry in the index and no
/// platform remembered.
#[test]
fn create_with_a_bad_cover_creates_nothing() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    let text = image(&b, "picture.png", b"just some text");
    let e = n
        .new_standalone_profile(details("Mario", GamePlatform::Switch, Some(text)))
        .unwrap_err();
    assert_eq!(
        profile_data_error(&e),
        Some(ProfileDataReason::CoverNotImage),
        "{e:?}"
    );
    // An image that is not there: the disk's error.
    let e = n
        .new_standalone_profile(details(
            "Mario",
            GamePlatform::Switch,
            Some(b.tmp.path().join("gone.png")),
        ))
        .unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Io, "{e:?}");
    // A name that is not valid, with a good cover.
    let good = image(&b, "good.png", PNG);
    let e = n
        .new_standalone_profile(details("   ", GamePlatform::Switch, Some(good)))
        .unwrap_err();
    assert_eq!(
        profile_data_error(&e),
        Some(ProfileDataReason::EmptyName),
        "{e:?}"
    );
    assert_eq!(n.open_profile(), None);
    assert!(n.standalone_profiles().is_empty());
    assert!(folder_files(&b).is_empty(), "{:?}", folder_files(&b));
    assert!(store_of(&b).entries().is_empty());
    assert_eq!(n.last_platform(), None);
    assert!(!b.paths.settings.as_ref().unwrap().exists());
}

/// The cover is good but its copy cannot be written (there is a file where `covers/` should be): the profile that
/// was just created goes away again.
#[test]
fn create_with_a_cover_that_cannot_be_copied_leaves_no_profile() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    fs::write(b.paths.profiles.join("covers"), "in the way").unwrap();
    let cover = image(&b, "mario.png", PNG);
    let e = n
        .new_standalone_profile(details("Mario", GamePlatform::Switch, Some(cover)))
        .unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Io, "{e:?}");
    assert_eq!(n.open_profile(), None);
    assert!(n.standalone_profiles().is_empty());
    assert!(!b.paths.profiles.join("Mario.csv").exists());
    assert_eq!(n.last_platform(), None);
}

/// Importing with nothing open creates the profile with the dialog's details, and reports the same as without them.
#[test]
fn import_with_details_names_the_new_profile() {
    let source = |b: &Bench| {
        let path = b.tmp.path().join("From Outside.csv");
        fs::write(&path, OLD.replace("A,normal", "made_up_output,normal")).unwrap();
        path
    };
    let plain = Bench::new();
    let expected = Core::new(plain.paths.clone(), Box::new(NoController))
        .import_profile(&source(&plain), None)
        .unwrap();

    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    let cover = image(&b, "cover.png", PNG);
    let report = n
        .import_profile(
            &source(&b),
            Some(details(
                "Mario Kart 8 Deluxe",
                GamePlatform::Switch,
                Some(cover),
            )),
        )
        .unwrap();
    assert_eq!(report, expected);
    assert_eq!(n.open_profile().as_deref(), Some("Mario_Kart_8_Deluxe.csv"));
    assert!(n.has_changes(), "what was imported is unsaved");
    assert_eq!(
        n.standalone_profiles(),
        [StandaloneProfileView {
            file: "Mario_Kart_8_Deluxe.csv".into(),
            name: "Mario Kart 8 Deluxe".into(),
            platform: Some(GamePlatform::Switch),
            own_cover: true,
        }]
    );
    assert_eq!(n.last_platform(), Some(GamePlatform::Switch));
    // The imported profile carries the new file's name inside.
    let exported = b.tmp.path().join("exported.csv");
    n.export_profile(&exported, Format::Csv).unwrap();
    let text = fs::read_to_string(&exported).unwrap();
    assert!(
        text.lines()
            .nth(2)
            .unwrap()
            .starts_with("Mario_Kart_8_Deluxe.csv"),
        "{text}"
    );

    // With an image that is not one, nothing is imported or created.
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    let text = image(&b, "cover.png", b"text");
    let e = n
        .import_profile(
            &source(&b),
            Some(details("Mario", GamePlatform::Switch, Some(text))),
        )
        .unwrap_err();
    assert_eq!(
        profile_data_error(&e),
        Some(ProfileDataReason::CoverNotImage),
        "{e:?}"
    );
    assert_eq!(n.open_profile(), None);
    assert!(n.standalone_profiles().is_empty());
    assert_eq!(n.last_platform(), None);
}

/// With a profile open, what is imported replaces its content and the profile keeps its own details: the dialog's are
/// not used.
#[test]
fn import_into_the_open_profile_ignores_details() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.new_standalone_profile(details("Solo", GamePlatform::Ps5, None))
        .unwrap();
    let index_before = b.on_disk("index.json");
    let entries_before = store_of(&b).entries().to_vec();
    let path = b.tmp.path().join("outside.csv");
    fs::write(&path, OLD).unwrap();
    let cover = image(&b, "cover.png", PNG);
    n.import_profile(
        &path,
        Some(details("Another name", GamePlatform::Switch, Some(cover))),
    )
    .unwrap();
    assert_eq!(n.open_profile().as_deref(), Some("Solo.csv"));
    assert!(n.has_changes());
    assert_eq!(b.on_disk("index.json"), index_before);
    assert_eq!(store_of(&b).entries(), entries_before);
    assert_eq!(folder_files(&b), ["Solo.csv", "index.json"]);
    assert_eq!(n.last_platform(), Some(GamePlatform::Ps5));
}

/// Deleting the open profile closes it; with unsaved changes, only if losing them was confirmed, and then the controller
/// stops trying them. What the controller has saved is not touched, and the game can start another one.
#[test]
fn deleting_the_open_profile_closes_it_and_asks_about_the_changes() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(n.has_changes());
    assert_ne!(b.staged(), Staged::default());

    let e = n.delete_profile("NEW.csv", false).unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::PendingChanges, "{e:?}");
    assert!(b.paths.profiles.join("new.csv").is_file());
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));
    assert!(n.has_changes());

    let copy = n.delete_profile("NEW.csv", true).unwrap().unwrap();
    assert!(!b.paths.profiles.join("new.csv").exists());
    assert!(Path::new(&copy).is_file(), "{copy}");
    assert_eq!(n.open_profile(), None);
    assert_eq!(n.view(), None);
    assert!(!n.has_changes());
    assert_eq!(
        b.staged(),
        Staged::default(),
        "the controller goes back to what is saved"
    );
    let game = n.games().into_iter().find(|j| j.appid == NEW).unwrap();
    assert!(!game.has_profile);
    assert_eq!(game.file, None);
    n.open_game(NEW).unwrap();
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));
}

/// Deleting another profile leaves the open one as it was, with its unsaved changes.
#[test]
fn deleting_another_profile_leaves_the_open_one_alone() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.new_standalone_profile(details("Other", GamePlatform::Pc, None))
        .unwrap();
    n.new_standalone_profile(details("Solo", GamePlatform::Pc, None))
        .unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let view = n.view().unwrap();
    assert!(n.delete_profile("Other.csv", false).unwrap().is_some());
    assert_eq!(n.open_profile().as_deref(), Some("Solo.csv"));
    assert!(n.has_changes());
    assert_eq!(n.view().unwrap(), view);
    let files: Vec<String> = n
        .standalone_profiles()
        .into_iter()
        .map(|p| p.file)
        .collect();
    assert_eq!(files, ["Solo.csv"]);
    // One that is not there: the disk's error, with nothing else changed.
    let e = n.delete_profile("Other.csv", false).unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Io, "{e:?}");
}

/// The details are the index's, not the CSV's: they can be edited with unsaved changes, which stay as they were, and
/// nothing is sent to the controller.
#[test]
fn details_can_be_edited_with_pending_changes() {
    let b = bench_with_settings();
    steam_cover_for_new(&b);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(n.has_changes());
    let view = n.view().unwrap();
    let csv = b.on_disk("new.csv");
    let sent = b.sent_count();
    let staged = b.staged();

    let cover = image(&b, "cover.png", PNG);
    n.set_profile_details(
        "new.csv",
        ProfileDetails {
            name: " New Name ".into(),
            platform: Some(GamePlatform::Ps5),
            cover: CoverChange::Set { path: cover },
        },
    )
    .unwrap();
    assert!(n.has_changes());
    assert_eq!(n.view().unwrap(), view);
    assert_eq!(b.on_disk("new.csv"), csv);
    assert_eq!(b.sent_count(), sent, "nothing is sent to the controller");
    assert_eq!(b.staged(), staged);
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));
    let game = |n: &Core| n.games().into_iter().find(|j| j.appid == NEW).unwrap();
    assert_eq!(
        game(&n),
        GameView {
            appid: NEW,
            name: "New Name".into(),
            has_profile: true,
            file: Some("new.csv".into()),
            platform: Some(GamePlatform::Ps5),
            own_cover: true,
        }
    );
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(PNG));
    assert_eq!(n.last_platform(), Some(GamePlatform::Ps5));

    // Keeping the cover leaves it; removing it brings back Steam's. The file is found ignoring case.
    n.set_profile_details(
        "new.csv",
        ProfileDetails {
            name: "New Name".into(),
            platform: Some(GamePlatform::Xbox),
            cover: CoverChange::Keep,
        },
    )
    .unwrap();
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(PNG));
    assert_eq!(n.last_platform(), Some(GamePlatform::Xbox));
    n.set_profile_details(
        "NEW.csv",
        ProfileDetails {
            name: "New Name".into(),
            platform: Some(GamePlatform::Xbox),
            cover: CoverChange::Remove,
        },
    )
    .unwrap();
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(STEAM_COVER));
    assert!(!game(&n).own_cover);

    // What cannot be done changes nothing, not even the cover that came with it.
    let index = b.on_disk("index.json");
    let refused = [
        ProfileDetails {
            name: "Other".into(),
            platform: None,
            cover: CoverChange::Set {
                path: image(&b, "other.png", PNG),
            },
        },
        ProfileDetails {
            name: String::new(),
            platform: Some(GamePlatform::Pc),
            cover: CoverChange::Set {
                path: image(&b, "another.png", PNG),
            },
        },
        ProfileDetails {
            name: "Other".into(),
            platform: Some(GamePlatform::Pc),
            cover: CoverChange::Set {
                path: image(&b, "text.png", b"text"),
            },
        },
    ];
    for (d, reason) in refused.into_iter().zip([
        ProfileDataReason::PlatformRemoved,
        ProfileDataReason::EmptyName,
        ProfileDataReason::CoverNotImage,
    ]) {
        let e = n.set_profile_details("new.csv", d).unwrap_err();
        assert_eq!(profile_data_error(&e), Some(reason), "{e:?}");
    }
    assert_eq!(b.on_disk("index.json"), index);
    assert_eq!(n.profile_cover("new.csv").as_deref(), Some(STEAM_COVER));
    assert_eq!(n.last_platform(), Some(GamePlatform::Xbox));
    assert!(n.has_changes());
    assert_eq!(n.view().unwrap(), view);
    assert_eq!(b.on_disk("new.csv"), csv);
    // A profile that is not in the folder: the file is not found (its name is valid).
    let e = n
        .set_profile_details(
            "missing.csv",
            ProfileDetails {
                name: "Missing".into(),
                platform: Some(GamePlatform::Pc),
                cover: CoverChange::Keep,
            },
        )
        .unwrap_err();
    assert!(
        matches!(&e, CoreError::Io(io) if io.kind() == io::ErrorKind::NotFound),
        "{e:?}"
    );
    // A name the controller does not take is still an invalid name.
    let e = n
        .set_profile_details(
            "a b.csv",
            ProfileDetails {
                name: "Missing".into(),
                platform: Some(GamePlatform::Pc),
                cover: CoverChange::Keep,
            },
        )
        .unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::InvalidName(_))),
        "{e:?}"
    );
}

/// A game's profile whose CSV was deleted by hand keeps its card (its entry stays, for `recreate_game_profile`), so its
/// pencil is still there; saving its details says the file is not there, not that its name is not valid for the
/// controller, and changes nothing.
#[test]
fn details_of_a_game_profile_deleted_by_hand_say_it_is_not_found() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.open_game(NEW).unwrap();
    n.close().unwrap();
    fs::remove_file(b.paths.profiles.join("new.csv")).unwrap();
    assert!(n.games().iter().any(|g| g.appid == NEW && g.has_profile));
    let index = b.on_disk("index.json");

    let e = n
        .set_profile_details(
            "new.csv",
            ProfileDetails {
                name: "New Name".into(),
                platform: Some(GamePlatform::Ps5),
                cover: CoverChange::Keep,
            },
        )
        .unwrap_err();
    assert!(
        matches!(&e, CoreError::Io(io) if io.kind() == io::ErrorKind::NotFound),
        "{e:?}"
    );
    assert_eq!(
        serde_json::to_value(e.cause()).unwrap()["reason"],
        "not_found"
    );
    assert_eq!(b.on_disk("index.json"), index);
    assert_eq!(n.last_platform(), None);
}

/// A profile without a platform (copied by hand) can be renamed and still have none: then no platform is remembered.
#[test]
fn renaming_a_profile_without_a_platform_keeps_it_without_one() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    // Opening a game creates the folder.
    n.open_game(NEW).unwrap();
    fs::write(b.paths.profiles.join("Old_One.csv"), OLD).unwrap();
    n.set_profile_details(
        "Old_One.csv",
        ProfileDetails {
            name: "Old favourite".into(),
            platform: None,
            cover: CoverChange::Keep,
        },
    )
    .unwrap();
    assert_eq!(
        n.standalone_profiles(),
        [StandaloneProfileView {
            file: "Old_One.csv".into(),
            name: "Old favourite".into(),
            platform: None,
            own_cover: false,
        }]
    );
    assert_eq!(n.last_platform(), None);
    assert!(!b.paths.settings.as_ref().unwrap().exists());
}

/// Editing a profile's details remembers its platform only if the edit changed it: fixing a typo in the name of a PC
/// profile leaves the one chosen last (Switch) as the next dialog's.
#[test]
fn editing_remembers_the_platform_only_if_it_changed() {
    let b = bench_with_settings();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.new_standalone_profile(details("Halo", GamePlatform::Pc, None))
        .unwrap();
    n.close().unwrap();
    n.new_standalone_profile(details("Mario Kart", GamePlatform::Switch, None))
        .unwrap();
    assert_eq!(n.last_platform(), Some(GamePlatform::Switch));
    let settings_file = b.paths.settings.clone().unwrap();
    let settings = fs::read(&settings_file).unwrap();

    let edit = |n: &mut Core, platform| {
        n.set_profile_details(
            "Halo.csv",
            ProfileDetails {
                name: "Halo Infinite".into(),
                platform: Some(platform),
                cover: CoverChange::Keep,
            },
        )
        .unwrap();
    };
    edit(&mut n, GamePlatform::Pc);
    assert_eq!(n.last_platform(), Some(GamePlatform::Switch));
    assert_eq!(fs::read(&settings_file).unwrap(), settings);
    // Changing it is choosing it.
    edit(&mut n, GamePlatform::Xbox);
    assert_eq!(n.last_platform(), Some(GamePlatform::Xbox));
}

/// Renaming a profile that is in a controller slot changes no slot (the slots name its file, which stays): nothing
/// unsaved, nothing sent, and the controller's state already names it with the new name.
#[test]
fn renaming_a_profile_in_a_slot_leaves_the_slots_alone() {
    let b = Bench::has_slots();
    {
        let mut n = Core::new(b.paths.clone(), Box::new(NoController));
        n.new_standalone_profile(pc("Solo")).unwrap();
    }
    b.in_flash(&[
        ("Solo.csv", &profile_named("Solo.csv")),
        ("slots.csv", "slot,2,Solo.csv,FFD000\n"),
    ]);
    let mut n = b.connected();
    let slots = n.slots().unwrap().clone();
    let state = state_slots(&n);
    assert_eq!(file_of(&slots, 2), Some("Solo.csv"));
    assert!(!n.unsaved_slots());
    let sent = b.sent_count();

    n.set_profile_details(
        "Solo.csv",
        ProfileDetails {
            name: "Mario Kart 8 Deluxe".into(),
            platform: Some(GamePlatform::Switch),
            cover: CoverChange::Keep,
        },
    )
    .unwrap();
    assert_eq!(n.slots(), Some(&slots));
    assert!(!n.unsaved_slots());
    assert!(!n.has_changes());
    assert_eq!(state_slots(&n), state);
    assert_eq!(b.sent_count(), sent, "nothing is sent to the controller");
    match n.controller_state() {
        ControllerState::Connected {
            profile,
            profile_name,
            active_slot,
            ..
        } => {
            assert_eq!(active_slot, Some(2));
            assert_eq!(profile.as_deref(), Some("Solo.csv"));
            assert_eq!(profile_name.as_deref(), Some("Mario Kart 8 Deluxe"));
        }
        other => panic!("{other:?}"),
    }
}

/// The dialog's preview: the bytes of the chosen image, or why it cannot be a cover. Nothing is written.
#[test]
fn cover_preview_reads_the_image_and_writes_nothing() {
    let b = bench_with_settings();
    let n = Core::new(b.paths.clone(), Box::new(NoController));
    let before = folder_files(&b);
    assert_eq!(
        n.cover_preview(&image(&b, "a.png", PNG)).unwrap(),
        PNG.to_vec()
    );
    let e = n.cover_preview(&image(&b, "b.png", b"text")).unwrap_err();
    assert_eq!(
        profile_data_error(&e),
        Some(ProfileDataReason::CoverNotImage),
        "{e:?}"
    );
    let e = n.cover_preview(&b.tmp.path().join("gone.png")).unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Io, "{e:?}");
    assert_eq!(folder_files(&b), before);
    assert!(!b.paths.settings.as_ref().unwrap().exists());
}

/// The platform is a hint for the next dialog: a `settings.json` this app cannot read (a newer one, a broken one) is
/// not overwritten for it.
#[test]
fn the_last_platform_does_not_overwrite_settings_this_app_cannot_read() {
    let b = bench_with_settings();
    let settings = b.paths.settings.clone().unwrap();
    fs::create_dir_all(settings.parent().unwrap()).unwrap();
    let newer = r#"{"version": 99, "profiles_folder": "D:\\P"}"#;
    fs::write(&settings, newer).unwrap();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.new_standalone_profile(details("Halo", GamePlatform::Xbox, None))
        .unwrap();
    assert_eq!(fs::read_to_string(&settings).unwrap(), newer);
    assert_eq!(n.last_platform(), None);
}

/// The dialog's details arrive in the JSON of their TypeScript types (`NewProfileDetails.ts`, `ProfileDetails.ts`,
/// `CoverChange.ts`).
#[test]
fn the_details_arrive_as_the_typescript_types_say() {
    use serde_json::{from_value, json};
    assert_eq!(
        from_value::<NewProfileDetails>(json!({"name": "Halo", "platform": "xbox", "cover": null}))
            .unwrap(),
        details("Halo", GamePlatform::Xbox, None)
    );
    assert_eq!(
        from_value::<NewProfileDetails>(
            json!({"name": "Mario", "platform": "switch", "cover": "C:\\Images\\mario.png"})
        )
        .unwrap(),
        details(
            "Mario",
            GamePlatform::Switch,
            Some(PathBuf::from("C:\\Images\\mario.png"))
        )
    );
    for (cover, expected) in [
        (json!({"kind": "keep"}), CoverChange::Keep),
        (json!({"kind": "remove"}), CoverChange::Remove),
        (
            json!({"kind": "set", "path": "C:\\a.jpg"}),
            CoverChange::Set {
                path: PathBuf::from("C:\\a.jpg"),
            },
        ),
    ] {
        assert_eq!(
            from_value::<ProfileDetails>(json!({"name": "A", "platform": null, "cover": cover}))
                .unwrap(),
            ProfileDetails {
                name: "A".into(),
                platform: None,
                cover: expected,
            }
        );
    }
    // A platform this app does not know is refused, not taken as none.
    assert!(
        from_value::<NewProfileDetails>(json!({"name": "A", "platform": "ps6", "cover": null}))
            .is_err()
    );
}

#[test]
fn importing_replaces_the_working_copy() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // It is exported, an output is changed "in Excel" and it is imported again.
    let outside = b.tmp.path().join("exported.csv");
    n.export_profile(&outside, Format::Csv).unwrap();
    let text = fs::read_to_string(&outside).unwrap();
    // The `mp_left_puff` row on its own (not a combination of two tubes).
    let row = text
        .lines()
        .find(|l| {
            let c: Vec<&str> = l.split(',').collect();
            c.len() > 3 && c[2] == "mp_left_puff" && c[3].is_empty()
        })
        .unwrap()
        .to_owned();
    let output = row.split(',').next().unwrap();
    assert_ne!(output, "left_bumper");
    let changed = row.replacen(output, "left_bumper", 1);
    // And an internal name that is not valid for the controller: it is replaced by the PC file's.
    let text = text
        .replace(&row, &changed)
        .replace("new.csv", "Long Internal Name.csv");
    let path = b.tmp.path().join("changed.csv");
    fs::write(&path, text).unwrap();
    let disk_before = b.on_disk("new.csv");

    let report = n.import_profile(&path, None).unwrap();
    assert!(!report.modes[0].supported.is_empty());
    assert!(n.has_changes(), "what was imported is unsaved");
    assert_eq!(b.on_disk("new.csv"), disk_before, "importing does not save");
    let v = n.view().unwrap();
    let f = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_puff"])
        .unwrap();
    assert_eq!(f.output.as_deref(), Some("left_bumper"));
    // It is tried live, with the internal name of the PC file.
    assert!(b.staged().written.contains(&"new.csv".to_owned()));
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    let saved = String::from_utf8(b.on_disk("new.csv")).unwrap();
    assert!(
        saved.lines().nth(2).unwrap().starts_with("new.csv"),
        "{saved}"
    );
}

#[test]
fn importing_without_an_open_profile_creates_one_with_no_game() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    let path = b.tmp.path().join("From Outside.csv");
    // An output that does not exist: the problem arrives as a code (the screen writes the sentence).
    fs::write(&path, OLD.replace("A,normal", "made_up_output,normal")).unwrap();
    let report = n.import_profile(&path, None).unwrap();
    assert_eq!(n.open_profile().as_deref(), Some("From_Outside.csv"));
    assert!(n.has_changes());
    let p = report
        .problems
        .iter()
        .find(|p| p.cell == "A5")
        .unwrap_or_else(|| panic!("{:?}", report.problems));
    assert_eq!(p.code, profiles::ProblemCode::UnknownOutput, "{p:?}");
}

#[test]
fn import_converts_the_playstation_names_and_says_how_many() {
    let b = Bench::new();
    let mut n = b.connected();
    let path = b.tmp.path().join("ps.csv");
    fs::write(
        &path,
        OLD.replace("XBox Outputs", "PlayStation Outputs")
            .replace("A,normal", "x,normal"),
    )
    .unwrap();
    n.open_game(NEW).unwrap();
    let report = n.import_profile(&path, None).unwrap();
    assert_eq!(report.converted_to_xbox, 1);
    let v = n.view().unwrap();
    let f = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_center_puff"])
        .unwrap();
    assert_eq!(f.output.as_deref(), Some("A"), "the cross arrives as A");
    assert!(f.supported);
}

#[test]
fn convert_to_xbox_tries_live() {
    // A profile with PlayStation names that did not come through the import (edited outside the app): the import
    // already converts them.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let path = b.paths.profiles.join("new.csv");
    let original = fs::read_to_string(&path).unwrap();
    let with_playstation = original
        .replacen("XBox Outputs", "PlayStation Outputs", 1)
        .replacen(
            "
B,normal,mp_center_puff",
            "
circle,normal,mp_center_puff",
            1,
        );
    assert!(
        with_playstation.contains("circle,normal,mp_center_puff"),
        "{original}"
    );
    fs::write(&path, with_playstation).unwrap();
    assert!(n.reload_if_changed().is_some());
    let before = b.sent_count();
    let v = n.convert_to_xbox().unwrap();
    let f = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_center_puff"])
        .unwrap();
    assert_eq!(f.output.as_deref(), Some("B"));
    assert!(f.supported);
    // It is the first try since the profile was opened: `prefs.csv` goes with it.
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv", "new.csv"]);
}

#[test]
fn reload_only_without_changes() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.open_game(NEW).unwrap();
    assert!(n.reload_if_changed().is_none(), "nothing changed");
    let path = b.paths.profiles.join("new.csv");
    let original = fs::read_to_string(&path).unwrap();
    let title = |t: &str| original.replacen(",,new", &format!(",,{t}"), 1);
    assert_ne!(title("x"), original);

    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    fs::write(&path, title("edited outside")).unwrap();
    assert!(
        n.reload_if_changed().is_none(),
        "with changes it is not reloaded"
    );
    // Discarding now rereads the disk: there is nothing to reload.
    n.discard().unwrap();
    assert!(n.reload_if_changed().is_none());

    fs::write(&path, title("once more")).unwrap();
    assert!(n.reload_if_changed().is_some());
    assert!(!n.has_changes());
    assert!(n.reload_if_changed().is_none(), "once reloaded, no longer");
}

// ---------------------------------------------------------------------- diagnostics

/// The diagnostics report asks the controller only for its event log (`log`): nothing that changes it.
#[test]
fn diagnostics_sends_nothing_but_log() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", Some("jump"))
        .unwrap();
    let path = b.tmp.path().join("diagnostics.txt");
    let before = b.sent_count();
    n.diagnostics(&path).unwrap();
    let sent = b.sent_from(before);
    assert!(
        sent.iter().all(|l| l.contains("\"cmd\":\"log\"")),
        "{sent:?}"
    );
    let text = fs::read_to_string(&path).unwrap();
    for wanted in [
        "sim",
        "rev04b",
        "old.csv",
        &crc_to_hex(crc32(OLD.as_bytes())),
        "QuadStick Configuration",
        "jump",
        "sip_puff_threshold",
        "connected",
    ] {
        assert!(text.contains(wanted), "'{wanted}' is missing in:\n{text}");
    }
}

#[test]
fn the_core_can_be_sent_between_threads() {
    fn is_send<T: Send>() {}
    is_send::<Core>();
}

/// The `Display` text of the core's errors is the English sentence the log shows: it says what happened, carries
/// the data it is about (the appid, the OS text) and is never a `Debug` dump.
#[test]
fn errors_display_as_english_sentences_with_their_data() {
    for (e, expected) in [
        (CoreError::PendingChanges, "there are unsaved changes"),
        (CoreError::NoOpenProfile, "no profile is open"),
        (
            CoreError::NoController,
            "no controller that can be configured is connected",
        ),
        (
            CoreError::GameNotFound(7),
            "game 7 is not among those installed in Steam",
        ),
        (CoreError::NotConfirmed, "it was not saved on the PC"),
        (
            CoreError::Io(io::Error::other("disk on fire")),
            "could not read or write a file: disk on fire",
        ),
        (
            CoreError::Internal(InternalReason::SlotsNotRead),
            "internal app failure: ",
        ),
    ] {
        let t = e.to_string();
        assert!(t.contains(expected), "{t:?} does not say {expected:?}");
        assert!(t.is_ascii(), "not plain English: {t:?}");
        assert!(
            !t.contains("Error(") && !t.contains('{'),
            "a Debug dump: {t}"
        );
    }
}

#[test]
fn in_json_as_the_typescript_types_say() {
    use serde_json::{json, to_value};
    assert_eq!(
        to_value(ControllerState::Incompatible { proto: 2 }).unwrap(),
        json!({"kind": "incompatible", "proto": 2})
    );
    assert_eq!(
        to_value(ControllerState::Searching).unwrap(),
        json!({"kind": "searching"})
    );
    assert_eq!(
        to_value(SaveOutcome::NeedsConfirmation {
            replaces: "a.csv".into(),
            reason: ConfirmReason::OtherProfile { name: "A".into() },
        })
        .unwrap(),
        json!({"kind": "needs_confirmation", "replaces": "a.csv", "reason": {"code": "other_profile", "name": "A"}})
    );
    assert_eq!(
        to_value(AfterReconnect::DidSave).unwrap(),
        json!("did_save")
    );
    // Errors reach the interface with their type (to decide), their text (for the log) and, if any, their cause (to
    // write the message).
    for (e, kind) in [
        (CoreError::PendingChanges, "pending_changes"),
        (CoreError::NoController, "no_controller"),
        (CoreError::NotConfirmed, "not_confirmed"),
        (CoreError::GameNotFound(7), "game_not_found"),
        (CoreError::Io(io::Error::other("x")), "io"),
        (
            CoreError::Internal(InternalReason::SlotsNotRead),
            "internal",
        ),
    ] {
        let mut expected = json!({"kind": kind, "text": e.to_string()});
        // A disk failure and a missing game also carry their cause as data; the others, no further field.
        if kind == "io" {
            expected["cause"] = json!({"kind": "io", "reason": "other", "detail": "x"});
        }
        if kind == "game_not_found" {
            expected["cause"] = json!({"kind": "game_not_found", "appid": 7});
        }
        if kind == "internal" {
            expected["cause"] = json!({"kind": "internal", "reason": {"code": "slots_not_read"}});
        }
        assert_eq!(to_value(&e).unwrap(), expected);
    }
    assert_eq!(
        serde_json::from_value::<Format>(json!("xlsx")).unwrap(),
        Format::Xlsx
    );
}

// ------------------------------------------------------------------- round of fixes 1

/// Some text in the log of these notices contains `text`.
fn has_log(notices: &[Notification], text: &str) -> bool {
    logs(notices).iter().any(|(_, t)| t.contains(text))
}

#[test]
fn saving_with_an_unreadable_reply_reconnects_and_checks() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let disk_before = b.on_disk("new.csv");

    // The controller saves (and removes old.csv), but the reply to the commit arrives unreadable.
    b.faults.break_commit_reply.store(true, Ordering::SeqCst);
    assert!(matches!(n.save(true), Err(CoreError::Link(_))));
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert_eq!(
        b.on_disk("new.csv"),
        disk_before,
        "without confirming, the disk does not change"
    );

    // The core drops the connection; the next poll reopens it and compares the flash.
    let notices = n.poll();
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)),
        "{notices:?}"
    );
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    assert!(!n.has_changes());
    // The flash the core knows is the new one: old.csv is gone and it is not asked about.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
}

#[test]
fn opening_a_game_whose_profile_was_deleted_creates_it_again() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    let original = n.open_game(NEW).unwrap();
    n.close().unwrap();
    fs::remove_file(b.paths.profiles.join("new.csv")).unwrap();
    n.poll();

    let v = n.open_game(NEW).unwrap();
    assert_eq!(v, original, "the same profile as the template");
    assert!(b.paths.profiles.join("new.csv").is_file());
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));
    assert!(n.games().iter().any(|j| j.appid == NEW && j.has_profile));
    assert!(has_log(
        &n.poll(),
        "this game's profile had been deleted; a new one was created"
    ));
}

#[test]
fn profiles_with_no_game_can_be_reopened() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    // One of a game, which is not "free", and two without a game.
    n.open_game(NEW).unwrap();
    let zeta = n.new_standalone_profile(pc("zeta")).unwrap();
    n.close().unwrap();
    n.new_standalone_profile(pc("My Profile")).unwrap();
    n.discard().unwrap();
    n.close().unwrap();
    // What is not a valid profile for the controller does not appear.
    fs::write(b.paths.profiles.join("with spaces.csv"), OLD).unwrap();
    fs::write(b.paths.profiles.join("notes.txt"), "x").unwrap();

    assert_eq!(
        n.standalone_profiles(),
        [
            StandaloneProfileView {
                file: "My_Profile.csv".into(),
                name: "My Profile".into(),
                platform: Some(GamePlatform::Pc),
                own_cover: false,
            },
            StandaloneProfileView {
                file: "zeta.csv".into(),
                name: "zeta".into(),
                platform: Some(GamePlatform::Pc),
                own_cover: false,
            },
        ]
    );
    // The same view, at a later revision: other profiles were open in between.
    let reopened = n.open_standalone_profile("zeta.csv").unwrap();
    assert!(reopened.revision > zeta.revision);
    assert_eq!(reopened.with_revision(zeta.revision), zeta);
    assert_eq!(n.open_profile().as_deref(), Some("zeta.csv"));

    // The same rule as opening a game: with changes, no.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(matches!(
        n.open_standalone_profile("My_Profile.csv"),
        Err(CoreError::PendingChanges)
    ));
}

#[test]
fn open_standalone_profile_rejects_paths_and_odd_names() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    fs::write(b.tmp.path().join("x.csv"), OLD).unwrap();
    for name in [
        "..\\x.csv",
        "../x.csv",
        "C:\\x.csv",
        "sub/x.csv",
        "prefs.csv",
        "",
        "x.txt",
    ] {
        let e = n.open_standalone_profile(name).unwrap_err();
        assert!(
            matches!(e, CoreError::Profile(ProfileError::InvalidName(_))),
            "{name:?}: {e:?}"
        );
        assert!(
            e.to_string().contains("is not valid as a profile name"),
            "{e}"
        );
    }
    assert!(n.open_profile().is_none());
}

#[test]
fn discard_and_then_it_turns_out_it_was_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // A first complete save: the controller already has the app's preferences, so on
    // reconnecting they do not change (and that is not what rebuilds the working copy).
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);

    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    // Unplugged: it is discarded, and the view goes back to what is on disk.
    let v = n.discard().unwrap().unwrap();
    let output = |v: &profiles::ProfileView, input: &str| {
        v.modes[0]
            .rows
            .iter()
            .find(|f| f.inputs == [input])
            .unwrap()
            .output
            .clone()
    };
    assert_ne!(output(&v, "mp_left_sip").as_deref(), Some("dpad_S"));
    // What was said when it was cut off (then the changes did remain) has already been shown.
    n.poll();

    b.sim().plug_in();
    let notices = n.poll();
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)),
        "{notices:?}"
    );
    assert!(!notices.contains(&Notification::AfterReconnect(AfterReconnect::DidNotSave)));
    assert!(!has_log(&notices, "unsaved"), "{notices:?}");
    // The view is that of what was saved, not the earlier one.
    let v = n.view().unwrap();
    assert_eq!(output(&v, "mp_left_sip").as_deref(), Some("dpad_S"));
    assert_eq!(output(&v, "mp_left_puff").as_deref(), Some("dpad_N"));
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    assert!(!n.has_changes());
}

#[test]
fn discard_when_it_was_not_saved_does_not_say_the_changes_remain() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    {
        let mut s = b.sim();
        s.fail_next_commit();
        s.unplug();
    }
    assert!(n.save(true).is_err());
    n.discard().unwrap();
    // What was said when it was cut off (then the changes did remain) has already been shown.
    n.poll();
    b.sim().plug_in();
    let notices = n.poll();
    assert!(notices.contains(&Notification::AfterReconnect(AfterReconnect::DidNotSave)));
    assert!(!has_log(&notices, "unsaved"), "{notices:?}");
}

#[test]
fn an_unreadable_controller_prefs_uses_the_default_values() {
    let b = Bench::new();
    // A prefs.csv without the "Preferences" sheet.
    b.in_flash(&[(
        "prefs.csv",
        "QuadStick Configuration,Version 1.1\nThis is not,a sheet\nprefs.csv\n",
    )]);
    let mut n = b.connected();
    n.poll();
    let v = n.open_game(NEW).unwrap();
    let threshold = v
        .prefs
        .iter()
        .find(|p| p.name == "sip_puff_threshold")
        .unwrap();
    assert_eq!(threshold.value, 40, "the default value");
    let notices = n.poll();
    assert!(
        logs(&notices)
            .iter()
            .any(|(level, t)| level == "warn" && t.contains("the controller's prefs.csv")),
        "{notices:?}"
    );
    // And opening another does not fail again.
    n.open_game(OTHER).unwrap();
}

#[test]
fn with_changes_on_connecting_the_apps_preferences_stay() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    assert_eq!(n.controller_state(), ControllerState::Searching);
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();

    b.sim().plug_in();
    let notices = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert!(
        logs(&notices)
            .iter()
            .any(|(level, t)| level == "warn" && t.contains("saving will use the app's")),
        "{notices:?}"
    );
    let threshold = |n: &Core| {
        n.view()
            .unwrap()
            .prefs
            .into_iter()
            .find(|p| p.name == "sip_puff_threshold")
            .unwrap()
            .value
    };
    assert_eq!(threshold(&n), 45);
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    let prefs = String::from_utf8(b.sim().flash()["prefs.csv"].clone()).unwrap();
    assert!(prefs.contains("sip_puff_threshold,45"), "{prefs}");
}

// ----------------------------------------------------------------- recent log

#[test]
fn recent_log_gives_the_last_entries_in_order() {
    let b = Bench::new();
    let mut n = b.connected();
    // Everything noted on connecting (what the events lost if the interface was not listening).
    let all = n.recent_log(usize::MAX);
    assert!(
        all.iter().any(|e| e.text.contains("controller connected")),
        "{all:?}"
    );
    n.new_standalone_profile(pc("Recent")).unwrap();
    let two = n.recent_log(2);
    assert_eq!(two.len(), 2);
    assert!(two[1].text.contains("opened profile Recent.csv"), "{two:?}");
    assert!(
        two[0].text.contains("created profile without a game"),
        "{two:?}"
    );
    assert_eq!(n.recent_log(0), Vec::new());
    // It empties nothing: the poll keeps counting the same.
    assert_eq!(n.recent_log(2), two);
}

// ------------------------------------------------------- the profiles folder

/// A bench whose settings are stored in `data/settings.json`.
fn bench_with_settings() -> Bench {
    let mut b = Bench::new();
    b.paths.settings = Some(b.tmp.path().join("data").join(SETTINGS_FILE));
    b
}

fn settings_of(b: &Bench) -> SettingsRead {
    read_settings(b.paths.settings.as_ref().unwrap())
}

/// A failed folder change must not have touched anything: the folder, the open profile and what was saved.
fn still_as_it_was(b: &Bench, n: &Core) {
    let v = n.profiles_folder();
    assert_eq!(v.path, b.paths.profiles.to_string_lossy());
    assert_eq!(v.origin, b.paths.profiles_origin);
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));
    assert!(n.games().iter().any(|j| j.appid == NEW && j.has_profile));
    if let Some(a) = &b.paths.settings {
        assert!(!a.exists(), "the settings should not have been saved");
    }
}

#[test]
fn the_profiles_folder_says_where_it_comes_from() {
    let b = Bench::new();
    let n = b.core();
    let v = n.profiles_folder();
    assert_eq!(v.path, b.paths.profiles.to_string_lossy());
    assert_eq!(v.origin, FolderOrigin::Default);
    assert!(v.can_change);

    for origin in [FolderOrigin::Argument, FolderOrigin::Environment] {
        let mut b = Bench::new();
        b.paths.profiles_origin = origin;
        let v = b.core().profiles_folder();
        assert_eq!(v.origin, origin);
        assert!(!v.can_change, "{origin:?}");
    }
    let mut b = Bench::new();
    b.paths.profiles_origin = FolderOrigin::Setting;
    assert!(b.core().profiles_folder().can_change);
}

#[test]
fn changing_folder_leaves_the_old_ones_profiles_where_they_were() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert!(n.games().iter().any(|j| j.appid == NEW && j.has_profile));
    let old = b.paths.profiles.clone();
    let another = b.tmp.path().join("Another folder");

    let v = n.change_profiles_folder(&another).unwrap();
    assert_eq!(v.path, another.to_string_lossy());
    assert_eq!(v.origin, FolderOrigin::Setting);
    assert!(v.can_change);
    assert_eq!(n.profiles_folder(), v);

    // The open profile was closed, and the game list is that of the new folder (empty).
    assert_eq!(n.open_profile(), None);
    assert_eq!(n.view(), None);
    assert!(!n.has_changes());
    assert!(n.games().iter().all(|j| !j.has_profile));
    assert!(n.standalone_profiles().is_empty());
    // What was in the old folder was neither moved nor deleted.
    assert!(old.join("new.csv").is_file());
    assert!(old.join("index.json").is_file());
    assert!(another.is_dir());

    // Opening the game now creates its profile in the new folder.
    n.open_game(NEW).unwrap();
    assert!(another.join("new.csv").is_file());
    assert!(another.join("index.json").is_file());
    n.close().unwrap();

    // And going back to the old one recovers what was there, with its index.
    n.change_profiles_folder(&old).unwrap();
    assert!(n.games().iter().any(|j| j.appid == NEW && j.has_profile));
    assert!(another.join("new.csv").is_file());
}

#[test]
fn the_chosen_folder_is_remembered_in_settings() {
    let b = bench_with_settings();
    let mut n = b.connected();
    assert_eq!(settings_of(&b), SettingsRead::Absent);
    let another = b.tmp.path().join("Mis perfiles ñandú");
    n.change_profiles_folder(&another).unwrap();
    match settings_of(&b) {
        SettingsRead::Loaded(a) => assert_eq!(a.profiles_folder, Some(another)),
        other => panic!("{other:?}"),
    }
}

// ------------------------------------------------- the interface language (translations plan P1)

#[test]
fn the_language_is_remembered_in_settings_and_the_folder_does_not_lose_it() {
    let b = bench_with_settings();
    let mut n = b.connected();
    assert_eq!(n.saved_language(), None);
    n.set_language(Some("es")).unwrap();
    assert_eq!(n.saved_language().as_deref(), Some("es"));
    // Choosing a folder keeps the language, and choosing the language keeps the folder.
    let another = b.tmp.path().join("Other");
    n.change_profiles_folder(&another).unwrap();
    n.set_language(Some(" en ")).unwrap();
    match settings_of(&b) {
        SettingsRead::Loaded(a) => {
            assert_eq!(a.profiles_folder, Some(another.clone()));
            assert_eq!(a.language.as_deref(), Some("en"));
        }
        other => panic!("{other:?}"),
    }
    // `None` (and an empty one) is «follow the system»: the field goes, the folder stays.
    n.set_language(None).unwrap();
    assert_eq!(n.saved_language(), None);
    n.set_language(Some("  ")).unwrap();
    match settings_of(&b) {
        SettingsRead::Loaded(a) => {
            assert_eq!(a.profiles_folder, Some(another));
            assert_eq!(a.language, None);
        }
        other => panic!("{other:?}"),
    }
    let lines: Vec<String> = n.recent_log(50).into_iter().map(|r| r.text).collect();
    assert!(
        lines.iter().any(|t| t == "interface language: es"),
        "{lines:?}"
    );
    assert!(
        lines
            .iter()
            .any(|t| t == "interface language: the system's"),
        "{lines:?}"
    );
}

/// The platform chosen last is read from `settings.json` every time it is asked for; with no settings saved (the tests)
/// there is none.
#[test]
fn the_last_platform_is_read_from_the_settings() {
    let b = bench_with_settings();
    let n = b.connected();
    assert_eq!(n.last_platform(), None);
    update_settings(b.paths.settings.as_ref().unwrap(), |a| {
        a.last_platform = Some(GamePlatform::Switch);
    })
    .unwrap();
    assert_eq!(n.last_platform(), Some(GamePlatform::Switch));

    let b = Bench::new();
    assert_eq!(b.connected().last_platform(), None);
}

#[test]
fn a_language_code_without_code_shape_is_rejected_without_writing_anything() {
    let b = bench_with_settings();
    let mut n = b.connected();
    for bad in ["es_ES", "../x", "es\nx", "e s"] {
        assert!(n.set_language(Some(bad)).is_err(), "{bad:?}");
    }
    assert_eq!(settings_of(&b), SettingsRead::Absent);
}

#[test]
fn without_settings_the_language_is_neither_saved_nor_fails() {
    let b = Bench::new();
    let mut n = b.connected();
    n.set_language(Some("es")).unwrap();
    assert_eq!(n.saved_language(), None);
}

#[test]
fn changing_folder_sends_nothing_to_the_controller() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    n.change_profiles_folder(&b.tmp.path().join("Other"))
        .unwrap();
    assert_eq!(b.sent_from(before), Vec::<String>::new());
    assert_eq!(b.staged(), Staged::default());
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
}

#[test]
fn with_unsaved_changes_the_folder_is_not_changed() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(n.has_changes());

    let another = b.tmp.path().join("Other");
    let e = n.change_profiles_folder(&another).unwrap_err();
    assert!(matches!(e, CoreError::PendingChanges), "{e}");
    assert!(!another.exists(), "the folder is not even created");
    still_as_it_was(&b, &n);
    assert!(n.has_changes(), "the changes are still there");
}

/// A cut-off "Save" is resolved on reconnecting by writing to the profiles folder **of that
/// moment**: if the folder changed in the meantime, the profile would end up in another folder. While
/// one remains unresolved the folder is not changed.
#[test]
fn with_an_unresolved_cut_off_save_the_folder_is_not_changed() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let disk_before = b.on_disk("new.csv");

    // The commit reaches the controller, which saves, and the cable is cut before the reply.
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    // The app's changes are thrown away, so that the only thing preventing a folder change is the
    // save that is still unresolved.
    n.discard().unwrap();
    assert!(!n.has_changes());

    let another = b.tmp.path().join("Other");
    let e = n.change_profiles_folder(&another).unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Folder, "{e}");
    assert!(
        e.to_string().contains("save") && e.to_string().contains("controller"),
        "it has to explain the cut-off save: {e}"
    );
    // And giving the two ways out: connect the controller, or close and reopen the app (the cut-off save
    // is not remembered from one time to the next).
    assert!(
        e.to_string().contains("connect the controller")
            && e.to_string().contains("close and reopen the app"),
        "it has to say how to get out of it: {e}"
    );
    still_as_it_was(&b, &n);
    assert!(!another.exists(), "the new folder is not even created");

    // On reconnecting it is resolved, in the usual folder; and then it can be changed.
    b.sim().plug_in();
    let notices = n.poll();
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)),
        "{notices:?}"
    );
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    assert_ne!(b.on_disk("new.csv"), disk_before);
    n.change_profiles_folder(&another).unwrap();
    assert!(!b.paths.profiles.join("../Other").join("new.csv").exists());
}

#[test]
fn the_folder_notice_reaches_the_view_and_goes_away_on_choosing_another() {
    let notice = app_core::FolderNotice::Unreadable { default_used: true };
    let mut b = bench_with_settings();
    b.paths.folder_notice = Some(notice.clone());
    let mut n = b.core();
    assert_eq!(n.profiles_folder().notice.as_ref(), Some(&notice));

    // A change that fails does not take it along...
    let file = b.tmp.path().join("not_a_folder");
    fs::write(&file, b"x").unwrap();
    assert!(n.change_profiles_folder(&file).is_err());
    assert_eq!(n.profiles_folder().notice.as_ref(), Some(&notice));

    // ...and one that succeeds does: there is now a saved choice that can be read.
    let v = n
        .change_profiles_folder(&b.tmp.path().join("Other"))
        .unwrap();
    assert_eq!(v.notice, None);
    assert_eq!(n.profiles_folder().notice, None);
}

#[test]
fn a_folder_locked_at_start_up_cannot_be_changed() {
    for origin in [FolderOrigin::Argument, FolderOrigin::Environment] {
        let mut b = bench_with_settings();
        b.paths.profiles_origin = origin;
        let mut n = b.connected();
        n.open_game(NEW).unwrap();
        let another = b.tmp.path().join("Other");
        let e = n.change_profiles_folder(&another).unwrap_err();
        assert_eq!(e.kind(), CoreErrorKind::Folder, "{origin:?}");
        assert!(e.to_string().contains("cannot be changed"), "{e}");
        // The error the person sees shows neither the argument nor the environment variable.
        assert!(e.to_string().contains("whoever installed the app"), "{e}");
        assert!(!e.to_string().contains("--profiles"), "{e}");
        assert!(!e.to_string().contains("CONFIGURATOR_PROFILES"), "{e}");
        assert!(!another.exists());
        still_as_it_was(&b, &n);
    }
}

#[test]
fn a_folder_that_is_not_valid_changes_nothing() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let one_file = b.tmp.path().join("file.txt");
    fs::write(&one_file, b"x").unwrap();
    for (path, what) in [
        (PathBuf::from("Relative"), "not_absolute"),
        (PathBuf::from("\\\\server\\share"), "network_path"),
        (PathBuf::from("C:\\Profiles:stream"), "colon_misplaced"),
        (one_file.clone(), "not_a_folder"),
        (b.paths.backups.join("inside"), "inside_backups"),
        (b.paths.backups.clone(), "inside_backups"),
    ] {
        let e = n.change_profiles_folder(&path).unwrap_err();
        assert_eq!(e.kind(), CoreErrorKind::Folder, "{}", path.display());
        // The reason travels as data for the screen.
        let cause = serde_json::to_value(e.cause()).unwrap();
        assert_eq!(cause["kind"], "folder", "{}: {e}", path.display());
        assert_eq!(cause["reason"]["code"], what, "{}: {e}", path.display());
        still_as_it_was(&b, &n);
    }
    // Nothing can be created under a file: it is a disk error, not a path error.
    let e = n
        .change_profiles_folder(&one_file.join("inside"))
        .unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Io);
    still_as_it_was(&b, &n);
}

#[test]
fn a_broken_index_in_the_new_folder_changes_nothing() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let another = b.tmp.path().join("Other");
    fs::create_dir_all(&another).unwrap();
    fs::write(another.join("index.json"), b"{ this is not json").unwrap();

    let e = n.change_profiles_folder(&another).unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Io, "{e}");
    still_as_it_was(&b, &n);
    // The broken index was not touched: it belongs to whoever wrote it.
    assert_eq!(
        fs::read(another.join("index.json")).unwrap(),
        b"{ this is not json"
    );
}

#[test]
fn if_the_settings_cannot_be_saved_nothing_changes() {
    let mut b = Bench::new();
    let file = b.tmp.path().join("not_a_folder");
    fs::write(&file, b"x").unwrap();
    b.paths.settings = Some(file.join(SETTINGS_FILE));
    let mut n = b.connected();
    n.open_game(NEW).unwrap();

    let e = n
        .change_profiles_folder(&b.tmp.path().join("Other"))
        .unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Io, "{e}");
    still_as_it_was(&b, &n);
}

#[test]
fn choosing_the_folder_already_in_use_only_leaves_it_chosen() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let v = n.change_profiles_folder(&b.paths.profiles).unwrap();
    assert_eq!(v.origin, FolderOrigin::Setting);
    // The open profile stays open: nothing was moved.
    assert_eq!(n.open_profile().as_deref(), Some("new.csv"));
    match settings_of(&b) {
        SettingsRead::Loaded(a) => {
            assert_eq!(a.profiles_folder, Some(b.paths.profiles.clone()));
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn changing_folder_creates_the_missing_folders() {
    let b = bench_with_settings();
    let mut n = b.connected();
    let another = b.tmp.path().join("a").join("b").join("c");
    n.change_profiles_folder(&another).unwrap();
    assert!(another.is_dir());
    // No forgotten test file.
    assert_eq!(fs::read_dir(&another).unwrap().count(), 0);
}

#[test]
fn changing_folder_is_recorded_in_the_log() {
    let b = bench_with_settings();
    let mut n = b.connected();
    n.poll();
    let another = b.tmp.path().join("Other");
    n.change_profiles_folder(&another).unwrap();
    let entries = logs(&n.poll());
    // The log says what the folder is called, not its path.
    let expected = "profiles folder: Other";
    assert!(
        entries
            .iter()
            .any(|(level, t)| level == "info" && t == expected),
        "{entries:?}"
    );
    let tmp = b.tmp.path().to_string_lossy().into_owned();
    assert!(
        entries.iter().all(|(_, t)| !t.contains(&tmp)),
        "{entries:?}"
    );
}

#[test]
fn at_start_up_the_log_says_the_folder_and_what_was_learnt_on_choosing_it() {
    let mut b = Bench::new();
    b.paths.profiles_origin = FolderOrigin::Argument;
    b.paths.notices =
        vec!["the saved settings (settings.json) cannot be used and are ignored: test".into()];
    let mut n = b.core();
    let entries = logs(&n.poll());
    assert!(
        entries.iter().any(|(level, t)| level == "warn"
            && t.contains("settings.json")
            && t.contains("are ignored")),
        "{entries:?}"
    );
    let name = b.paths.profiles.file_name().unwrap().to_string_lossy();
    let expected = format!("profiles folder: {name} (set when opening the app with --profiles)");
    assert!(
        entries
            .iter()
            .any(|(level, t)| level == "info" && *t == expected),
        "{entries:?}"
    );
    // Neither that line nor any other in the log carries the folder's path.
    let path = b.paths.profiles.to_string_lossy().into_owned();
    assert!(
        entries.iter().all(|(_, t)| !t.contains(&path)),
        "{entries:?}"
    );
    // The notices are counted once.
    assert!(
        logs(&n.poll())
            .iter()
            .all(|(_, t)| !t.contains("are ignored"))
    );
}

#[test]
fn it_can_be_changed_from_a_folder_that_no_longer_exists() {
    // The chosen folder was on a disk that is no longer there (or was deleted): leaving it must be possible.
    let b = bench_with_settings();
    let mut n = b.connected();
    fs::remove_dir_all(&b.paths.profiles).unwrap();
    let another = b.tmp.path().join("Other");
    let v = n.change_profiles_folder(&another).unwrap();
    assert_eq!(v.path, another.to_string_lossy());
    assert_eq!(v.origin, FolderOrigin::Setting);
    assert!(another.is_dir());
    match settings_of(&b) {
        SettingsRead::Loaded(a) => assert_eq!(a.profiles_folder, Some(another)),
        other => panic!("{other:?}"),
    }
}

// ------------------------------------------- where the open profile is: on the controller
//
// Opening a profile sends nothing to the controller, so what the controller runs may be something else. The
// view says which of these six cases it is (`OnController`) without asking the controller anything.

/// The apostrophe game, to see that the name comes from the index and not from the file.
const BALDUR: u32 = 1003;

fn location(n: &Core) -> OnController {
    n.view().expect("there is an open profile").on_controller
}

fn other(file: &str, name: &str) -> OnController {
    OnController::Other {
        file: file.into(),
        name: name.into(),
    }
}

fn another_version(file: &str, name: &str) -> OnController {
    OnController::OtherVersion {
        file: file.into(),
        name: name.into(),
    }
}

/// Waits (polling) for the core to see that the controller left.
fn wait_until_gone(n: &mut Core) {
    let end = Instant::now() + Duration::from_secs(3);
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        n.poll();
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn without_a_controller_the_profile_is_nowhere() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.poll();
    let v = n.open_game(NEW).unwrap();
    assert_eq!(v.on_controller, OnController::NoController);
    let v = n
        .assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(v.on_controller, OnController::NoController);
    assert_eq!(location(&n), OnController::NoController);

    // A controller that cannot be configured (bench firmware) counts the same: nothing is written to it.
    let b = Bench::with(SimConfig {
        legacy: true,
        ..SimConfig::default()
    });
    let mut n = b.core();
    n.poll();
    assert_eq!(n.controller_state(), ControllerState::BenchFirmware);
    n.open_game(NEW).unwrap();
    assert_eq!(location(&n), OnController::NoController);
}

#[test]
fn with_an_empty_flash_the_controller_uses_the_factory_profile() {
    let b = Bench::new();
    let mut n = b.connected();
    let v = n.open_game(NEW).unwrap();
    assert_eq!(v.on_controller, OnController::NoProfile);
    assert_eq!(location(&n), OnController::NoProfile);
    // A lone `prefs.csv` is not a profile.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    assert_eq!(
        n.open_game(NEW).unwrap().on_controller,
        OnController::NoProfile
    );
}

#[test]
fn with_another_files_profile_in_the_flash_the_controller_uses_that_one() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    let before = b.sent_count();
    let v = n.open_game(NEW).unwrap();
    assert_eq!(v.on_controller, other("old.csv", "old"));
    assert_eq!(location(&n), other("old.csv", "old"));
    // Computing it asks the controller nothing, and opening still sends nothing.
    assert_eq!(b.sent_count(), before, "{:?}", b.sent_from(before));
    assert_eq!(b.staged(), Staged::default());
    assert!(!n.has_changes());
}

#[test]
fn the_name_shown_is_the_games_not_the_files() {
    let games = [(NEW, "new"), (OTHER, "other"), (BALDUR, "Baldur's Gate 3")];
    let b = Bench::new();
    steam(b.tmp.path(), &games);
    let mut n = b.connected();
    // The file loses the apostrophe; the game's name does not.
    n.open_game(BALDUR).unwrap();
    assert_eq!(n.open_profile().as_deref(), Some("Baldurs_Gate_3.csv"));
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.open_game(NEW).unwrap();
    assert_eq!(location(&n), other("Baldurs_Gate_3.csv", "Baldur's Gate 3"));

    // The case of the file does not matter: the index rules.
    let b = Bench::new();
    steam(b.tmp.path(), &games);
    let mut n = b.connected();
    n.open_game(BALDUR).unwrap();
    n.close().unwrap();
    b.in_flash(&[("BALDURS_GATE_3.CSV", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(location(&n), other("BALDURS_GATE_3.CSV", "Baldur's Gate 3"));

    // A profile that belongs to no game in the index: the file without `.csv` and with spaces.
    let b = Bench::new();
    b.in_flash(&[("My_standalone_profile.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(
        location(&n),
        other("My_standalone_profile.csv", "My standalone profile")
    );
}

#[test]
fn with_the_same_file_equal_is_saved_and_different_is_another_version() {
    // The app itself saves it: the flash holds exactly what the app has.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.close().unwrap();
    let mut other_session = b.connected();
    let v = other_session.open_game(NEW).unwrap();
    assert_eq!(v.on_controller, OnController::Saved);

    // The controller has a `new.csv` that is not the app's.
    let b = Bench::new();
    b.in_flash(&[("new.csv", OLD)]);
    let mut n = b.connected();
    let v = n.open_game(NEW).unwrap();
    assert_eq!(v.on_controller, another_version("new.csv", "new"));

    // File names are compared case-insensitively.
    let b = Bench::new();
    b.in_flash(&[("NEW.CSV", OLD)]);
    let mut n = b.connected();
    assert_eq!(
        n.open_game(NEW).unwrap().on_controller,
        another_version("NEW.CSV", "new")
    );
}

#[test]
fn try_on_controller_sends_the_profile_without_saving_it() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(location(&n), other("old.csv", "old"));
    assert!(!n.has_changes());

    let before = b.sent_count();
    let v = n.try_on_controller().unwrap();
    assert_eq!(v.on_controller, OnController::Trying);
    assert_eq!(location(&n), OnController::Trying);
    // The same as the first edit: it goes back to what was saved, removes the other game's profile and
    // sends the preferences and the profile. It saves nothing.
    let sent = b.sent_from(before);
    assert!(has_command(&sent, "revert"), "{sent:?}");
    assert!(has_command(&sent, "stage_rm"), "{sent:?}");
    assert_eq!(written(&sent), ["prefs.csv", "new.csv"]);
    assert!(!has_command(&sent, "commit"), "trying does not save");
    let p = b.staged();
    assert_eq!(p.deleted, ["old.csv"]);
    assert_eq!(p.written, ["new.csv", "prefs.csv"]);
    assert_eq!(b.flash(), ["old.csv"], "the flash stays as it was");
    // The controller has something unsaved: the bar will say so and closing will ask.
    assert!(n.has_changes());
    assert!(matches!(n.open_game(OTHER), Err(CoreError::PendingChanges)));
    assert_eq!(n.view().unwrap(), v);

    // Idempotent: it is already being tried, nothing more is sent.
    let before = b.sent_count();
    let again = n.try_on_controller().unwrap();
    assert_eq!(again.on_controller, OnController::Trying);
    assert!(written(&b.sent_from(before)).is_empty());
    assert!(!has_command(&b.sent_from(before), "revert"));
    assert_eq!(again, v);

    // Discarding returns the controller to what it had.
    let before = b.sent_count();
    let v = n.discard().unwrap().unwrap();
    assert!(has_command(&b.sent_from(before), "revert"));
    assert_eq!(v.on_controller, other("old.csv", "old"));
    assert_eq!(b.staged(), Staged::default());
    assert!(!n.has_changes());

    // And it can be tried and saved again (the controller stores another game's profile: it asks to confirm).
    n.try_on_controller().unwrap();
    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "old.csv".into(),
            reason: ConfirmReason::OtherProfile { name: "old".into() },
        }
    );
    assert_eq!(
        location(&n),
        OnController::Trying,
        "without confirming it does not change"
    );
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(location(&n), OnController::Saved);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert!(!n.has_changes());
}

#[test]
fn trying_another_version_replaces_it_live_and_discard_brings_back_the_controllers() {
    let b = Bench::new();
    b.in_flash(&[("new.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(location(&n), another_version("new.csv", "new"));
    assert_eq!(
        n.try_on_controller().unwrap().on_controller,
        OnController::Trying
    );
    assert_eq!(b.sim().flash()["new.csv"], OLD.as_bytes());
    assert_eq!(
        n.discard().unwrap().unwrap().on_controller,
        another_version("new.csv", "new")
    );
}

#[test]
fn try_on_controller_without_a_profile_or_a_controller_gives_its_error() {
    let b = Bench::new();
    let mut n = b.connected();
    assert!(matches!(
        n.try_on_controller(),
        Err(CoreError::NoOpenProfile)
    ));

    // No controller (never found), with a profile open.
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.poll();
    n.open_game(NEW).unwrap();
    let e = n.try_on_controller().unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::NoController, "{e}");
    assert!(!n.has_changes());

    // With a firmware that is not understood nothing is written.
    let b = Bench::with(SimConfig {
        legacy: true,
        ..SimConfig::default()
    });
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    let e = n.try_on_controller().unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::NoController, "{e}");
    let lines = b.sent_from(0);
    assert!(
        lines
            .iter()
            .all(|l| l.contains("\"cmd\":\"hello\"") || l.contains("\"cmd\":\"ping\"")),
        "{lines:?}"
    );
}

#[test]
fn if_try_on_controller_fails_the_state_is_what_remains() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    b.sim().unplug();
    let e = n.try_on_controller().unwrap_err();
    assert_eq!(e.kind(), CoreErrorKind::Link, "{e}");
    // The controller left: it is no longer compared with anything, and nothing is left half-done on the PC.
    assert_eq!(location(&n), OnController::NoController);
    assert!(!n.has_changes());
}

#[test]
fn editing_tries_the_profile_and_saving_leaves_it_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    assert_eq!(
        n.open_game(NEW).unwrap().on_controller,
        OnController::NoProfile
    );
    // The first edit tries it: the controller runs what is shown.
    let v = n
        .assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(v.on_controller, OnController::Trying);
    let left = row_number(&v, "mp_left_puff");
    assert_eq!(
        n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
            .unwrap()
            .on_controller,
        OnController::Trying
    );
    assert_eq!(
        n.remove_row(n.revision(), 1, left, "mp_left_puff")
            .unwrap()
            .on_controller,
        OnController::Trying
    );
    assert_eq!(location(&n), OnController::Trying);
    // Save: what was tried moves to the flash.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(location(&n), OnController::Saved);
    // Edit again: it is tried again; discarding goes back to what was saved.
    assert_eq!(
        n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
            .unwrap()
            .on_controller,
        OnController::Trying
    );
    assert_eq!(
        n.discard().unwrap().unwrap().on_controller,
        OnController::Saved
    );
}

#[test]
fn importing_with_a_controller_leaves_the_profile_being_tried() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let path = b.tmp.path().join("outside.csv");
    fs::write(&path, OLD).unwrap();
    n.import_profile(&path, None).unwrap();
    assert_eq!(location(&n), OnController::Trying);
}

#[test]
fn opening_another_profile_compares_it_with_what_the_controller_holds() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.save(false).unwrap();
    // The controller stores `new.csv`: for the other game it is "another profile".
    let v = n.open_game(OTHER).unwrap();
    assert_eq!(v.on_controller, other("new.csv", "new"));
    // And on going back to `new.csv`, it is what was saved.
    assert_eq!(n.open_game(NEW).unwrap().on_controller, OnController::Saved);
    // An open profile that does not change file does not drag along what was tried for the previous one either.
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    assert_eq!(location(&n), OnController::Trying);
    n.discard().unwrap();
    assert_eq!(
        n.open_game(OTHER).unwrap().on_controller,
        other("new.csv", "new")
    );
}

#[test]
fn on_unplugging_there_is_no_controller_and_on_return_it_is_recomputed_from_its_flash() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(location(&n), OnController::NoProfile);

    b.sim().unplug();
    wait_until_gone(&mut n);
    assert_eq!(location(&n), OnController::NoController);

    // While it was away someone changed what the controller stores: it is compared with what is there now.
    b.sim().plug_in();
    b.in_flash(&[("new.csv", OLD)]);
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert_eq!(location(&n), another_version("new.csv", "new"));
}

#[test]
fn when_the_controller_returns_an_unsaved_change_is_tried_again() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(location(&n), OnController::Trying);

    b.sim().unplug();
    wait_until_gone(&mut n);
    assert_eq!(location(&n), OnController::NoController);
    assert!(n.has_changes(), "what was edited is still in the app");

    b.sim().plug_in();
    n.poll();
    assert_eq!(location(&n), OnController::Trying);
    assert!(n.has_changes());
}

#[test]
fn try_on_controller_without_changes_is_not_remembered_on_reconnecting() {
    // Without edits, what was tried only lives for the length of the connection: the controller goes back to what was saved.
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.try_on_controller().unwrap();
    assert_eq!(location(&n), OnController::Trying);

    b.sim().unplug();
    wait_until_gone(&mut n);
    assert!(
        !n.has_changes(),
        "the controller dropped it and there are no real changes"
    );
    b.sim().plug_in();
    n.poll();
    assert_eq!(location(&n), other("old.csv", "old"));
}

#[test]
fn a_cut_off_save_shows_in_the_state_on_reconnecting() {
    // It did get saved: the profile is saved.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    assert_eq!(location(&n), OnController::NoController);
    b.sim().plug_in();
    let notices = n.poll();
    assert!(notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)));
    assert_eq!(location(&n), OnController::Saved);

    // It did not: the controller keeps what it had and the change is tried again.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    {
        let mut s = b.sim();
        s.fail_next_commit();
        s.unplug();
    }
    assert!(n.save(true).is_err());
    b.sim().plug_in();
    let notices = n.poll();
    assert!(notices.contains(&Notification::AfterReconnect(AfterReconnect::DidNotSave)));
    assert_eq!(location(&n), OnController::Trying);
}

#[test]
fn reloading_from_disk_leaves_the_view_with_its_state() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // Excel changes the CSV from outside: it is read again, and the controller keeps running the old one.
    let path = b.paths.profiles.join("new.csv");
    let mut text = fs::read_to_string(&path).unwrap();
    text.push_str(",,,,,,,,,,\n");
    thread::sleep(Duration::from_millis(20));
    fs::write(&path, text).unwrap();
    let reloaded = n.reload_if_changed().expect("it reloads it");
    assert_eq!(reloaded.on_controller, other("old.csv", "old"));
}

// ------------------------------------ advanced settings: rows of the profile's Preferences sheet
//
// They belong TO THE PROFILE (design change of 2026-10-26): `name,value` rows of the `Preferences` sheet of its CSV.
// They are edited, tried live, discarded and saved with the profile, in a single file and a single
// `commit`, and an open profile is needed. The protocol knows nothing about them.

/// A QuadStick profile (the text of `base`) with these rows in a `Preferences` sheet at the end.
fn with_advanced_rows(base: &str, rows: &[&str]) -> String {
    let mut t = base.to_owned();
    if !t.ends_with('\n') {
        t.push('\n');
    }
    t.push_str("\nPreferences\n\nPreference,Value,Units,Description\n");
    for f in rows {
        t.push_str(f);
        t.push('\n');
    }
    t
}

/// Leaves `standalone.csv` in the profiles folder (the `OLD` profile with these advanced rows).
fn loose_profile_with(b: &Bench, rows: &[&str]) -> String {
    let text = with_advanced_rows(OLD, rows);
    fs::create_dir_all(&b.paths.profiles).unwrap();
    fs::write(b.paths.profiles.join("standalone.csv"), &text).unwrap();
    text
}

/// The `key` parameter of the advanced settings view.
fn param(v: &AdvancedView, key: &str) -> ParamView {
    v.groups
        .iter()
        .flat_map(|g| &g.params)
        .find(|p| p.key == key)
        .unwrap_or_else(|| panic!("there is no {key}"))
        .clone()
}

fn own_of(n: &Core, key: &str) -> Option<f64> {
    param(&n.advanced(), key).own
}

fn commits(b: &Bench) -> usize {
    b.sent_from(0)
        .iter()
        .filter(|l| l.contains("\"cmd\":\"commit\""))
        .count()
}

fn backups_of(b: &Bench, prefix: &str) -> Vec<String> {
    fs::read_dir(&b.paths.backups)
        .map(|d| {
            d.filter_map(Result::ok)
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.starts_with(prefix))
                .collect()
        })
        .unwrap_or_default()
}

fn text_on_disk(b: &Bench, file: &str) -> String {
    String::from_utf8(b.on_disk(file)).unwrap()
}

#[test]
fn a_legacy_advanced_profile_csv_left_by_an_earlier_version_is_just_another_file() {
    // Earlier versions stored the advanced settings in a separate file. It is nothing special now:
    // the protocol only reserves `prefs.csv`, so that name is that of a profile like any other. It counts
    // as the profile the controller stores, and saving another profile replaces it (with confirmation).
    let legacy = "Configurador,Version 1\nAdvanced,,,,\nperfil_avanzado.csv,,,,\nParameter,Value,Units,Description,\nps2.puff.soft,20,%,x\n";
    let b = Bench::new();
    b.in_flash(&[("perfil_avanzado.csv", legacy)]);
    let mut n = b.connected();
    match n.controller_state() {
        ControllerState::Connected { profile, .. } => {
            assert_eq!(profile.as_deref(), Some("perfil_avanzado.csv"));
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(
        n.open_game(NEW).unwrap().on_controller,
        other("perfil_avanzado.csv", "perfil avanzado")
    );
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(b.staged().deleted, ["perfil_avanzado.csv"]);
    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "perfil_avanzado.csv".into(),
            reason: ConfirmReason::OtherProfile {
                name: "perfil avanzado".into(),
            },
        }
    );
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
}

#[test]
fn a_legacy_advanced_profile_csv_on_the_pc_is_offered_and_opened_like_any_other_profile() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    fs::write(b.paths.profiles.join("perfil_avanzado.csv"), OLD).unwrap();
    fs::write(b.paths.profiles.join("standalone.csv"), OLD).unwrap();
    let names: Vec<String> = n
        .standalone_profiles()
        .into_iter()
        .map(|p| p.file)
        .collect();
    assert_eq!(names, ["perfil_avanzado.csv", "standalone.csv"]);
    n.open_standalone_profile("perfil_avanzado.csv").unwrap();
    assert_eq!(n.open_profile().as_deref(), Some("perfil_avanzado.csv"));
}

#[test]
fn without_an_open_profile_there_are_no_advanced_settings_to_see_or_change() {
    let b = Bench::new();
    let mut n = b.connected();
    let v = n.advanced();
    assert!(!v.open_profile && v.groups.is_empty());
    assert!(!v.has_own_values && v.saved && v.warnings.is_empty());
    let before = b.sent_count();
    let all = AdvancedThresholds {
        soft: Some(10.0),
        ..AdvancedThresholds::default()
    };
    let errors = [
        n.set_advanced("joy.dz", 0.3).unwrap_err(),
        n.set_advanced_thresholds(1, Direction::Puff, all)
            .unwrap_err(),
        n.reset_advanced(ResetScope::All(true)).unwrap_err(),
        n.ps1_trigger_preset().unwrap_err(),
    ];
    for e in errors {
        assert!(matches!(e, CoreError::NoOpenProfile), "{e:?}");
    }
    assert!(!n.has_changes());
    assert_eq!(b.sent_count(), before, "nothing is sent");
    // There is no advanced settings file anywhere.
    assert!(!b.paths.profiles.join("perfil_avanzado.csv").exists());
}

#[test]
fn a_freshly_opened_profile_has_everything_at_factory() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.poll();
    n.open_game(NEW).unwrap();
    let v = n.advanced();
    assert!(v.open_profile);
    assert_eq!(v.groups.len(), 6);
    assert!(!v.has_own_values && v.saved && v.warnings.is_empty());
    for p in v.groups.iter().flat_map(|g| &g.params) {
        assert_eq!((p.own, p.origin), (None, Origin::Factory), "{}", p.key);
        assert_eq!(p.effective, p.default_value, "{}", p.key);
    }
    assert!(!n.has_changes());
    assert!(!b.paths.profiles.join("perfil_avanzado.csv").exists());
}

#[test]
fn editing_an_advanced_setting_tries_the_profile_live_and_saving_leaves_it_on_the_controller_and_the_pc()
 {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    let v = n.set_advanced("ps2.puff.soft", 20.0).unwrap();
    let p = param(&v, "ps2.puff.soft");
    assert_eq!(
        (p.own, p.effective, p.origin),
        (Some(20.0), 20.0, Origin::Own)
    );
    assert!(v.has_own_values && !v.saved);
    // Live and unsaved: the profile (with its row) and the preferences, like any other edit.
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv", "new.csv"]);
    assert!(n.has_changes());
    assert!(b.flash().is_empty());
    assert!(
        !text_on_disk(&b, "new.csv").contains("ps2.puff.soft"),
        "the PC, until saving, does not"
    );

    // What follows sends only the profile; what changes nothing, nothing.
    let before = b.sent_count();
    n.set_advanced("ps2.puff.soft", 20.0).unwrap();
    assert!(written(&b.sent_from(before)).is_empty());
    n.set_advanced("joy.dz", 0.1).unwrap();
    assert_eq!(written(&b.sent_from(before)), ["new.csv"]);
    assert!(!has_command(&b.sent_from(before), "revert"));
    assert!(
        !has_command(&b.sent_from(before), "commit"),
        "trying does not save"
    );

    // Save: the controller and the PC, with the same thing, in a single file.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    let on_controller = String::from_utf8(b.sim().flash()["new.csv"].clone()).unwrap();
    assert_eq!(text_on_disk(&b, "new.csv"), on_controller);
    assert!(
        on_controller.contains("ps2.puff.soft,20"),
        "{on_controller}"
    );
    assert!(on_controller.contains("joy.dz,0.1"), "{on_controller}");
    assert!(!b.flash().iter().any(|f| f == "perfil_avanzado.csv"));
    assert_eq!(b.staged(), Staged::default());
    assert!(!n.has_changes());
    assert!(n.advanced().saved);
    assert_eq!(own_of(&n, "joy.dz"), Some(0.1));
    // Without changes, saving does not write the flash again.
    let before = b.sent_count();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.sent_count(), before);
}

#[test]
fn a_single_commit_saves_the_profile_and_the_advanced_settings() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_advanced("ps1.fs", 1.0).unwrap();
    n.set_advanced("az.n", 300.0).unwrap();
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(commits(&b), 1);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    let text = text_on_disk(&b, "new.csv");
    assert!(
        text.contains("ps1.fs,1") && text.contains("az.n,300"),
        "{text}"
    );
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    assert!(!n.has_changes());
    assert_eq!(location(&n), OnController::Saved);
}

#[test]
fn resetting_everything_leaves_the_profile_without_the_rows_or_the_sheet_on_the_controller_and_the_pc()
 {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let original = text_on_disk(&b, "new.csv");
    n.set_advanced("ps2.puff.soft", 20.0).unwrap();
    n.set_advanced("joy.dz", 0.1).unwrap();
    n.save(false).unwrap();
    assert!(text_on_disk(&b, "new.csv").contains("Preferences"));
    assert!(backups_of(&b, "new.").len() <= 1);

    // Resetting each group: the profile is left with no advanced row, and the sheet that was created goes away.
    n.reset_advanced(ResetScope::Group(Group::Sensor { n: 2 }))
        .unwrap();
    assert!(n.advanced().has_own_values);
    let v = n
        .reset_advanced(ResetScope::Group(Group::Joystick))
        .unwrap();
    assert!(!v.has_own_values && !v.saved);
    // The preferences were already saved: only the profile changes.
    assert_eq!(b.staged().written, ["new.csv"]);
    assert!(n.has_changes());
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    let text = text_on_disk(&b, "new.csv");
    assert!(
        !text.contains("Preferences") && !text.contains("ps2.puff.soft"),
        "{text}"
    );
    assert_eq!(text.lines().count(), original.lines().count(), "{text}");
    assert!(
        !backups_of(&b, "new.").is_empty(),
        "a backup of what was there remains"
    );
    assert!(!n.has_changes());
    assert!(n.advanced().saved);
}

#[test]
fn resetting_a_single_value_returns_to_the_general_one_or_to_factory() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("ps2.puff.hard", 60.0).unwrap();
    assert_eq!(param(&n.advanced(), "ps2.puff.hard").origin, Origin::Own);
    let v = n
        .reset_advanced(ResetScope::Key("ps2.puff.hard".into()))
        .unwrap();
    let p = param(&v, "ps2.puff.hard");
    assert_eq!(
        (p.own, p.effective, p.origin),
        (None, 50.0, Origin::General)
    );
    assert!(!v.has_own_values);
}

#[test]
fn discard_returns_the_profile_and_its_advanced_settings_to_what_is_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.1).unwrap();
    n.save(false).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_advanced("joy.dz", 0.3).unwrap();
    n.set_advanced("az.n", 100.0).unwrap();
    assert!(n.has_changes());
    let before = b.sent_count();
    let v = n.discard().unwrap().expect("there is an open profile");
    let row = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_puff"])
        .unwrap();
    assert_ne!(
        row.output.as_deref(),
        Some("dpad_N"),
        "the profile change is dropped"
    );
    assert!(has_command(&b.sent_from(before), "revert"));
    assert_eq!(b.staged(), Staged::default());
    assert!(!n.has_changes());
    let v = n.advanced();
    assert!(v.saved);
    assert_eq!(param(&v, "joy.dz").own, Some(0.1));
    assert_eq!(param(&v, "az.n").own, None);
}

#[test]
fn discard_without_an_open_profile_or_anything_tried_sends_nothing() {
    let b = Bench::new();
    let mut n = b.connected();
    let before = b.sent_count();
    assert!(n.discard().unwrap().is_none());
    assert_eq!(b.sent_count(), before);
    assert!(!n.has_changes());
}

#[test]
fn editing_a_setting_and_then_the_profile_sends_only_what_changes() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("ps3.sip.soft", 15.0).unwrap();
    assert_eq!(location(&n), OnController::Trying);
    let before = b.sent_count();
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    let sent = b.sent_from(before);
    assert_eq!(written(&sent), ["new.csv"]);
    assert!(!has_command(&sent, "revert"), "{sent:?}");
    assert_eq!(location(&n), OnController::Trying);
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
}

#[test]
fn an_advanced_value_that_is_not_valid_fails_and_changes_nothing() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    let e = n.set_advanced("ps1.puff.soft", 120.0).unwrap_err();
    assert!(
        matches!(
            e,
            CoreError::Profile(ProfileError::SettingOutOfRange { .. })
        ),
        "{e:?}"
    );
    let e = n.set_advanced("led0.on", 1.0).unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::UnknownPreference(_))),
        "{e:?}"
    );
    // The factory hard threshold is 40: the soft one cannot reach it.
    let e = n.set_advanced("ps2.puff.soft", 40.0).unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    assert!(e.to_string().contains("soft threshold") && e.to_string().contains("hard threshold"));
    let e = n.set_advanced("az.n", 1.5).unwrap_err();
    assert!(e.to_string().contains("whole number"), "{e}");
    assert!(!n.has_changes());
    assert_eq!(b.sent_count(), before, "nothing is sent");
    assert!(!n.advanced().has_own_values);
}

#[test]
fn without_a_controller_advanced_settings_are_edited_the_same_and_tried_on_connecting() {
    let b = Bench::new();
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    assert_eq!(n.controller_state(), ControllerState::Searching);
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.2).unwrap();
    assert!(n.has_changes());
    assert_eq!(n.save(false).unwrap(), SaveOutcome::NoController);
    assert!(
        !text_on_disk(&b, "new.csv").contains("joy.dz"),
        "without a controller nothing is saved to the PC"
    );
    assert!(n.has_changes());

    b.sim().plug_in();
    let notices = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    assert!(
        has_log(&notices, "unsaved changes tested on the controller again"),
        "{notices:?}"
    );
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
}

/// A core with no controller (unplugged and looked for once) and the game's profile open.
fn without_controller(b: &Bench) -> Core {
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    assert_eq!(n.controller_state(), ControllerState::Searching);
    n.open_game(NEW).unwrap();
    n
}

#[test]
fn save_on_pc_without_a_controller_writes_the_profile_and_the_game_has_it() {
    let b = Bench::new();
    let mut n = without_controller(&b);
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_advanced("joy.dz", 0.2).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::NoController);
    let sent = b.sent_count();

    assert_eq!(n.save_on_pc(false).unwrap(), SaveOutcome::SavedOnPc);
    let text = text_on_disk(&b, "new.csv");
    assert!(text.contains("dpad_N"), "{text}");
    assert!(
        text.contains("joy.dz"),
        "the advanced settings are rows of the profile: {text}"
    );
    assert!(
        !n.has_changes(),
        "nothing of the controller was changed: nothing is left unsaved"
    );
    let v = n.view().unwrap();
    assert!(!v.profile_dirty && !v.controller_dirty, "{v:?}");
    assert!(n.advanced().saved);
    assert_eq!(b.sent_count(), sent, "nothing is sent");
    assert!(
        n.recent_log(5)
            .iter()
            .any(|e| e.text.contains("saved new.csv on the PC only")),
        "{:?}",
        n.recent_log(5)
    );

    // Opened again, the game shows what was saved.
    n.open_game(OTHER).unwrap();
    let v = n.open_game(NEW).unwrap();
    let f = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_puff"])
        .unwrap();
    assert_eq!(f.output.as_deref(), Some("dpad_N"));
}

#[test]
fn save_on_pc_leaves_the_controller_values_unsaved() {
    let b = Bench::new();
    let mut n = without_controller(&b);
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();

    assert_eq!(n.save_on_pc(false).unwrap(), SaveOutcome::SavedOnPc);
    assert!(text_on_disk(&b, "new.csv").contains("dpad_N"));
    assert!(
        n.has_changes(),
        "the controller's default value only lives on the controller"
    );
    let v = n.view().unwrap();
    assert!(!v.profile_dirty, "{v:?}");
    assert!(v.controller_dirty, "{v:?}");
    assert!(
        n.recent_log(5)
            .iter()
            .any(|e| e.text.contains("default values changed here stay unsaved")),
        "{:?}",
        n.recent_log(5)
    );
    // "Save" still needs the controller for them.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::NoController);

    // With the controller, "Save" saves them: the profile on the PC was already this one.
    b.sim().plug_in();
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(!n.has_changes());
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
}

#[test]
fn save_on_pc_with_nothing_of_the_profile_unsaved_writes_nothing() {
    let b = Bench::new();
    let mut n = without_controller(&b);
    let disk_before = b.on_disk("new.csv");
    assert_eq!(n.save_on_pc(false).unwrap(), SaveOutcome::SavedOnPc);
    assert_eq!(b.on_disk("new.csv"), disk_before);
    assert!(
        fs::read_dir(&b.paths.backups).map_or(true, |d| d.count() == 0),
        "no backup for a file that was not written"
    );
}

#[test]
fn save_on_pc_asks_before_overwriting_a_file_changed_outside_the_app() {
    let b = Bench::new();
    let mut n = without_controller(&b);
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    fs::write(b.paths.profiles.join("new.csv"), OLD).unwrap();

    assert_eq!(
        n.save_on_pc(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "new.csv".to_owned(),
            reason: ConfirmReason::ChangedOnPc,
        }
    );
    assert_eq!(
        text_on_disk(&b, "new.csv"),
        OLD,
        "nothing is written before answering"
    );
    assert!(n.has_changes());

    assert_eq!(n.save_on_pc(true).unwrap(), SaveOutcome::SavedOnPc);
    assert!(text_on_disk(&b, "new.csv").contains("dpad_N"));
    assert!(!n.has_changes());
    let kept = fs::read_dir(&b.paths.backups)
        .unwrap()
        .map(|e| fs::read_to_string(e.unwrap().path()).unwrap())
        .any(|t| t == OLD);
    assert!(kept, "what was there stays in the backups folder");
}

#[test]
fn save_on_pc_of_an_imported_profile_keeps_what_was_imported() {
    let b = Bench::new();
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    let path = b.tmp.path().join("outside.csv");
    fs::write(&path, OLD).unwrap();
    n.import_profile(&path, Some(pc("Imported"))).unwrap();
    assert!(n.has_changes(), "what was imported is unsaved");
    let file = n.open_profile().unwrap();
    assert!(
        n.standalone_profiles().iter().any(|p| p.file == file),
        "the profile is already in the list"
    );

    assert_eq!(n.save_on_pc(false).unwrap(), SaveOutcome::SavedOnPc);
    assert!(!n.has_changes());
    let text = text_on_disk(&b, &file);
    assert!(text.contains("mp_center_puff"), "{text}");
}

#[test]
fn save_on_pc_with_a_controller_is_the_usual_save() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save_on_pc(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert!(text_on_disk(&b, "new.csv").contains("dpad_N"));
    assert!(!n.has_changes());
}

#[test]
fn opening_or_importing_with_unsaved_advanced_changes_is_rejected() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    assert!(matches!(n.open_game(OTHER), Err(CoreError::PendingChanges)));
    assert!(matches!(
        n.new_standalone_profile(pc("Standalone")),
        Err(CoreError::PendingChanges)
    ));
    n.save(false).unwrap();
    n.open_game(OTHER).unwrap();
}

#[test]
fn closing_with_advanced_changes_returns_the_controller_to_what_is_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    let before = b.sent_count();
    n.close().unwrap();
    assert!(has_command(&b.sent_from(before), "revert"));
    assert_eq!(b.staged(), Staged::default());
    assert!(!n.has_changes());
    assert!(!n.advanced().open_profile);
}

#[test]
fn opening_another_profile_changes_the_advanced_settings_shown() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.1).unwrap();
    n.save(false).unwrap();
    assert_eq!(own_of(&n, "joy.dz"), Some(0.1));
    n.open_game(OTHER).unwrap();
    assert_eq!(own_of(&n, "joy.dz"), None, "each profile, its own");
    assert!(!n.advanced().has_own_values);
    n.open_game(NEW).unwrap();
    assert_eq!(own_of(&n, "joy.dz"), Some(0.1));
    assert!(n.advanced().saved);
}

#[test]
fn a_profile_with_advanced_rows_on_the_pc_shows_them_as_its_own_and_warns_of_the_invalid_ones() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    loose_profile_with(
        &b,
        &["ps2.puff.soft,20", "ps1.puff.hard,abc", "anti_dead_zone,30"],
    );
    n.open_standalone_profile("standalone.csv").unwrap();
    let v = n.advanced();
    assert!(v.open_profile && v.has_own_values && v.saved);
    assert_eq!(own_of(&n, "ps2.puff.soft"), Some(20.0));
    // The bad one is not an own value (the controller ignores it and the factory one applies), and the log says so.
    let p = param(&v, "ps1.puff.hard");
    assert_eq!((p.own, p.origin), (None, Origin::Factory));
    let log = n.recent_log(50);
    assert!(
        log.iter().any(|e| e.level == "warn"
            && e.text.contains("standalone.csv")
            && e.text.contains("1 advanced-settings row")
            && e.text.contains("ps1.puff.hard")),
        "{log:?}"
    );
    assert!(!n.has_changes(), "opening changes nothing");
}

#[test]
fn saving_keeps_the_quadstick_rows_and_the_invalid_ones_of_the_sheet() {
    let b = Bench::new();
    let mut n = b.connected();
    loose_profile_with(
        &b,
        &["anti_dead_zone,30", "ps1.puff.hard,abc", "ps2.puff.soft,20"],
    );
    n.open_standalone_profile("standalone.csv").unwrap();
    n.set_advanced("joy.dz", 0.1).unwrap();
    n.save(true).unwrap();
    let text = text_on_disk(&b, "standalone.csv");
    for row in [
        "anti_dead_zone,30",
        "ps1.puff.hard,abc",
        "ps2.puff.soft,20",
        "joy.dz,0.1",
    ] {
        assert!(text.lines().any(|l| l == row), "{row} in\n{text}");
    }
    assert_eq!(
        b.on_disk("standalone.csv"),
        b.sim().flash()["standalone.csv"]
    );
}

// -------------------------------------------------- export and import: they go with the profile

#[test]
fn exporting_the_profile_includes_the_advanced_settings_in_csv_and_in_excel() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    n.open_game(NEW).unwrap();
    n.set_advanced("ps2.puff.soft", 20.0).unwrap();
    let csv = b.tmp.path().join("out.csv");
    n.export_profile(&csv, Format::Csv).unwrap();
    let text = fs::read_to_string(&csv).unwrap();
    assert!(text.contains("ps2.puff.soft,20"), "{text}");
    let xlsx = b.tmp.path().join("out.xlsx");
    n.export_profile(&xlsx, Format::Xlsx).unwrap();
    // And back, into another profile: the same rows as own values.
    n.discard().unwrap();
    n.open_game(OTHER).unwrap();
    for path in [&csv, &xlsx] {
        let report = n.import_profile(path, None).unwrap();
        assert!(report.problems.is_empty(), "{:?}", report.problems);
        assert_eq!(own_of(&n, "ps2.puff.soft"), Some(20.0));
        n.discard().unwrap();
        assert_eq!(own_of(&n, "ps2.puff.soft"), None);
    }
}

#[test]
fn importing_a_profile_with_bad_advanced_rows_counts_them_row_by_row() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let path = b.tmp.path().join("odd.csv");
    fs::write(
        &path,
        with_advanced_rows(
            OLD,
            &[
                "ps2.puff.release,0.12",
                "ps2.puff.delay,\"1,000\"",
                "joy.dz,0.1",
                "ps1.puff.hard,abc",
                "anti_dead_zone,30",
            ],
        ),
    )
    .unwrap();
    let report = n.import_profile(&path, None).unwrap();
    let problems: Vec<(String, bool)> = report
        .problems
        .iter()
        .map(|p| (p.text(), p.is_error))
        .collect();
    // A fraction (notice), an ambiguous integer and a value that is not a number (errors of its row).
    assert!(
        problems
            .iter()
            .any(|(t, g)| !g && t.contains("ps2.puff.release") && t.contains("fraction")),
        "{problems:?}"
    );
    assert!(
        problems
            .iter()
            .any(|(t, g)| *g && t.contains("ps2.puff.delay") && t.contains("ambiguous")),
        "{problems:?}"
    );
    assert!(
        problems
            .iter()
            .any(|(t, g)| *g && t.contains("ps1.puff.hard")),
        "{problems:?}"
    );
    // None of our rows comes out as a problem of the QuadStick validator.
    assert!(
        report
            .problems
            .iter()
            .all(|p| matches!(p.code, profiles::ProblemCode::AdvancedRow { .. })),
        "{problems:?}"
    );
    assert_eq!(report.problems.len(), 3, "{problems:?}");
    assert_eq!(own_of(&n, "ps2.puff.release"), Some(0.12));
    assert_eq!(own_of(&n, "joy.dz"), Some(0.1));
    assert_eq!(own_of(&n, "ps2.puff.delay"), None);
    assert_eq!(own_of(&n, "ps1.puff.hard"), None);
    // Unsaved and being tried on the controller.
    assert!(n.has_changes() && !n.advanced().saved);
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
}

// --------------------------------------------- general preferences and advanced settings

#[test]
fn the_general_prefs_values_show_in_the_advanced_settings() {
    // With a profile open, those of the controller's prefs.csv (PREFS_50 only brings the hard one, 50).
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let p = param(&n.advanced(), "ps2.puff.hard");
    assert_eq!((p.effective, p.origin), (50.0, Origin::General));
    assert_eq!(p.kpa, Some(1.0));
    // What prefs.csv does not say is factory (with the firmware's default values, 8 and 4).
    let p = param(&n.advanced(), "ps2.puff.soft");
    assert_eq!((p.effective, p.origin), (8.0, Origin::Factory));
    // Those edited in the sensitivity, even if unsaved; and the release, which the firmware
    // derives as half the soft one, follows them.
    n.set_pref("sip_puff_threshold_soft", 12, PrefScope::Controller)
        .unwrap();
    let v = n.advanced();
    assert_eq!(param(&v, "ps3.sip.soft").effective, 12.0);
    assert_eq!(param(&v, "ps3.sip.soft").origin, Origin::General);
    assert_eq!(param(&v, "ps3.sip.release").effective, 6.0);
    assert_eq!(param(&v, "ps3.sip.release").origin, Origin::General);

    // Without prefs.csv on the controller, the factory values are what the firmware applies: 8/40/70 on ALL FOUR sensors.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    for sensor in 1..=4 {
        let p = param(&n.advanced(), &format!("ps{sensor}.puff.hard"));
        assert_eq!((p.effective, p.origin), (40.0, Origin::Factory), "{sensor}");
    }
    // The joystick too: 0.25 and 0.32 (deflection 25 and 8).
    let v = n.advanced();
    assert_eq!(param(&v, "joy.half").effective, 0.25);
    assert_eq!(param(&v, "joy.dz").effective, 0.32);
    // Editing the profile does not turn the factory values into "general" ones: the controller still has no prefs.csv...
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let p = param(&n.advanced(), "ps1.puff.hard");
    assert_eq!((p.effective, p.origin), (40.0, Origin::Factory));
    // ...until it is saved: then it does, with the SAME values.
    n.save(false).unwrap();
    let p = param(&n.advanced(), "ps1.puff.hard");
    assert_eq!((p.effective, p.origin), (40.0, Origin::General));
}

#[test]
fn a_sensitivity_change_that_breaks_the_order_of_the_advanced_settings_is_rejected() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("ps2.puff.hard", 30.0).unwrap();
    // Raising the general soft above the profile's own hard (30) leaves sensor 2 wrong.
    let e = n
        .set_pref("sip_puff_threshold_soft", 31, PrefScope::Controller)
        .unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    assert!(e.to_string().contains("center tube"), "{e}");
    let value = |n: &Core| {
        n.view()
            .unwrap()
            .prefs
            .into_iter()
            .find(|p| p.name == "sip_puff_threshold_soft")
            .unwrap()
            .value
    };
    assert_eq!(value(&n), 8, "the preference does not change");
    n.set_pref("sip_puff_threshold_soft", 20, PrefScope::Controller)
        .unwrap();
    assert_eq!(value(&n), 20);
}

#[test]
fn preferences_the_firmware_cannot_honour_show_as_factory() {
    // Soft 60 above the factory hard (40): `qs_load` goes back to the factory thresholds, and the
    // view shows it that way (it does not invent values the firmware does not apply) and
    // explains it in the notices instead of leaving the 8 as plain "Factory".
    let b = Bench::new();
    b.in_flash(&[(
        "prefs.csv",
        "QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\nPreference,Value,Units,Description,\nsip_puff_threshold_soft,60,percent,\n",
    )]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let v = n.advanced();
    assert_eq!(v.warnings.len(), 1, "{:?}", v.warnings);
    // Data for the screen; its sentence (the log's, in English) says the same as before.
    assert!(
        matches!(v.warnings[0], profiles::OrderReason::Chain { .. }),
        "{:?}",
        v.warnings
    );
    let notice = v.warnings[0].to_string();
    assert!(
        notice.contains("60 %, from the controller") && notice.contains("40 %, factory"),
        "{:?}",
        v.warnings
    );
    let p = param(&v, "ps1.puff.soft");
    assert_eq!((p.effective, p.origin), (8.0, Origin::Factory));
}

// ------------------------------------------ what the review of the earlier task left over

#[test]
fn it_does_not_say_saved_with_local_changes_that_did_not_reach_the_controller() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.save(false).unwrap();
    assert_eq!(location(&n), OnController::Saved);

    // A sensitivity-only change (the profile stays the same as the flash's) whose live test
    // fails: the controller does not have it, and it is not "saved".
    b.faults.reject_stage_begin.store(true, Ordering::SeqCst);
    let v = n
        .set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert_eq!(v.on_controller, another_version("new.csv", "new"));
    assert!(n.has_changes(), "the change is still in the app");
    assert_eq!(
        b.staged(),
        Staged::default(),
        "the controller did not receive it"
    );
    // "Try on the controller" sends it again and then it is tried.
    assert_eq!(
        n.try_on_controller().unwrap().on_controller,
        OnController::Trying
    );
    n.save(false).unwrap();
    assert_eq!(location(&n), OnController::Saved);
}

#[test]
fn an_advanced_change_that_did_not_reach_the_controller_is_not_saved_either() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.save(false).unwrap();
    assert_eq!(location(&n), OnController::Saved);

    // The advanced settings are profile rows: a change to them that did not reach the controller is a version of the
    // profile that the controller does not have, just like a sensitivity change.
    b.faults.reject_stage_begin.store(true, Ordering::SeqCst);
    let v = n.set_advanced("joy.dz", 0.4).unwrap();
    assert!(
        !v.saved,
        "the advanced change has not reached the controller"
    );
    assert!(n.has_changes());
    assert_eq!(location(&n), another_version("new.csv", "new"));
    assert_eq!(b.staged(), Staged::default());
    // Sending it fixes it: it is tried, with the profile (which carries the row) and the preferences.
    assert_eq!(
        n.try_on_controller().unwrap().on_controller,
        OnController::Trying
    );
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    // And if it is saved, it becomes what was saved.
    n.save(false).unwrap();
    assert_eq!(location(&n), OnController::Saved);
    assert!(text_on_disk(&b, "new.csv").contains("joy.dz,0.4"));
}

#[test]
fn an_advanced_change_is_a_profile_change_and_discard_leaves_it_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.save(false).unwrap();
    assert_eq!(location(&n), OnController::Saved);
    n.set_advanced("joy.dz", 0.5).unwrap();
    assert_eq!(location(&n), OnController::Trying);
    n.discard().unwrap();
    assert_eq!(location(&n), OnController::Saved);
    assert_eq!(own_of(&n, "joy.dz"), None);
}

#[test]
fn a_busy_commit_does_not_lose_what_is_being_tried() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    assert_eq!(location(&n), OnController::Trying);
    let staged = b.staged();

    b.sim().fail_next_commit();
    assert!(matches!(n.save(true), Err(CoreError::Link(_))));
    // The controller is still on the staged files and the app knows it: it does not become "other".
    assert_eq!(b.staged(), staged);
    assert_eq!(location(&n), OnController::Trying);
    assert!(n.has_changes());
    // What follows is sent as differences (it does not start over), and it can be retried.
    let before = b.sent_count();
    n.set_advanced("joy.dz", 0.5).unwrap();
    let sent = b.sent_from(before);
    assert_eq!(written(&sent), ["new.csv"]);
    assert!(!has_command(&sent, "revert"), "{sent:?}");
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(location(&n), OnController::Saved);
}

#[test]
fn try_on_controller_with_the_profile_already_saved_sends_it_again() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.save(false).unwrap();
    assert_eq!(location(&n), OnController::Saved);

    // Even if the view says "saved" (the interface does not offer the button), the command really sends.
    let before = b.sent_count();
    let v = n.try_on_controller().unwrap();
    assert_eq!(v.on_controller, OnController::Trying);
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv", "new.csv"]);
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    assert!(n.has_changes(), "what was tried stays unsaved");
    // If it is already being tried, it does nothing.
    let before = b.sent_count();
    assert_eq!(
        n.try_on_controller().unwrap().on_controller,
        OnController::Trying
    );
    assert_eq!(b.sent_count(), before);
    // Discarding returns it to what was saved.
    assert_eq!(
        n.discard().unwrap().unwrap().on_controller,
        OnController::Saved
    );
    assert!(!n.has_changes());
}

#[test]
fn try_on_controller_sends_the_profile_with_its_advanced_settings_and_removes_another_games() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("az.n", 300.0).unwrap();
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    assert_eq!(b.staged().deleted, ["old.csv"]);
    // With everything already tried, it sends nothing.
    let before = b.sent_count();
    let v = n.try_on_controller().unwrap();
    assert_eq!(v.on_controller, OnController::Trying);
    assert_eq!(b.sent_count(), before);
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert!(
        String::from_utf8(b.sim().flash()["new.csv"].clone())
            .unwrap()
            .contains("az.n,300")
    );
}

// ------------------------------------------------------------ a cut-off save with advanced settings

#[test]
fn a_cut_off_save_with_advanced_settings_is_resolved_on_reconnecting() {
    // It did get saved: it is written on the PC and there are no more changes.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(false).is_err());
    assert!(!text_on_disk(&b, "new.csv").contains("joy.dz"));
    b.sim().plug_in();
    let notices = n.poll();
    assert!(notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)));
    assert!(text_on_disk(&b, "new.csv").contains("joy.dz,0.4"));
    assert!(!n.has_changes());
    assert!(n.advanced().saved);

    // It did not: the controller keeps what it had and the change is tried again.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    {
        let mut s = b.sim();
        s.fail_next_commit();
        s.unplug();
    }
    assert!(n.save(false).is_err());
    b.sim().plug_in();
    let notices = n.poll();
    assert!(notices.contains(&Notification::AfterReconnect(AfterReconnect::DidNotSave)));
    assert!(n.has_changes());
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    assert!(b.flash().is_empty());
}

#[test]
fn the_diagnostics_carry_the_profile_with_its_advanced_settings_and_no_pc_path() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    let path = b.tmp.path().join("diagnostics.txt");
    n.diagnostics(&path).unwrap();
    let text = fs::read_to_string(&path).unwrap();
    // The profile's working copy already carries its row, and there is no separate advanced settings file.
    assert!(text.contains("joy.dz,0.4"), "{text}");
    assert!(!text.contains("perfil_avanzado"), "{text}");

    // With the PC copy broken (a folder in its place), the log tells what happened... without the path.
    let pc_path = b.paths.profiles.join("new.csv");
    fs::remove_file(&pc_path).unwrap();
    fs::create_dir(&pc_path).unwrap();
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    assert!(!matches!(n.retry_pc_copy().unwrap(), SaveOutcome::Done));
    n.diagnostics(&path).unwrap();
    let text = fs::read_to_string(&path).unwrap();
    assert!(
        text.contains("new.csv"),
        "the diagnostics say which file: {text}"
    );
    let tmp = b.tmp.path().to_string_lossy().into_owned();
    assert!(
        !text.contains(&tmp) && !text.replace('\\', "/").contains(&tmp.replace('\\', "/")),
        "the diagnostics carry no PC paths ({tmp}):\n{text}"
    );
    // Nor does what the failure log says, the first entry ("profiles folder: …") included: it says what the
    // folder is called and not where it is.
    for e in n.recent_log(200) {
        assert!(
            !e.text.contains(&tmp) && !e.text.replace('\\', "/").contains(&tmp.replace('\\', "/")),
            "{}",
            e.text
        );
    }
}

// ------------------------------------------------------ round 1 of the next task

#[test]
fn the_first_edit_never_changes_an_effective_advanced_value() {
    fn effective(n: &Core) -> Vec<(String, f64)> {
        n.advanced()
            .groups
            .iter()
            .flat_map(|g| &g.params)
            .map(|p| (p.key.clone(), p.effective))
            .collect()
    }
    // With a blank controller, with a prefs.csv and with a profile that already carries its own advanced settings: the
    // first change to a profile sends prefs.csv with the default values, which are the factory ones: nothing
    // moves.
    for case in 0..3 {
        let b = Bench::new();
        if case == 1 {
            b.in_flash(&[("prefs.csv", PREFS_50)]);
        }
        let mut n = b.connected();
        if case == 2 {
            loose_profile_with(&b, &["ps1.puff.hard,10", "ps2.sip.soft,20", "joy.half,0.3"]);
            n.open_standalone_profile("standalone.csv").unwrap();
        } else {
            n.open_game(NEW).unwrap();
        }
        let before = effective(&n);
        assert_eq!(before.len(), 58);
        let v = n
            .assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
            .unwrap();
        assert_eq!(effective(&n), before, "case {case}");
        n.remove_row(
            n.revision(),
            1,
            row_number(&v, "mp_left_puff"),
            "mp_left_puff",
        )
        .unwrap();
        n.convert_to_xbox().unwrap();
        assert_eq!(effective(&n), before, "case {case}");
    }
    // A preference changes only what depends on it.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = effective(&n);
    n.set_pref("joystick_deflection_minimum", 10, PrefScope::Controller)
        .unwrap();
    let after = effective(&n);
    let change: Vec<&str> = before
        .iter()
        .zip(&after)
        .filter(|(a, d)| a != d)
        .map(|(a, _)| a.0.as_str())
        .collect();
    assert_eq!(change, ["joy.dz"]);
    assert_eq!(param(&n.advanced(), "joy.dz").effective, 0.4);
}

#[test]
fn a_joystick_preference_gives_no_false_positives_with_own_thresholds() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // A valid own chain with the factory values (4/8/40/70): soft 9, hard 10.
    n.set_advanced("ps1.puff.soft", 9.0).unwrap();
    n.set_advanced("ps1.puff.hard", 10.0).unwrap();
    // Changing the joystick moves no threshold: it cannot give an order error, neither the first time
    // (when prefs.csv comes in with its default values) nor afterwards.
    n.set_pref("joystick_deflection_minimum", 5, PrefScope::Controller)
        .unwrap();
    n.set_pref("joystick_deflection_maximum", 30, PrefScope::Controller)
        .unwrap();
    n.set_pref("joystick_deflection_minimum", 6, PrefScope::Controller)
        .unwrap();
    let v = n.advanced();
    assert!(v.warnings.is_empty(), "{:?}", v.warnings);
    assert_eq!(param(&v, "joy.half").effective, 0.3);
    assert_eq!(param(&v, "joy.dz").effective, 0.2);
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
}

#[test]
fn saving_is_refused_if_the_effective_thresholds_are_not_in_order() {
    // A PC profile (hand-written or from another version) whose settings are out of order: soft 30
    // above the hard 20 of sensor 2.
    let b = Bench::new();
    let mut n = b.connected();
    loose_profile_with(&b, &["ps2.puff.soft,30", "ps2.puff.hard,20"]);
    n.open_standalone_profile("standalone.csv").unwrap();
    let v = n.advanced();
    assert_eq!(v.warnings.len(), 1, "{:?}", v.warnings);
    // Any change makes it get tried; saving writes nothing, neither on the controller nor on the PC, and the change
    // stays unsaved.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let before = b.sent_count();
    let e = n.save(true).unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    let text = e.to_string();
    assert!(
        text.contains("center tube")
            && text.contains("soft threshold")
            && text.contains("hard threshold"),
        "{text}"
    );
    assert!(!has_command(&b.sent_from(before), "commit"));
    assert!(b.flash().is_empty());
    assert!(n.has_changes());
    // With the order fixed (a setting that already came wrong is fixed step by step), it can now be saved.
    n.set_advanced("ps2.puff.hard", 40.0).unwrap();
    assert!(n.advanced().warnings.is_empty());
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["prefs.csv", "standalone.csv"]);
}

#[test]
fn the_preferences_of_an_arriving_controller_break_the_advanced_settings_and_it_is_reported() {
    // Without a controller, a PC profile is opened with its own hard (30) that is fine with the factory soft (8)...
    let b = Bench::new();
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    loose_profile_with(&b, &["ps3.sip.hard,30"]);
    n.open_standalone_profile("standalone.csv").unwrap();
    assert!(n.advanced().warnings.is_empty());
    // ...but the controller that arrives has a general soft of 31: the profile, unchanged, is read again with
    // that controller's preferences and the settings are no longer in order.
    b.sim().plug_in();
    b.in_flash(&[(
        "prefs.csv",
        "QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\nPreference,Value,Units,Description,\nsip_puff_threshold_soft,31,percent,\n",
    )]);
    let notices = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert!(
        logs(&notices).iter().any(|(level, t)| level == "warn"
            && t.contains("right tube")
            && t.contains("in order")),
        "{notices:?}"
    );
    assert_eq!(n.advanced().warnings.len(), 1);
    // And it is not saved until fixed.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let e = n.save(false).unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    assert!(e.to_string().contains("right tube"), "{e}");
    n.set_advanced("ps3.sip.hard", 40.0).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
}

#[test]
fn set_advanced_thresholds_is_atomic_and_tries_only_once() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    // A chain that can only be satisfied by changing several at once (value by value, soft 60 would pass the hard 40).
    let v = n
        .set_advanced_thresholds(
            2,
            Direction::Puff,
            AdvancedThresholds {
                release: Some(50.0),
                soft: Some(60.0),
                hard: Some(80.0),
                max: Some(90.0),
            },
        )
        .unwrap();
    for (k, value) in [
        ("release", 50.0),
        ("soft", 60.0),
        ("hard", 80.0),
        ("max", 90.0),
    ] {
        let p = param(&v, &format!("ps2.puff.{k}"));
        assert_eq!((p.own, p.origin), (Some(value), Origin::Own), "{k}");
    }
    assert!(v.has_own_values && !v.saved && v.warnings.is_empty());
    // A single synchronisation with the controller: the profile and the preferences.
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv", "new.csv"]);
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);

    // All or nothing: with a chain that ends up wrong nothing changes and nothing is sent.
    let view = n.advanced();
    let sent = b.sent_count();
    let e = n
        .set_advanced_thresholds(
            2,
            Direction::Puff,
            AdvancedThresholds {
                soft: Some(85.0),
                ..AdvancedThresholds::default()
            },
        )
        .unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    // A sensor that does not exist, no values and out of range: a clear error and nothing changes.
    for (sensor, values) in [
        (
            9,
            AdvancedThresholds {
                soft: Some(10.0),
                ..AdvancedThresholds::default()
            },
        ),
        (
            0,
            AdvancedThresholds {
                soft: Some(10.0),
                ..AdvancedThresholds::default()
            },
        ),
        (1, AdvancedThresholds::default()),
        (
            1,
            AdvancedThresholds {
                max: Some(101.0),
                ..AdvancedThresholds::default()
            },
        ),
        (
            1,
            AdvancedThresholds {
                soft: Some(f64::NAN),
                ..AdvancedThresholds::default()
            },
        ),
    ] {
        let e = n
            .set_advanced_thresholds(sensor, Direction::Sip, values)
            .unwrap_err();
        assert!(matches!(e, CoreError::Profile(_)), "{sensor}: {e:?}");
    }
    assert_eq!(n.advanced(), view);
    assert_eq!(b.sent_count(), sent, "nothing is sent");
    // Saving leaves it on the controller and on the PC.
    n.save(false).unwrap();
    let text = String::from_utf8(b.sim().flash()["new.csv"].clone()).unwrap();
    for row in [
        "ps2.puff.release,50",
        "ps2.puff.soft,60",
        "ps2.puff.hard,80",
        "ps2.puff.max,90",
    ] {
        assert!(text.lines().any(|l| l == row), "{row} in\n{text}");
    }
}

#[test]
fn the_ps1_triggers_preset_sets_the_previously_tuned_values() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    let v = n.ps1_trigger_preset().unwrap();
    // The 3/6/12/60 with which sensor 1's proportional trigger was tuned, on puff and on sip,
    // as own values (they are no longer factory).
    for direction in ["puff", "sip"] {
        for (k, value) in [
            ("release", 3.0),
            ("soft", 6.0),
            ("hard", 12.0),
            ("max", 60.0),
        ] {
            let p = param(&v, &format!("ps1.{direction}.{k}"));
            assert_eq!(
                (p.own, p.origin),
                (Some(value), Origin::Own),
                "{direction} {k}"
            );
        }
    }
    assert_eq!(param(&v, "ps2.puff.hard").own, None);
    assert!(v.warnings.is_empty());
    // A single synchronisation.
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv", "new.csv"]);
    // Asking for it again sends nothing.
    let sent = b.sent_count();
    n.ps1_trigger_preset().unwrap();
    assert_eq!(b.sent_count(), sent);
    n.save(false).unwrap();
    let text = String::from_utf8(b.sim().flash()["new.csv"].clone()).unwrap();
    assert!(
        text.lines().any(|l| l == "ps1.puff.hard,12")
            && text.lines().any(|l| l == "ps1.sip.max,60"),
        "{text}"
    );
}

#[test]
fn the_view_says_if_the_triggers_preset_would_overwrite_already_edited_values() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    // Without an open profile there is nothing to overwrite.
    assert!(!n.advanced().trigger_preset_overwrites_values);
    loose_profile_with(&b, &[]);
    n.open_standalone_profile("standalone.csv").unwrap();
    assert!(!n.advanced().trigger_preset_overwrites_values);
    // Values the preset does not touch: another sensor, or from sensor 1 whatever is not a threshold.
    n.set_advanced("ps2.puff.soft", 10.0).unwrap();
    n.set_advanced("ps1.puff.delay", 500.0).unwrap();
    assert!(!n.advanced().trigger_preset_overwrites_values);
    // A threshold of sensor 1 already edited, on puff or on sip, does.
    n.set_advanced("ps1.sip.soft", 10.0).unwrap();
    assert!(n.advanced().trigger_preset_overwrites_values);
    n.reset_advanced(ResetScope::Key("ps1.sip.soft".into()))
        .unwrap();
    assert!(!n.advanced().trigger_preset_overwrites_values);
    n.set_advanced("ps1.puff.max", 50.0).unwrap();
    assert!(n.advanced().trigger_preset_overwrites_values);
    // The preset changes what was edited and, once applied, does not overwrite anything again: pressing it again does not ask.
    let v = n.ps1_trigger_preset().unwrap();
    assert!(!v.trigger_preset_overwrites_values);
    assert!(!n.advanced().trigger_preset_overwrites_values);
    // A value equal to the preset's is not lost; a different one asks for confirmation again.
    n.set_advanced("ps1.puff.hard", 12.0).unwrap();
    assert!(!n.advanced().trigger_preset_overwrites_values);
    n.set_advanced("ps1.puff.hard", 13.0).unwrap();
    assert!(n.advanced().trigger_preset_overwrites_values);
    // A bad row is not an edited value: the preset replaces it and there is no need to ask.
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    loose_profile_with(&b, &["ps1.puff.soft,abc"]);
    n.open_standalone_profile("standalone.csv").unwrap();
    assert_eq!(n.advanced().problems.len(), 1);
    assert!(!n.advanced().trigger_preset_overwrites_values);
}

#[test]
fn resetting_everything_leaves_the_other_preferences_of_the_sheet_intact() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    loose_profile_with(
        &b,
        &[
            "anti_dead_zone,30",
            "joy.dz,0.1",
            "ps1.puff.hard,abc",
            "led0.on,1",
        ],
    );
    n.open_standalone_profile("standalone.csv").unwrap();
    // A group removes its rows; those of QuadStick and of another version stay.
    n.reset_advanced(ResetScope::Group(Group::Joystick))
        .unwrap();
    assert!(!n.advanced().has_own_values);
    let exported = b.tmp.path().join("exported.csv");
    n.export_profile(&exported, Format::Csv).unwrap();
    let text = fs::read_to_string(&exported).unwrap();
    assert!(!text.contains("joy.dz"), "{text}");
    for row in ["anti_dead_zone,30", "led0.on,1"] {
        assert!(text.lines().any(|l| l == row), "{row} in\n{text}");
    }
    // "Everything" also removes the row that was not valid (it is ours), and the sheet keeps its own.
    n.reset_advanced(ResetScope::All(true)).unwrap();
    n.export_profile(&exported, Format::Csv).unwrap();
    let text = fs::read_to_string(&exported).unwrap();
    assert!(!text.contains("ps1.puff.hard"), "{text}");
    assert!(text.contains("Preferences") && text.contains("anti_dead_zone,30"));
    // A single value and the scopes that are not valid.
    n.set_advanced("ps2.puff.soft", 20.0).unwrap();
    let v = n
        .reset_advanced(ResetScope::Key("ps2.puff.soft".into()))
        .unwrap();
    assert!(!v.has_own_values);
    for bad in [
        ResetScope::Group(Group::Sensor { n: 0 }),
        ResetScope::Group(Group::Sensor { n: 5 }),
        ResetScope::Key("led0.on".into()),
        ResetScope::All(false),
    ] {
        let e = n.reset_advanced(bad.clone()).unwrap_err();
        assert!(matches!(e, CoreError::Profile(_)), "{bad:?}: {e:?}");
    }
}

#[test]
fn set_advanced_requires_a_number() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    // A JavaScript NaN travels as `null`; here, a NaN or an infinity is not valid and resets nothing.
    n.set_advanced("joy.dz", 0.4).unwrap();
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        let e = n.set_advanced("joy.dz", bad).unwrap_err();
        assert!(
            matches!(e, CoreError::Profile(ProfileError::InvalidSetting(_))),
            "{e:?}"
        );
        assert!(e.to_string().contains("number"), "{e}");
    }
    assert_eq!(own_of(&n, "joy.dz"), Some(0.4));
    assert!(b.sent_count() > before);
}

#[test]
fn the_view_shows_the_saved_value_of_each_advanced_setting() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.1).unwrap();
    assert_eq!(param(&n.advanced(), "joy.dz").saved, None);
    n.save(false).unwrap();
    n.set_advanced("joy.dz", 0.3).unwrap();
    n.set_advanced("az.n", 100.0).unwrap();
    let v = n.advanced();
    assert_eq!(
        (param(&v, "joy.dz").own, param(&v, "joy.dz").saved),
        (Some(0.3), Some(0.1))
    );
    assert_eq!(
        (param(&v, "az.n").own, param(&v, "az.n").saved),
        (Some(100.0), None)
    );
    // A single change is undone by resetting to the saved value.
    n.set_advanced("joy.dz", 0.1).unwrap();
    assert_eq!(own_of(&n, "joy.dz"), Some(0.1));
}

#[test]
fn if_the_pc_fails_after_saving_to_the_controller_it_counts_as_saved_and_is_retried_on_request() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("joy.dz", 0.4).unwrap();
    // The disk fails: there is a folder in the file's place.
    let path = b.paths.profiles.join("new.csv");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    // It is not a "Save" error: the controller DID save, and the result says so with its own text.
    let r = n.save(false).unwrap();
    let SaveOutcome::SavedWithoutPcCopy {
        cause: Some(ErrorCause::Io { detail, .. }),
    } = r
    else {
        panic!("{r:?}")
    };
    assert!(detail.contains("new.csv"), "{detail}");
    assert!(
        !detail.contains(b.tmp.path().to_string_lossy().as_ref()),
        "the detail does not carry the user's path: {detail}"
    );
    // The controller has it, and the app knows: nothing pending, nothing unsaved, and the views say so.
    assert!(n.pc_copy_stale());
    assert!(n.advanced().pc_copy_stale);
    assert!(n.view().unwrap().pc_copy_stale);
    assert!(
        String::from_utf8(b.sim().flash()["new.csv"].clone())
            .unwrap()
            .contains("joy.dz,0.4")
    );
    assert!(!n.has_changes());
    let v = n.advanced();
    assert!(v.saved);
    assert_eq!(param(&v, "joy.dz").saved, Some(0.4));
    let notices = n.poll();
    assert!(
        logs(&notices).iter().any(|(level, t)| level == "warn"
            && t.contains("PC copy")
            && t.contains("out of date")),
        "{notices:?}"
    );

    // Retry ONLY the copy, without saving anything on the controller or touching what is dirty.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let before = b.sent_count();
    let r = n.retry_pc_copy().unwrap();
    assert!(
        matches!(
            &r,
            SaveOutcome::SavedWithoutPcCopy {
                cause: Some(ErrorCause::Io { .. })
            }
        ),
        "{r:?}"
    );
    assert_eq!(b.sent_count(), before, "it does not talk to the controller");
    assert!(n.has_changes(), "what was dirty is still dirty");
    assert!(n.pc_copy_stale());
    // With the disk fixed, the command brings it up to date... and the unsaved change stays unsaved.
    fs::remove_dir(&path).unwrap();
    assert_eq!(n.retry_pc_copy().unwrap(), SaveOutcome::Done);
    assert!(!n.pc_copy_stale());
    assert!(!n.view().unwrap().pc_copy_stale);
    assert!(text_on_disk(&b, "new.csv").contains("joy.dz,0.4"));
    assert!(!has_command(&b.sent_from(before), "commit"));
    assert!(n.has_changes());
    // With nothing pending, it does nothing.
    assert_eq!(n.retry_pc_copy().unwrap(), SaveOutcome::Done);
}

#[test]
fn if_the_pc_fails_with_the_profile_the_controller_is_still_what_is_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let path = b.paths.profiles.join("new.csv");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    let r = n.save(false).unwrap();
    assert!(
        matches!(&r, SaveOutcome::SavedWithoutPcCopy { cause: Some(_) }),
        "{r:?}"
    );
    // What is seen is true: the controller stores this profile, and the view says the PC is missing.
    assert!(n.view().unwrap().pc_copy_stale);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    assert!(!n.has_changes());
    assert_eq!(location(&n), OnController::Saved);
    let notices = n.poll();
    assert!(
        logs(&notices)
            .iter()
            .any(|(level, t)| level == "warn" && t.contains("out of date")),
        "{notices:?}"
    );
    // It still cannot be written: it is tried again and warned again, without losing anything.
    assert!(matches!(
        n.save(false),
        Ok(SaveOutcome::SavedWithoutPcCopy { .. })
    ));
    assert_eq!(location(&n), OnController::Saved);
    // When the disk returns, on reconnecting the controller the copy catches up by itself (without pressing "Save").
    fs::remove_dir(&path).unwrap();
    b.sim().unplug();
    wait_until_gone(&mut n);
    b.sim().plug_in();
    n.poll();
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    assert!(!n.has_changes());
    assert_eq!(location(&n), OnController::Saved);
    assert!(!n.view().unwrap().pc_copy_stale);
}

// -------------------------------------------------- round 2: the factory profile and `busy`

#[test]
fn the_view_says_if_the_controller_runs_the_factory_profile() {
    // Without a controller there is nothing to say.
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    assert!(!n.controller_runs_factory_profile());
    assert!(!n.open_game(NEW).unwrap().controller_runs_factory_profile);

    // A new controller (flash without a profile) runs the factory one, whatever profile the app has open.
    let b = Bench::new();
    let mut n = b.connected();
    assert!(n.controller_runs_factory_profile());
    assert!(n.open_game(NEW).unwrap().controller_runs_factory_profile);
    // As soon as a profile is tried live, the controller runs that one: it is no longer the factory one.
    assert!(
        !n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
            .unwrap()
            .controller_runs_factory_profile
    );
    assert!(!n.view().unwrap().controller_runs_factory_profile);
    // Discarding returns the controller to what was saved, which still has no profile: the factory one again.
    assert!(
        n.discard()
            .unwrap()
            .unwrap()
            .controller_runs_factory_profile
    );
    // Saving a profile leaves it with a profile, for real now.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.save(false).unwrap();
    assert!(!n.view().unwrap().controller_runs_factory_profile);
    assert!(!n.controller_runs_factory_profile());

    // With a profile saved in the flash, no.
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    assert!(!n.open_game(NEW).unwrap().controller_runs_factory_profile);

    // Only `prefs.csv` is not a profile: the controller stays on factory. (A `perfil_avanzado.csv` from an earlier version
    // does count as a profile: it is not reserved.)
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    assert!(n.controller_runs_factory_profile());
    assert!(n.open_game(NEW).unwrap().controller_runs_factory_profile);
    // On reconnecting it is read from the controller again.
    b.sim().unplug();
    wait_until_gone(&mut n);
    assert!(
        !n.controller_runs_factory_profile(),
        "without a controller, nothing"
    );
    b.sim().plug_in();
    n.poll();
    assert!(n.controller_runs_factory_profile());
}

#[test]
fn the_diagnostics_say_if_the_controller_runs_the_factory_profile() {
    let b = Bench::new();
    let n = b.connected();
    let path = b.tmp.path().join("diagnostics.txt");
    n.diagnostics(&path).unwrap();
    let text = fs::read_to_string(&path).unwrap();
    assert!(text.contains("factory profile yes"), "{text}");
}

#[test]
fn after_a_busy_commit_retrying_the_save_resends_nothing() {
    // `busy` changes nothing, not even the file in progress (the simulator tests that:
    // `a_commit_with_busy_changes_nothing_not_even_the_file_in_progress`). The core sends each whole file
    // before the `commit` and does not depend on it; what is pinned down here is what it sees: after a `busy`, saving
    // again is retrying the `commit` without resending anything.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    b.sim().fail_next_commit();
    assert!(n.save(false).is_err());
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    let before = b.sent_count();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let sent = b.sent_from(before);
    assert!(written(&sent).is_empty(), "nothing is resent: {sent:?}");
    assert!(has_command(&sent, "commit"));
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
}

#[test]
fn the_effective_soft_does_not_go_below_2_in_the_preferences_or_the_advanced_settings() {
    // The release is half the soft one and needs a point of margin.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // With the sensor 2 sip release explicitly at 0, a soft of 1 % would satisfy the order (0 + 1 <= 1):
    // only this margin rule rejects it.
    n.set_advanced("ps2.sip.release", 0.0).unwrap();
    let view = n.advanced();
    let before = b.sent_count();
    let e = n
        .set_pref("sip_threshold_soft", 1, PrefScope::Controller)
        .unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    assert!(e.to_string().contains("2 % or more"), "{e}");
    // An own 0 is "use the general one" and is valid.
    n.set_pref("sip_threshold_soft", 0, PrefScope::Controller)
        .unwrap();
    // The thresholds at once, with a soft of 1 %: nothing changes and nothing is sent.
    let e = n
        .set_advanced_thresholds(
            1,
            Direction::Puff,
            AdvancedThresholds {
                release: Some(0.0),
                soft: Some(1.0),
                hard: Some(10.0),
                max: Some(50.0),
            },
        )
        .unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    assert!(e.to_string().contains("left tube"), "{e}");
    let e = n.set_advanced("ps2.sip.soft", 1.0).unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Order(_))),
        "{e:?}"
    );
    assert!(e.to_string().contains("2 % or more"), "{e}");
    assert_eq!(n.advanced(), view, "nothing changes");
    assert_eq!(b.sent_count(), before, "nothing is sent");
    // With 2 it is valid.
    n.set_advanced_thresholds(
        1,
        Direction::Puff,
        AdvancedThresholds {
            release: Some(0.0),
            soft: Some(2.0),
            hard: Some(10.0),
            max: Some(50.0),
        },
    )
    .unwrap();
}

// ------------------------------------------------------------ round 3: the independent review

#[test]
fn with_the_pc_copy_stale_the_folder_is_not_changed_until_it_can_be_written() {
    // The controller saves, the PC fails and the folder is changed "to fix the disk". The retry
    // would write to the new folder (or could never) and saving any other profile would get stuck.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let old = b.paths.profiles.clone();
    let path = old.join("new.csv");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    assert!(n.pc_copy_stale());

    let another = b.tmp.path().join("Other");
    let e = n.change_profiles_folder(&another).unwrap_err();
    // The reason, as data for the screen: which file, and the detail for the log.
    assert!(
        matches!(&e, CoreError::Folder(FolderReason::PcCopyOutdated { file: Some(f), detail })
            if f == "new.csv" && !detail.is_empty()),
        "{e:?}"
    );
    let text = e.to_string();
    assert!(
        text.contains("new.csv") && text.contains("out of date"),
        "{text}"
    );
    assert_eq!(n.profiles_folder().path, old.to_string_lossy());
    assert!(n.pc_copy_stale(), "the copy is still pending");
    assert!(
        !another.join("new.csv").exists(),
        "nothing in the new folder"
    );

    // With the disk fixed, it can be done: the copy is written to the usual folder before changing.
    fs::remove_dir(&path).unwrap();
    n.change_profiles_folder(&another).unwrap();
    assert!(!n.pc_copy_stale());
    assert_eq!(fs::read(&path).unwrap(), b.sim().flash()["new.csv"]);
    assert!(
        !another.join("new.csv").exists(),
        "the new folder does not receive the old copy"
    );
    // And saving another profile in the new folder works (it does not get stuck).
    n.open_game(OTHER).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(another.join("other.csv").is_file());
}

/// A connected core to which the controller has already saved `new.csv` but whose PC copy has failed
/// (there is a folder in its place). Returns the core and that path: removing the folder "fixes" the disk.
fn with_pc_missing_profile_copy(b: &Bench) -> (Core, PathBuf) {
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let path = b.paths.profiles.join("new.csv");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::SavedWithoutPcCopy { .. }
    ));
    assert!(n.pc_copy_stale());
    (n, path)
}

// ------------------------------------------------------------ carry-overs from the previous round

#[test]
fn if_the_pending_file_disappears_from_the_pc_it_is_created_again_from_what_the_controller_holds() {
    // The pending copy is of a profile that is NOT open and its file is no longer on the disk
    // (it was deleted by hand in the meantime). Before, `save` of another profile and the folder change failed
    // forever with "new.csv does not exist"; now it is recreated with the text the controller already stores.
    let b = Bench::new();
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    // Another profile open: with the disk still broken, the retry to open fails and the copy stays pending.
    n.open_game(OTHER).unwrap();
    assert!(n.pc_copy_stale());
    // The disk is "fixed" by removing the folder, and the `new.csv` file no longer exists.
    fs::remove_dir(&path).unwrap();
    assert!(!path.exists());

    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(!n.pc_copy_stale());
    // What the controller stored of `new.csv` (before the replacement) was recreated on the PC...
    assert!(path.is_file(), "new.csv is back in the folder");
    // ...and the current profile is there too.
    assert!(b.paths.profiles.join("other.csv").is_file());
    let notices = n.poll();
    assert!(
        logs(&notices)
            .iter()
            .any(|(_, t)| t.contains("new.csv") && t.contains("is created again")),
        "{notices:?}"
    );
}

#[test]
fn the_replace_dialog_and_the_controller_state_carry_the_game_name_with_its_apostrophe() {
    // Found earlier: the file is `Baldurs_Gate_3.csv` and the game is called "Baldur's Gate 3". What
    // is shown has to be the game's name (from the index), not the file's. The replace dialog is that of the
    // slotless controller (a single profile).
    let b = Bench::with_games(
        SimConfig {
            slots: false,
            ..SimConfig::default()
        },
        &[(NEW, "Baldur's Gate 3"), (OTHER, "other")],
    );
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let file = n.open_profile().unwrap();
    assert!(
        !file.contains('\'') && file.to_lowercase().starts_with("baldurs"),
        "{file}"
    );
    // The controller's state ("Controller" screen) gives the game's name as well as the file.
    assert!(
        matches!(
            n.controller_state(),
            ControllerState::Connected { profile: Some(f), profile_name: Some(name), .. }
                if f == file && name == "Baldur's Gate 3"
        ),
        "{:?}",
        n.controller_state()
    );
    // Another game asks to replace it, and the dialog names the game.
    n.open_game(OTHER).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: file,
            reason: ConfirmReason::OtherProfile {
                name: "Baldur's Gate 3".into(),
            },
        }
    );
    // A profile that belongs to no game in the index is named by its file.
    let b = Bench::new();
    b.in_flash(&[("My_old_profile.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "My_old_profile.csv".into(),
            reason: ConfirmReason::OtherProfile {
                name: "My old profile".into(),
            },
        }
    );
}

/// The controller runs the factory profile according to the last state given of it.
fn at_factory(n: &Core) -> bool {
    matches!(
        n.controller_state(),
        ControllerState::Connected {
            at_factory: true,
            ..
        }
    )
}

/// The controller states that came out in these notices, in order.
fn states_in(notices: &[Notification]) -> Vec<ControllerState> {
    notices
        .iter()
        .filter_map(|a| match a {
            Notification::Controller(e) => Some(e.clone()),
            _ => None,
        })
        .collect()
}

#[test]
fn the_controller_state_says_if_it_runs_the_factory_profile_and_notifies_when_it_changes() {
    // The factory notice is also seen without an open profile ("Controller" screen), so the datum travels
    // with the controller's state and is refreshed with its event, not only with a profile's view.
    let b = Bench::new();
    let mut n = b.connected();
    assert!(at_factory(&n), "a new controller runs the factory one");
    assert!(n.poll().is_empty(), "the connecting part already went out");

    // Trying a profile live: the controller runs that one and the state changes (with its notice).
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(!at_factory(&n));
    let states = states_in(&n.poll());
    assert_eq!(states.len(), 1, "{states:?}");
    assert!(matches!(
        states[0],
        ControllerState::Connected {
            at_factory: false,
            ..
        }
    ));
    // Another edit changes nothing: there is no repeated notice.
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    assert!(states_in(&n.poll()).is_empty());

    // Discarding returns the controller to what was saved, which still has no profile: the factory one again, with a notice.
    n.discard().unwrap();
    assert!(at_factory(&n));
    let states = states_in(&n.poll());
    assert!(
        matches!(
            states.as_slice(),
            [ControllerState::Connected {
                at_factory: true,
                ..
            }]
        ),
        "{states:?}"
    );

    // Saving a profile (with no active profile before): it now runs the saved one, and the notice is a single one, that
    // the controller stores that profile (it no longer ran the factory one). (Before it was an `all` over a list that
    // could be empty, and proved nothing.)
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.poll();
    n.save(false).unwrap();
    assert!(!at_factory(&n));
    let states = states_in(&n.poll());
    assert!(
        matches!(
            states.as_slice(),
            [ControllerState::Connected {
                at_factory: false,
                profile: Some(_),
                ..
            }]
        ),
        "{states:?}"
    );
    // And removing it from the flash by hand and reconnecting puts it back on factory.
    {
        let (s, _ev) = Session::open(Box::new(SimTransport::new(b.sim.clone()))).unwrap();
        s.stage_remove("new.csv").unwrap();
        s.commit().unwrap();
    }
    b.sim().unplug();
    wait_until_gone(&mut n);
    b.sim().plug_in();
    n.poll();
    assert!(
        at_factory(&n),
        "without a profile in the flash the controller runs the factory one"
    );

    // Without an open profile there is nothing to try: the controller stays on factory and nothing is notified.
    let b = Bench::new();
    let mut n = b.connected();
    n.poll();
    assert!(at_factory(&n));
    assert!(states_in(&n.poll()).is_empty());
    // States that are not "connected" carry no datum.
    b.sim().unplug();
    wait_until_gone(&mut n);
    assert!(!at_factory(&n));
    b.sim().plug_in();
    n.poll();
    assert!(at_factory(&n));
}

#[test]
fn a_commit_that_fails_after_syncing_does_not_leave_the_factory_flag_without_notifying() {
    // "Save" sends the profile (the controller now runs it: it is no longer the factory one) and the
    // `commit` gives `busy`. Nobody was notified, and the interface kept saying "the controller uses the factory profile".
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.poll();
    assert!(at_factory(&n), "opening a profile sends nothing");

    b.sim().fail_next_commit();
    assert!(matches!(n.save(false), Err(CoreError::Link(_))));
    assert!(
        !at_factory(&n),
        "the controller already runs the profile it was sent"
    );
    let states = states_in(&n.poll());
    assert!(
        matches!(
            states.as_slice(),
            [ControllerState::Connected {
                at_factory: false,
                ..
            }]
        ),
        "{states:?}"
    );
    // Retrying and really saving notifies only what is new (now the controller stores that profile), once.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let states = states_in(&n.poll());
    assert!(
        matches!(
            states.as_slice(),
            [ControllerState::Connected {
                at_factory: false,
                profile: Some(_),
                ..
            }]
        ),
        "{states:?}"
    );
}

#[test]
fn a_revert_that_cannot_read_the_status_notifies_what_the_controller_runs_now() {
    // Removing `notify_if_changed` from `controller_failure` broke no test. The
    // `revert` arrives (the controller goes back to what was saved: the factory profile), the `status` that follows fails, and it is
    // `controller_failure` that reads the state again and has to notify that nothing is being tried any more.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert!(!at_factory(&n), "the profile is being tried");
    n.poll();

    b.faults.reject_status.store(true, Ordering::SeqCst);
    assert!(matches!(n.discard(), Err(CoreError::Link(_))));
    assert!(
        at_factory(&n),
        "the revert did arrive: the controller runs the factory one"
    );
    let states = states_in(&n.poll());
    assert!(
        matches!(
            states.as_slice(),
            [ControllerState::Connected {
                at_factory: true,
                ..
            }]
        ),
        "{states:?}"
    );
}

#[test]
fn saving_without_an_open_profile_only_retries_the_outdated_copy_and_says_so() {
    // The retry of `save` when there is no open profile any more (it was closed with the PC copy
    // unwritten) had no test: marking it as "just saved" went unnoticed.
    let b = Bench::new();
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    n.close().unwrap();
    assert!(n.open_profile().is_none());
    assert!(n.pc_copy_stale(), "closing could not bring it up to date");
    let before = b.sent_count();
    let r = n.save(false).unwrap();
    assert!(
        matches!(&r, SaveOutcome::SavedWithoutPcCopy { cause: Some(_) }),
        "{r:?}"
    );
    assert_eq!(b.sent_count(), before, "it does not talk to the controller");
    // With the disk fixed, the same "Save" brings the copy up to date; and with nothing pending there is nothing to save.
    fs::remove_dir(&path).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(!n.pc_copy_stale());
    assert!(matches!(n.save(false), Err(CoreError::NoOpenProfile)));
}

#[test]
fn saving_with_nothing_new_and_the_copy_outdated_says_only_the_pc_is_missing() {
    // Pressing "Save" with no changes, with the PC copy behind, is a RETRY of the copy. What
    // is shown cannot be "Saved on the controller…" (nothing has been saved now) nor `NoOpenProfile`.
    let b = Bench::new();
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    let flash_before = b.sim().flash().clone();
    // It still cannot be written: the same variant, with a text that does not say it was saved now.
    let r = n.save(false).unwrap();
    let SaveOutcome::SavedWithoutPcCopy {
        cause: Some(ErrorCause::Io { detail, .. }),
    } = r
    else {
        panic!("{r:?}")
    };
    // The detail does not carry the path of the user's folder: only the file name.
    let folder = b.paths.profiles.display().to_string();
    assert!(!detail.contains(&folder), "{detail}");
    assert!(detail.contains("new.csv"), "{detail}");
    assert!(n.pc_copy_stale(), "still pending");
    assert_eq!(
        *b.sim().flash(),
        flash_before,
        "the controller's flash is not touched"
    );
    // The branch of a real save keeps its usual text.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_S", None)
        .unwrap();
    let r = n.save(false).unwrap();
    assert!(
        matches!(&r, SaveOutcome::SavedWithoutPcCopy { cause: Some(_) }),
        "{r:?}"
    );
    // With the disk fixed, the next attempt brings it up to date and there is nothing left to retry.
    fs::remove_dir(&path).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(!n.pc_copy_stale());
    assert!(!n.view().unwrap().pc_copy_stale);
    // And another "Save" with the profile up to date does nothing (the controller already stores it as is).
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
}

#[test]
fn if_the_pending_file_disappears_the_folder_change_does_not_get_stuck_either() {
    let b = Bench::new();
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    n.open_game(OTHER).unwrap();
    n.discard().unwrap();
    fs::remove_dir(&path).unwrap();
    let another = b.tmp.path().join("Other");
    n.change_profiles_folder(&another).unwrap();
    assert!(!n.pc_copy_stale());
    assert!(path.is_file(), "it is recreated in the USUAL folder");
    assert!(!another.join("new.csv").exists());
}

#[test]
fn on_closing_the_pc_copy_is_attempted_again() {
    // The last chance for the PC to have what the controller stores.
    let b = Bench::new();
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    fs::remove_dir(&path).unwrap();
    n.close().unwrap();
    assert!(!n.pc_copy_stale());
    assert_eq!(fs::read(&path).unwrap(), b.sim().flash()["new.csv"]);
}

#[test]
fn on_opening_a_game_the_pc_copy_is_attempted_again_before_reading_the_disk() {
    // Otherwise, opening the same game would read an old version (or, with no file, the template) of a profile that the
    // controller already stores in better shape.
    let b = Bench::new();
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    fs::remove_dir(&path).unwrap();
    n.open_game(NEW).unwrap();
    assert!(!n.pc_copy_stale());
    assert_eq!(fs::read(&path).unwrap(), b.sim().flash()["new.csv"]);
    assert_eq!(
        location(&n),
        OnController::Saved,
        "what is open is what the controller holds"
    );
}

#[test]
fn on_opening_a_standalone_profile_the_pc_copy_is_attempted_again() {
    let b = Bench::new();
    let mut n = b.connected();
    n.new_standalone_profile(pc("Loose")).unwrap();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let path = b.paths.profiles.join("new.csv");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    n.save(false).unwrap();
    assert!(n.pc_copy_stale());
    fs::remove_dir(&path).unwrap();
    n.open_standalone_profile("Loose.csv").unwrap();
    assert!(!n.pc_copy_stale());
    assert_eq!(fs::read(&path).unwrap(), b.sim().flash()["new.csv"]);
}

#[test]
fn discard_attempts_the_pc_copy_again_before_reading_the_disk() {
    let b = Bench::new();
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    fs::remove_dir(&path).unwrap();
    // Without the retry, `discard` would not find the file the controller already stores.
    let v = n.discard().unwrap().expect("there is an open profile");
    assert!(!n.pc_copy_stale());
    assert_eq!(fs::read(&path).unwrap(), b.sim().flash()["new.csv"]);
    assert_eq!(v.on_controller, OnController::Saved);
}

// ---------------------------------------------------- round 1 of the next review

#[test]
fn opening_a_profile_with_non_canonical_values_does_not_dirty_it_and_saving_writes_it_canonical() {
    // Decimal comma, `%`, `sí` and an uppercase name are read the same, but what goes to the controller and the disk
    // is the contract's canonical form, and opening does not leave the screen "unsaved" because of it.
    let b = Bench::new();
    let mut n = b.connected();
    loose_profile_with(
        &b,
        &[
            "joy.dz,\"0,4\"",
            "ps1.puff.soft,12 %",
            "joy.invx,sí",
            "PS2.PUFF.SOFT , 9 ",
            "anti_dead_zone,30",
        ],
    );
    n.open_standalone_profile("standalone.csv").unwrap();
    assert!(!n.has_changes(), "opening does not dirty");
    let v = n.advanced();
    assert!(v.saved && v.problems.is_empty(), "{v:?}");
    assert_eq!(own_of(&n, "joy.dz"), Some(0.4));
    assert_eq!(own_of(&n, "ps1.puff.soft"), Some(12.0));
    assert_eq!(own_of(&n, "joy.invx"), Some(1.0));
    assert_eq!(own_of(&n, "ps2.puff.soft"), Some(9.0));
    // The log tells it, without the PC path.
    let log = n.recent_log(50);
    assert!(
        log.iter().any(|e| e.level == "info"
            && e.text.contains("standalone.csv")
            && e.text.contains("4 advanced-settings rows")
            && e.text.contains("canonical form")),
        "{log:?}"
    );
    // The disk file is not touched on opening...
    assert!(text_on_disk(&b, "standalone.csv").contains("joy.dz,\"0,4\""));
    // ...and on saving (and already on live testing) everything is canonical, on the controller and on the PC.
    n.set_advanced("az.n", 600.0).unwrap();
    n.save(true).unwrap();
    let saved = text_on_disk(&b, "standalone.csv");
    for row in [
        "joy.dz,0.4",
        "ps1.puff.soft,12",
        "joy.invx,1",
        "ps2.puff.soft,9",
        "anti_dead_zone,30",
        "az.n,600",
    ] {
        assert!(saved.lines().any(|l| l == row), "{row} in\n{saved}");
    }
    for old in ["0,4", "12 %", "sí", "PS2"] {
        assert!(!saved.contains(old), "{old} in\n{saved}");
    }
    assert_eq!(
        b.on_disk("standalone.csv"),
        b.sim().flash()["standalone.csv"]
    );
}

#[test]
fn a_repeated_key_with_a_bad_last_row_returns_to_its_default_and_the_view_flags_it() {
    // The last row wins even if it is bad (that setting goes back to its default, the 12 does not stay), and
    // since the bad row stays in the profile and goes to the controller, the view lists it in `problems`.
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    assert!(n.advanced().problems.is_empty(), "without an open profile");
    loose_profile_with(&b, &["ps1.puff.soft,12", "ps1.puff.soft,abc"]);
    n.open_standalone_profile("standalone.csv").unwrap();
    let v = n.advanced();
    let p = param(&v, "ps1.puff.soft");
    assert_eq!(p.own, None);
    assert_ne!(p.origin, Origin::Own);
    // Structured: the key and the reason come separately, and the interface does not have to split any sentence.
    assert_eq!(v.problems.len(), 1, "{:?}", v.problems);
    assert_eq!(v.problems[0].key, "ps1.puff.soft");
    assert_eq!(
        v.problems[0].reasons,
        [profiles::AdvancedReason::NotANumber { text: "abc".into() }],
        "{:?}",
        v.problems[0]
    );
    // Resetting that setting removes the bad row, and the problem disappears.
    n.reset_advanced(ResetScope::Key("ps1.puff.soft".into()))
        .unwrap();
    assert!(n.advanced().problems.is_empty());
    // With the last good one behind a bad one, the good one counts and there is no problem.
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    loose_profile_with(&b, &["ps1.puff.soft,abc", "ps1.puff.soft,15"]);
    n.open_standalone_profile("standalone.csv").unwrap();
    assert_eq!(own_of(&n, "ps1.puff.soft"), Some(15.0));
    assert!(n.advanced().problems.is_empty());
}

#[test]
fn the_view_problems_carry_the_whole_key_and_reason_even_if_the_reason_has_a_colon() {
    // The reason for an out-of-range value brings its own ":" ("…: tiene que estar entre…") and that of a
    // repeated key with the last one bad goes to its own row: each problem carries ITS key and ITS reason, in the sheet's order.
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    loose_profile_with(&b, &["ps1.puff.soft,120", "joy.dz,abc", "ps2.fs,1"]);
    n.open_standalone_profile("standalone.csv").unwrap();
    let v = n.advanced();
    let pairs: Vec<(&str, &[profiles::AdvancedReason])> = v
        .problems
        .iter()
        .map(|p| (p.key.as_str(), p.reasons.as_slice()))
        .collect();
    let outside = [profiles::AdvancedReason::OutOfRange {
        value: "120".into(),
        min: "0".into(),
        max: "100".into(),
    }];
    let not_a_number = [profiles::AdvancedReason::NotANumber { text: "abc".into() }];
    assert_eq!(
        pairs,
        [
            ("ps1.puff.soft", &outside[..]),
            ("joy.dz", &not_a_number[..])
        ],
        "{:?}",
        v.problems
    );
    // And the log says it as before (Rust still writes that text until phase 6).
    assert_eq!(
        outside[0].text("ps1.puff.soft"),
        "120 % is not valid for \"Soft threshold for puff on the left tube\": it must be between 0 % and 100 %"
    );
    assert_eq!(
        not_a_number[0].text("joy.dz"),
        "\"abc\" is not a number (in \"Dead zone\")"
    );
}

#[test]
fn no_log_entry_carries_the_path_of_the_profiles_folder() {
    // Neither the start-up line, nor the folder change, nor the PC copy failures.
    let b = bench_with_settings();
    let tmp = b.tmp.path().to_string_lossy().into_owned();
    let tmp_slashes = tmp.replace('\\', "/");
    let (mut n, path) = with_pc_missing_profile_copy(&b);
    fs::remove_dir(&path).unwrap();
    n.save(false).unwrap();
    n.change_profiles_folder(&b.tmp.path().join("Other"))
        .unwrap();
    let log = n.recent_log(500);
    assert!(log.len() > 5, "{log:?}");
    for e in &log {
        assert!(
            !e.text.contains(&tmp) && !e.text.replace('\\', "/").contains(&tmp_slashes),
            "{}",
            e.text
        );
    }
    // What it does say is what the folder is called.
    assert!(
        log.iter().any(|e| e.text == "profiles folder: Other"),
        "{log:?}"
    );
}

#[test]
fn if_the_controller_says_space_the_message_explains_it_does_not_fit_and_what_to_do() {
    // The profile with its advanced settings plus the preferences may not fit in the controller's 64 KiB. The
    // controller's error (`space`) comes out explained, with what to do, both in the log and in the
    // "Save" error.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.poll();
    b.faults.reject_stage_begin.store(true, Ordering::SeqCst);
    n.set_advanced("joy.dz", 0.4).unwrap();
    let log = n.recent_log(50);
    let line = log
        .iter()
        .find(|e| e.level == "error" && e.text.starts_with("could not test the change"))
        .unwrap_or_else(|| panic!("{log:?}"));
    for key in [
        "has no room",
        "already stores another profile",
        "64 KiB",
        "profile and the preferences",
        "Remove",
        // The exact reason given by the controller is kept in the log.
        "(the controller says: does not fit)",
    ] {
        assert!(line.text.contains(key), "{key} in {}", line.text);
    }
    // And in "Save".
    b.faults.reject_stage_begin.store(true, Ordering::SeqCst);
    let e = n.save(false).unwrap_err();
    assert!(
        e.to_string().contains("64 KiB")
            && e.to_string().contains("already stores another profile")
            && e.to_string().contains("Remove"),
        "{e}"
    );
    // The screen writes it from the cause (D-10), with the controller's reason as an untranslated detail.
    assert_eq!(
        serde_json::to_value(e.cause()).unwrap(),
        serde_json::json!({"kind": "link", "reason": {"code": "device_no_room", "detail": "does not fit"}})
    );
}

// ----------------------------------------------------- round 2 of the next review

/// A `standalone.csv` profile with these advanced rows, equal on the PC and in the controller's flash (as an
/// earlier version of the app that did not normalise would leave it), and the `Core` with the profile open.
fn with_same_profile_on_pc_and_controller(b: &Bench, rows: &[&str]) -> Core {
    let text = loose_profile_with(b, rows);
    b.in_flash(&[("standalone.csv", &text)]);
    let mut n = b.connected();
    n.open_standalone_profile("standalone.csv").unwrap();
    n
}

#[test]
fn a_difference_only_in_form_from_what_the_controller_holds_is_not_another_version() {
    // The same file, with a non-normalised row (`0,4`), on the disk and in the flash. The flash's bytes
    // differ from what the app would send (`0.4`), but it is the same version of the profile.
    let b = Bench::new();
    let n = with_same_profile_on_pc_and_controller(&b, &["joy.dz,\"0,4\"", "ps1.puff.soft,12 %"]);
    assert_eq!(location(&n), OnController::Saved);
    assert!(!n.has_changes());
    let log = n.recent_log(50);
    assert!(
        log.iter().all(|e| !e.text.contains("another version")),
        "{log:?}"
    );
    // What is in the flash is still what there was (opening sends nothing).
    assert!(
        String::from_utf8(b.sim().flash()["standalone.csv"].clone())
            .unwrap()
            .contains("joy.dz,\"0,4\"")
    );

    // And if the controller stores a DIFFERENT value, that is another version, with its notice.
    let b = Bench::new();
    let text = loose_profile_with(&b, &["joy.dz,\"0,4\""]);
    b.in_flash(&[("standalone.csv", &text.replace("0,4", "0,5"))]);
    let mut n = b.connected();
    n.open_standalone_profile("standalone.csv").unwrap();
    assert!(
        matches!(location(&n), OnController::OtherVersion { .. }),
        "{:?}",
        location(&n)
    );
    let log = n.recent_log(50);
    assert!(
        log.iter()
            .any(|e| e.level == "warn" && e.text.contains("another version of this profile")),
        "{log:?}"
    );
}

// ---------------------------------------------------------------- sensitivity belongs to each game
//
// The 12 QuadStick preferences that the app models live, if the profile defines them, in its `Preferences` sheet:
// profile row > `prefs.csv` (the controller's default value) > factory. They are profile content, like the
// advanced settings: they are tried live, saved and discarded with it.

/// The text of the open profile as it is exported (the one that would be saved).
fn profile_text(b: &Bench, n: &Core) -> String {
    let path = b.tmp.path().join("copy_to_look_at.csv");
    n.export_profile(&path, Format::Csv).unwrap();
    fs::read_to_string(path).unwrap()
}

/// The preference `name` of the open profile's view.
fn pref_of(n: &Core, name: &str) -> profiles::PrefView {
    n.view()
        .expect("there is an open profile")
        .prefs
        .into_iter()
        .find(|p| p.name == name)
        .unwrap_or_else(|| panic!("there is no {name}"))
}

#[test]
fn the_games_sensitivity_travels_with_the_profile_and_does_not_touch_prefs_csv() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let v = n
        .set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
        .unwrap();
    let p = v
        .prefs
        .iter()
        .find(|p| p.name == "sip_puff_threshold_soft")
        .unwrap();
    assert_eq!((p.value, p.origin), (15, PrefOrigin::Game));
    // It is a profile change: it is tried live with it and counts as an unsaved change.
    assert!(n.has_changes());
    assert_eq!(location(&n), OnController::Trying);
    assert_eq!(b.staged().written, ["new.csv", "prefs.csv"]);
    // A single commit, with the profile (with its row) and the usual prefs.csv.
    n.save(false).unwrap();
    assert_eq!(commits(&b), 1);
    assert_eq!(location(&n), OnController::Saved);
    let profile = text_on_disk(&b, "new.csv");
    assert!(
        profile
            .lines()
            .any(|l| l.starts_with("sip_puff_threshold_soft,15")),
        "{profile}"
    );
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    let prefs = String::from_utf8(b.sim().flash()["prefs.csv"].clone()).unwrap();
    assert!(
        prefs
            .lines()
            .any(|l| l.starts_with("sip_puff_threshold_soft,8")),
        "prefs.csv still has the controller's value:\n{prefs}"
    );
}

#[test]
fn the_controllers_default_value_is_prefs_csv_and_not_the_profile() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = profile_text(&b, &n);
    n.set_pref("sip_puff_threshold_soft", 12, PrefScope::Controller)
        .unwrap();
    assert_eq!(profile_text(&b, &n), before, "the profile does not change");
    let p = pref_of(&n, "sip_puff_threshold_soft");
    assert_eq!(
        (p.value, p.origin, p.controller_value),
        (12, PrefOrigin::Controller, 12)
    );
    n.save(false).unwrap();
    let prefs = String::from_utf8(b.sim().flash()["prefs.csv"].clone()).unwrap();
    assert!(
        prefs
            .lines()
            .any(|l| l.starts_with("sip_puff_threshold_soft,12")),
        "{prefs}"
    );
    assert!(
        !text_on_disk(&b, "new.csv").contains("sip_puff_threshold_soft"),
        "the profile still has no row of its own"
    );
    // Resetting the controller's default value returns it to factory.
    n.reset_pref("sip_puff_threshold_soft", PrefScope::Controller)
        .unwrap();
    assert_eq!(pref_of(&n, "sip_puff_threshold_soft").controller_value, 8);
}

#[test]
fn resetting_in_the_game_removes_the_row_and_is_saved_and_discarded_with_the_profile() {
    let b = Bench::new();
    let mut n = b.connected();
    loose_profile_with(
        &b,
        &["sip_puff_threshold,45,percent,", "anti_dead_zone,30,,"],
    );
    n.open_standalone_profile("standalone.csv").unwrap();
    assert_eq!(pref_of(&n, "sip_puff_threshold").origin, PrefOrigin::Game);
    n.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    let p = pref_of(&n, "sip_puff_threshold");
    assert_eq!((p.value, p.origin), (40, PrefOrigin::Factory));
    assert!(n.has_changes());
    // Discarding returns it to what was saved.
    n.discard().unwrap();
    assert!(!n.has_changes());
    let p = pref_of(&n, "sip_puff_threshold");
    assert_eq!((p.value, p.origin), (45, PrefOrigin::Game));
    // And saving the removed row removes it from the disk and the controller, without touching the other preference.
    n.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    n.save(true).unwrap();
    let text = text_on_disk(&b, "standalone.csv");
    assert!(!text.contains("sip_puff_threshold") && text.contains("anti_dead_zone,30"));
    assert_eq!(
        b.on_disk("standalone.csv"),
        b.sim().flash()["standalone.csv"]
    );
}

#[test]
fn switching_profile_changes_the_effective_values_shown() {
    let b = Bench::new();
    let mut n = Core::new(b.paths.clone(), Box::new(NoController));
    fs::create_dir_all(&b.paths.profiles).unwrap();
    fs::write(
        b.paths.profiles.join("one.csv"),
        with_advanced_rows(OLD, &["sip_puff_threshold,45,percent,"]),
    )
    .unwrap();
    fs::write(
        b.paths.profiles.join("two.csv"),
        with_advanced_rows(OLD, &["sip_puff_threshold,60,percent,"]),
    )
    .unwrap();
    n.open_standalone_profile("one.csv").unwrap();
    assert_eq!(pref_of(&n, "sip_puff_threshold").value, 45);
    // The "general" ones of the advanced settings are those of that profile.
    assert_eq!(param(&n.advanced(), "ps1.puff.hard").effective, 45.0);
    n.open_standalone_profile("two.csv").unwrap();
    assert_eq!(pref_of(&n, "sip_puff_threshold").value, 60);
    assert_eq!(param(&n.advanced(), "ps1.puff.hard").effective, 60.0);
    assert_eq!(
        param(&n.advanced(), "ps1.puff.hard").origin,
        Origin::General
    );
}

#[test]
fn without_an_open_profile_the_sensitivity_is_not_edited_in_any_scope() {
    let b = Bench::new();
    let mut n = b.connected();
    for scope in [PrefScope::Game, PrefScope::Controller] {
        assert!(matches!(
            n.set_pref("sip_puff_threshold", 50, scope),
            Err(CoreError::NoOpenProfile)
        ));
        assert!(matches!(
            n.reset_pref("sip_puff_threshold", scope),
            Err(CoreError::NoOpenProfile)
        ));
    }
}

#[test]
fn the_threshold_order_is_checked_on_that_profiles_effective_values_and_saving_is_refused_all_the_same()
 {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = profile_text(&b, &n);
    let r = n.set_pref("sip_puff_threshold_soft", 39, PrefScope::Game);
    assert!(
        matches!(r, Err(CoreError::Profile(ProfileError::Order(_)))),
        "{r:?}"
    );
    assert_eq!(profile_text(&b, &n), before);
    assert!(!n.has_changes());
    // A profile that brings its rows badly ordered with its advanced settings: it is not saved until fixed.
    let b = Bench::new();
    let mut n = b.connected();
    loose_profile_with(
        &b,
        &["sip_puff_threshold_soft,30,percent,", "ps1.puff.hard,25"],
    );
    n.open_standalone_profile("standalone.csv").unwrap();
    assert!(!n.advanced().warnings.is_empty());
    n.set_pref("sip_puff_delay_soft", 900, PrefScope::Game)
        .unwrap();
    let r = n.save(true);
    assert!(
        matches!(r, Err(CoreError::Profile(ProfileError::Order(_)))),
        "{r:?}"
    );
    assert!(b.sim().flash().is_empty() || !b.sim().flash().contains_key("standalone.csv"));
}

#[test]
fn importing_a_profile_with_its_sensitivity_uses_it_without_log_warnings() {
    // The old notice is gone: the profile's sensitivity is used, and the report tells it in one line.
    let b = Bench::new();
    let path = b.tmp.path().join("odd.csv");
    fs::write(
        &path,
        with_advanced_rows(
            OLD,
            &[
                "sip_puff_threshold_soft,15,percent,",
                "sip_puff_delay_soft,900,milliseconds,",
            ],
        ),
    )
    .unwrap();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let report = n.import_profile(&path, None).unwrap();
    let lines: Vec<_> = report
        .problems
        .iter()
        .filter(|p| matches!(p.code, profiles::ProblemCode::OwnSensitivity { .. }))
        .collect();
    assert_eq!(lines.len(), 1, "{:?}", report.problems);
    assert!(!lines[0].is_error);
    assert_eq!(
        lines[0].code,
        profiles::ProblemCode::OwnSensitivity { count: 2 }
    );
    let p = pref_of(&n, "sip_puff_threshold_soft");
    assert_eq!((p.value, p.origin), (15, PrefOrigin::Game));
    // Nor does the log warn of any of this (before a `warn` of "own preferences" came out).
    assert!(
        n.recent_log(100)
            .iter()
            .all(|e| e.level != "warn" || !e.text.contains("sensitivity")),
        "{:?}",
        n.recent_log(100)
    );
}

// ------------------------------------------------------------ round 1: the impossible chain
//
// A chain of thresholds that the firmware cannot satisfy (through inheritance, an import or a stray row)
// is thrown out whole and the factory ones are loaded: the app says so on opening, on importing and on connecting, shows it in the
// preferences involved and in "Advanced", and `save` refuses.

/// A `prefs.csv` with the soft threshold at 20.
const PREFS_SOFT_20: &str = "QuadStick Configuration,Version 1.1\n\
Preferences,,,,\n\
prefs.csv,,,,\n\
Preference,Value,Units,Description,\n\
sip_puff_threshold_soft,20,percent,,\n";

/// The `warn`-level log entries that talk about sensitivity the controller cannot satisfy.
fn chain_warnings(n: &Core) -> Vec<String> {
    n.recent_log(500)
        .into_iter()
        .filter(|e| e.level == "warn" && e.text.contains("discards the thresholds"))
        .map(|e| e.text)
        .collect()
}

#[test]
fn an_impossible_chain_by_inheritance_is_reported_on_opening_is_shown_and_saving_is_refused() {
    // `prefs.csv` with soft 20 and a profile with its own hard 12. The controller would load 8/40/70.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_SOFT_20)]);
    loose_profile_with(&b, &["sip_puff_threshold,12,percent,"]);
    let mut n = b.connected();
    n.open_standalone_profile("standalone.csv").unwrap();
    // The log says so, with the file and without a path.
    let notices = chain_warnings(&n);
    assert_eq!(notices.len(), 1, "{notices:?}");
    assert!(
        notices[0].starts_with("standalone.csv: ")
            && notices[0].contains("20 %, from the controller")
            && notices[0].contains("12 %, from this game"),
        "{notices:?}"
    );
    let tmp = b.tmp.path().to_string_lossy().into_owned();
    assert!(!notices[0].contains(&tmp), "without a path: {notices:?}");
    // The two preferences involved carry it in the view, and the others do not.
    let soft = pref_of(&n, "sip_puff_threshold_soft");
    let hard = pref_of(&n, "sip_puff_threshold");
    assert_eq!((soft.value, hard.value), (20, 12));
    // The same clash in both, with the values and where each one comes from.
    let clash = profiles::PrefProblem::NotBelow {
        lower: profiles::PrefValue {
            name: profiles::PrefName::SipPuffThresholdSoft,
            value: 20,
            origin: PrefOrigin::Controller,
        },
        upper: profiles::PrefValue {
            name: profiles::PrefName::SipPuffThreshold,
            value: 12,
            origin: PrefOrigin::Game,
        },
        gap: 1,
    };
    assert_eq!(soft.problems, std::slice::from_ref(&clash));
    assert_eq!(hard.problems, [clash]);
    assert!(pref_of(&n, "sip_puff_maximum").problems.is_empty());
    // "Advanced" no longer silently shows the factory 8/40: the notice explains why.
    let advanced = n.advanced();
    assert!(
        advanced
            .warnings
            .iter()
            .map(ToString::to_string)
            .any(|a| a.contains("20 %")
                && a.contains("12 %")
                && a.contains("uses the factory ones")),
        "{:?}",
        advanced.warnings
    );
    // Saving refuses, with the text, and nothing is written (neither on the controller nor on the PC).
    n.set_pref("joystick_deflection_minimum", 5, PrefScope::Game)
        .unwrap();
    let before = b.flash();
    let r = n.save(true);
    assert!(
        matches!(&r, Err(CoreError::Profile(ProfileError::Order(t))) if t.to_string().contains("20 %") && t.to_string().contains("12 %")),
        "{r:?}"
    );
    assert_eq!(b.flash(), before);
    assert_eq!(commits(&b), 0);
    assert!(!text_on_disk(&b, "standalone.csv").contains("joystick_deflection_minimum"));
    // With this game's hard fixed, it saves.
    n.set_pref("sip_puff_threshold", 50, PrefScope::Game)
        .unwrap();
    assert!(
        chain_warnings(&n).len() <= 1,
        "the notice is not repeated on editing"
    );
    assert!(n.advanced().warnings.is_empty());
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(pref_of(&n, "sip_puff_threshold").problems.is_empty());
}

#[test]
fn an_imported_profile_with_an_impossible_chain_reports_it_and_is_not_saved() {
    // Own soft 30 and hard 25. Importing does not reject it, but it warns and saving refuses.
    let b = Bench::new();
    let path = b.tmp.path().join("odd.csv");
    fs::write(
        &path,
        with_advanced_rows(
            OLD,
            &[
                "sip_puff_threshold_soft,30,percent,",
                "sip_puff_threshold,25,percent,",
            ],
        ),
    )
    .unwrap();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.import_profile(&path, None).unwrap();
    let notices = chain_warnings(&n);
    assert_eq!(notices.len(), 1, "{notices:?}");
    assert!(
        notices[0].contains("30 %, from this game") && notices[0].contains("25 %, from this game"),
        "{notices:?}"
    );
    let r = n.save(true);
    assert!(
        matches!(r, Err(CoreError::Profile(ProfileError::Order(_)))),
        "{r:?}"
    );
    assert!(!b.flash().contains(&"new.csv".to_owned()));
}

#[test]
fn a_soft_of_1_percent_is_reported_and_is_fixed_by_resetting_it() {
    // `sip_threshold_soft,1` is valid by range but the release does not fit: the controller throws everything out.
    let b = Bench::new();
    loose_profile_with(&b, &["sip_threshold_soft,1,percent,"]);
    let mut n = b.connected();
    n.open_standalone_profile("standalone.csv").unwrap();
    assert_eq!(chain_warnings(&n).len(), 1);
    assert!(!pref_of(&n, "sip_threshold_soft").problems.is_empty());
    assert!(matches!(
        n.save(true),
        Err(CoreError::Profile(ProfileError::Order(_)))
    ));
    n.reset_pref("sip_threshold_soft", PrefScope::Game).unwrap();
    assert!(pref_of(&n, "sip_threshold_soft").problems.is_empty());
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
}

#[test]
fn editing_the_controller_value_while_another_profile_inherits_it_is_reported_on_opening_that_other()
 {
    // With the game open, the controller's soft is raised to 35; the other profile has its own hard of 30.
    let b = Bench::new();
    loose_profile_with(&b, &["sip_puff_threshold,30,percent,"]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold_soft", 35, PrefScope::Controller)
        .unwrap();
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(chain_warnings(&n).is_empty(), "the open game is fine");
    // On opening the other, the notice appears (and saving it refuses).
    n.open_standalone_profile("standalone.csv").unwrap();
    let notices = chain_warnings(&n);
    assert_eq!(notices.len(), 1, "{notices:?}");
    assert!(
        notices[0].starts_with("standalone.csv: ")
            && notices[0].contains("35 %, from the controller")
            && notices[0].contains("30 %, from this game"),
        "{notices:?}"
    );
    assert!(matches!(
        n.save(true),
        Err(CoreError::Profile(ProfileError::Order(_)))
    ));
}

#[test]
fn on_connecting_a_controller_with_another_prefs_csv_the_impossible_chain_is_reported() {
    // Without a controller, a profile is opened with its own hard 12 (all fine: the soft is the factory one). On connecting, the
    // controller brings a `prefs.csv` with soft 20: the open profile can no longer be satisfied.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_SOFT_20)]);
    b.sim().unplug();
    loose_profile_with(&b, &["sip_puff_threshold,12,percent,"]);
    let mut n = b.core();
    n.poll();
    n.open_standalone_profile("standalone.csv").unwrap();
    assert!(chain_warnings(&n).is_empty());
    b.sim().plug_in();
    let notifications = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    let notices: Vec<_> = logs(&notifications)
        .into_iter()
        .filter(|(level, t)| level == "warn" && t.contains("discards the thresholds"))
        .collect();
    assert_eq!(notices.len(), 1, "{notifications:?}");
    assert!(notices[0].1.starts_with("standalone.csv: "), "{notices:?}");
    assert!(!pref_of(&n, "sip_puff_threshold_soft").problems.is_empty());
    assert!(matches!(
        n.save(true),
        Err(CoreError::Profile(ProfileError::Order(_)))
    ));
}

// -------------------------------------- round 1: the prefs.csv of a controller that arrives later
//
// Editing a profile without a controller and connecting one with its own `prefs.csv` must not reset the controller's default value
// to the factory one on saving: the controller's is adopted while keeping what was changed here, and confirmation is only asked if the same
// value was changed that the controller has different.

/// The value of `name` in the `prefs.csv` stored by the controller (`None` if it has no such row).
fn in_controller_prefs(b: &Bench, name: &str) -> Option<String> {
    let prefs = String::from_utf8(b.sim().flash().get("prefs.csv")?.clone()).unwrap();
    prefs
        .lines()
        .find_map(|l| l.strip_prefix(&format!("{name},")))
        .map(|rest| rest.split(',').next().unwrap_or("").to_owned())
}

#[test]
fn editing_a_profile_without_a_controller_and_connecting_one_with_its_own_prefs_does_not_reset_it_on_saving()
 {
    // The reviewer's scenario: the controller has a hard of 50; it is unplugged; a game is opened and only one
    // button and the sensitivity *of the game* are changed; the controller is connected; it is saved.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_pref("sip_puff_threshold_soft", 12, PrefScope::Game)
        .unwrap();
    b.sim().plug_in();
    let notices = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    // The controller's was adopted: the view shows its 50 as "from the controller", not a factory 40.
    let hard = pref_of(&n, "sip_puff_threshold");
    assert_eq!(
        (hard.value, hard.origin, hard.controller_value),
        (50, PrefOrigin::Controller, 50)
    );
    let soft = pref_of(&n, "sip_puff_threshold_soft");
    assert_eq!((soft.value, soft.origin), (12, PrefOrigin::Game));
    // And it is said, without alarm: there is nothing that will be overwritten.
    let log = logs(&notices);
    assert!(
        log.iter()
            .any(|(level, t)| level == "info" && t.contains("the controller's preferences")),
        "{log:?}"
    );
    assert!(
        log.iter()
            .all(|(level, t)| level != "warn" || !t.contains("saving will use the app's")),
        "{log:?}"
    );
    // Saving asks for no confirmation and leaves the controller's `prefs.csv` as it was.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert!(text_on_disk(&b, "new.csv").contains("sip_puff_threshold_soft,12"));
}

#[test]
fn a_controller_value_changed_without_a_controller_and_a_different_one_on_the_controller_merge_without_asking()
 {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    n.poll();
    assert_eq!(pref_of(&n, "sip_puff_threshold").controller_value, 50);
    assert_eq!(pref_of(&n, "sip_puff_maximum").controller_value, 90);
    assert!(n.has_changes());
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_maximum").as_deref(),
        Some("90")
    );
}

#[test]
fn if_the_same_controller_value_was_changed_here_and_differs_on_the_controller_it_asks_to_confirm_before_overwriting_it()
 {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    let notices = n.poll();
    // It is stated clearly in the log, with both values.
    let notice = logs(&notices)
        .into_iter()
        .find(|(level, t)| level == "warn" && t.contains("saving will use the app's"))
        .expect("the conflict notice");
    assert!(
        notice.1.contains("Hard threshold (sip and puff)")
            && notice.1.contains("50 on the controller")
            && notice.1.contains("45 here"),
        "{notice:?}"
    );
    // The view still shows what is here (it is what would be saved).
    assert_eq!(pref_of(&n, "sip_puff_threshold").controller_value, 45);
    // Saving without confirming writes nothing and asks for it, saying what is overwritten.
    let before = b.flash();
    let r = n.save(false).unwrap();
    let SaveOutcome::NeedsConfirmation { replaces, reason } = r else {
        panic!("{r:?}")
    };
    assert_eq!(replaces, "prefs.csv");
    assert_eq!(reason, hard_conflict());
    assert_eq!(b.flash(), before);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert!(n.has_changes(), "nothing was lost");
    // Confirmed, what is here is saved.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("45")
    );
    // And there is nothing left to confirm.
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
}

#[test]
fn discarding_the_conflict_leaves_the_controllers_prefs_csv() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    n.poll();
    n.discard().unwrap();
    assert!(!n.has_changes());
    assert_eq!(pref_of(&n, "sip_puff_threshold").controller_value, 50);
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
}

#[test]
fn resetting_a_preference_is_also_tried_live_on_the_controller() {
    // "Every edit is tried live" also holds for resetting, in both scopes.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 50, PrefScope::Game)
        .unwrap();
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    let before = b.sent_count();
    n.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    assert_eq!(written(&b.sent_from(before)), ["new.csv"]);
    let before = b.sent_count();
    n.reset_pref("sip_puff_maximum", PrefScope::Controller)
        .unwrap();
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv"]);
    // What changes nothing sends nothing.
    let before = b.sent_count();
    n.reset_pref("sip_puff_maximum", PrefScope::Controller)
        .unwrap();
    assert!(written(&b.sent_from(before)).is_empty());
}

// ------------------------- the conflict survives an odd controller

/// A core with a `prefs.csv` conflict already made: the controller has the hard at 50 and here, without a controller, it was set to 45.
/// In the end the controller is connected.
fn with_the_hard_conflict(b: &Bench) -> Core {
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    n.poll();
    n
}

/// Waits for the core to see that the controller was unplugged.
fn until_disconnection_seen(n: &mut Core) {
    let end = Instant::now() + Duration::from_secs(3);
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        n.poll();
        thread::sleep(Duration::from_millis(10));
    }
}

/// The controller is unplugged, someone changes its `prefs.csv` and it is plugged in again: the core connects to it.
fn controller_returns_with(b: &Bench, n: &mut Core, prefs: &[u8]) {
    b.sim().unplug();
    until_disconnection_seen(n);
    b.sim().plug_in();
    let (s, _ev) = Session::open(Box::new(SimTransport::new(b.sim.clone()))).unwrap();
    s.stage("prefs.csv", prefs).unwrap();
    s.commit().unwrap();
    drop(s);
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
}

#[test]
fn an_unreadable_prefs_csv_between_two_connections_does_not_lose_the_conflict() {
    // With the `Preferences` sheet missing (it reads as text, but is not a `prefs.csv`) and with binary garbage.
    for noise in [
        b"this is not a QuadStick prefs.csv".as_slice(),
        b"\0\0\0 binary garbage \0".as_slice(),
    ] {
        let b = Bench::new();
        let mut n = with_the_hard_conflict(&b);
        controller_returns_with(&b, &mut n, noise);
        // And it comes back with the good one.
        controller_returns_with(&b, &mut n, PREFS_50.as_bytes());
        let r = n.save(false).unwrap();
        assert!(
            matches!(&r, SaveOutcome::NeedsConfirmation { replaces, .. } if replaces == "prefs.csv"),
            "{noise:?}: {r:?}"
        );
        assert_eq!(
            in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
            Some("50")
        );
    }
}

#[test]
fn a_controller_without_prefs_csv_does_not_drag_along_the_conflict_with_anothers_values() {
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    // Another controller, factory: without any file.
    b.sim().unplug();
    until_disconnection_seen(&mut n);
    *lock(&b.sim) = Simulator::new(SimConfig::default());
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("45")
    );
}

#[test]
fn the_notice_of_adopting_the_controllers_prefs_csv_says_the_right_thing_in_each_case() {
    // "The controller's preferences are used" is half true if changes made here are kept.
    let infos = |n: &Core| -> Vec<String> {
        n.recent_log(100)
            .into_iter()
            .filter(|e| e.level == "info" && e.text.contains("the controller's preferences"))
            .map(|e| e.text)
            .collect()
    };
    let simple = "the controller's preferences (its sensitivity) are used for the open profile";
    // With nothing to keep.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    b.sim().plug_in();
    n.poll();
    assert_eq!(infos(&n), [simple]);
    // With a kept change: it says so, and does not plainly say that the controller's are used.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    n.poll();
    let said = infos(&n);
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(
        said[0].contains("except the changes made here") && said[0].contains("sip_puff_maximum"),
        "{said:?}"
    );
    assert!(!said.contains(&simple.to_owned()));
    // With a conflict: the notice is the `warn` with the two values, not an "are used" that is not true.
    let b = Bench::new();
    let n = with_the_hard_conflict(&b);
    assert!(infos(&n).is_empty(), "{:?}", infos(&n));
}

#[test]
fn a_value_changed_after_a_cut_off_save_that_did_arrive_is_not_a_conflict() {
    // The `commit` reaches the controller, the cable is cut, the same value is changed without a controller and
    // it is connected again. What the controller saved (55) was seen by whoever edits (58): there is nothing to confirm.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 55, PrefScope::Controller)
        .unwrap();
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    until_disconnection_seen(&mut n);
    n.set_pref("sip_puff_threshold", 58, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    let notices = n.poll();
    assert!(
        logs(&notices)
            .iter()
            .all(|(level, t)| level != "warn" || !t.contains("saving will use the app's")),
        "{notices:?}"
    );
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("55")
    );
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("58")
    );
}

// ---------------- two questions, one after the other

/// The controller stores another game's profile (`old.csv`) and a `prefs.csv` with the hard at 50; without a controller the
/// controller's hard was set to 45 in another game; in the end the controller is connected. Saving has TWO things to confirm.
fn with_other_profile_and_prefs_conflict(b: &Bench) -> Core {
    b.in_flash(&[("old.csv", OLD), ("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    n
}

/// The hard-threshold conflict of these tests: 50 on the controller, 45 here.
fn hard_conflict() -> ConfirmReason {
    ConfirmReason::ControllerPrefs {
        conflicts: vec![app_core::PrefConflict {
            name: "sip_puff_threshold".into(),
            controller: 50,
            app: 45,
        }],
    }
}

fn asks(r: &SaveOutcome) -> (&str, &ConfirmReason) {
    match r {
        SaveOutcome::NeedsConfirmation { replaces, reason } => (replaces, reason),
        other => panic!("it should have asked to confirm and gave {other:?}"),
    }
}

#[test]
fn replacing_another_profile_and_overwriting_the_controllers_prefs_csv_are_two_confirmations_in_a_row()
 {
    let b = Bench::new();
    let mut n = with_other_profile_and_prefs_conflict(&b);
    let before = b.flash();
    // First, the usual one: replacing the controller's profile.
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "old.csv", "{r:?}");
    // Confirmed, it is not saved yet: the `prefs.csv` one is missing, which says what is overwritten.
    let r = n.save(true).unwrap();
    let (replaces, reason) = asks(&r);
    assert_eq!(replaces, "prefs.csv");
    assert_eq!(reason, &hard_conflict());
    assert_eq!(b.flash(), before, "nothing has been written");
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    // With the second confirmed, it is saved: it replaces the other profile and puts what is here.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("45")
    );
    assert!(!b.flash().contains(&"old.csv".to_owned()));
    assert!(b.flash().contains(&"new.csv".to_owned()));
}

#[test]
fn if_the_second_confirmation_is_backed_out_of_the_next_save_starts_over() {
    let b = Bench::new();
    let mut n = with_other_profile_and_prefs_conflict(&b);
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "old.csv");
    let r = n.save(true).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv");
    // "Go back": nothing else is called. On pressing "Save" again it is asked from the beginning.
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "old.csv", "{r:?}");
    let r = n.save(true).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv", "{r:?}");
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
}

#[test]
fn with_a_single_thing_to_confirm_it_asks_once() {
    // Only `prefs.csv` (the controller stores no other profile): one question and save.
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv");
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    // Only the other profile: as always.
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "old.csv");
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
}

#[test]
fn a_confirmed_save_without_a_prior_question_confirms_everything_and_drags_along_no_old_questions()
{
    // The state of "what was asked" belongs to each save. First a save that only asks to replace the profile...
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD), ("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "old.csv");
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    // ...and then a `prefs.csv` conflict appears (without a controller the value is changed and the controller comes back with another).
    b.sim().unplug();
    until_disconnection_seen(&mut n);
    n.set_pref("sip_puff_threshold", 47, PrefScope::Controller)
        .unwrap();
    controller_returns_with(&b, &mut n, PREFS_50.replace(",50,", ",60,").as_bytes());
    assert!(
        n.recent_log(100)
            .iter()
            .any(|e| e.level == "warn" && e.text.contains("60 on the controller, 47 here")),
        "there has to be a conflict"
    );
    // A `save(true)` with no question before confirms everything: the previous save's does not count.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("47")
    );
}

// ------------------ what is unsaved is told by the core, not the interface
//
// `ProfileView::profile_dirty` and `ProfileView::controller_dirty` split what `has_changes` adds up. The interface uses them to
// say **what** is not saved and does not compare with its own copy of what was saved (with a controller that arrived later with a
// `prefs.csv` that was not the factory one, the dialog named "the controller's default values" when only
// the profile had been edited).

/// `(profile_dirty, controller_dirty)` of the view, checking that together they say the same as `has_changes`.
fn unsaved(n: &Core) -> (bool, bool) {
    let v = n.view().expect("there is an open profile");
    assert_eq!(
        v.profile_dirty || v.controller_dirty,
        n.has_changes(),
        "profile_dirty and controller_dirty have to add up to has_changes: {:?}",
        (v.profile_dirty, v.controller_dirty)
    );
    (v.profile_dirty, v.controller_dirty)
}

#[test]
fn the_view_splits_what_is_unsaved_between_the_profile_and_the_controller_values() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(unsaved(&n), (false, false));
    // A row: the profile's.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(unsaved(&n), (true, false));
    // This game's sensitivity: also the profile's (it is a row of its sheet).
    n.set_pref("sip_puff_threshold", 45, PrefScope::Game)
        .unwrap();
    assert_eq!(unsaved(&n), (true, false));
    // The controller's default value: that of `prefs.csv`.
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    assert_eq!(unsaved(&n), (true, true));
    // Saving leaves everything saved.
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(unsaved(&n), (false, false));
    // Only `prefs.csv`.
    n.set_pref("sip_puff_maximum", 80, PrefScope::Controller)
        .unwrap();
    assert_eq!(unsaved(&n), (false, true));
    // And discarding throws it away.
    n.discard().unwrap();
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn an_advanced_setting_belongs_to_the_profile() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_advanced("ps1.puff.soft", 7.5).unwrap();
    assert_eq!(unsaved(&n), (true, false));
    n.discard().unwrap();
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn without_a_controller_it_is_split_the_same() {
    let b = Bench::new();
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    assert_eq!(unsaved(&n), (false, false));
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(unsaved(&n), (true, false));
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    assert_eq!(unsaved(&n), (true, true));
}

#[test]
fn a_controller_arriving_later_with_other_values_does_not_dirty_the_controller_values() {
    // The failure: the profile is edited without a controller, a controller arrives with a `prefs.csv` that is not the factory one and
    // the core adopts it. Only the profile is unsaved; before, the interface read the change in the values as its own.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(unsaved(&n), (true, false));
    b.sim().plug_in();
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert_eq!(pref_of(&n, "sip_puff_threshold").controller_value, 50);
    assert_eq!(unsaved(&n), (true, false));
    // Saving does not touch the controller's `prefs.csv`.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn a_controller_arriving_later_with_nothing_edited_leaves_nothing_unsaved() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    b.sim().plug_in();
    n.poll();
    assert_eq!(pref_of(&n, "sip_puff_threshold").controller_value, 50);
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn a_controller_value_changed_without_a_controller_and_kept_when_it_arrives_dirties_the_controller()
{
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    b.sim().unplug();
    let mut n = b.core();
    n.poll();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    b.sim().plug_in();
    n.poll();
    assert_eq!(unsaved(&n), (false, true));
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn a_conflict_with_the_controller_still_belongs_to_the_controller_values_until_confirmed() {
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    assert_eq!(unsaved(&n), (false, true));
    // Asking does not change what is unsaved.
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv");
    assert_eq!(unsaved(&n), (false, true));
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn with_the_profile_and_a_conflict_both_things_are_unsaved() {
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(unsaved(&n), (true, true));
}

#[test]
fn an_imported_profile_is_unsaved_even_if_it_was_not_edited() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // With the profile already saved as the app writes it, exporting and importing it gives the same text.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    let outside = b.tmp.path().join("exported.csv");
    n.export_profile(&outside, Format::Csv).unwrap();
    n.import_profile(&outside, None).unwrap();
    // The same was imported as there was: the working copy does not differ from the disk, but what was imported is not saved.
    assert_eq!(unsaved(&n), (true, false));
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn what_the_controller_tries_without_own_changes_is_the_unsaved_profile() {
    let b = Bench::new();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(unsaved(&n), (false, false));
    n.try_on_controller().unwrap();
    assert_eq!(unsaved(&n), (true, false));
    n.discard().unwrap();
    assert_eq!(unsaved(&n), (false, false));
    // With a `prefs.csv` change already made, trying moves nothing: it is still one of the controller's values.
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    n.try_on_controller().unwrap();
    assert_eq!(unsaved(&n), (false, true));
}

#[test]
fn a_value_changed_after_a_cut_off_save_that_did_arrive_is_a_change_over_what_is_saved() {
    // The `commit` reaches the controller (55), the cable is cut and the same value (58) is changed without a controller: what was saved is the base.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 55, PrefScope::Controller)
        .unwrap();
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    until_disconnection_seen(&mut n);
    n.set_pref("sip_puff_threshold", 58, PrefScope::Controller)
        .unwrap();
    assert_eq!(unsaved(&n), (false, true));
    b.sim().plug_in();
    n.poll();
    // What was saved is already on the controller and the only unsaved thing is the `prefs.csv` 58.
    assert_eq!(unsaved(&n), (false, true));
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(unsaved(&n), (false, false));
}

// ------------- "Keep the controller's values" (the API): the third way out of the `prefs.csv` dialog

/// The informational log notices that talk about the controller's default values.
fn default_value_infos(n: &Core) -> Vec<String> {
    n.recent_log(100)
        .into_iter()
        .filter(|e| e.level == "info" && e.text.contains("default values"))
        .map(|e| e.text)
        .collect()
}

/// The value of the sip hard (`pref.controller_value`) in the core's view.
fn controller_hard(n: &Core) -> i64 {
    n.view()
        .expect("there is an open profile")
        .prefs
        .iter()
        .find(|p| p.name == "sip_puff_threshold")
        .expect("the sip's hard threshold")
        .controller_value
}

#[test]
fn keep_controller_values_leaves_its_value_and_saving_no_longer_asks_or_overwrites_it() {
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv", "{r:?}");
    assert!(unsaved(&n).1);
    let v = n.keep_controller_values().unwrap();
    assert!(
        !v.controller_dirty,
        "the controller values are now the controller's"
    );
    assert_eq!(controller_hard(&n), 50);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50"),
        "nothing has been written to the controller"
    );
    // Without questions, what remains is saved (the profile), and the controller's value stays the controller's.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn keep_controller_values_after_the_two_questions_saves_without_asking_again() {
    let b = Bench::new();
    let mut n = with_other_profile_and_prefs_conflict(&b);
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "old.csv", "{r:?}");
    // Replacing the profile confirmed: now the `prefs.csv` one, and keeping the controller's is chosen.
    let r = n.save(true).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv", "{r:?}");
    n.keep_controller_values().unwrap();
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert!(!b.flash().contains(&"old.csv".to_owned()));
    assert!(b.flash().contains(&"new.csv".to_owned()));
}

#[test]
fn keep_controller_values_does_not_confirm_replacing_the_controllers_profile() {
    // Keeping is chosen before having confirmed replacing the profile (the `prefs.csv` dialog only opens if there is no other
    // profile to replace, but a later `save(false)` must still ask about it if it has appeared).
    let b = Bench::new();
    let mut n = with_other_profile_and_prefs_conflict(&b);
    let before = b.flash();
    n.keep_controller_values().unwrap();
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "old.csv", "{r:?}");
    assert_eq!(b.flash(), before, "nothing has been written");
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
}

#[test]
fn keep_controller_values_without_conflicts_changes_and_sends_nothing() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    let view_before = n.view().unwrap();
    let v = n.keep_controller_values().unwrap();
    assert_eq!(v, view_before);
    assert!(written(&b.sent_from(before)).is_empty());
    // With any edit of the controller's values that collides with nothing, it does not touch it either.
    n.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    let with_change = n.view().unwrap();
    assert_eq!(n.keep_controller_values().unwrap(), with_change);
    assert_eq!(unsaved(&n), (false, true));
}

#[test]
fn keep_controller_values_without_an_open_profile_gives_the_usual_error() {
    let b = Bench::new();
    let mut n = b.connected();
    let r = n.keep_controller_values();
    assert!(matches!(r, Err(CoreError::NoOpenProfile)), "{r:?}");
}

#[test]
fn keep_controller_values_also_resolves_the_conflict_that_survived_a_returning_controller() {
    // The controller comes back with the same `prefs.csv` and the conflict is still there; keeping the controller's resolves it for good.
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    controller_returns_with(&b, &mut n, PREFS_50.as_bytes());
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv", "{r:?}");
    n.keep_controller_values().unwrap();
    // Another round trip of the controller with the same thing: nothing to confirm, nothing to save of `prefs.csv`.
    controller_returns_with(&b, &mut n, PREFS_50.as_bytes());
    assert_eq!(controller_hard(&n), 50);
    assert!(!unsaved(&n).1);
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
}

#[test]
fn a_cut_off_save_after_keep_controller_values_leaves_neither_a_conflict_nor_a_local_value() {
    // The `commit` reaches the controller, the cable is cut and the controller comes back: what was saved carries the controller's value (50) and there is
    // nothing to confirm or to save extra.
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    n.keep_controller_values().unwrap();
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    until_disconnection_seen(&mut n);
    b.sim().plug_in();
    n.poll();
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert_eq!(controller_hard(&n), 50);
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(
        in_controller_prefs(&b, "sip_puff_threshold").as_deref(),
        Some("50")
    );
    assert_eq!(unsaved(&n), (false, false));
}

#[test]
fn keep_controller_values_records_it_in_the_log() {
    let b = Bench::new();
    let mut n = with_the_hard_conflict(&b);
    n.keep_controller_values().unwrap();
    let said = default_value_infos(&n);
    assert!(
        said.iter()
            .any(|t| t.contains("the controller's default values are kept")
                && t.contains("50 on the controller, 45 here")),
        "{said:?}"
    );
    // Without conflicts there is nothing to count.
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = default_value_infos(&n).len();
    n.keep_controller_values().unwrap();
    assert_eq!(default_value_infos(&n).len(), before);
}

#[test]
fn keep_controller_values_is_tried_live_like_any_other_edit() {
    // With the controller connected, what is here (45) is being tried on the controller. The controller comes back with another value (60): conflict.
    // Keeping the controller's changes what is tried: the controller has to stop running the 45.
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let prefs_60 = PREFS_50.replace("sip_puff_threshold,50", "sip_puff_threshold,60");
    controller_returns_with(&b, &mut n, prefs_60.as_bytes());
    let r = n.save(false).unwrap();
    assert_eq!(asks(&r).0, "prefs.csv", "{r:?}");
    let before = b.sent_count();
    let v = n.keep_controller_values().unwrap();
    assert!(!v.controller_dirty);
    assert_eq!(controller_hard(&n), 60);
    // `prefs.csv` is sent with the controller's value (60), not the 45 that was being tried.
    assert_eq!(written(&b.sent_from(before)), ["prefs.csv"]);
}

// ------------------------------------- what the controller would change for the factory profile

/// A profile without a game with mode 1 opened by `key`, the channel `channel` and whatever is added after it.
fn profile_with(file: &str, key: &str, channel: &str, extra: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.5,,Test\r\n{key},,Mode one\r\n{file}\r\nXBox Outputs,Function,{channel}\r\nA,normal,mp_center_puff\r\n{extra}"
    )
}

/// The three that the `main` firmware discards whole (checked by the review with `qs_load` compiled): a note of
/// 1000 characters in column K (the row ends up at 1021 bytes plus the `\r`… with the `B` one), `profile name` in lowercase
/// and mode 1 over bluetooth. With what each error says.
fn factory() -> [(String, &'static str); 3] {
    [
        (
            profile_with(
                "long.csv",
                "Profile Name",
                "usb",
                &format!("B,normal,mp_center_sip,,,,,,,,{}\r\n", "n".repeat(1000)),
            ),
            "Row 6 is over 1023 bytes",
        ),
        (
            profile_with("lowercase.csv", "profile name", "usb", ""),
            "cell A2 says \"profile name\"",
        ),
        (
            profile_with("bluetooth.csv", "Profile Name", "bluetooth", ""),
            "(cell C4) is \"bluetooth\"",
        ),
    ]
}

/// Opens as a profile without a game the text `text`, stored in the folder under its internal name.
fn opens_standalone(b: &Bench, n: &mut Core, text: &str) -> String {
    let file = text.split("\r\n").nth(2).unwrap().to_owned();
    fs::write(b.paths.profiles.join(&file), text).unwrap();
    n.open_standalone_profile(&file).unwrap();
    file
}

#[test]
fn saving_is_refused_with_a_profile_the_controller_would_swap_for_the_factory_one() {
    for (text, says) in factory() {
        let b = Bench::new();
        b.in_flash(&[("old.csv", OLD)]);
        let mut n = b.connected();
        let file = opens_standalone(&b, &mut n, &text);
        n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
            .unwrap();
        let (view, flash, disk) = (n.view().unwrap(), b.sim().flash().clone(), b.on_disk(&file));
        let before = b.sent_count();
        for confirmed in [false, true] {
            let e = n.save(confirmed).unwrap_err();
            assert!(
                matches!(&e, CoreError::Profile(ProfileError::Format(_)) if e.to_string().contains(says)),
                "{file}: {e:?}"
            );
            assert_eq!(e.kind(), CoreErrorKind::Profile);
            assert!(e.to_string().contains("factory"), "{e}");
        }
        // Nothing has been sent to the controller nor written, and what is unsaved stays the same.
        let sent = b.sent_from(before);
        assert!(written(&sent).is_empty(), "{file}: {sent:?}");
        assert!(!has_command(&sent, "commit"), "{file}: {sent:?}");
        assert_eq!(b.sim().flash(), &flash);
        assert_eq!(b.on_disk(&file), disk);
        assert!(n.has_changes());
        assert_eq!(n.view().unwrap(), view, "{file}: the view does not change");
    }
}

#[test]
fn try_on_controller_is_refused_with_a_profile_the_controller_would_swap_for_the_factory_one() {
    for (text, says) in factory() {
        let b = Bench::new();
        let mut n = b.connected();
        opens_standalone(&b, &mut n, &text);
        let before = b.sent_count();
        let e = n.try_on_controller().unwrap_err();
        assert!(
            matches!(&e, CoreError::Profile(ProfileError::Format(_)) if e.to_string().contains(says)),
            "{e:?}"
        );
        assert_eq!(b.sent_count(), before, "{:?}", b.sent_from(before));
        assert_eq!(b.staged(), Staged::default());
        assert!(!n.has_changes());
    }
}

#[test]
fn opening_a_profile_the_controller_would_swap_for_the_factory_one_says_so_in_the_log() {
    for (text, says) in factory() {
        let b = Bench::new();
        let mut n = b.connected();
        n.poll();
        let file = opens_standalone(&b, &mut n, &text);
        let notices = logs(&n.poll());
        assert!(
            notices.iter().any(|(level, t)| level == "warn"
                && t.starts_with(&format!("{file}: "))
                && t.contains(says)),
            "{notices:?}"
        );
    }
}

#[test]
fn an_edit_the_controller_would_swap_for_the_factory_one_is_not_tried_live() {
    // A note that leaves the row at 1011 bytes; with a 40-character action name in column L, it exceeds 1023.
    let b = Bench::new();
    let mut n = b.connected();
    let text = profile_with("note.csv", "Profile Name", "usb", "").replace(
        "A,normal,mp_center_puff\r\n",
        &format!("A,normal,mp_center_puff,,,,,,,,{}\r\n", "n".repeat(980)),
    );
    opens_standalone(&b, &mut n, &text);
    n.poll();

    // An edit that does not touch it is tried as usual.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(
        b.staged().written,
        ["note.csv".to_owned(), "prefs.csv".to_owned()]
    );

    // The one that makes it long is not sent, and the log says so once.
    let len = "x".repeat(40);
    let before = b.sent_count();
    n.assign(n.revision(), 1, "mp_center_puff", "A", Some(&len))
        .unwrap();
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    assert!(
        written(&b.sent_from(before)).is_empty(),
        "{:?}",
        b.sent_from(before)
    );
    let said: Vec<String> = logs(&n.poll())
        .into_iter()
        .filter(|(level, t)| level == "warn" && t.contains("not tested on the controller"))
        .map(|(_, t)| t)
        .collect();
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(said[0].contains("Row 5 is over 1023 bytes"), "{said:?}");
    assert!(n.save(false).is_err());

    // On reconnecting it is not sent either, nor said again.
    b.sim().unplug();
    let end = Instant::now() + Duration::from_secs(3);
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        n.poll();
        thread::sleep(Duration::from_millis(10));
    }
    b.sim().plug_in();
    let before = b.sent_count();
    let notices = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert!(written(&b.sent_from(before)).is_empty());
    assert!(
        !has_log(&notices, "not tested on the controller"),
        "{notices:?}"
    );
    assert!(
        !has_log(&notices, "tested on the controller again"),
        "{notices:?}"
    );

    // Removing the name makes it short: it is tried again, and saving can now proceed.
    n.assign(n.revision(), 1, "mp_center_puff", "A", None)
        .unwrap();
    assert!(!b.staged().written.is_empty());
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["note.csv", "prefs.csv"]);
}

#[test]
fn importing_a_profile_the_controller_would_swap_for_the_factory_one_marks_it_as_an_error_and_is_not_saved()
 {
    let b = Bench::new();
    let mut n = b.connected();
    let path = b.tmp.path().join("bt.csv");
    fs::write(
        &path,
        profile_with("bt.csv", "Profile Name", "bluetooth", ""),
    )
    .unwrap();
    let before = b.sent_count();
    let report = n.import_profile(&path, None).unwrap();
    assert!(
        report.problems.iter().any(|p| p.is_error
            && p.cell == "C4"
            && p.code
                == profiles::ProblemCode::Mode1Channel {
                    row: 4,
                    channel: "bluetooth".to_owned()
                }
            && p.text().contains("\"bluetooth\"")),
        "{:?}",
        report.problems
    );
    // What was imported is not tried on the controller, and is not saved.
    assert!(written(&b.sent_from(before)).is_empty());
    let e = n.save(false).unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::Format(_))),
        "{e:?}"
    );
    assert!(b.flash().is_empty());
}

// ------------------------------------- a controller prefs.csv that the controller does not read

/// A `prefs.csv` with the sheet opened by `key`, the hard threshold at 45 and that description.
fn odd_prefs(key: &str, description: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.1\r\n{key},,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,45,percent,{description},\r\n"
    )
}

/// The case: a controller `prefs.csv` written by another program and that the controller does not read (the `preferences`
/// sheet in lowercase, a 1000-byte description), plus the two that the app could no longer read (without the sheet, and with a
/// null character). Before, the first two opened and blocked **any** "Save" with a text asking to fix the
/// file by hand; the other two were overwritten without asking. Now the factory values are the starting point, the log says that on
/// saving it will be replaced, and "Save" asks first (`NeedsConfirmation` with `prefs.csv` and no changes to name); once confirmed,
/// the controller ends up with a well-written `prefs.csv` and it is not asked again.
#[test]
fn an_unusable_controller_prefs_csv_is_replaced_on_saving_after_confirming_it() {
    for prefs in [
        odd_prefs("preferences", "hard"),
        odd_prefs("Preferences", &"d".repeat(1000)),
        "QuadStick Configuration,Version 1.1\nThis is not,a sheet\nprefs.csv\n".to_owned(),
        odd_prefs("Preferences", "with\0null"),
    ] {
        let b = Bench::new();
        b.in_flash(&[("prefs.csv", &prefs)]);
        let mut n = b.connected();
        n.poll();
        let v = n.open_game(NEW).unwrap();
        let hard = v
            .prefs
            .iter()
            .find(|p| p.name == "sip_puff_threshold")
            .unwrap();
        assert_eq!(
            (hard.value, hard.origin),
            (40, PrefOrigin::Factory),
            "{prefs:?}"
        );
        // It says so on connecting (if it cannot even be read) or on opening: the whole log.
        let notices = n.recent_log(usize::MAX);
        let said: Vec<&String> = notices
            .iter()
            .filter(|e| e.level == "warn" && e.text.contains("the controller's prefs.csv"))
            .map(|e| &e.text)
            .collect();
        assert!(
            said.iter().any(|t| t.contains("will replace it")),
            "{prefs:?}: {notices:?}"
        );
        for t in &said {
            for no in ["has to", "shorten", "must", "fix it"] {
                assert!(!t.contains(no), "{no}: {t}");
            }
        }

        n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
            .unwrap();
        assert_eq!(
            n.save(false).unwrap(),
            SaveOutcome::NeedsConfirmation {
                replaces: "prefs.csv".to_owned(),
                reason: ConfirmReason::UnusableControllerPrefs
            },
            "{prefs:?}"
        );
        assert_eq!(b.sim().flash()["prefs.csv"], prefs.as_bytes(), "not yet");
        assert_eq!(n.save(true).unwrap(), SaveOutcome::Done, "{prefs:?}");
        let written = String::from_utf8(b.sim().flash()["prefs.csv"].clone()).unwrap();
        assert!(profiles::usable_prefs(&written).is_ok(), "{written}");
        assert!(written.contains("\r\nPreferences,"), "{written}");
        assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);

        // It is now its own: the next "Save" does not ask.
        n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
            .unwrap();
        assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    }
}

/// A controller `prefs.csv` with a U+00A0 at the edge of a value. The controller ignores it today, but the app
/// sends it its `prefs.csv` with every profile (on trying and on saving) and its writer strips the space: from then on the controller applies
/// the 45. 45 is seen as "from the controller" from the moment it is opened, the log says it is read that way, it is sent and saved without the space, and
/// nothing is asked (the controller reads it like the app).
#[test]
fn a_unicode_space_in_the_controllers_prefs_csv_shows_as_the_controller_will_apply_it() {
    let b = Bench::new();
    let prefs = odd_prefs("Preferences", "hard").replace(",45,", ",\"45\u{a0}\",");
    b.in_flash(&[("prefs.csv", &prefs)]);
    let mut n = b.connected();
    n.poll();
    let v = n.open_game(NEW).unwrap();
    let hard = v
        .prefs
        .iter()
        .find(|p| p.name == "sip_puff_threshold")
        .unwrap();
    assert_eq!((hard.value, hard.origin), (45, PrefOrigin::Controller));
    assert!(hard.problems.is_empty(), "{:?}", hard.problems);
    assert!(!v.controller_dirty, "reading it this way is not a change");
    let notes = logs(&n.poll());
    assert!(
        notes.iter().any(|(level, t)| level == "info"
            && t.starts_with("controller prefs.csv: ")
            && t.contains("\"sip_puff_threshold\"")
            && t.contains("U+00A0")),
        "{notes:?}"
    );

    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let written = String::from_utf8(b.sim().flash()["prefs.csv"].clone()).unwrap();
    assert!(written.contains("sip_puff_threshold,45,"), "{written}");
    assert!(!written.contains('\u{a0}'), "{written}");
}

// ------------------------------------- a Unicode space in one of the 12 preferences

/// The case: `sip_threshold` with a U+00A0 after it in the profile sheet. The app showed it as a bad row
/// (0) and the file it writes, without the space, the controller reads as 40; after saving the view stayed the same until
/// reopening. Now 40 is seen from the moment it is opened, the log says so, and saving does not change what is seen.
#[test]
fn a_unicode_space_in_a_profile_preference_shows_as_the_controller_reads_it() {
    let b = Bench::new();
    let mut n = b.connected();
    n.poll();
    let text = profile_with(
        "space.csv",
        "Profile Name",
        "usb",
        "\r\nPreferences,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_threshold,\"40\u{a0}\",percent,,\r\n",
    );
    let file = opens_standalone(&b, &mut n, &text);
    let threshold = |n: &Core| {
        let v = n.view().unwrap();
        let p = v.prefs.iter().find(|p| p.name == "sip_threshold").unwrap();
        (p.value, p.origin, p.problems.clone())
    };
    assert_eq!(threshold(&n), (40, PrefOrigin::Game, vec![]));
    assert!(!n.has_changes(), "reading it this way is not a change");
    let notes = logs(&n.poll());
    assert!(
        notes.iter().any(|(level, t)| level == "info"
            && t.starts_with(&format!("{file}: "))
            && t.contains("\"sip_threshold\"")
            && t.contains("U+00A0")),
        "{notes:?}"
    );

    // It is saved (with any change): the file no longer carries the space and the view still says the same.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(
        !String::from_utf8(b.on_disk(&file))
            .unwrap()
            .contains('\u{a0}')
    );
    assert_eq!(b.sim().flash()[&file], b.on_disk(&file));
    assert_eq!(threshold(&n), (40, PrefOrigin::Game, vec![]));
}

// ------------------------------- a cut-off save and a flash with the same name

/// A save is cut off before the `commit` reaches the controller, and the flash already had **that same file** from an
/// earlier save, with other content (another CRC). On reconnecting, what decides is the CRC, not the name: it was not saved,
/// the controller keeps what it had and the PC is not written (neither with what was expected nor with the controller's). The final review
/// saw that comparing only the name in `PendingSave::met_in` was caught by no test.
#[test]
fn a_cut_off_save_with_the_same_file_and_another_crc_in_the_flash_was_not_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let v1 = b.on_disk("new.csv");
    assert_eq!(b.sim().flash()["new.csv"], v1);

    // Another version, and the save is cut off: the `commit` does not arrive.
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    {
        let mut s = b.sim();
        s.fail_next_commit();
        s.unplug();
    }
    assert!(n.save(true).is_err());
    assert_eq!(
        b.sim().flash()["new.csv"],
        v1,
        "the controller keeps version 1"
    );

    b.sim().plug_in();
    let notices = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidNotSave)),
        "{notices:?}"
    );
    assert!(
        !notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)),
        "{notices:?}"
    );
    // Neither the PC nor the controller change, and what was edited stays unsaved.
    assert_eq!(b.on_disk("new.csv"), v1);
    assert_eq!(b.sim().flash()["new.csv"], v1);
    assert!(n.has_changes());
    assert!(!n.pc_copy_stale());
    let row = |input: &str| {
        n.view().unwrap().modes[0]
            .rows
            .iter()
            .find(|f| f.inputs == [input])
            .unwrap()
            .output
            .clone()
    };
    assert_eq!(
        row("mp_left_sip").as_deref(),
        Some("dpad_S"),
        "what was edited remains"
    );
}

// ------------------------------------------------------------------------- profile slots

/// Any profile called `file`, like another game's that the controller already stores.
fn profile_named(file: &str) -> String {
    OLD.replace("old.csv", file)
}

/// The active slot and the slots the controller stores, according to the state the app shows.
fn state_slots(n: &Core) -> (Option<u8>, Option<Slots>) {
    match n.controller_state() {
        ControllerState::Connected {
            active_slot, slots, ..
        } => (active_slot, slots.map(|r| *r)),
        other => panic!("without a controller: {other:?}"),
    }
}

fn file_of(r: &Slots, n: usize) -> Option<&str> {
    r.slots[n - 1].file.as_deref()
}

#[test]
fn saving_assigns_the_first_free_slot() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    assert_eq!(n.slots(), Some(&Slots::with_defaults()));
    n.open_game(NEW).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 1), Some("new.csv"));
    assert!(b.flash().contains(&"new.csv".to_owned()));
    // The app sees what the controller stores, and its slots have nothing unsaved any more.
    let (active, controller_value) = state_slots(&n);
    assert_eq!(active, Some(1));
    assert_eq!(file_of(&controller_value.unwrap(), 1), Some("new.csv"));
    assert_eq!(file_of(n.slots().unwrap(), 1), Some("new.csv"));
    assert!(!n.unsaved_slots());
    assert_eq!(n.view().unwrap().on_controller, OnController::Saved);
}

#[test]
fn saving_two_profiles_leaves_them_in_different_slots() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.open_game(OTHER).unwrap();
    // The controller's other profile no longer prevents saving: nothing is asked.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 1), Some("new.csv"));
    assert_eq!(file_of(&r, 2), Some("other.csv"));
    let flash = b.flash();
    assert!(flash.contains(&"new.csv".to_owned()) && flash.contains(&"other.csv".to_owned()));
    // The controller runs the last saved one.
    assert_eq!(state_slots(&n).0, Some(2));
    match n.controller_state() {
        ControllerState::Connected { profile, .. } => {
            assert_eq!(profile.as_deref(), Some("other.csv"))
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn assigning_to_an_occupied_slot_asks_to_confirm_and_with_yes_replaces() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.open_game(OTHER).unwrap();
    let before = n.slots().unwrap().clone();
    assert_eq!(
        n.assign_slot("other.csv", 1, false).unwrap(),
        AssignOutcome::NeedsConfirmation {
            occupied_by: "new.csv".into()
        }
    );
    assert_eq!(
        n.slots().unwrap(),
        &before,
        "without confirming nothing changes"
    );
    assert_eq!(
        n.assign_slot("other.csv", 1, true).unwrap(),
        AssignOutcome::Done
    );
    assert!(n.unsaved_slots());
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 1), Some("other.csv"));
    assert_eq!(r.slot_of("new.csv"), None);
    // The replaced one leaves the controller in the same `commit`, but stays on the PC.
    assert!(!b.flash().contains(&"new.csv".to_owned()));
    assert!(b.paths.profiles.join("new.csv").is_file());
    // Names the controller does not accept, and slots that do not exist.
    for bad in [
        "prefs.csv",
        "slots.csv",
        "no_extension",
        &format!("{}.csv", "a".repeat(28)),
    ] {
        assert!(
            matches!(n.assign_slot(bad, 2, true), Err(CoreError::Slots(_))),
            "{bad}"
        );
    }
    assert!(matches!(
        n.assign_slot("other.csv", 6, true),
        Err(CoreError::Slots(_))
    ));
}

#[test]
fn with_all_five_occupied_saving_asks_for_a_slot() {
    let b = Bench::has_slots();
    let names = ["a.csv", "b.csv", "c.csv", "d.csv", "e.csv"];
    let profiles: Vec<String> = names.iter().map(|f| profile_named(f)).collect();
    let mut files: Vec<(&str, &str)> = names
        .iter()
        .zip(&profiles)
        .map(|(f, t)| (*f, t.as_str()))
        .collect();
    let slots = "slot,1,a.csv,0050FF\nslot,2,b.csv,0050FF\nslot,3,c.csv,0050FF\nslot,4,d.csv,0050FF\nslot,5,e.csv,0050FF\n";
    files.push(("slots.csv", slots));
    b.in_flash(&files);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    let before = b.sent_count();
    let occupied: Vec<(u8, String)> = names
        .iter()
        .enumerate()
        .map(|(i, f)| (i as u8 + 1, (*f).to_owned()))
        .collect();
    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsSlot {
            occupied: occupied.clone()
        }
    );
    assert_eq!(b.command_count(before, "commit"), 0, "nothing is saved");
    assert_eq!(b.flash().len(), 6);
    // Without a slot it cannot be tried on the controller.
    assert!(matches!(n.try_on_controller(), Err(CoreError::NoFreeSlot)));
    // The interface chooses 3 and saves again.
    assert_eq!(
        n.assign_slot("new.csv", 3, true).unwrap(),
        AssignOutcome::Done
    );
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 3), Some("new.csv"));
    let flash = b.flash();
    assert!(!flash.contains(&"c.csv".to_owned()), "{flash:?}");
    for f in ["a.csv", "b.csv", "d.csv", "e.csv", "new.csv"] {
        assert!(flash.contains(&f.to_owned()), "{f}: {flash:?}");
    }
}

#[test]
fn saving_writes_profile_and_slots_in_a_single_commit() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let before = b.sent_count();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.command_count(before, "commit"), 1);
    // What was tried live with the edit already carried the profile and its `slots.csv`.
    let all = b.sent_from(0);
    let commit = all
        .iter()
        .position(|l| l.contains("\"cmd\":\"commit\""))
        .unwrap();
    let before_commit = written(&all[..commit]);
    assert!(
        before_commit.contains(&"new.csv".to_owned()),
        "{before_commit:?}"
    );
    assert!(
        before_commit.contains(&"slots.csv".to_owned()),
        "{before_commit:?}"
    );
    // And they go into the flash together.
    let flash = b.flash();
    assert!(flash.contains(&"new.csv".to_owned()) && flash.contains(&"slots.csv".to_owned()));
}

#[test]
fn changing_the_gesture_is_saved_in_slots_csv_and_the_colour_comes_out_yellow() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.set_gesture(3000, GestureDirection::Sip).unwrap();
    assert!(matches!(
        n.set_gesture(499, GestureDirection::Puff),
        Err(CoreError::Slots(_))
    ));
    assert!(n.unsaved_slots());
    let v = n.slots_view().unwrap();
    assert!(v.unsaved);
    // What the controller stores does not change yet (the colour already came out yellow on saving the profile).
    assert_eq!(
        state_slots(&n).1.unwrap().slots[0].color,
        [0xFF, 0xD0, 0x00]
    );
    let before = b.sent_count();
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    assert_eq!(written(&b.sent_from(before)), ["slots.csv"]);
    assert_eq!(b.command_count(before, "commit"), 1);
    let text = String::from_utf8(b.sim().flash()["slots.csv"].clone()).unwrap();
    assert!(text.contains("slot,1,new.csv,FFD000\n"), "{text}");
    assert!(
        text.contains("hold_ms,3000\n") && text.contains("direction,sip\n"),
        "{text}"
    );
    assert!(!n.unsaved_slots());
    assert_eq!(
        state_slots(&n).1.unwrap().slots[0].color,
        [0xFF, 0xD0, 0x00]
    );
    // Without changes, saving the slots does not talk to the controller.
    let before = b.sent_count();
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.sent_count(), before);
}

#[test]
fn the_slot_event_updates_the_active_slot() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.open_game(OTHER).unwrap();
    n.save(false).unwrap();
    assert_eq!(state_slots(&n).0, Some(2));
    n.poll();
    // The side-tube gesture: the controller moves to the next slot with a profile (the 1st) and announces it.
    let lines = b.sim().switch_gesture();
    assert!(!lines.is_empty());
    lock(&b.faults.inject).extend(lines);
    let t0 = Instant::now();
    let mut notices = Vec::new();
    while state_slots(&n).0 != Some(1) {
        assert!(t0.elapsed() < Duration::from_secs(3), "no slot event");
        thread::sleep(Duration::from_millis(20));
        notices.extend(n.poll());
    }
    notices.extend(n.poll());
    assert!(
        notices.iter().any(|a| matches!(
            a,
            Notification::Controller(ControllerState::Connected {
                active_slot: Some(1),
                ..
            })
        )),
        "the UI finds out: {notices:?}"
    );
    match n.controller_state() {
        ControllerState::Connected { profile, .. } => {
            assert_eq!(profile.as_deref(), Some("new.csv"))
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn the_slot_0_event_leaves_the_app_without_an_active_slot() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.poll();
    assert_eq!(state_slots(&n).0, Some(1));
    // The controller announces that the active one dropped to none (e.g. a commit that emptied it), without the app polling `status`.
    lock(&b.faults.inject).push(
        "{\"ev\":\"slot\",\"n\":0}
"
        .to_owned(),
    );
    let t0 = Instant::now();
    let mut notices = Vec::new();
    while state_slots(&n).0.is_some() {
        assert!(t0.elapsed() < Duration::from_secs(3), "no slot event");
        thread::sleep(Duration::from_millis(20));
        notices.extend(n.poll());
    }
    assert!(
        notices.iter().any(|a| matches!(
            a,
            Notification::Controller(ControllerState::Connected {
                active_slot: None,
                ..
            })
        )),
        "the UI finds out: {notices:?}"
    );
}

#[test]
fn live_editing_does_not_resend_the_old_slot() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.open_game(OTHER).unwrap();
    n.save(false).unwrap();
    // The profile of slot 1 is edited: the first edit takes the controller to it.
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.poll();
    assert_eq!(state_slots(&n).0, Some(1));
    // The side-tube gesture moves it to slot 2 and announces it with the `slot` event.
    lock(&b.faults.inject).extend(b.sim().switch_gesture());
    let t0 = Instant::now();
    while state_slots(&n).0 != Some(2) {
        assert!(t0.elapsed() < Duration::from_secs(3), "no slot event");
        thread::sleep(Duration::from_millis(20));
        n.poll();
    }
    // Another live edit: it does not send the old slot, and the controller stays on 2.
    let before = b.sent_count();
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    let sent = b.sent_from(before);
    assert!(
        !sent.iter().any(|l| l.contains("\"cmd\":\"slot\"")),
        "{sent:?}"
    );
    assert_eq!(state_slots(&n).0, Some(2));
}

#[test]
fn a_change_of_chosen_slot_is_sent_even_if_the_active_one_lags_behind() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.open_game(OTHER).unwrap();
    n.save(false).unwrap();
    // The profile of slot 1 is edited: the app chooses it and the controller goes to it.
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.poll();
    assert_eq!(state_slots(&n).0, Some(1));
    // The app's active one is behind the controller: the last `slot` event read says 3, and the controller has already
    // moved on from there without the app having read the next one.
    lock(&b.faults.inject).push(
        "{\"ev\":\"slot\",\"n\":3}
"
        .to_owned(),
    );
    let t0 = Instant::now();
    while state_slots(&n).0 != Some(3) {
        assert!(t0.elapsed() < Duration::from_secs(3), "no slot event");
        thread::sleep(Duration::from_millis(20));
        n.poll();
    }
    // The app moves the profile it edits to slot 3 (free): it has to send `slot 3`.
    n.assign_slot("new.csv", 3, false).unwrap();
    let before = b.sent_count();
    n.assign(n.revision(), 1, "mp_left_sip", "dpad_S", None)
        .unwrap();
    let sent = b.sent_from(before);
    assert!(
        sent.iter()
            .any(|l| l.contains("\"cmd\":\"slot\"") && l.contains("\"n\":3")),
        "{sent:?}"
    );
}

#[test]
fn activate_slot_sends_the_slot_command() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.open_game(OTHER).unwrap();
    n.save(false).unwrap();
    let before = b.sent_count();
    n.activate_slot(1).unwrap();
    assert!(
        b.sent_from(before)
            .iter()
            .any(|l| l.contains("\"cmd\":\"slot\"") && l.contains("\"n\":1")),
        "{:?}",
        b.sent_from(before)
    );
    assert_eq!(state_slots(&n).0, Some(1));
    // An empty slot: the controller says no. One that does not exist is not asked for.
    assert!(matches!(n.activate_slot(4), Err(CoreError::Link(_))));
    let before = b.sent_count();
    assert!(matches!(n.activate_slot(9), Err(CoreError::Slots(_))));
    assert_eq!(b.sent_count(), before);
    assert_eq!(state_slots(&n).0, Some(1));
}

#[test]
fn an_old_controller_saves_as_before_and_shows_no_slots() {
    let b = Bench::no_slots();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    assert_eq!(state_slots(&n), (None, None));
    assert_eq!(n.slots(), None);
    assert_eq!(n.slots_view(), None);
    assert!(matches!(
        n.assign_slot("new.csv", 1, false),
        Err(CoreError::NoSlots)
    ));
    assert!(matches!(n.activate_slot(1), Err(CoreError::NoSlots)));
    assert!(matches!(n.save_slots(false), Err(CoreError::NoSlots)));
    n.open_game(NEW).unwrap();
    assert!(matches!(
        n.view().unwrap().on_controller,
        OnController::Other { .. }
    ));
    let before = b.sent_count();
    // The usual "Switching profile" flow: the other profile is asked about and replaced.
    assert_eq!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "old.csv".into(),
            reason: ConfirmReason::OtherProfile { name: "old".into() },
        }
    );
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.flash(), ["new.csv", "prefs.csv"]);
    let sent = b.sent_from(before);
    assert!(has_command(&sent, "stage_rm"), "{sent:?}");
    assert!(!has_command(&sent, "slot"), "{sent:?}");
    assert!(!written(&sent).contains(&"slots.csv".to_owned()));
    assert_eq!(n.view().unwrap().on_controller, OnController::Saved);
}

#[test]
fn on_controller_with_the_profile_in_slot_3_is_saved() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(n.view().unwrap().on_controller, OnController::NoSlot);
    assert_eq!(
        n.assign_slot("new.csv", 3, false).unwrap(),
        AssignOutcome::Done
    );
    // Assigned in the app but not saved: the controller does not have it in any slot.
    assert_eq!(n.view().unwrap().on_controller, OnController::NoSlot);
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(file_of(&b.slots_in_flash(), 3), Some("new.csv"));
    assert_eq!(file_of(&state_slots(&n).1.unwrap(), 3), Some("new.csv"));
    assert_eq!(n.view().unwrap().on_controller, OnController::Saved);
    // It is edited: it is another version than its slot's... while it is tried, it is the one that runs.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.view().unwrap().on_controller, OnController::Trying);
}

#[test]
fn on_controller_without_a_slot_is_slotless() {
    let b = Bench::has_slots();
    b.in_flash(&[("old.csv", OLD), ("slots.csv", "slot,1,old.csv,0050FF\n")]);
    let mut n = b.connected();
    assert_eq!(file_of(&state_slots(&n).1.unwrap(), 1), Some("old.csv"));
    n.open_game(NEW).unwrap();
    // Another profile on the controller is no longer "Another profile": this one is in no slot.
    assert_eq!(n.view().unwrap().on_controller, OnController::NoSlot);
    // And saving does not ask about the other profile: it goes to the first free one and the other stays.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 1), Some("old.csv"));
    assert_eq!(file_of(&r, 2), Some("new.csv"));
    assert!(b.flash().contains(&"old.csv".to_owned()));
}

#[test]
fn with_slots_a_cut_off_save_is_resolved_on_reconnecting_with_its_slots_csv() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let disk_before = b.on_disk("new.csv");
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    assert_eq!(b.flash(), ["new.csv", "prefs.csv", "slots.csv"]);
    assert_eq!(b.on_disk("new.csv"), disk_before);
    b.sim().plug_in();
    let notices = n.poll();
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)),
        "the slots.csv that was written counts towards knowing if it was saved: {notices:?}"
    );
    assert_eq!(b.on_disk("new.csv"), b.sim().flash()["new.csv"]);
    assert_eq!(file_of(&state_slots(&n).1.unwrap(), 1), Some("new.csv"));
    assert!(!n.has_changes() && !n.unsaved_slots());
}

#[test]
fn with_slots_a_busy_commit_changes_nothing() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    b.sim().fail_next_commit();
    assert!(matches!(n.save(false), Err(CoreError::Link(_))));
    assert!(b.flash().is_empty());
    assert!(n.has_changes());
    assert_eq!(state_slots(&n).1, Some(Slots::with_defaults()));
    // It is retried and everything goes in together.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(file_of(&b.slots_in_flash(), 1), Some("new.csv"));
}

#[test]
fn saving_slots_does_not_write_a_profile_the_controller_lacks_and_respects_what_is_being_tried() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    // `other.csv` is not yet on the controller: its assignment stays pending in the app.
    n.assign_slot("other.csv", 4, false).unwrap();
    // And an edit of `new.csv` is being tried.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.view().unwrap().on_controller, OnController::Trying);
    let flash_profile = b.sim().flash()["new.csv"].clone();
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 4), None, "other.csv is not on the controller");
    assert_eq!(r.slots[3].color, [0xFF, 0xD0, 0x00]);
    // The slots' commit did not take the edit being tried, and it keeps being tried.
    assert_eq!(b.sim().flash()["new.csv"], flash_profile);
    assert_eq!(n.view().unwrap().on_controller, OnController::Trying);
    assert!(n.has_changes());
    assert!(
        n.unsaved_slots(),
        "the assignment of other.csv is still pending"
    );
    // On saving other.csv, it goes to the 4 assigned to it.
    n.discard().unwrap();
    n.open_game(OTHER).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert_eq!(file_of(&b.slots_in_flash(), 4), Some("other.csv"));
    assert!(!n.unsaved_slots());
}

#[test]
fn saving_slots_asks_if_the_controller_brings_others_on_reconnecting() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.set_gesture(3000, GestureDirection::Puff).unwrap();
    // Meanwhile, another session changes the controller's slots.
    b.sim().unplug();
    let end = Instant::now() + Duration::from_secs(3);
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        n.poll();
        thread::sleep(Duration::from_millis(10));
    }
    b.sim().plug_in();
    b.in_flash(&[("slots.csv", "slot,1,new.csv,FF0000\nhold_ms,1000\n")]);
    n.poll();
    assert_eq!(
        state_slots(&n).1.unwrap().slots[0].color,
        [0xFF, 0, 0],
        "the controller brings others"
    );
    assert!(n.unsaved_slots(), "what was changed in the app is kept");
    assert_eq!(
        n.save_slots(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "slots.csv".into(),
            reason: ConfirmReason::SlotsFromAnotherPc
        }
    );
    assert_eq!(n.save_slots(true).unwrap(), SaveOutcome::Done);
    assert_eq!(b.slots_in_flash().hold_ms, 3000);
}

#[test]
fn saving_slots_the_controller_rejects_halfway_leaves_nothing_staged() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.open_game(OTHER).unwrap();
    n.save(false).unwrap();
    // `other.csv` moves to 1: on saving, `new.csv` leaves the controller (`stage_rm`) before the `slots.csv` is sent.
    n.assign_slot("other.csv", 1, true).unwrap();
    let flash_before = b.sim().flash().clone();
    b.faults.reject_stage_begin.store(true, Ordering::SeqCst);
    let before = b.sent_count();
    assert!(matches!(n.save_slots(false), Err(CoreError::Link(_))));
    let sent = b.sent_from(before);
    assert!(has_command(&sent, "stage_rm"), "{sent:?}");
    assert!(has_command(&sent, "revert"), "{sent:?}");
    assert!(!has_command(&sent, "commit"), "{sent:?}");
    // The `stage_rm` that did arrive has been thrown away: the controller stays with what was saved and nothing staged.
    assert_eq!(b.staged(), Staged::default());
    assert_eq!(b.sim().flash(), &flash_before);
    assert!(!n.has_changes());
    assert!(n.unsaved_slots(), "the change is still in the app");
    // It is retried and goes in.
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    assert_eq!(file_of(&b.slots_in_flash(), 1), Some("other.csv"));
}

#[test]
fn saving_slots_with_a_broken_commit_reply_reconnects_and_checks() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.set_gesture(3000, GestureDirection::Puff).unwrap();
    // The `commit` arrives (the controller saves), but its reply is not understood: it is not known whether it saved.
    b.faults.break_commit_reply.store(true, Ordering::SeqCst);
    assert!(n.save_slots(false).is_err());
    assert!(
        matches!(n.controller_state(), ControllerState::Searching),
        "the connection is released: {:?}",
        n.controller_state()
    );
    assert_eq!(b.slots_in_flash().hold_ms, 3000);
    // On reconnecting the controller is read again: what was sent is there, so it is saved and without a question.
    let notices = n.poll();
    assert!(
        logs(&notices)
            .iter()
            .any(|(_, t)| t.contains("did complete")),
        "{notices:?}"
    );
    assert_eq!(state_slots(&n).1.unwrap().hold_ms, 3000);
    assert!(!n.unsaved_slots());
    let before = b.sent_count();
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.sent_count(), before, "nothing to write again");
}

// ------------------------------------------------- final review of the slots

/// Profiles the controller stores without being in any slot (without `slots.csv`, or with one that does not name them): they take up
/// room in the firmware's limit of 5 and, if nobody removes them, saving a new profile gives `space` forever.
#[test]
fn controller_profiles_without_a_slot_leave_on_saving_and_stay_in_backups() {
    let b = Bench::has_slots();
    let names = ["a.csv", "b.csv", "c.csv", "d.csv", "e.csv"];
    let profiles: Vec<String> = names.iter().map(|f| profile_named(f)).collect();
    let files: Vec<(&str, &str)> = names
        .iter()
        .zip(&profiles)
        .map(|(f, t)| (*f, t.as_str()))
        .collect();
    b.in_flash(&files);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let flash = b.flash();
    assert!(flash.contains(&"new.csv".to_owned()), "{flash:?}");
    for f in names {
        assert!(
            !flash.contains(&f.to_owned()),
            "{f} is still on the controller: {flash:?}"
        );
        // The PC did not have it: it ends up in the copies folder before leaving the controller.
        let stem = f.trim_end_matches(".csv");
        let backups = backups_of(&b, &format!("{stem}.from-controller."));
        assert_eq!(backups.len(), 1, "{f}: {backups:?}");
    }
    assert_eq!(file_of(&b.slots_in_flash(), 1), Some("new.csv"));
}

#[test]
fn a_profile_that_loses_its_slot_and_the_pc_lacks_stays_in_backups() {
    let b = Bench::has_slots();
    let a = profile_named("a.csv");
    b.in_flash(&[("a.csv", &a), ("slots.csv", "slot,1,a.csv,0050FF\n")]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign_slot("new.csv", 1, true).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(!b.flash().contains(&"a.csv".to_owned()));
    let backups = backups_of(&b, "a.from-controller.");
    assert_eq!(backups.len(), 1, "{backups:?}");
    let text = fs::read_to_string(b.paths.backups.join(&backups[0])).unwrap();
    assert_eq!(text, a);
}

#[test]
fn a_profile_that_loses_its_slot_and_the_pc_has_is_not_backed_up() {
    let b = Bench::has_slots();
    let a = profile_named("a.csv");
    b.in_flash(&[("a.csv", &a), ("slots.csv", "slot,1,a.csv,0050FF\n")]);
    fs::create_dir_all(&b.paths.profiles).unwrap();
    fs::write(b.paths.profiles.join("a.csv"), &a).unwrap();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign_slot("new.csv", 1, true).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(!b.flash().contains(&"a.csv".to_owned()));
    assert!(backups_of(&b, "a.from-controller.").is_empty());
}

#[test]
fn if_the_backup_cannot_be_left_nothing_leaves_the_controller() {
    let b = Bench::has_slots();
    let a = profile_named("a.csv");
    let other = profile_named("b.csv");
    // `b.csv` is on the controller without a slot.
    b.in_flash(&[
        ("a.csv", &a),
        ("b.csv", &other),
        (
            "slots.csv",
            "slot,1,a.csv,0050FF
",
        ),
    ]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // The copies folder cannot be used: a file where it should be.
    fs::remove_dir_all(&b.paths.backups).unwrap();
    fs::write(&b.paths.backups, b"not a folder").unwrap();
    let flash_before = b.sim().flash().clone();
    // "Save the slots" would remove b.csv: it is not done.
    n.set_gesture(3000, GestureDirection::Puff).unwrap();
    assert!(n.save_slots(false).is_err());
    assert_eq!(b.sim().flash(), &flash_before, "nothing has been removed");
    // "Save" would remove a.csv (it loses slot 1) and b.csv: neither.
    n.assign_slot("new.csv", 1, true).unwrap();
    assert!(n.save(false).is_err());
    assert_eq!(b.sim().flash(), &flash_before, "nothing has been removed");
}

/// Without `slots.csv` the firmware runs the controller's first profile (`v1_profile`): the app shows it.
#[test]
fn without_slots_csv_the_active_profile_is_the_one_the_controller_runs() {
    let b = Bench::has_slots();
    b.in_flash(&[("a.csv", &profile_named("a.csv"))]);
    let n = b.connected();
    match n.controller_state() {
        ControllerState::Connected {
            profile,
            at_factory,
            ..
        } => {
            assert_eq!(profile.as_deref(), Some("a.csv"));
            assert!(!at_factory);
        }
        other => panic!("{other:?}"),
    }
}

// ------------------------------------------------- end of the slots: retry after a failed commit

/// Saving with a controller profile that goes out (and that the PC does not have), with the first `commit` failed.
fn save_with_failed_commit_and_retry(b: &Bench, a: &str) -> Core {
    b.in_flash(&[("a.csv", a), ("slots.csv", "slot,1,a.csv,0050FF\n")]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign_slot("new.csv", 1, true).unwrap();
    b.sim().fail_next_commit();
    assert!(matches!(n.save(false), Err(CoreError::Link(_))));
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n
}

#[test]
fn a_retry_after_a_failed_commit_does_not_duplicate_backups() {
    let b = Bench::has_slots();
    let a = profile_named("a.csv");
    let _n = save_with_failed_commit_and_retry(&b, &a);
    let backups = backups_of(&b, "a.from-controller.");
    assert_eq!(backups.len(), 1, "{backups:?}");
    let text = fs::read_to_string(b.paths.backups.join(&backups[0])).unwrap();
    assert_eq!(text, a);
}

#[test]
fn an_early_done_leaves_no_orphans() {
    let b = Bench::has_slots();
    let a = profile_named("a.csv");
    let other = profile_named("b.csv");
    b.in_flash(&[("b.csv", &other)]);
    let _n = save_with_failed_commit_and_retry(&b, &a);
    let flash = b.flash();
    for f in &flash {
        assert!(
            f == "new.csv" || f == "slots.csv" || f == "prefs.csv",
            "orphan {f} in the flash: {flash:?}"
        );
    }
    assert!(b.slots_in_flash().slot_of("new.csv").is_some());
}

// ------------------------------------------------- review fix pass (2026-11-12): NUC-01..06 and LNK-03

/// Polls until the core sees the controller is gone.
fn wait_until_searching(n: &mut Core) {
    let end = Instant::now() + Duration::from_secs(3);
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        n.poll();
        thread::sleep(Duration::from_millis(10));
    }
}

/// Unplugs the controller, waits until the core notices, and puts a **different** controller (a fresh simulator
/// with this configuration) on the same connector, plugged in.
fn swap_controller(b: &Bench, n: &mut Core, cfg: SimConfig) {
    b.sim().unplug();
    wait_until_searching(n);
    *b.sim() = Simulator::new(cfg);
    b.sim().plug_in();
}

/// NUC-01: the app has an unsaved slot change (only the gesture) and, while the controller is away, another PC
/// puts `z.csv` in slot 2. "Save" of the open profile must not write the app's stale table over the controller's:
/// `z.csv` and its slot survive, and the gesture stays pending for "Save slots", which asks.
#[test]
fn save_with_stale_app_slots_keeps_another_pcs_slot_and_profile() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.set_gesture(3000, GestureDirection::Puff).unwrap();
    assert!(n.unsaved_slots());

    b.sim().unplug();
    wait_until_searching(&mut n);
    b.sim().plug_in();
    let z = profile_named("z.csv");
    b.in_flash(&[
        ("z.csv", &z),
        ("slots.csv", "slot,1,new.csv,FFD000\nslot,2,z.csv,FFD000\n"),
    ]);
    n.poll();

    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let flash = b.flash();
    assert!(flash.contains(&"z.csv".to_owned()), "{flash:?}");
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 1), Some("new.csv"));
    assert_eq!(file_of(&r, 2), Some("z.csv"));
    assert_ne!(
        r.hold_ms, 3000,
        "the gesture is not saved by a profile save"
    );
    // The gesture is still pending and saving the slots still asks: the app's table is stale.
    assert!(n.unsaved_slots());
    assert_eq!(
        n.save_slots(false).unwrap(),
        SaveOutcome::NeedsConfirmation {
            replaces: "slots.csv".into(),
            reason: ConfirmReason::SlotsFromAnotherPc
        }
    );
}

/// NUC-01 with a **different controller**: the app's unsaved slot change came from controller A, and controller B
/// holds `z.csv` in slot 1. "Save" puts the open profile in B's first free slot and leaves `z.csv` alone.
#[test]
fn save_with_slot_changes_from_another_controller_keeps_its_profiles() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.set_gesture(3000, GestureDirection::Puff).unwrap();

    swap_controller(&b, &mut n, SimConfig::default());
    let z = profile_named("z.csv");
    b.in_flash(&[("z.csv", &z), ("slots.csv", "slot,1,z.csv,FFD000\n")]);
    n.poll();
    assert!(n.unsaved_slots());

    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let flash = b.flash();
    assert!(
        flash.contains(&"z.csv".to_owned()) && flash.contains(&"new.csv".to_owned()),
        "{flash:?}"
    );
    let r = b.slots_in_flash();
    assert_eq!(file_of(&r, 1), Some("z.csv"));
    assert_eq!(file_of(&r, 2), Some("new.csv"));
}

/// NUC-01: the app explicitly put the open profile in slot 2 (unsaved), and meanwhile another PC filled slot 2 with
/// `z.csv`. "Save" asks before replacing it, as for any other profile; confirmed, `z.csv` leaves the controller and is
/// kept in `backups/` (the PC does not have it).
#[test]
fn save_into_a_slot_another_pc_filled_asks_other_profile() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.assign_slot("new.csv", 2, false).unwrap();

    b.sim().unplug();
    wait_until_searching(&mut n);
    b.sim().plug_in();
    let z = profile_named("z.csv");
    b.in_flash(&[
        ("z.csv", &z),
        ("slots.csv", "slot,1,new.csv,FFD000\nslot,2,z.csv,FFD000\n"),
    ]);
    n.poll();

    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let before = b.sent_count();
    let r = n.save(false).unwrap();
    assert!(
        matches!(&r, SaveOutcome::NeedsConfirmation { replaces, reason: ConfirmReason::OtherProfile { .. } } if replaces == "z.csv"),
        "{r:?}"
    );
    assert_eq!(b.command_count(before, "commit"), 0, "nothing saved yet");
    assert!(b.flash().contains(&"z.csv".to_owned()));

    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(file_of(&b.slots_in_flash(), 2), Some("new.csv"));
    assert!(!b.flash().contains(&"z.csv".to_owned()));
    assert_eq!(backups_of(&b, "z.from-controller.").len(), 1);
}

/// NUC-02: a `commit` the controller answers without having saved, with a profile leaving the controller. The core
/// drops the connection and reads everything again, so the next "Save" knows that profile is still there.
#[test]
fn not_confirmed_with_slots_rereads_the_controller_before_the_next_save() {
    let b = Bench::has_slots();
    let a = profile_named("a.csv");
    b.in_flash(&[("a.csv", &a), ("slots.csv", "slot,1,a.csv,0050FF\n")]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign_slot("new.csv", 1, true).unwrap();
    b.sim().fake_next_commit();
    let e = n.save(false).unwrap_err();
    assert!(matches!(e, CoreError::NotConfirmed), "{e:?}");
    assert!(b.flash().contains(&"a.csv".to_owned()));
    assert!(matches!(n.controller_state(), ControllerState::Searching));

    n.poll();
    assert!(n.unsaved_slots(), "the assignment is still unsaved");
    let r = n.save(false);
    assert!(matches!(r, Ok(SaveOutcome::Done)), "{r:?}");
    assert!(!b.flash().contains(&"a.csv".to_owned()));
    assert_eq!(file_of(&b.slots_in_flash(), 1), Some("new.csv"));
    assert_eq!(backups_of(&b, "a.from-controller.").len(), 1);
}

/// NUC-02 for "Save slots": a `commit` that does not hold what was sent drops the connection too.
#[test]
fn not_confirmed_slots_save_drops_the_connection() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.set_gesture(3000, GestureDirection::Puff).unwrap();
    b.sim().fake_next_commit();
    let e = n.save_slots(false).unwrap_err();
    assert!(matches!(e, CoreError::NotConfirmed), "{e:?}");
    assert!(matches!(n.controller_state(), ControllerState::Searching));
    n.poll();
    assert!(n.unsaved_slots(), "the gesture is still unsaved");
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.slots_in_flash().hold_ms, 3000);
}

/// NUC-03: a controller without slots holds another game's profile that this PC does not have. Replacing it (after
/// confirming) first keeps it in `backups/`: it was its only copy.
#[test]
fn slotless_replacing_another_profile_the_pc_lacks_keeps_a_copy() {
    let b = Bench::no_slots();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation { .. }
    ));
    assert!(
        backups_of(&b, "old.from-controller.").is_empty(),
        "not before confirming"
    );
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(!b.flash().contains(&"old.csv".to_owned()));
    let backups = backups_of(&b, "old.from-controller.");
    assert_eq!(backups.len(), 1, "{backups:?}");
    assert_eq!(
        fs::read_to_string(b.paths.backups.join(&backups[0])).unwrap(),
        OLD
    );
}

/// NUC-03, the other side: if the PC already has that profile, no copy is left.
#[test]
fn slotless_replacing_another_profile_the_pc_has_leaves_no_copy() {
    let b = Bench::no_slots();
    b.in_flash(&[("old.csv", OLD)]);
    fs::create_dir_all(&b.paths.profiles).unwrap();
    fs::write(b.paths.profiles.join("old.csv"), OLD).unwrap();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation { .. }
    ));
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(!b.flash().contains(&"old.csv".to_owned()));
    assert!(backups_of(&b, "old.from-controller.").is_empty());
}

/// NUC-04: the confirmation answers the question that was asked. The question was about controller A's profile; the
/// user swaps to controller B, which holds another one, and confirms: B's profile is asked about first.
#[test]
fn a_confirmation_for_another_controllers_profile_asks_again() {
    let b = Bench::no_slots();
    b.in_flash(&[("old.csv", OLD)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert!(matches!(
        &n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation { replaces, .. } if replaces == "old.csv"
    ));

    swap_controller(
        &b,
        &mut n,
        SimConfig {
            slots: false,
            ..SimConfig::default()
        },
    );
    let y = profile_named("y.csv");
    b.in_flash(&[("y.csv", &y)]);
    n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));

    let r = n.save(true).unwrap();
    assert!(
        matches!(&r, SaveOutcome::NeedsConfirmation { replaces, .. } if replaces == "y.csv"),
        "{r:?}"
    );
    assert!(
        b.flash().contains(&"y.csv".to_owned()),
        "not replaced unseen"
    );
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert!(!b.flash().contains(&"y.csv".to_owned()));
}

/// NUC-05: "Test on the controller" without edits, then "Save slots": the slots `commit` stops the test, and it is
/// started again afterwards, as the doc of `save_slots` promises.
#[test]
fn saving_slots_resumes_a_test_on_the_controller_without_edits() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.save(false).unwrap();
    n.try_on_controller().unwrap();
    assert_eq!(n.view().unwrap().on_controller, OnController::Trying);
    n.set_gesture(3000, GestureDirection::Puff).unwrap();
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    assert_eq!(b.slots_in_flash().hold_ms, 3000);
    assert_eq!(n.view().unwrap().on_controller, OnController::Trying);
    assert!(
        !b.staged().written.is_empty(),
        "the profile is staged again: {:?}",
        b.staged()
    );
}

/// NUC-06: a save into an explicitly chosen slot is cut off after the `commit` arrived. On reconnecting it is seen
/// that it completed, and the app's slots are up to date: nothing unsaved and no "slots from another PC".
#[test]
fn cut_off_save_into_a_chosen_slot_leaves_the_slots_up_to_date() {
    let b = Bench::has_slots();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign_slot("new.csv", 3, false).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    b.faults.cut_after_commit.store(true, Ordering::SeqCst);
    assert!(n.save(true).is_err());
    assert_eq!(file_of(&b.slots_in_flash(), 3), Some("new.csv"));
    b.sim().plug_in();
    let notices = n.poll();
    assert!(
        notices.contains(&Notification::AfterReconnect(AfterReconnect::DidSave)),
        "{notices:?}"
    );
    assert!(
        !logs(&notices)
            .iter()
            .any(|(_, t)| t.contains("not what they were")),
        "no false warning: {notices:?}"
    );
    assert!(!n.has_changes());
    assert!(!n.unsaved_slots());
    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
}

/// LNK-03: a profile read on connecting comes back one byte short with `eof`. Once, it is read again and the right
/// text is used.
#[test]
fn a_short_read_on_connecting_is_retried_once() {
    let b = Bench::no_slots();
    b.in_flash(&[("old.csv", OLD)]);
    *lock(&b.faults.shorten_reads) = Some(("old.csv".into(), 1));
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert!(matches!(
        n.save(false).unwrap(),
        SaveOutcome::NeedsConfirmation { .. }
    ));
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    let backups = backups_of(&b, "old.from-controller.");
    assert_eq!(backups.len(), 1, "{backups:?}");
    assert_eq!(
        fs::read_to_string(b.paths.backups.join(&backups[0])).unwrap(),
        OLD,
        "the whole text, not the short read"
    );
}

/// LNK-03: if the read keeps coming back short, the controller is not adopted with a truncated profile: it is a
/// frame error, and the controller is retried later.
#[test]
fn a_read_that_stays_short_is_rejected() {
    let b = Bench::no_slots();
    b.in_flash(&[("old.csv", OLD)]);
    *lock(&b.faults.shorten_reads) = Some(("old.csv".into(), 2));
    let mut n = b.core();
    n.poll();
    match n.controller_state() {
        ControllerState::Error {
            cause: ErrorCause::Frame { .. },
        } => {}
        other => panic!("{other:?}"),
    }
}

// ------------------------------------------------- old names on disk (still recognised after the rename to English)

/// A backup that an earlier version of the app left with the old suffix (`<name>.del-mando.<date>.csv`) counts as the
/// copy of what the controller holds: a second one is not left next to it. New ones are written as `from-controller`.
#[test]
fn a_backup_with_the_legacy_suffix_counts_as_already_left() {
    let b = Bench::has_slots();
    let a = profile_named("a.csv");
    fs::create_dir_all(&b.paths.backups).unwrap();
    fs::write(b.paths.backups.join("a.del-mando.20260101T000000Z.csv"), &a).unwrap();
    let _n = save_with_failed_commit_and_retry(&b, &a);
    assert!(
        backups_of(&b, "a.from-controller.").is_empty(),
        "no second copy: {:?}",
        backups_of(&b, "a.")
    );
    assert_eq!(backups_of(&b, "a.del-mando.").len(), 1);
}

/// A QuadStick profile of two modes written with PlayStation names, as one downloaded from the QuadStick's library.
const TWO_MODES: &str = "QuadStick Configuration,Version 1.5,,Test\n\
Profile Name,,Mode one\ntwo.csv\nPlayStation Outputs,Function,usb\n\
x,normal,mp_center_puff\nincrement_mode,normal,mp_center_sip\n\n\
Profile Name,,Mode two\n\nPlayStation Outputs,Function,usb\n\
x,normal,mp_center_puff\n";

#[test]
fn a_multi_mode_quadstick_profile_is_edited_in_mode_2_tried_saved_and_reopened() {
    let b = Bench::new();
    let mut n = b.connected();
    let path = b.tmp.path().join("two.csv");
    fs::write(&path, TWO_MODES).unwrap();
    let report = n.import_profile(&path, None).unwrap();
    let file = n.open_profile().expect("the import opens a profile");
    // The import turned the PlayStation names into Xbox ones, in both modes.
    assert_eq!(report.converted_to_xbox, 2);
    let v = n.view().unwrap();
    let in_puff = |rows: &[profiles::RowView]| {
        rows.iter()
            .find(|r| r.inputs == ["mp_center_puff"])
            .and_then(|r| r.output.clone())
    };
    assert_eq!(in_puff(&v.modes[0].rows).as_deref(), Some("A"));
    assert_eq!(in_puff(&v.modes[1].rows).as_deref(), Some("A"));

    // Editing mode 2 tries the profile on the controller and does not save it.
    let before = b.sent_count();
    let v = n.assign(n.revision(), 2, "mp_left_sip", "Y", None).unwrap();
    let row = v.modes[1]
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_left_sip"])
        .expect("mode 2 has the new row");
    assert_eq!(row.output.as_deref(), Some("Y"));
    assert!(written(&b.sent_from(before)).contains(&file));
    assert!(b.flash().is_empty(), "trying does not save");

    // Adding a mode is one more edit; saving writes it to the controller and the disk.
    let v = n.add_mode("Menus").unwrap();
    assert_eq!(v.modes.len(), 3);
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    let saved = b.sim().flash()[&file].clone();
    assert_eq!(b.on_disk(&file), saved);
    let text = String::from_utf8(saved).unwrap();
    let block: Vec<&str> = text
        .lines()
        .skip_while(|l| *l != "Profile Name,,Mode two")
        .take_while(|l| !l.starts_with("Profile Name,,Menus"))
        .collect();
    assert!(
        block.contains(&"Y,normal,mp_left_sip,,,,,,,,,"),
        "{block:?}"
    );
    assert!(text.contains("Profile Name,,Menus"));
    assert!(text.contains(
        "
increment_mode,normal,mp_center_sip"
    ));

    // Reopened from the disk it is the same, and it is not unsaved.
    let after_saving = n.view().unwrap();
    let reopened = n.open_standalone_profile(&file).unwrap();
    assert_eq!(reopened, after_saving);
    assert!(!reopened.profile_dirty);
}

#[test]
fn renaming_a_mode_to_the_same_name_leaves_no_log_line() {
    let b = Bench::new();
    let mut n = b.connected();
    let path = b.tmp.path().join("two.csv");
    fs::write(&path, TWO_MODES).unwrap();
    n.import_profile(&path, None).unwrap();
    let renamed = |n: &Core| {
        n.recent_log(200)
            .iter()
            .filter(|e| e.text.starts_with("renamed mode"))
            .count()
    };
    n.rename_mode(n.revision(), 2, "Other").unwrap();
    assert_eq!(renamed(&n), 1);
    n.rename_mode(n.revision(), 2, "Other").unwrap();
    assert_eq!(renamed(&n), 1, "the same name is not logged again");
}

// ------------------------------------------------------------------------------- undo and redo

/// The CSV row of the first row of mode 1 of a view that carries `input` with an output: what the row commands take.
fn row_number(v: &ProfileView, input: &str) -> u32 {
    v.modes[0]
        .rows
        .iter()
        .find_map(|f| f.row.filter(|_| f.editable && f.inputs == [input]))
        .unwrap_or_else(|| panic!("mode 1 has no row for {input}"))
}

/// The output of `input` in mode 1 of a view, if it has one.
fn output_of(v: &ProfileView, input: &str) -> Option<String> {
    v.modes[0]
        .rows
        .iter()
        .find(|f| f.editable && f.inputs == [input])
        .and_then(|f| f.output.clone())
}

#[test]
fn undo_brings_back_a_removed_row_exactly_and_redo_removes_it_again() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", Some("jump"))
        .unwrap();
    let v = n
        .assign(n.revision(), 1, "mp_center_puff", "A", None)
        .unwrap();
    let center = row_number(&v, "mp_center_puff");
    n.set_function_at(n.revision(), 1, center, "mp_center_puff", "toggle")
        .unwrap();
    n.set_note_at(n.revision(), 1, center, "mp_center_puff", Some("the door"))
        .unwrap();
    n.assign(n.revision(), 1, "mp_right_puff", "B", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(n.undo().unwrap().is_none(), "saving forgets the history");

    // The middle row goes, with its function and its note.
    let v = n
        .remove_row(n.revision(), 1, center, "mp_center_puff")
        .unwrap();
    assert_eq!(output_of(&v, "mp_center_puff"), None);
    assert!(n.has_changes());

    // Undoing puts it back as it was, in its place: the profile is the saved one again, so there are no changes.
    let before = b.sent_count();
    let v = n.undo().unwrap().expect("there is a change to undo");
    let row = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_center_puff"])
        .unwrap();
    assert_eq!(row.output.as_deref(), Some("A"));
    assert_eq!(row.function, "toggle");
    assert_eq!(row.note.as_deref(), Some("the door"));
    // The profile is exactly the saved one again, rows in their order. (The controller keeps testing it until it is
    // saved or discarded, as after putting a change back by hand: the view still says it is unsaved.)
    let exported = b.tmp.path().join("exported.csv");
    n.export_profile(&exported, Format::Csv).unwrap();
    assert_eq!(fs::read(&exported).unwrap(), b.on_disk("new.csv"));
    assert_eq!(
        written(&b.sent_from(before)),
        ["new.csv"],
        "it is tested on the controller"
    );
    assert!(n.undo().unwrap().is_none(), "nothing before the save");

    // Redo removes it again; another edit after an undo leaves nothing to redo.
    let v = n.redo().unwrap().expect("there is a change to redo");
    assert_eq!(output_of(&v, "mp_center_puff"), None);
    assert!(n.redo().unwrap().is_none());
    n.undo().unwrap().unwrap();
    let sip = output_of(&n.view().unwrap(), "mp_left_sip");
    n.assign(n.revision(), 1, "mp_left_sip", "X", None).unwrap();
    assert!(
        n.redo().unwrap().is_none(),
        "a new edit forgets what was undone"
    );
    let v = n.undo().unwrap().unwrap();
    assert_eq!(output_of(&v, "mp_left_sip"), sip);
    assert_eq!(output_of(&v, "mp_center_puff").as_deref(), Some("A"));
}

#[test]
fn undo_takes_back_an_added_output_and_a_moved_row_and_redo_does_them_again() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "A", None)
        .unwrap();
    n.assign(n.revision(), 1, "mp_right_puff", "B", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    // Every cell of the profile, row by row: what an edit changes and undoing has to put back.
    let saved = n.view().unwrap().sheets;

    let added = n
        .add_output(n.revision(), 1, "mp_left_puff", "X", None)
        .unwrap()
        .sheets;
    assert_ne!(added, saved);
    assert_eq!(n.undo().unwrap().expect("a change to undo").sheets, saved);
    assert_eq!(n.redo().unwrap().expect("a change to redo").sheets, added);
    assert_eq!(n.undo().unwrap().expect("a change to undo").sheets, saved);

    let row = row_number(&n.view().unwrap(), "mp_left_puff");
    let v = n
        .move_row(n.revision(), 1, row, "mp_left_puff", "mp_right_puff")
        .unwrap();
    assert_eq!(output_of(&v, "mp_left_puff"), None);
    let moved = v.sheets;
    let v = n.undo().unwrap().expect("a change to undo");
    assert_eq!(output_of(&v, "mp_left_puff").as_deref(), Some("A"));
    assert_eq!(v.sheets, saved);
    assert_eq!(n.redo().unwrap().expect("a change to redo").sheets, moved);
}

#[test]
fn undo_steps_back_one_edit_at_a_time_and_skips_what_changed_nothing() {
    let b = Bench::new();
    let mut n = b.connected();
    let opened = n.open_game(NEW).unwrap();
    let original = output_of(&opened, "mp_left_puff");
    assert_ne!(original.as_deref(), Some("dpad_N"));
    assert!(n.undo().unwrap().is_none(), "nothing to undo on opening");
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.set_pref("sip_puff_threshold", 45, PrefScope::Game)
        .unwrap();
    // Asking for what is already there is not a step.
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let v = n.undo().unwrap().unwrap();
    assert_eq!(output_of(&v, "mp_left_puff").as_deref(), Some("dpad_N"));
    let threshold = |v: &ProfileView| {
        v.prefs
            .iter()
            .find(|p| p.name == "sip_puff_threshold")
            .map(|p| p.value)
    };
    assert_ne!(threshold(&v), Some(45), "the sensitivity change was undone");
    let v = n.undo().unwrap().unwrap();
    assert_eq!(output_of(&v, "mp_left_puff"), original);
    assert!(n.undo().unwrap().is_none());
}

#[test]
fn discarding_or_opening_forgets_the_history() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.discard().unwrap();
    assert!(n.undo().unwrap().is_none());
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    n.discard().unwrap();
    n.open_game(OTHER).unwrap();
    assert!(n.undo().unwrap().is_none());
    n.close().unwrap();
    assert!(matches!(n.undo(), Err(CoreError::NoOpenProfile)));
}

#[test]
fn a_controller_with_other_preferences_forgets_the_history() {
    // The controller's preferences are adopted when they are not the ones the working copy started from: what it is based on
    // changes, and an old step would undo that. The same controller coming back changes nothing, and the steps stay.
    for other_prefs in [false, true] {
        let b = Bench::new();
        let mut n = b.connected();
        n.open_game(NEW).unwrap();
        n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
            .unwrap();
        b.sim().unplug();
        let end = Instant::now() + Duration::from_secs(3);
        while !matches!(n.controller_state(), ControllerState::Searching) {
            assert!(Instant::now() < end, "the disconnection was not seen");
            n.poll();
            thread::sleep(Duration::from_millis(10));
        }
        b.sim().plug_in();
        if other_prefs {
            // Another session changes it before the app sees the controller again.
            b.in_flash(&[("prefs.csv", PREFS_50)]);
        }
        n.poll();
        assert!(matches!(
            n.controller_state(),
            ControllerState::Connected { .. }
        ));
        assert!(n.has_changes(), "what was edited is still in the app");
        assert_eq!(
            n.undo().unwrap().is_some(),
            !other_prefs,
            "other prefs: {other_prefs}"
        );
    }
}

// ------------------------------------------------------------------------------- the sheet view

/// The profile of the core as it would be saved, read back from an export.
fn csv_of(b: &Bench, n: &Core, name: &str) -> Vec<u8> {
    let file = b.tmp.path().join(name);
    n.export_profile(&file, Format::Csv).unwrap();
    fs::read(&file).unwrap()
}

#[test]
fn a_sheet_edit_is_tested_live_and_undone_like_any_other() {
    let b = Bench::new();
    let mut n = b.connected();
    let opened = n.open_game(NEW).unwrap();
    let row = opened.modes[0]
        .rows
        .iter()
        .find(|r| r.editable && r.row.is_some() && r.output.is_some())
        .unwrap();
    let (input, output, number) = (row.inputs[0].clone(), row.output.clone(), row.row.unwrap());
    assert_ne!(output.as_deref(), Some("dpad_N"));
    let before = b.sent_count();
    let v = n
        .edit_sheet(
            n.revision(),
            &GridOp::SetCell {
                row: number,
                col: 0,
                value: "dpad_N".to_owned(),
            },
        )
        .unwrap();
    assert_eq!(output_of(&v, &input).as_deref(), Some("dpad_N"));
    assert!(n.has_changes());
    // The first test on the controller carries its preferences too.
    assert_eq!(
        written(&b.sent_from(before)),
        ["prefs.csv", "new.csv"],
        "it is tested on the controller"
    );
    let v = n.undo().unwrap().expect("the sheet edit is a step");
    assert_eq!(output_of(&v, &input), output);
    assert!(n.undo().unwrap().is_none());
}

#[test]
fn a_paste_is_undone_in_one_step() {
    let b = Bench::new();
    let mut n = b.connected();
    let opened = n.open_game(NEW).unwrap();
    let original = csv_of(&b, &n, "original.csv");
    // Three rows from the last one of the first sheet: the paste writes over it and adds the two it needs.
    let last = opened.sheets[0].rows.last().unwrap().row;
    let line = |i: usize| -> Vec<String> {
        [
            "X",
            "normal",
            "mp_left_sip",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            &format!("pasted {i}"),
        ]
        .map(str::to_owned)
        .to_vec()
    };
    let v = n
        .edit_sheet(
            n.revision(),
            &GridOp::Paste {
                row: last,
                col: 0,
                cells: (0..3).map(line).collect(),
            },
        )
        .unwrap();
    let rows: usize = v.sheets.iter().map(|s| s.rows.len()).sum();
    let opened_rows: usize = opened.sheets.iter().map(|s| s.rows.len()).sum();
    assert_eq!(rows, opened_rows + 2);
    assert_ne!(csv_of(&b, &n, "pasted.csv"), original);
    n.undo().unwrap().expect("the paste is a step");
    assert_eq!(
        csv_of(&b, &n, "undone.csv"),
        original,
        "one undo takes the whole paste back"
    );
    assert!(n.undo().unwrap().is_none());
}

#[test]
fn a_refused_sheet_edit_leaves_no_history_step() {
    let b = Bench::new();
    let mut n = b.connected();
    let opened = n.open_game(NEW).unwrap();
    let file_name = opened
        .sheets
        .iter()
        .flat_map(|s| &s.rows)
        .find(|r| r.file_name_row)
        .unwrap()
        .row;
    let e = n
        .edit_sheet(
            n.revision(),
            &GridOp::SetCell {
                row: file_name,
                col: 0,
                value: "other.csv".to_owned(),
            },
        )
        .unwrap_err();
    assert!(
        matches!(
            e,
            CoreError::Profile(ProfileError::Grid(GridReason::ProtectedCell { .. }))
        ),
        "{e:?}"
    );
    assert!(n.undo().unwrap().is_none());
    assert!(!n.has_changes());
}

#[test]
fn a_long_paste_is_quick() {
    // 300 rows of 12 cells pasted into the sheet, most of them past the end of the mode. Without a controller, to time
    // the edit and not the live test.
    let b = Bench::new();
    let mut n = b.core();
    let opened = n.open_game(NEW).unwrap();
    let first = opened.modes[0]
        .rows
        .iter()
        .filter_map(|r| r.row)
        .min()
        .unwrap();
    let inputs = [
        "mp_left_sip",
        "mp_left_puff",
        "mp_center_sip",
        "mp_center_puff",
        "mp_right_sip",
        "mp_right_puff",
        "lip",
        "push",
    ];
    let cells: Vec<Vec<String>> = (0..300)
        .map(|i| {
            let mut line = vec!["A".to_owned(), "normal".to_owned()];
            line.extend(inputs.iter().map(|x| (*x).to_owned()));
            line.push(format!("note {i}"));
            line.push("jump".to_owned());
            line
        })
        .collect();
    let start = Instant::now();
    let v = n
        .edit_sheet(
            n.revision(),
            &GridOp::Paste {
                row: first,
                col: 0,
                cells,
            },
        )
        .unwrap();
    let took = start.elapsed();
    eprintln!("pasting 300 rows of 12 cells took {took:?}");
    // All of it is in the first mode's sheet, the last row too.
    let last = v.sheets[0]
        .rows
        .iter()
        .rev()
        .find(|r| r.cells[10] == "note 299");
    assert!(last.is_some_and(|r| r.cells[0] == "A" && r.cells[11] == "jump"));
    assert!(v.sheets[0].rows.len() >= 300 + usize::try_from(first).unwrap() - 1);
    assert!(n.has_changes());
    assert!(took < Duration::from_secs(1), "{took:?}");
}
