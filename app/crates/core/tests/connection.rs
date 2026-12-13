//! Connecting to the controller must not freeze the app.
//!
//! Finding the controller, opening it and waiting for its `hello` (and its `ls`) from something that has the controller's USB id
//! and does not answer take several seconds per attempt. The UI layer keeps the core behind a `Mutex`: if the attempt were made
//! with the lock held, every UI command would wait just as long ("the app keeps spinning"). These tests pin down that polling
//! happens in three steps and that waiting for the controller stays outside the lock:
//! [`Core::start_polling`] → [`ConnectionAttempt::run`] → [`Core::finish_polling`].
//! [`Core::start_polling`] → [`ConnectionAttempt::run`] → [`Core::finish_polling`].
//!
//! And that, whatever happens to the attempt (a connector or a transport that panics, a controller that goes silent or that rejects
//! what it is asked on being adopted), the core does not end up without a connector, the polling thread does not die, and the state
//! does not flicker between connected and disconnected.
//!
//! The tests do not rely on how long each thing takes: a mute device stays silent until the test releases it, and what is checked
//! is the order of events. The long timeouts are only a cap in case something hangs.

use std::collections::VecDeque;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use app_core::{
    ConnectionAttempt, ConnectionOutcome, Connector, ControllerState, Core, NewProfileDetails,
    Notification, Paths,
};
use link::{SimTransport, Transport};
use profiles::GamePlatform;
use simulator::{SimConfig, Simulator};

/// The profile the tests open to have one: a PC profile without a cover.
fn probe() -> NewProfileDetails {
    NewProfileDetails {
        name: "Probe".into(),
        platform: GamePlatform::Pc,
        cover: None,
    }
}

type Sim = Arc<Mutex<Simulator>>;

/// How long each request to the controller waits in these tests when the timeout is what is being measured (in the
/// app it is 2 s).
const TIMEOUT: Duration = Duration::from_millis(500);

/// The timeout for tests where the device stays silent until released: a cap in case something hangs,
/// never what is waited for.
const TIMEOUT_CAP: Duration = Duration::from_secs(60);

/// How long to wait, at most, for something that should be immediate to happen.
const HUNG: Duration = Duration::from_secs(10);

const GAME: u32 = 1001;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A fake Steam with one game.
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
        apps.join(format!("appmanifest_{GAME}.acf")),
        format!(
            "\"AppState\"\n{{\n\t\"appid\"\t\t\"{GAME}\"\n\t\"name\"\t\t\"new\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"new\"\n}}\n"
        ),
    )
    .unwrap();
    root
}

fn paths(tmp: &Path) -> Paths {
    Paths::new(tmp.join("Profiles"), tmp.join("backups"), Some(steam(tmp)))
}

/// How the device handed out by [`Scriptable`] answers.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mode {
    /// Plugged in and never answers, until the test releases it with `Scriptable::release`:
    /// then it drops (`BrokenPipe`).
    Silent,
    /// It is the simulated controller, and it answers.
    Sim,
    /// It is the simulated controller, with the fault set by `Scriptable::fault`.
    SimWithFault,
    /// The connector itself panics when looking for the controller.
    ConnectorPanic,
    /// The connector hands out a transport that panics when sending the first line.
    TransportPanic,
}

/// Faults of the simulated controller in [`Mode::SimWithFault`], which can be lifted mid-connection.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Fault {
    Healthy,
    /// Swallows what it is sent and does not answer.
    StaySilent,
    /// Answers "no" (`busy`) to `stage_begin`: what it sends when a change is retried.
    RejectStage,
    /// Answers something unreadable to `status`.
    BreakStatus,
    /// Panics (the transport, on the link thread) on receiving.
    PanicOnReceive,
}

