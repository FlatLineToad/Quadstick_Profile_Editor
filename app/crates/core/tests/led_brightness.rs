//! The controller's LED brightness from the "Controller" screen (`Core::set_led_brightness`): the general `brightness`
//! of its `prefs.csv`, shown on the controller provisionally while the slider moves and saved with a `commit`, with no
//! profile open. Against the simulated controller, with Steam and the profiles folder in a temporary directory.
//!
//! Its own minimal bench, like the other test files: a connector that hands out a new transport every time the simulator
//! is plugged in and records every line the app sends.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use app_core::{
    BrightnessBlock, Connector, ControllerState, Core, CoreError, CoreErrorKind, LedBrightness,
    Paths, SaveOutcome,
};
use base64::Engine as _;
use link::{LinkError, Session, SimTransport, Transport};
use profiles::{PrefName, PrefScope, ProfileError, pref_value, with_pref_value};
use simulator::{SimConfig, Simulator};

type Sim = Arc<Mutex<Simulator>>;
type Lines = Arc<Mutex<Vec<String>>>;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The game whose profile will be called `new.csv`.
const NEW: u32 = 1001;

/// A `prefs.csv` with the hard threshold at 50 and no `brightness` row (the factory 75).
const PREFS_50: &str = "QuadStick Configuration,Version 1.1\n\
Preferences,,,,\n\
prefs.csv,,,,\n\
Preference,Value,Units,Description,\n\
sip_puff_threshold,50,percent,,\n";

/// A profile with its own brightness at 20 % in its `Preferences` sheet.
const GAME_20: &str = "QuadStick Configuration,Version 1.5,,Game\n\
Profile Name,,Mode one\n\
game.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
\n\
Preferences\n\
\n\
Preference,Value,Units,Description\n\
brightness,20,percent\n";

/// A minimal profile called `file`, as another session would have left it on the controller.
fn profile(file: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.5,,Other\nProfile Name,,Mode one\n{file}\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\n"
    )
}

/// A fake Steam with one library and the game [`NEW`].
fn steam(dir: &Path) -> PathBuf {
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
    fs::write(
        apps.join(format!("appmanifest_{NEW}.acf")),
        format!(
            "\"AppState\"\n{{\n\t\"appid\"\t\t\"{NEW}\"\n\t\"name\"\t\t\"new\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"new\"\n}}\n"
        ),
    )
    .unwrap();
    root
}

/// Faults that can be provoked on the link (each one, once).
#[derive(Default)]
struct Faults {
    /// The controller says "no" (`space`) to the next `stage_begin`: a live test that fails with the link in perfect
    /// condition.
    reject_stage_begin: AtomicBool,
    /// The reply to the next `stage_begin` of this file is lost: the controller does it, and the app times out.
    swallow_stage_begin_of: Mutex<Option<String>>,
}

/// A simulator transport that records what is sent and provokes the [`Faults`].
struct Recorded {
    inside: SimTransport,
    lines: Lines,
    faults: Arc<Faults>,
    fake_reply: Option<String>,
    /// The `id` of the request whose reply is dropped.
    swallowed_id: Option<String>,
}

/// The `id` of a request line.
fn id_of(line: &str) -> String {
    let after = line.split("\"id\":").nth(1).unwrap();
    after.chars().take_while(char::is_ascii_digit).collect()
}

