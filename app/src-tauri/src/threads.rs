//! The background threads: the core's polling (1 s) and the telemetry (30 Hz).
//!
//! The core does not report anything on its own: the UI layer asks it. Two standard-library
//! threads, one per rhythm, and both stop when the app is exiting.

use std::io;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use app_core::Core;
use tauri::{AppHandle, Emitter, Runtime};

use crate::commands::{AppState, LockAttempt};
use crate::events::{EVENT_TELEMETRY, ui_events_from};

/// How often `Core::poll` is called (connect, disconnect, log).
pub const POLL_PERIOD: Duration = Duration::from_secs(1);

/// How often a telemetry sample goes out: 30 Hz at most (the controller sends one every 10 ms;
/// the UI does not need more than the latest ones).
pub const TELEMETRY_PERIOD: Duration = Duration::from_micros(33_334);

/// Starts the two threads. Returns their handles (the app does not wait for them: they die with it).
pub fn spawn<R: Runtime>(app: AppHandle<R>, state: AppState) -> io::Result<Vec<JoinHandle<()>>> {
    spawn_with(app, state, POLL_PERIOD)
}

/// Like [`spawn`], with another polling period (tests do not wait a second).
pub fn spawn_with<R: Runtime>(
    app: AppHandle<R>,
    state: AppState,
    poll_period: Duration,
) -> io::Result<Vec<JoinHandle<()>>> {
    let (poll_app, poll_state) = (app.clone(), state.clone());
    let poll = thread::Builder::new()
        .name("poll".into())
        .spawn(move || poll_loop(&poll_app, &poll_state, poll_period))?;
    let telemetry = thread::Builder::new()
        .name("telemetry".into())
        .spawn(move || telemetry_loop(&app, &state))?;
    Ok(vec![poll, telemetry])
}

/// Polls the core every `period` and sends what it reports as events. With the poisoned
/// lock it ends: the UI commands already return the error.
///
/// The events go out with the lock already released: sending them does not make any command wait.
fn poll_loop<R: Runtime>(app: &AppHandle<R>, state: &AppState, period: Duration) {
    let mut first = true;
    while !state.exiting() {
        if !one_poll(app, state, &mut first) {
            return;
        }
        thread::sleep(period);
    }
}

/// One poll, in the three phases of `Core` (see «Opening the controller does not hold the lock» in its
/// documentation): the lock only to decide and to adopt the result, and **the wait for the
/// controller (finding the port, opening it, `hello`, `ls`…) without it**. With something plugged in that does not answer
/// that wait is seconds on every attempt, and with the lock held every UI command
/// would wait the same.
///
/// `false` if the lock is poisoned and the thread must end. `first` is whether the initial controller
/// state has not gone out yet: it goes out in the last event of the first poll, and is switched off.
fn one_poll<R: Runtime>(app: &AppHandle<R>, state: &AppState, first: &mut bool) -> bool {
    // First phase: controller events and deciding whether to try connecting. An instant.
    let Ok(mut n) = state.lock() else {
        return false;
    };
    let (notices, attempt) = n.start_polling();
    let initial = (*first && attempt.is_none()).then(|| n.controller_state());
    let outputs = ui_events_from(notices, initial, || n.view());
    drop(n);
    *first = *first && attempt.is_some();
    for s in &outputs {
        s.emit(app);
    }
    let Some(attempt) = attempt else {
        return true;
    };

    // Second phase: the wait for the controller, without the lock.
    let result = attempt.run();
    if state.exiting() {
        // The app is closing: any controller that came out is released (closing the port returns to
        // what was saved) instead of being adopted.
        return true;
    }

    // Third phase: adopt what came out.
    let Ok(mut n) = state.lock() else {
        return false;
    };
    // The exit may have started while waiting for the lock (TAU-07): the core may already be closed, so the result is
    // released, not adopted.
    if state.exiting() {
        return true;
    }
    let notices = n.finish_polling(result);
    let initial = (*first).then(|| n.controller_state());
    let outputs = ui_events_from(notices, initial, || n.view());
    drop(n);
    *first = false;
    for s in &outputs {
        s.emit(app);
    }
    true
}