/// What the core sees when looking for the controller, as the test sees fit.
#[derive(Clone)]
struct Scriptable {
    mode: Arc<Mutex<Mode>>,
    sim: Sim,
    /// How many times `connect` has been called.
    attempts: Arc<AtomicUsize>,
    /// Raised on receiving the first `hello` of a mute transport: from then on, the attempt is
    /// waiting for an answer that never comes.
    hello_sent: Arc<AtomicBool>,
    /// The mute one stops being silent (drops) as soon as this is raised.
    release: Arc<AtomicBool>,
    fault: Arc<Mutex<Fault>>,
    /// How many lines a controller in [`Fault::StaySilent`] has received (the ones it swallows).
    swallowed: Arc<AtomicUsize>,
}

impl Scriptable {
    fn new(mode: Mode) -> Self {
        Self {
            mode: Arc::new(Mutex::new(mode)),
            sim: Arc::new(Mutex::new(Simulator::new(SimConfig::default()))),
            attempts: Arc::new(AtomicUsize::new(0)),
            hello_sent: Arc::new(AtomicBool::new(false)),
            release: Arc::new(AtomicBool::new(false)),
            fault: Arc::new(Mutex::new(Fault::Healthy)),
            swallowed: Arc::new(AtomicUsize::new(0)),
        }
    }

    fn set(&self, mode: Mode) {
        *lock(&self.mode) = mode;
    }

    fn break_down(&self, fault: Fault) {
        *lock(&self.fault) = fault;
    }

    fn attempts(&self) -> usize {
        self.attempts.load(Ordering::SeqCst)
    }
}

impl Connector for Scriptable {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        self.attempts.fetch_add(1, Ordering::SeqCst);
        let mode = *lock(&self.mode);
        match mode {
            Mode::ConnectorPanic => panic!("the test connector panics on purpose"),
            Mode::TransportPanic => Some(Box::new(PanicsOnSend)),
            Mode::Silent => Some(Box::new(ReleasableSilent {
                hello_sent: self.hello_sent.clone(),
                release: self.release.clone(),
            })),
            Mode::Sim | Mode::SimWithFault => {
                if !lock(&self.sim).plugged_in() {
                    return None;
                }
                Some(Box::new(WithFault {
                    inside: SimTransport::new(self.sim.clone()),
                    fault: (mode == Mode::SimWithFault).then(|| self.fault.clone()),
                    swallowed: self.swallowed.clone(),
                    replies: VecDeque::new(),
                }))
            }
        }
    }
}

/// Something plugged in that does not answer, and that signals as soon as it is sent the first `hello`. It stays silent
/// until `release` is raised; then the link drops.
struct ReleasableSilent {
    hello_sent: Arc<AtomicBool>,
    release: Arc<AtomicBool>,
}