impl Transport for Recorded {
    fn send(&mut self, line: &str) -> io::Result<()> {
        lock(&self.lines).push(line.trim_end().to_owned());
        if line.contains("\"cmd\":\"stage_begin\"") {
            if self.faults.reject_stage_begin.swap(false, Ordering::SeqCst) {
                let id = id_of(line);
                self.fake_reply = Some(format!(
                    "{{\"id\":{id},\"ok\":false,\"err\":\"space\",\"msg\":\"does not fit\"}}"
                ));
                return Ok(());
            }
            let mut swallow = lock(&self.faults.swallow_stage_begin_of);
            if swallow
                .as_deref()
                .is_some_and(|name| line.contains(&format!("\"name\":\"{name}\"")))
            {
                *swallow = None;
                self.swallowed_id = Some(id_of(line));
            }
        }
        self.inside.send(line)
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if let Some(fake) = self.fake_reply.take() {
            return Ok(Some(fake));
        }
        let l = self.inside.receive(wait)?;
        if let (Some(line), Some(id)) = (&l, &self.swallowed_id)
            && line.starts_with(&format!("{{\"id\":{id},"))
        {
            self.swallowed_id = None;
            return Ok(None);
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
            lines: self.lines.clone(),
            faults: self.faults.clone(),
            fake_reply: None,
            swallowed_id: None,
        }))
    }
}

/// Temporary folders, Steam with one game and a simulated controller (with slots, the current firmware, unless
/// [`Bench::no_slots`]).
struct Bench {
    _tmp: tempfile::TempDir,
    paths: Paths,
    sim: Sim,
    lines: Lines,
    faults: Arc<Faults>,
}

impl Bench {
    fn new() -> Self {
        Self::with(SimConfig::default())
    }

    /// A controller with the pre-slots firmware: it stores a single profile.
    fn no_slots() -> Self {
        Self::with(SimConfig {
            slots: false,
            ..SimConfig::default()
        })
    }

    fn with(cfg: SimConfig) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::new(
            tmp.path().join("Profiles"),
            tmp.path().join("backups"),
            Some(steam(tmp.path())),
        );
        Self {
            _tmp: tmp,
            paths,
            sim: Arc::new(Mutex::new(Simulator::new(cfg))),
            lines: Arc::new(Mutex::new(Vec::new())),
            faults: Arc::new(Faults::default()),
        }
    }

    /// A core already connected to the controller.
    fn connected(&self) -> Core {
        self.connected_waiting(link::REQUEST_TIMEOUT)
    }

    /// The same, waiting at most `timeout` for each reply.
    fn connected_waiting(&self, timeout: Duration) -> Core {
        let mut n = Core::new(
            self.paths.clone(),
            Box::new(ProbeConnector {
                sim: self.sim.clone(),
                lines: self.lines.clone(),
                faults: self.faults.clone(),
            }),
        )
        .with_request_timeout(timeout);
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

    /// Stores these files in the flash, as another session would before opening the app.
    fn in_flash(&self, files: &[(&str, &str)]) {
        let (s, _ev) = Session::open(Box::new(SimTransport::new(self.sim.clone()))).unwrap();
        for (name, text) in files {
            s.stage(name, text.as_bytes()).unwrap();
        }
        s.commit().unwrap();
    }

    /// The text of a file in the controller's flash.
    fn in_flash_text(&self, name: &str) -> String {
        String::from_utf8(self.sim().flash()[name].clone()).unwrap()
    }

    fn sent_count(&self) -> usize {
        lock(&self.lines).len()
    }

    fn sent_from(&self, from: usize) -> Vec<String> {
        lock(&self.lines)[from..].to_vec()
    }

    /// The last `name` the app staged on the controller, put back together from its `stage_data` lines.
    fn last_staged(&self, name: &str) -> String {
        let lines = lock(&self.lines);
        let of_name = |l: &String, cmd: &str| {
            l.contains(&format!("\"cmd\":\"{cmd}\"")) && l.contains(&format!("\"name\":\"{name}\""))
        };
        let begin = lines
            .iter()
            .rposition(|l| of_name(l, "stage_begin"))
            .unwrap_or_else(|| panic!("{name} was never staged"));
        let mut data = Vec::new();
        for l in lines[begin..].iter().filter(|l| of_name(l, "stage_data")) {
            let v: serde_json::Value = serde_json::from_str(l).unwrap();
            data.extend(
                base64::engine::general_purpose::STANDARD
                    .decode(v["data"].as_str().unwrap())
                    .unwrap(),
            );
        }
        String::from_utf8(data).unwrap()
    }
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

/// What the "Controller" screen gets about the LED brightness.
fn brightness(n: &Core) -> LedBrightness {
    match n.controller_state() {
        ControllerState::Connected { led_brightness, .. } => led_brightness,
        other => panic!("not connected: {other:?}"),
    }
}

/// `brightness` in a `prefs.csv`, as the controller reads it.
fn brightness_in(prefs: &str) -> i64 {
    pref_value(Some(prefs), PrefName::Brightness)
}

/// Waits for the core to see the controller unplugged.
fn until_searching(n: &mut Core) {
    let end = Instant::now() + Duration::from_secs(3);
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        n.poll();
        thread::sleep(Duration::from_millis(10));
    }
}