/// Sends now what the core has reported since the last polling pass (an update's step, its log), without waiting for
/// the next pass. The lock only to take it; the events go out with it released. `false` if the lock is poisoned.
pub fn emit_now<R: Runtime>(app: &AppHandle<R>, state: &AppState) -> bool {
    let Ok(mut n) = state.lock() else {
        return false;
    };
    let notices = n.take_notifications();
    let outputs = ui_events_from(notices, None, || n.view());
    drop(n);
    for s in &outputs {
        s.emit(app);
    }
    true
}

/// Every [`TELEMETRY_PERIOD`] sends the most recent pressure sample, if there is one. If the lock
/// is busy (a save in progress) that turn is skipped instead of waiting: nothing is lost, the
/// next sample is newer.
fn telemetry_loop<R: Runtime>(app: &AppHandle<R>, state: &AppState) {
    while !state.exiting() {
        thread::sleep(TELEMETRY_PERIOD);
        match state.if_free(Core::telemetry) {
            LockAttempt::Done(Some(sample)) => {
                let _ = app.emit(EVENT_TELEMETRY, sample);
            }
            LockAttempt::Done(None) | LockAttempt::Busy => {}
            LockAttempt::Poisoned => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::{self, Receiver};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use std::io;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use app_core::{
        Connector, ControllerState, Core, CoreError, NewProfileDetails, Paths, SimConnector,
        Transport,
    };
    use profiles::GamePlatform;
    use simulator::{SimConfig, Simulator};
    use tauri::test::{MockRuntime, mock_app};
    use tauri::{App, Listener};
    use tempfile::TempDir;

    use super::*;
    use crate::events::{EVENT_CONTROLLER, EVENT_LOG};

    const WAIT: Duration = Duration::from_secs(5);

    /// A PC profile without a cover: what the tests that only need some profile open create.
    fn pc(name: &str) -> NewProfileDetails {
        NewProfileDetails {
            name: name.into(),
            platform: GamePlatform::Pc,
            cover: None,
        }
    }

    /// A test app (no window or webview) with the core connected to a simulated controller.
    struct Bench {
        app: App<MockRuntime>,
        state: AppState,
        sim: Arc<Mutex<Simulator>>,
        _tmp: TempDir,
    }

    impl Bench {
        fn new() -> Self {
            let sim = Arc::new(Mutex::new(Simulator::new(SimConfig::default())));
            Self::with_connector(sim.clone(), Box::new(SimConnector::new(sim)), None)
        }

        /// A bench whose core looks for the controller with that connector (`sim` is the simulator that
        /// stays available for the test, whether or not the connector uses it), waiting `timeout` for each
        /// request if given (otherwise the usual 2 s).
        fn with_connector(
            sim: Arc<Mutex<Simulator>>,
            connector: Box<dyn Connector>,
            timeout: Option<Duration>,
        ) -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let mut core = Core::new(
                Paths::new(
                    tmp.path().join("Profiles"),
                    tmp.path().join("backups"),
                    None,
                ),
                connector,
            );
            if let Some(timeout) = timeout {
                core = core.with_request_timeout(timeout);
            }
            Self {
                app: mock_app(),
                state: AppState::new(core),
                sim,
                _tmp: tmp,
            }
        }

        /// The data (JSON) of each time that event goes out.
        fn listen(&self, event: &str) -> Receiver<String> {
            let (tx, rx) = mpsc::channel();
            self.app.handle().listen(event, move |e| {
                let _ = tx.send(e.payload().to_owned());
            });
            rx
        }

        fn spawn(&self, poll_period: Duration) -> Vec<JoinHandle<()>> {
            spawn_with(self.app.handle().clone(), self.state.clone(), poll_period).unwrap()
        }

        /// Stops the threads and waits for them to end, without hanging the test if they do not.
        fn stop(&self, threads: Vec<JoinHandle<()>>) {
            self.state.close_on_exit();
            let (tx, rx) = mpsc::channel();
            thread::spawn(move || {
                let all_ok = threads.into_iter().all(|h| h.join().is_ok());
                let _ = tx.send(all_ok);
            });
            assert_eq!(
                rx.recv_timeout(WAIT),
                Ok(true),
                "the threads have to end without a panic on exit"
            );
        }
    }

    fn json(text: &str) -> serde_json::Value {
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn the_controller_state_goes_out_once_at_start_up_and_on_change() {
        let b = Bench::new();
        let controllers = b.listen(EVENT_CONTROLLER);
        let threads = b.spawn(Duration::from_millis(40));

        // The simulated controller is plugged in: the first poll connects it.
        let first = json(
            &controllers
                .recv_timeout(WAIT)
                .expect("the controller event is missing"),
        );
        assert_eq!(first["kind"], "connected");
        assert_eq!(first["board"], "rev04b");
        // Neither the change nor the «initial state» is repeated.
        assert!(
            controllers
                .recv_timeout(Duration::from_millis(300))
                .is_err(),
            "controller goes out once, not twice"
        );

        // On unplugging it, the controller is lost and the change goes out.
        b.sim.lock().unwrap().unplug();
        let second = json(
            &controllers
                .recv_timeout(WAIT)
                .expect("the change is missing"),
        );
        assert_eq!(second["kind"], "searching");

        b.stop(threads);
    }

    #[test]
    fn without_a_controller_the_initial_state_goes_out_the_same() {
        let b = Bench::new();
        b.sim.lock().unwrap().unplug();
        let controllers = b.listen(EVENT_CONTROLLER);
        let threads = b.spawn(Duration::from_millis(40));

        let first = json(
            &controllers
                .recv_timeout(WAIT)
                .expect("the controller event is missing"),
        );
        assert_eq!(first, serde_json::json!({"kind": "searching"}));
        assert!(
            controllers
                .recv_timeout(Duration::from_millis(300))
                .is_err()
        );

        b.stop(threads);
    }

    #[test]
    fn what_the_core_records_goes_out_as_log() {
        let b = Bench::new();
        let logs = b.listen(EVENT_LOG);
        let threads = b.spawn(Duration::from_millis(40));

        b.state
            .lock()
            .unwrap()
            .new_standalone_profile(pc("Test"))
            .unwrap();

        let end = Instant::now() + WAIT;
        loop {
            let e = json(&logs.recv_timeout(WAIT).expect("the log entry is missing"));
            if e["text"]
                .as_str()
                .unwrap()
                .contains("created profile without a game")
            {
                assert!(matches!(e["level"].as_str(), Some("info")));
                break;
            }
            assert!(Instant::now() < end);
        }

        b.stop(threads);
    }

    #[test]
    fn telemetry_goes_out_at_30_hz_at_most() {
        let b = Bench::new();
        let samples = b.listen(EVENT_TELEMETRY);
        let threads = b.spawn(Duration::from_millis(40));

        // Wait for the first one to start counting with the flow already running.
        samples
            .recv_timeout(WAIT)
            .expect("the telemetry is missing");
        let start = Instant::now();
        let mut n = 0;
        while start.elapsed() < Duration::from_secs(1) {
            if samples.recv_timeout(Duration::from_millis(50)).is_ok() {
                n += 1;
            }
        }
        // The controller sends a sample every 10 ms (100 Hz): without a cap about 100 would go out.
        assert!(n <= 31, "{n} samples in one second: more than 30 Hz");
        assert!(
            n >= 10,
            "{n} samples in one second: hardly any telemetry goes out"
        );

        b.stop(threads);
    }

    #[test]
    fn the_telemetry_period_is_30_hz_or_less() {
        assert!(1.0 / TELEMETRY_PERIOD.as_secs_f64() <= 30.0);
        assert!(POLL_PERIOD >= Duration::from_secs(1));
    }

    /// What was seen in the real window (`tools/smoke.mjs`): with polling, telemetry and
    /// the demo signal running, opening, editing and saving take tens of milliseconds, and
    /// no command is left waiting for a background thread. Here, with polling every 1 ms (the worst
    /// lock sharing), a whole save and 200 consecutive queries take no more than a few seconds and
    /// a few hundred milliseconds, respectively: an endless «Saving…» would show up here.
    #[test]
    fn commands_do_not_wait_for_the_background_threads() {
        let b = Bench::new();
        let threads = b.spawn(Duration::from_millis(1));
        let signal =
            app_core::DemoSignal::spawn_with(b.sim.clone(), Duration::from_millis(1)).unwrap();

        let lateness = |what: &str, max: Duration, task: &mut dyn FnMut()| {
            let t = Instant::now();
            task();
            let dt = t.elapsed();
            assert!(dt < max, "{what} took {dt:?} (maximum {max:?})");
            dt
        };
        let with_lock = |f: fn(&mut Core) -> Result<(), CoreError>| {
            tauri::async_runtime::block_on(b.state.with_lock(f)).unwrap();
        };

        // The core connects on the first poll.
        let end = Instant::now() + WAIT;
        while !matches!(
            b.state.lock().unwrap().controller_state(),
            ControllerState::Connected { .. }
        ) && Instant::now() < end
        {
            thread::sleep(Duration::from_millis(5));
        }

        lateness("creating a profile", Duration::from_secs(2), &mut || {
            with_lock(|n| n.new_standalone_profile(pc("Test")).map(|_| ()));
        });
        lateness(
            "assigning an output (it is tried on the controller)",
            Duration::from_secs(2),
            &mut || {
                with_lock(|n| {
                    let revision = n.revision();
                    n.assign(revision, 1, "mp_center_puff", "dpad_N", None)
                        .map(|_| ())
                });
            },
        );
        lateness("save", Duration::from_secs(3), &mut || {
            with_lock(|n| n.save(false).map(|_| ()));
        });
        let mut worst = Duration::ZERO;
        for _ in 0..200 {
            let dt = lateness("a query", Duration::from_millis(500), &mut || {
                with_lock(|n| {
                    let _ = (n.has_changes(), n.controller_state(), n.view());
                    Ok(())
                });
            });
            worst = worst.max(dt);
        }
        eprintln!("the slowest query of 200: {worst:?}");

        drop(signal);
        b.stop(threads);
    }

    /// Something with the USB identifier of the controller that is plugged in and does not answer. It signals as soon as it
    /// receives the `hello` (from then on the polling is waiting for an answer that never comes) and stays silent
    /// until the test releases it (`release`): then the link drops.
    struct ReleasableSilent {
        hello: Arc<AtomicBool>,
        release: Arc<AtomicBool>,
    }

    impl Transport for ReleasableSilent {
        fn send(&mut self, _line: &str) -> io::Result<()> {
            self.hello.store(true, Ordering::SeqCst);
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

    struct ReleasableSilentConnector {
        hello: Arc<AtomicBool>,
        release: Arc<AtomicBool>,
    }

    impl Connector for ReleasableSilentConnector {
        fn connect(&mut self) -> Option<Box<dyn Transport>> {
            Some(Box::new(ReleasableSilent {
                hello: self.hello.clone(),
                release: self.release.clone(),
            }))
        }
    }

    /// A bench with a mute device that stays silent until released (`hello` says the polling has already
    /// spoken to it, `release` releases it). The `hello` timeout is a minute: only a cap in case something
    /// hangs, not what is expected.
    fn silent_bench() -> (Bench, Arc<AtomicBool>, Arc<AtomicBool>) {
        let (hello, release) = (
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        );
        let sim = Arc::new(Mutex::new(Simulator::new(SimConfig::default())));
        let b = Bench::with_connector(
            sim,
            Box::new(ReleasableSilentConnector {
                hello: hello.clone(),
                release: release.clone(),
            }),
            Some(Duration::from_secs(60)),
        );
        (b, hello, release)
    }

    fn wait_for_hello(hello: &AtomicBool) {
        let end = Instant::now() + WAIT;
        while !hello.load(Ordering::SeqCst) {
            assert!(
                Instant::now() < end,
                "the poll never got to request the hello"
            );
            thread::sleep(Duration::from_millis(2));
        }
    }

    /// The danger seen when looking at the polling: with something plugged in that does not answer, each attempt
    /// to connect held the core's lock for ~2 s and the window kept «spinning». With polling and
    /// telemetry really running, the commands finish while the polling keeps waiting for the
    /// `hello`: the device stays silent until the test releases it, so there are no timeouts to measure
    /// (with the lock held by the polling, the commands would not finish and the cap would count them as
    /// hung).
    #[test]
    fn commands_do_not_wait_for_a_controller_that_does_not_reply() {
        let (b, hello, release) = silent_bench();
        let controllers = b.listen(EVENT_CONTROLLER);
        b.state
            .lock()
            .unwrap()
            .new_standalone_profile(pc("Test"))
            .unwrap();
        let threads = b.spawn(Duration::from_millis(1));
        wait_for_hello(&hello);
        assert!(
            matches!(
                b.state.lock().unwrap().controller_state(),
                ControllerState::Searching
            ),
            "the poll should be waiting for the device"
        );

        // The commands, on another thread, like the UI.
        let (tx, rx) = mpsc::channel();
        {
            let state = b.state.clone();
            thread::spawn(move || {
                let mut worst = Duration::ZERO;
                let mut with_lock = |f: fn(&mut Core) -> Result<(), CoreError>| {
                    let t = Instant::now();
                    tauri::async_runtime::block_on(state.with_lock(f)).unwrap();
                    worst = worst.max(t.elapsed());
                };
                with_lock(|n| {
                    let revision = n.revision();
                    n.assign(revision, 1, "mp_left_puff", "dpad_N", None)
                        .map(|_| ())
                });
                for _ in 0..200 {
                    with_lock(|n| {
                        let _ = (n.has_changes(), n.controller_state(), n.view(), n.games());
                        Ok(())
                    });
                }
                // The 30 Hz telemetry is not left waiting either: the lock is free
                // (only the other threads take it, for an instant).
                let telemetry = state.with_wait(WAIT, Core::telemetry);
                let _ = tx.send((worst, matches!(telemetry, LockAttempt::Done(_))));
            });
        }
        let (worst, telemetry_free) = rx.recv_timeout(WAIT * 2).expect(
            "the commands were left waiting for the connection attempt (does the poll hold the lock?)",
        );
        eprintln!(
            "with the poll waiting for a controller that does not reply: the slowest command of 201 took {worst:?}"
        );
        assert!(telemetry_free, "the telemetry could not take the lock");
        assert!(
            matches!(
                b.state.lock().unwrap().controller_state(),
                ControllerState::Searching
            ),
            "the commands should have finished while the poll is still waiting for the hello"
        );

        // The device is released: the attempt ends, with the usual state (an error that is
        // retried).
        release.store(true, Ordering::SeqCst);
        let end = Instant::now() + WAIT;
        loop {
            let e = b.state.lock().unwrap().controller_state();
            if matches!(e, ControllerState::Error { .. }) {
                break;
            }
            assert!(Instant::now() < end, "the state never reached Error: {e:?}");
            thread::sleep(Duration::from_millis(5));
        }
        // The initial state goes out only once, when the first attempt ends (not a passing «Searching» and
        // then the error).
        let first = json(
            &controllers
                .recv_timeout(WAIT)
                .expect("the controller event is missing"),
        );
        assert_eq!(first["kind"], "error", "{first}");
        assert!(
            controllers
                .recv_timeout(Duration::from_millis(300))
                .is_err()
        );

        b.stop(threads);
    }

    /// Exiting the app with a half-done attempt to connect: the shutdown does not wait for the attempt (the lock
    /// is free), and the threads end on their own when the attempt ends, without hanging or panicking.
    #[test]
    fn exiting_with_an_attempt_in_progress_does_not_wait_for_it_to_end_or_hang() {
        let (b, hello, release) = silent_bench();
        let threads = b.spawn(Duration::from_millis(1));
        wait_for_hello(&hello);

        let end = b.state.close_on_exit_in(WAIT);
        assert!(
            matches!(end, LockAttempt::Done(())),
            "the close should have taken the lock while the poll waits: {end:?}"
        );
        assert!(b.state.exiting());

        // The attempt ends (the device drops): the polling thread, which already knows it is exiting, releases
        // the result without adopting it and ends.
        release.store(true, Ordering::SeqCst);
        b.stop(threads);
    }

    /// A connector that panics the first few times and then gives a healthy controller.
    struct PanickingConnector {
        remaining: Arc<AtomicUsize>,
        good: SimConnector,
    }

    impl Connector for PanickingConnector {
        fn connect(&mut self) -> Option<Box<dyn Transport>> {
            let panics = self
                .remaining
                .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                .is_ok();
            assert!(!panics, "the test connector panics on purpose");
            self.good.connect()
        }
    }

    /// A connector that panics does not kill the polling thread or leave the app without looking for the controller:
    /// the state is an error with its log line, the commands keep working, the retry
    /// arrives in due time with the connector at hand, and the healthy controller that appears afterwards is adopted.
    #[test]
    fn a_connector_that_panics_does_not_stop_the_poll() {
        let sim = Arc::new(Mutex::new(Simulator::new(SimConfig::default())));
        let b = Bench::with_connector(
            sim.clone(),
            Box::new(PanickingConnector {
                remaining: Arc::new(AtomicUsize::new(2)),
                good: SimConnector::new(sim),
            }),
            None,
        );
        let controllers = b.listen(EVENT_CONTROLLER);
        let logs = b.listen(EVENT_LOG);
        let threads = b.spawn(Duration::from_millis(1));

        let first = json(
            &controllers
                .recv_timeout(WAIT)
                .expect("the controller event is missing"),
        );
        assert_eq!(first["kind"], "error", "{first}");
        // The screen receives the cause (D-10); the log keeps the line in words (below).
        assert_eq!(
            first["cause"],
            serde_json::json!({"kind": "search_failed_retrying"}),
            "{first}"
        );
        let end = Instant::now() + WAIT;
        loop {
            let e = json(&logs.recv_timeout(WAIT).expect("the log entry is missing"));
            if e["text"]
                .as_str()
                .unwrap()
                .contains("controller search failed; it will be retried")
            {
                assert_eq!(e["level"], "error");
                break;
            }
            assert!(Instant::now() < end);
        }
        // The commands keep working.
        tauri::async_runtime::block_on(
            b.state
                .with_lock(|n| n.new_standalone_profile(pc("Test")).map(|_| ())),
        )
        .unwrap();

        // The retry arrives on its own (the second one panics again, without repeated noise) and the
        // third, with the healthy connector, connects.
        let second = json(
            &controllers
                .recv_timeout(WAIT)
                .expect("the controller event is missing"),
        );
        assert_eq!(second["kind"], "connected", "{second}");

        // The threads stay alive to the end: `stop` checks that they end without panicking.
        b.stop(threads);
    }

    #[test]
    fn a_poisoned_lock_stops_the_threads_without_a_panic() {
        let b = Bench::new();
        let e = b.state.clone();
        let _ = thread::spawn(move || {
            let _guard = e.lock().unwrap();
            panic!("the lock is poisoned on purpose");
        })
        .join();

        let threads = b.spawn(Duration::from_millis(20));
        // Both threads end on their own, without panic, and without anyone asking.
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = tx.send(threads.into_iter().all(|h| h.join().is_ok()));
        });
        assert_eq!(rx.recv_timeout(WAIT), Ok(true));
    }
}