impl Transport for ReleasableSilent {
    fn send(&mut self, _line: &str) -> io::Result<()> {
        self.hello_sent.store(true, Ordering::SeqCst);
        Ok(())
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if self.release.load(Ordering::SeqCst) {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        thread::sleep(wait.min(Duration::from_millis(5)));
        Ok(None)
    }
}

/// A transport that panics as soon as it is sent anything (it runs on the link thread).
struct PanicsOnSend;

impl Transport for PanicsOnSend {
    fn send(&mut self, _line: &str) -> io::Result<()> {
        panic!("the test transport panics on purpose");
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        thread::sleep(wait.min(Duration::from_millis(5)));
        Ok(None)
    }
}

/// The `id` of a line `{"id":12,...}`.
fn id_of(line: &str) -> String {
    let after = line.split("\"id\":").nth(1).unwrap_or("0");
    after.chars().take_while(char::is_ascii_digit).collect()
}

/// The simulated controller with faults that the test can lift.
struct WithFault {
    inside: SimTransport,
    fault: Option<Arc<Mutex<Fault>>>,
    swallowed: Arc<AtomicUsize>,
    /// Invented answers that go out before whatever the simulator answers.
    replies: VecDeque<String>,
}

impl WithFault {
    fn fault(&self) -> Fault {
        self.fault.as_ref().map_or(Fault::Healthy, |a| *lock(a))
    }
}

impl Transport for WithFault {
    fn send(&mut self, line: &str) -> io::Result<()> {
        match self.fault() {
            Fault::StaySilent => {
                self.swallowed.fetch_add(1, Ordering::SeqCst);
                Ok(())
            }
            Fault::RejectStage if line.contains("\"cmd\":\"stage_begin\"") => {
                self.replies.push_back(format!(
                    "{{\"id\":{},\"ok\":false,\"err\":\"busy\",\"msg\":\"the controller is busy\"}}",
                    id_of(line)
                ));
                Ok(())
            }
            Fault::BreakStatus if line.contains("\"cmd\":\"status\"") => {
                self.replies.push_back(format!(
                    "{{\"id\":{},\"ok\":true,\"staged\":\"broken\"}}",
                    id_of(line)
                ));
                Ok(())
            }
            _ => self.inside.send(line),
        }
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        match self.fault() {
            Fault::StaySilent => {
                thread::sleep(wait.min(Duration::from_millis(5)));
                return Ok(None);
            }
            Fault::PanicOnReceive => {
                panic!("the test transport panics on receiving")
            }
            _ => {}
        }
        if let Some(r) = self.replies.pop_front() {
            return Ok(Some(r));
        }
        self.inside.receive(wait)
    }
}

fn core(tmp: &Path, c: &Scriptable) -> Core {
    Core::new(paths(tmp), Box::new(c.clone())).with_request_timeout(TIMEOUT)
}

/// What the UI's polling thread does with the shared core, once: the lock only
/// to decide and to adopt, and waiting for the controller outside it.
fn poll_like_the_ui(n: &Mutex<Core>) -> Vec<Notification> {
    let (mut notices, attempt) = lock(n).start_polling();
    if let Some(attempt) = attempt {
        let result = attempt.run();
        notices.extend(lock(n).finish_polling(result));
    }
    notices
}

/// A poll on its own thread, like the app's: if the thread dies, the test fails.
fn poll_on_a_thread(n: &Arc<Mutex<Core>>, if_dies: &str) -> Vec<Notification> {
    let n = n.clone();
    thread::spawn(move || poll_like_the_ui(&n))
        .join()
        .unwrap_or_else(|_| panic!("{if_dies}"))
}

/// Waits for a thread's result without hanging the test if it never arrives.
fn wait<T>(rx: &mpsc::Receiver<T>, what: &str) -> T {
    rx.recv_timeout(HUNG)
        .unwrap_or_else(|_| panic!("{what}: did not happen within {HUNG:?}"))
}

fn error_state(n: &Core) -> bool {
    matches!(n.controller_state(), ControllerState::Error { .. })
}

fn connected(n: &Core) -> bool {
    matches!(n.controller_state(), ControllerState::Connected { .. })
}

fn has_controller(notices: &[Notification], f: impl Fn(&ControllerState) -> bool) -> bool {
    notices
        .iter()
        .any(|a| matches!(a, Notification::Controller(e) if f(e)))
}

fn controller_count(notices: &[Notification]) -> usize {
    notices
        .iter()
        .filter(|a| matches!(a, Notification::Controller(_)))
        .count()
}

fn has_log(notices: &[Notification], text: &str) -> bool {
    notices
        .iter()
        .any(|a| matches!(a, Notification::Log(e) if e.text.contains(text)))
}

/// Four waiting polls (no attempt): the next one is the retry.
fn wait_for_retry(n: &mut Core) {
    for _ in 0..4 {
        assert!(n.start_polling().1.is_none(), "it retried too early");
    }
}

fn wait_for_shared_retry(n: &Mutex<Core>) {
    wait_for_retry(&mut lock(n));
}

// ------------------------------------------------------------------------- the danger

/// The danger: with something plugged in that does not answer, every attempt to connect held the core's lock
/// until the `hello` timed out, and every UI command waited just as long.
///
/// The device stays silent until the test releases it: if the commands finish while the poll
/// is still waiting for it, they were not waiting for it. (With the lock held by the poll,
/// the commands would never finish and the cap would declare them hung.)
#[test]
fn with_a_controller_that_does_not_reply_commands_do_not_wait() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::Silent);
    let n = Arc::new(Mutex::new(
        Core::new(paths(tmp.path()), Box::new(c.clone())).with_request_timeout(TIMEOUT_CAP),
    ));
    lock(&n).new_standalone_profile(probe()).unwrap();

    let (poll_tx, poll_rx) = mpsc::channel();
    let poll_running = Arc::new(AtomicBool::new(true));
    {
        let (n, running) = (n.clone(), poll_running.clone());
        thread::spawn(move || {
            let notices = poll_like_the_ui(&n);
            running.store(false, Ordering::SeqCst);
            let _ = poll_tx.send(notices);
        });
    }
    let end = Instant::now() + HUNG;
    while !c.hello_sent.load(Ordering::SeqCst) {
        assert!(
            Instant::now() < end,
            "the poll never got to request the hello"
        );
        thread::sleep(Duration::from_millis(2));
    }
    // The poll is right now waiting for the answer that never comes.
    assert!(poll_running.load(Ordering::SeqCst));

    // The commands, on another thread: if the lock were held they would stay stuck there.
    let (tx, rx) = mpsc::channel();
    {
        let n = n.clone();
        thread::spawn(move || {
            let mut slowest = Duration::ZERO;
            let mut command = |task: &dyn Fn(&mut Core)| {
                let t = Instant::now();
                task(&mut lock(&n));
                slowest = slowest.max(t.elapsed());
            };
            command(&|n| {
                let _ = n.has_changes();
            });
            command(&|n| assert_eq!(n.games().len(), 1));
            command(&|n| {
                n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
                    .unwrap();
            });
            command(&|n| assert!(n.view().is_some()));
            command(&|n| {
                let _ = n.controller_state();
            });
            command(&|n| {
                let _ = n.recent_log(50);
            });
            // Like the 30 Hz thread.
            command(&|n| assert!(n.telemetry().is_none()));
            let _ = tx.send(slowest);
        });
    }
    let slowest = wait(
        &rx,
        "the commands were left waiting for the connection attempt (does the poll hold the lock?)",
    );
    eprintln!("the slowest command with the poll waiting for the controller: {slowest:?}");
    assert!(
        poll_running.load(Ordering::SeqCst),
        "the commands should have finished while the poll is still waiting"
    );

    // The device is released: the attempt ends, with the usual state (an error that
    // is retried), without losing what was edited in the meantime.
    c.release.store(true, Ordering::SeqCst);
    let notices = wait(&poll_rx, "the poll did not end on releasing the device");
    let n = lock(&n);
    assert!(error_state(&n), "{:?}", n.controller_state());
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Error { .. }
    )));
    assert!(
        n.has_changes(),
        "what was edited during the attempt is still there"
    );
}