// ------------------------------------------------------------------------------ the brief's cases

#[test]
fn preview_stages_prefs_and_does_not_save() {
    let b = Bench::new();
    let mut n = b.connected();
    let flash_before = b.sim().flash().clone();
    let before = b.sent_count();

    n.set_led_brightness(30, false).unwrap();

    assert_eq!(written(&b.sent_from(before)), ["prefs.csv"]);
    assert_eq!(b.sim().staged().written, ["prefs.csv"]);
    let staged = b.last_staged("prefs.csv");
    assert!(
        staged.lines().any(|l| l.starts_with("brightness,30")),
        "{staged}"
    );
    assert_eq!(
        staged,
        with_pref_value(None, PrefName::Brightness, 30).unwrap()
    );
    assert_eq!(b.sim().flash(), &flash_before, "nothing saved");
    assert_eq!(brightness(&n).value, 30);
}

#[test]
fn saving_writes_prefs_csv() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();

    n.set_led_brightness(30, true).unwrap();

    let saved = b.in_flash_text("prefs.csv");
    assert!(
        saved.lines().any(|l| l.starts_with("brightness,30")),
        "{saved}"
    );
    // The other rows stay as they were: only `brightness` changes.
    let prefs_50 = profiles::normalize(PREFS_50.as_bytes()).unwrap();
    assert_eq!(
        saved,
        with_pref_value(Some(&prefs_50), PrefName::Brightness, 30).unwrap()
    );
    assert!(saved.contains("sip_puff_threshold,50,percent"), "{saved}");
    assert_eq!(pref_value(Some(&saved), PrefName::SipPuffThreshold), 50);
    assert_eq!(brightness(&n).value, 30);
    assert!(b.sim().staged().written.is_empty(), "nothing provisional");
    assert!(!n.has_changes());
}

#[test]
fn without_prefs_csv_saves_the_factory_one() {
    let b = Bench::new();
    let mut n = b.connected();
    assert!(!b.sim().flash().contains_key("prefs.csv"));

    n.set_led_brightness(30, true).unwrap();

    assert_eq!(
        b.in_flash_text("prefs.csv"),
        with_pref_value(None, PrefName::Brightness, 30).unwrap()
    );
    assert_eq!(brightness(&n).value, 30);
}

#[test]
fn a_profile_under_test_blocks_it() {
    let b = Bench::new();
    let mut n = b.connected();
    assert_eq!(brightness(&n).blocked, None);
    n.open_game(NEW).unwrap();
    n.try_on_controller().unwrap();
    assert_eq!(brightness(&n).blocked, Some(BrightnessBlock::UnderTest));

    let before = b.sent_count();
    let e = n.set_led_brightness(30, true).unwrap_err();
    assert!(matches!(e, CoreError::UnderTest), "{e:?}");
    assert_eq!(e.kind(), CoreErrorKind::UnderTest);
    let sent = b.sent_from(before);
    assert!(written(&sent).is_empty(), "{sent:?}");
    assert!(sent.is_empty(), "nothing is sent: {sent:?}");
    // And `commit` would have saved the profile under test: the flash has no profile.
    assert!(!b.sim().flash().contains_key("new.csv"));
}