/// The whole poll (`poll`, for whoever has the core exclusively) does the same as the three
/// steps by hand.
#[test]
fn poll_is_the_three_phases_together() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::Sim);
    let mut n = core(tmp.path(), &c);
    let notices = n.poll();
    assert!(connected(&n));
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Connected { .. }
    )));
    assert_eq!(c.attempts(), 1);
    // Connected, it does not look again.
    n.poll();
    assert_eq!(c.attempts(), 1);
}

#[test]
fn the_attempt_and_its_outcome_can_be_sent_to_another_thread() {
    fn is_send<T: Send + 'static>() {}
    is_send::<ConnectionAttempt>();
    is_send::<ConnectionOutcome>();
    is_send::<Core>();
}

// --------------------------------------------------------------- only one attempt at a time

#[test]
fn while_an_attempt_is_in_progress_no_other_is_started() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::Sim);
    let mut n = core(tmp.path(), &c);

    let (_, first) = n.start_polling();
    let first = first.expect("without a controller, the first poll attempts to connect");
    // The attempt is out: neither another `start_polling` nor `poll` starts one.
    let (_, second) = n.start_polling();
    assert!(second.is_none(), "two attempts at once");
    n.poll();
    assert_eq!(c.attempts(), 0, "nobody has run the attempt yet");
    assert!(matches!(n.controller_state(), ControllerState::Searching));

    // On running and adopting it, the core has its connector back and adopts the controller.
    let notices = n.finish_polling(first.run());
    assert_eq!(c.attempts(), 1);
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Connected { .. }
    )));
    assert!(connected(&n));

    // The controller is lost: the connector is still the core's and it is looked for again.
    lock(&c.sim).unplug();
    let end = Instant::now() + HUNG;
    while !matches!(n.controller_state(), ControllerState::Searching) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        n.poll();
        thread::sleep(Duration::from_millis(10));
    }
    let before = c.attempts();
    n.poll();
    assert!(c.attempts() > before, "still searching");
}

// ------------------------------------------- a lost attempt does not leave without a connector

/// An attempt that is dropped without running (or a result that is not adopted) returns the connector to the
/// core: it does not stop looking for the controller forever.
#[test]
fn a_dropped_attempt_returns_the_connector() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::Sim);
    let mut n = core(tmp.path(), &c);

    // Without running it.
    let (_, attempt) = n.start_polling();
    drop(attempt.expect("time to search"));
    let (_, again) = n.start_polling();
    let attempt = again.expect("the connector should have come back on dropping the attempt");
    assert_eq!(c.attempts(), 0, "nobody has run it");

    // Executed, but without adopting the result (the app was quitting).
    let result = attempt.run();
    assert_eq!(c.attempts(), 1);
    drop(result);
    let (_, and_another) = n.start_polling();
    assert!(
        and_another.is_some(),
        "the connector should have come back on dropping the outcome"
    );
}

/// The polling thread, with a connector that panics: it stays alive, the state is an error with its
/// log line, commands keep working, the retry comes at its time with the connector at
/// hand, and a healthy controller that appears later is adopted.
#[test]
fn a_connector_that_panics_does_not_leave_the_app_without_searching() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::ConnectorPanic);
    let n = Arc::new(Mutex::new(core(tmp.path(), &c)));
    lock(&n).new_standalone_profile(probe()).unwrap();
    {
        let mut n = lock(&n);
        let revision = n.revision();
        n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
            .unwrap();
    }

    let poll = |n: &Arc<Mutex<Core>>| {
        poll_on_a_thread(n, "the poll thread cannot die because the connector panics")
    };
    let notices = poll(&n);
    assert_eq!(c.attempts(), 1);
    {
        let n = n.lock().expect("the lock cannot be left poisoned");
        assert!(error_state(&n), "{:?}", n.controller_state());
        assert!(has_controller(&notices, |e| matches!(
            e,
            ControllerState::Error { .. }
        )));
        assert!(n.has_changes(), "what was edited is still in the app");
    }
    assert!(
        has_log(&notices, "controller search failed; it will be retried"),
        "{notices:?}"
    );
    // Commands keep working.
    {
        let mut n = lock(&n);
        assert_eq!(n.games().len(), 1);
        let revision = n.revision();
        n.assign(revision, 1, "mp_right_puff", "dpad_S", None)
            .unwrap();
        assert!(n.view().is_some());
    }

    // The retry comes at its time (four waiting polls), with the connector at hand: it panics
    // again, and the thread stays alive.
    wait_for_shared_retry(&n);
    let notices = poll(&n);
    assert_eq!(c.attempts(), 2, "the retry comes on the fifth poll");
    assert!(error_state(&lock(&n)));
    assert!(
        !has_controller(&notices, |_| true),
        "the same error is not notified again: {notices:?}"
    );

    // A healthy controller appears later: it is adopted, and the unsaved changes are tried again.
    c.set(Mode::Sim);
    wait_for_shared_retry(&n);
    let notices = poll(&n);
    assert_eq!(c.attempts(), 3);
    assert!(connected(&lock(&n)));
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Connected { .. }
    )));
    assert!(has_log(
        &notices,
        "unsaved changes tested on the controller again"
    ));
}