#[test]
fn busy_keeps_the_preview() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    let flash_before = b.sim().flash().clone();
    b.sim().fail_next_commit();

    let e = n.set_led_brightness(30, true).unwrap_err();

    assert!(
        matches!(&e, CoreError::Link(LinkError::Controller(m)) if m.code == "busy"),
        "{e:?}"
    );
    assert_eq!(b.sim().flash(), &flash_before, "nothing saved");
    assert_eq!(brightness(&n).value, 30, "the preview stays");
    assert_eq!(b.sim().staged().written, ["prefs.csv"], "still provisional");
    assert_eq!(brightness_in(&b.last_staged("prefs.csv")), 30);
}

#[test]
fn own_brightness_of_the_active_profile() {
    let b = Bench::new();
    {
        let n = b.connected();
        assert_eq!(brightness(&n).own, None, "no profile on the controller");
    }
    b.in_flash(&[
        ("game.csv", GAME_20),
        ("slots.csv", "slot,1,game.csv,FFD000\n"),
    ]);
    let n = b.connected();
    match n.controller_state() {
        ControllerState::Connected { profile, .. } => {
            assert_eq!(profile.as_deref(), Some("game.csv"));
        }
        other => panic!("{other:?}"),
    }
    let led = brightness(&n);
    assert_eq!(led.own, Some(20));
    assert_eq!(led.value, 75, "the general one is still the factory one");
}

/// A profile saved from the app with its own brightness: the screen says it, and after the save nothing is under test
/// (the app still remembers what it sent to test, but the controller has nothing provisional).
#[test]
fn after_saving_a_profile_it_is_not_blocked() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.set_pref("brightness", 20, PrefScope::Game).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    assert!(b.in_flash_text("new.csv").contains("brightness,20"));

    let led = brightness(&n);
    assert_eq!(led.own, Some(20));
    assert_eq!(led.blocked, None);
    n.set_led_brightness(30, true).unwrap();
    assert_eq!(brightness_in(&b.in_flash_text("prefs.csv")), 30);
    assert_eq!(brightness(&n).own, Some(20), "the game keeps its own");
}

#[test]
fn saving_rebases_the_open_profile() {
    let b = Bench::new();
    b.in_flash(&[("prefs.csv", PREFS_50)]);
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    // A change to the controller's default value whose live test fails: it stays in the app, unsaved, and nothing is
    // provisional on the controller.
    b.faults.reject_stage_begin.store(true, Ordering::SeqCst);
    n.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert!(b.sim().staged().written.is_empty());
    assert_eq!(brightness(&n).blocked, None);

    n.set_led_brightness(30, true).unwrap();
    assert_eq!(brightness_in(&b.in_flash_text("prefs.csv")), 30);

    // The change made here is still there, unsaved, and the profile now starts from the new brightness.
    assert!(n.has_changes());
    let pref = |name: &str| {
        n.view()
            .unwrap()
            .prefs
            .into_iter()
            .find(|p| p.name == name)
            .unwrap()
    };
    assert_eq!(pref("sip_puff_threshold").controller_value, 45);
    assert_eq!(pref("brightness").controller_value, 30);
    // No question either: the brightness saved from the slider is not a controller value the profile would overwrite.
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    let saved = b.in_flash_text("prefs.csv");
    assert_eq!(brightness_in(&saved), 30, "{saved}");
    assert_eq!(pref_value(Some(&saved), PrefName::SipPuffThreshold), 45);
}

#[test]
fn unplugging_forgets_the_preview() {
    let b = Bench::new();
    let prefs_60 = with_pref_value(None, PrefName::Brightness, 60).unwrap();
    b.in_flash(&[("prefs.csv", &prefs_60)]);
    let mut n = b.connected();
    assert_eq!(brightness(&n).value, 60);
    n.set_led_brightness(30, false).unwrap();
    assert_eq!(brightness(&n).value, 30);

    b.sim().unplug();
    until_searching(&mut n);
    b.sim().plug_in();
    n.poll();

    assert_eq!(brightness(&n).value, 60, "the one in the flash");
    assert!(b.sim().staged().written.is_empty());
}