/// The same with a transport that panics (on the link thread): the session does not open,
/// the error is the usual one, and the next attempt is made at its time.
#[test]
fn a_transport_that_panics_is_treated_as_a_controller_that_does_not_reply() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::TransportPanic);
    let n = Arc::new(Mutex::new(core(tmp.path(), &c)));
    lock(&n).new_standalone_profile(probe()).unwrap();

    let poll = |n: &Arc<Mutex<Core>>| {
        poll_on_a_thread(n, "the poll thread cannot die because the transport panics")
    };
    let notices = poll(&n);
    {
        let n = n.lock().expect("the lock cannot be left poisoned");
        assert!(error_state(&n), "{:?}", n.controller_state());
    }
    assert!(
        has_log(&notices, "did not reply") || has_log(&notices, "disconnected"),
        "{notices:?}"
    );
    {
        let mut n = lock(&n);
        assert!(n.view().is_some());
        assert!(!n.has_changes());
        let revision = n.revision();
        n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
            .unwrap();
    }

    wait_for_shared_retry(&n);
    let _ = poll(&n);
    assert_eq!(c.attempts(), 2, "the retry comes on the fifth poll");

    c.set(Mode::Sim);
    wait_for_shared_retry(&n);
    let notices = poll(&n);
    assert!(connected(&lock(&n)));
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Connected { .. }
    )));
}

/// A transport that panics with the controller already connected is noticed as a disconnection (the
/// event channel closes), it does not stay "Connected" forever.
#[test]
fn a_transport_that_panics_once_connected_is_a_disconnection() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::SimWithFault);
    let mut n = core(tmp.path(), &c);
    n.poll();
    assert!(connected(&n));

    c.break_down(Fault::PanicOnReceive);
    let end = Instant::now() + HUNG;
    let mut notices = Vec::new();
    while connected(&n) {
        assert!(Instant::now() < end, "the disconnection was not seen");
        notices.extend(n.start_polling().0);
        thread::sleep(Duration::from_millis(5));
    }
    assert!(has_controller(&notices, |e| *e == ControllerState::Searching));
    assert!(has_log(&notices, "controller disconnected"), "{notices:?}");
}

// ----------------------------------------------- the retry, at its usual pace

/// After a controller that does not answer: error, the usual wait of about 5 polls (no opening the
/// port every second), another attempt at its time, and a controller that finally answers is adopted with everything
/// that entails (the unsaved changes are tried again on it).
#[test]
fn after_no_reply_it_retries_at_its_own_pace_and_is_adopted_when_it_replies() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::Silent);
    let mut n = core(tmp.path(), &c);
    n.new_standalone_profile(probe()).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();

    // First poll: it tries, no answer, and the hello timeout expires.
    let t = Instant::now();
    let notices = n.poll();
    assert!(
        t.elapsed() >= TIMEOUT,
        "the attempt should have waited for the hello timeout ({TIMEOUT:?})"
    );
    assert_eq!(c.attempts(), 1);
    assert!(error_state(&n), "{:?}", n.controller_state());
    assert!(has_controller(
        &notices,
        |e| matches!(e, ControllerState::Error { cause } if serde_json::to_value(cause).unwrap()["reason"]["code"] == "no_reply_in_time")
    ));
    assert!(has_log(&notices, "did not reply"), "{notices:?}");

    // The next four polls do not touch the port.
    wait_for_retry(&mut n);
    assert_eq!(c.attempts(), 1);

    // The fifth is the retry. The controller still does not answer: another error, without repeated noise.
    let notices = n.poll();
    assert_eq!(c.attempts(), 2, "the retry comes on the fifth poll");
    assert!(error_state(&n));
    assert!(
        !has_controller(&notices, |_| true),
        "the same error is not notified again: {notices:?}"
    );

    // Now the device starts answering: it waits for its turn and is adopted.
    c.set(Mode::Sim);
    wait_for_retry(&mut n);
    let notices = n.poll();
    assert_eq!(c.attempts(), 3);
    assert!(connected(&n), "{:?}", n.controller_state());
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Connected { .. }
    )));
    assert!(
        has_log(&notices, "unsaved changes tested on the controller again"),
        "{notices:?}"
    );
    assert_eq!(
        lock(&c.sim).staged().written,
        // With slots (the simulator's default), also the `slots.csv` that puts the profile in its slot.
        [
            "prefs.csv".to_owned(),
            "Probe.csv".to_owned(),
            "slots.csv".to_owned()
        ]
    );
    assert!(n.has_changes());
}