// ------------------------------------------------------------------------------ and around them

/// A live test that did not answer in time leaves on the controller what it had already sent (here, the `stage_rm` of
/// the other game's profile), and the app, which does not ask again after a timeout, does not know. The brightness is not
/// saved with it: the `commit` would delete that profile from the flash.
#[test]
fn a_timed_out_live_test_is_not_committed_with_the_brightness() {
    let b = Bench::no_slots();
    b.in_flash(&[("old.csv", &profile("old.csv"))]);
    let mut n = b.connected_waiting(Duration::from_millis(300));
    n.open_game(NEW).unwrap();
    *lock(&b.faults.swallow_stage_begin_of) = Some("new.csv".to_owned());
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(
        b.sim().staged().deleted,
        ["old.csv"],
        "the controller has it"
    );
    assert_eq!(
        brightness(&n).blocked,
        None,
        "and the app does not know: it did not ask again"
    );

    let e = n.set_led_brightness(30, true).unwrap_err();

    assert!(matches!(e, CoreError::UnderTest), "{e:?}");
    assert!(b.sim().flash().contains_key("old.csv"), "nothing deleted");
    assert!(!b.sim().flash().contains_key("prefs.csv"), "nothing saved");
    assert_eq!(brightness(&n).blocked, Some(BrightnessBlock::UnderTest));
}

/// A slot activated from the app is provisional, and a `commit` saves the active slot too: the brightness is not
/// saved while it is, and nothing is sent. Going back to what is saved (`revert`) unblocks it.
#[test]
fn an_unsaved_slot_blocks_it() {
    let b = Bench::new();
    b.in_flash(&[
        ("a.csv", &profile("a.csv")),
        ("b.csv", &profile("b.csv")),
        ("slots.csv", "slot,1,a.csv,FFD000\nslot,2,b.csv,FFD000\n"),
    ]);
    let mut n = b.connected();
    assert_eq!(brightness(&n).blocked, None);

    n.activate_slot(2).unwrap();
    assert_eq!(brightness(&n).blocked, Some(BrightnessBlock::UnderTest));
    let before = b.sent_count();
    let e = n.set_led_brightness(30, true).unwrap_err();
    assert!(matches!(e, CoreError::UnderTest), "{e:?}");
    assert!(b.sent_from(before).is_empty(), "{:?}", b.sent_from(before));

    n.open_game(NEW).unwrap();
    n.discard().unwrap();
    assert_eq!(brightness(&n).blocked, None);
    n.set_led_brightness(30, true).unwrap();
    assert_eq!(brightness_in(&b.in_flash_text("prefs.csv")), 30);
    match n.controller_state() {
        ControllerState::Connected { active_slot, .. } => assert_eq!(active_slot, Some(1)),
        other => panic!("{other:?}"),
    }
}

/// The controller has a `prefs.csv` the app cannot use (another program wrote it): it is not replaced from the slider,
/// neither as it was read nor after opening a profile made the app start from the factory values.
#[test]
fn an_unusable_prefs_csv_is_not_replaced() {
    let b = Bench::new();
    let foreign = "hello,world\r\nbrightness,60\r\n";
    b.in_flash(&[("prefs.csv", foreign)]);
    let mut n = b.connected();
    assert_eq!(
        brightness(&n).value,
        75,
        "the app starts from the factory value"
    );

    let unusable = |e: CoreError| {
        assert!(
            matches!(e, CoreError::Profile(ProfileError::UnreadableProfile(_))),
            "{e:?}"
        );
    };
    let before = b.sent_count();
    unusable(n.set_led_brightness(30, true).unwrap_err());
    n.open_game(NEW).unwrap();
    unusable(n.set_led_brightness(30, true).unwrap_err());
    assert!(written(&b.sent_from(before)).is_empty());
    assert_eq!(b.in_flash_text("prefs.csv"), foreign);
}