// ----------- retrying the changes on adopting the connection: what fails and what is done

/// A core with an edited profile (there is something to retry on connecting), an attempt already
/// executed against a controller that answered everything, and the fault raised just before adopting it.
fn adopt_with(fault: Fault) -> (Core, Scriptable, Vec<Notification>, tempfile::TempDir) {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::SimWithFault);
    let mut n = core(tmp.path(), &c);
    n.new_standalone_profile(probe()).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let (_, attempt) = n.start_polling();
    let result = attempt.unwrap().run();
    c.break_down(fault);
    let notices = n.finish_polling(result);
    (n, c, notices, tmp)
}

/// The controller answers "no" to what is resent: that is an answer, the link is fine. It
/// stays connected, what it said is noted and the change stays unsaved; no connecting and dropping.
#[test]
fn if_the_controller_rejects_what_is_staged_again_it_stays_connected_without_a_blink() {
    let (mut n, c, notices, _tmp) = adopt_with(Fault::RejectStage);
    assert!(connected(&n), "{:?}", n.controller_state());
    assert_eq!(
        controller_count(&notices),
        1,
        "'connected' is notified once and no more: {notices:?}"
    );
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Connected { .. }
    )));
    assert!(
        has_log(&notices, "could not test the change on the controller")
            && has_log(&notices, "the controller rejected the command")
            && has_log(&notices, "busy"),
        "{notices:?}"
    );
    assert!(n.has_changes(), "the change is still unsaved in the app");

    // And nothing is retried: it stays connected.
    for _ in 0..8 {
        let (notices, attempt) = n.start_polling();
        assert!(attempt.is_none());
        assert!(!has_controller(&notices, |_| true), "{notices:?}");
    }
    assert_eq!(c.attempts(), 1);
    assert!(connected(&n));
}

/// The controller answers something unreadable: the session cannot be trusted. It is dropped, with an error and the usual
/// wait, and on retrying the change is tried again.
#[test]
fn if_the_reply_to_what_is_staged_again_is_unreadable_it_is_released_with_a_wait() {
    let (mut n, c, notices, _tmp) = adopt_with(Fault::BreakStatus);
    assert!(error_state(&n), "{:?}", n.controller_state());
    assert!(
        matches!(n.controller_state(), ControllerState::Error { cause } if serde_json::to_value(&cause).unwrap()["kind"] == "frame"),
        "{:?}",
        n.controller_state()
    );
    assert!(
        has_log(
            &notices,
            "could not test the changes on the controller again"
        ),
        "{notices:?}"
    );
    assert!(n.has_changes());

    // Waits like any rejected controller (no attempt every second), and then it connects.
    c.break_down(Fault::Healthy);
    wait_for_retry(&mut n);
    assert_eq!(c.attempts(), 1);
    let notices = n.poll();
    assert_eq!(c.attempts(), 2);
    assert!(connected(&n), "{:?}", n.controller_state());
    assert!(has_log(
        &notices,
        "unsaved changes tested on the controller again"
    ));
}

/// It is unplugged right in that window: a normal disconnection, to "Searching" and with an
/// immediate retry (there is nothing to wait for with something that is no longer there).
#[test]
fn if_it_is_unplugged_while_staging_again_it_searches_again_at_once() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::Sim);
    let mut n = core(tmp.path(), &c);
    n.new_standalone_profile(probe()).unwrap();
    n.assign(n.revision(), 1, "mp_left_puff", "dpad_N", None)
        .unwrap();
    let (_, attempt) = n.start_polling();
    let result = attempt.unwrap().run();
    lock(&c.sim).unplug();

    let notices = n.finish_polling(result);
    assert!(
        matches!(n.controller_state(), ControllerState::Searching),
        "{:?}",
        n.controller_state()
    );
    assert!(has_controller(&notices, |e| *e == ControllerState::Searching));
    assert!(has_log(&notices, "controller disconnected"), "{notices:?}");
    assert!(n.has_changes(), "what was edited is still in the app");

    // No wait: the next poll already searches.
    let (_, attempt) = n.start_polling();
    assert!(attempt.is_some(), "it should search at once");
}

// ----------------------------------------------- the controller goes silent on adopting the connection

/// Adopting the connection is the only thing that talks to the controller with the lock held (retrying the unsaved
/// changes). If the controller, which has just answered, stops doing so right there, a single request
/// is lost, the connection is dropped and it is not asked for more things.
#[test]
fn if_the_controller_goes_quiet_while_being_adopted_the_connection_is_released() {
    let (mut n, c, notices, _tmp) = adopt_with(Fault::StaySilent);
    assert_eq!(
        c.swallowed.load(Ordering::SeqCst),
        1,
        "once it goes quiet it is asked only one thing"
    );
    assert!(error_state(&n), "{:?}", n.controller_state());
    assert!(
        has_log(
            &notices,
            "could not test the changes on the controller again"
        ),
        "{notices:?}"
    );
    assert!(has_controller(&notices, |e| matches!(
        e,
        ControllerState::Error { .. }
    )));
    assert!(
        n.has_changes(),
        "what was edited is still in the app, unsaved"
    );

    // It is not retried every second: it waits like any rejected controller, and then connects
    // again and tries what was edited.
    c.break_down(Fault::Healthy);
    wait_for_retry(&mut n);
    let notices = n.poll();
    assert!(connected(&n), "{:?}", n.controller_state());
    assert!(has_log(
        &notices,
        "unsaved changes tested on the controller again"
    ));
}

// ------------------------------------- disconnection and telemetry do not wait for the attempt

/// Losing a controller that did answer is noticed in the first step of the poll (with the lock and without
/// waiting for anyone), even if what appears afterwards is something that does not answer: the notice that the
/// controller was lost does not sit behind the wait.
#[test]
fn the_disconnection_is_noticed_in_the_first_phase_even_if_what_follows_does_not_reply() {
    let tmp = tempfile::tempdir().unwrap();
    let c = Scriptable::new(Mode::Sim);
    let mut n = core(tmp.path(), &c);
    n.poll();
    assert!(connected(&n));
    let attempts = c.attempts();

    // The controller is lost and whatever is plugged in next does not answer.
    lock(&c.sim).unplug();
    c.set(Mode::Silent);
    let end = Instant::now() + HUNG;
    let (notices, attempt) = loop {
        let (notices, attempt) = n.start_polling();
        // `start_polling` does not call the connector (that is the second step): it cannot have waited
        // for the mute one.
        assert_eq!(c.attempts(), attempts);
        if has_controller(&notices, |e| *e == ControllerState::Searching) {
            break (notices, attempt);
        }
        assert!(Instant::now() < end, "the disconnection was not seen");
        thread::sleep(Duration::from_millis(10));
    };
    assert!(has_log(&notices, "controller disconnected"), "{notices:?}");
    assert!(
        attempt.is_some(),
        "with the disconnection already notified, it is time to search again"
    );
}