/// An edit of the open profile starts its live test from what is saved (`revert`): the preview is gone from the
/// controller, and the screen shows the saved value again.
#[test]
fn a_profile_edit_drops_the_preview() {
    let b = Bench::new();
    let mut n = b.connected();
    n.set_led_brightness(30, false).unwrap();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();

    let led = brightness(&n);
    assert_eq!(led.value, 75);
    assert_eq!(led.blocked, Some(BrightnessBlock::UnderTest));
    assert_eq!(brightness_in(&b.last_staged("prefs.csv")), 75);
}

/// The brightness shown without saving (here, after a `busy`) is not an unsaved change: a profile can be opened, closing
/// does not ask, and the open profile says it is the saved one.
#[test]
fn the_preview_is_not_an_unsaved_change() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    b.sim().fail_next_commit();
    assert!(n.set_led_brightness(30, true).is_err());
    assert_eq!(b.sim().staged().written, ["prefs.csv"]);

    assert!(!n.has_changes());
    let v = n.view().unwrap();
    assert_eq!(v.on_controller, profiles::OnController::Saved);
    assert!(!v.profile_dirty && !v.controller_dirty);
    n.open_game(NEW).unwrap();
    assert_eq!(brightness(&n).value, 30, "the controller still shows it");
}

/// "Save slots" starts from what is saved (`revert`) when the controller has something provisional, also with only the
/// brightness preview: its `commit` does not save that brightness behind the app's back.
#[test]
fn saving_the_slots_does_not_save_the_preview() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();
    assert_eq!(n.save(false).unwrap(), SaveOutcome::Done);
    n.set_led_brightness(30, false).unwrap();
    n.set_gesture(3000, profiles::GestureDirection::Sip)
        .unwrap();

    assert_eq!(n.save_slots(false).unwrap(), SaveOutcome::Done);
    assert!(b.in_flash_text("slots.csv").contains("hold_ms,3000"));
    assert_eq!(brightness_in(&b.in_flash_text("prefs.csv")), 75);
    assert!(b.sim().staged().written.is_empty());
    assert_eq!(brightness(&n).value, 75);
}

/// A profile open without changes is rebuilt on the new brightness: the next profile save does not put the old one
/// back in `prefs.csv`.
#[test]
fn saving_rebases_an_open_profile_without_changes() {
    let b = Bench::new();
    let mut n = b.connected();
    n.open_game(NEW).unwrap();

    n.set_led_brightness(30, true).unwrap();
    assert!(!n.has_changes());

    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    assert_eq!(n.save(true).unwrap(), SaveOutcome::Done);
    assert_eq!(brightness_in(&b.in_flash_text("prefs.csv")), 30);
    assert_eq!(brightness(&n).value, 30);
}

/// The controller answers the `commit` without saving: it is not taken as saved, and the connection is dropped so that
/// everything is read again.
#[test]
fn a_commit_that_does_not_save_is_not_taken_as_saved() {
    let b = Bench::new();
    let mut n = b.connected();
    b.sim().fake_next_commit();

    let e = n.set_led_brightness(30, true).unwrap_err();

    assert!(matches!(e, CoreError::NotConfirmed), "{e:?}");
    assert_eq!(n.controller_state(), ControllerState::Searching);
    assert!(!b.sim().flash().contains_key("prefs.csv"));
}

#[test]
fn out_of_range_and_without_a_controller() {
    let b = Bench::new();
    let mut n = b.connected();
    let before = b.sent_count();
    let e = n.set_led_brightness(101, false).unwrap_err();
    assert!(
        matches!(e, CoreError::Profile(ProfileError::OutOfRange { .. })),
        "{e:?}"
    );
    assert!(b.sent_from(before).is_empty());
    assert_eq!(brightness(&n).value, 75);

    b.sim().unplug();
    until_searching(&mut n);
    assert!(matches!(
        n.set_led_brightness(30, true),
        Err(CoreError::NoController)
    ));
}
