//! Connection to a controller that stops answering and to a port held by another program
//! (exhaustive review, lane D).

use std::io;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use app_core::{Connector, ControllerState, Core, Notification, Paths, SearchOutcome};
use link::{SimTransport, Transport};
use simulator::{SimConfig, Simulator};

type Sim = Arc<Mutex<Simulator>>;

const TIMEOUT: Duration = Duration::from_millis(300);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn core(dir: &std::path::Path, c: impl Connector + 'static) -> Core {
    let paths = Paths::new(dir.join("profiles"), dir.join("backups"), None);
    Core::new(paths, Box::new(c)).with_request_timeout(TIMEOUT)
}

/// The cable to the simulated controller, which goes "zombie" (accepts what is written and never gives data or
/// an error) when asked to.
struct Cable {
    inside: SimTransport,
    zombie: Arc<AtomicBool>,
}

impl Transport for Cable {
    fn send(&mut self, line: &str) -> io::Result<()> {
        if self.zombie.load(Ordering::SeqCst) {
            return Ok(());
        }
        self.inside.send(line)
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if self.zombie.load(Ordering::SeqCst) {
            thread::sleep(wait);
            return Ok(None);
        }
        self.inside.receive(wait)
    }
}

/// A simulated controller behind a port that may be held by another program (`busy`) or go zombie.
#[derive(Clone)]
struct TestConnector {
    sim: Sim,
    attempts: Arc<AtomicUsize>,
    zombie: Arc<AtomicBool>,
    busy: Arc<AtomicBool>,
}

impl TestConnector {
    fn new() -> Self {
        Self {
            sim: Arc::new(Mutex::new(Simulator::new(SimConfig::default()))),
            attempts: Arc::new(AtomicUsize::new(0)),
            zombie: Arc::new(AtomicBool::new(false)),
            busy: Arc::new(AtomicBool::new(false)),
        }
    }
}

impl Connector for TestConnector {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        match self.find() {
            SearchOutcome::Opened(t) => Some(t),
            SearchOutcome::NoController
            | SearchOutcome::Busy { .. }
            | SearchOutcome::OriginalQuadStick { .. } => None,
        }
    }

    fn find(&mut self) -> SearchOutcome {
        self.attempts.fetch_add(1, Ordering::SeqCst);
        if !lock(&self.sim).plugged_in() {
            return SearchOutcome::NoController;
        }
        if self.busy.load(Ordering::SeqCst) {
            return SearchOutcome::Busy {
                port: "COM5".to_owned(),
            };
        }
        SearchOutcome::Opened(Box::new(Cable {
            inside: SimTransport::new(self.sim.clone()),
            zombie: self.zombie.clone(),
        }))
    }
}

/// **Important finding.** A command that timed out left the session open and also
/// asked it for a `status` that waited a whole further timeout, **with the core's lock held**:
/// with the real app (2 s per request) every command to a controller that does not answer froze the UI for
/// 4 s, and the controller was never released however many timed out in a row. Now a command waits no more
/// than one timeout and, after two in a row, the controller is released and searched for again.
#[test]
fn commands_that_time_out_do_not_wait_two_timeouts_or_leave_the_controller_connected_forever() {
    let dir = tempfile::tempdir().unwrap();
    let c = TestConnector::new();
    let mut n = core(dir.path(), c.clone());
    let _ = n.poll();
    assert!(matches!(
        n.controller_state(),
        ControllerState::Connected { .. }
    ));
    c.zombie.store(true, Ordering::SeqCst);
    let mut worst = Duration::ZERO;
    for _ in 0..3 {
        let t0 = Instant::now();
        assert!(n.zero().is_err());
        worst = worst.max(t0.elapsed());
    }
    assert!(
        worst < TIMEOUT * 3 / 2,
        "a command that times out takes {worst:?} with a timeout of {TIMEOUT:?}"
    );
    assert!(
        !matches!(n.controller_state(), ControllerState::Connected { .. }),
        "three commands without a reply, one after another, and the controller is still 'connected'"
    );
    // And it comes back as soon as it answers.
    c.zombie.store(false, Ordering::SeqCst);
    let _ = n.poll();
    assert!(
        matches!(n.controller_state(), ControllerState::Connected { .. }),
        "{:?}",
        n.controller_state()
    );
}

/// The other half: **one** command timing out is not enough to release the controller (it may be a controller
/// that is slow once), and an answer in between resets the count to zero.
#[test]
fn a_single_command_that_times_out_does_not_release_the_controller() {
    let dir = tempfile::tempdir().unwrap();
    let c = TestConnector::new();
    let mut n = core(dir.path(), c.clone());
    let _ = n.poll();
    for _ in 0..3 {
        c.zombie.store(true, Ordering::SeqCst);
        assert!(n.zero().is_err());
        assert!(
            matches!(n.controller_state(), ControllerState::Connected { .. }),
            "{:?}",
            n.controller_state()
        );
        c.zombie.store(false, Ordering::SeqCst);
        n.zero().expect("the controller replies again");
    }
}

/// **Important finding.** With the controller's port opened by another program (the bench
/// web page or a serial monitor), the app said "No controller connected. Plug it in over USB" with the
/// board plugged in. Now it says so: an error naming the port and what to do, only once in the log
/// even if retried, and as soon as the port is free, it connects.
#[test]
fn a_port_held_by_another_program_is_reported_and_is_not_no_controller() {
    let dir = tempfile::tempdir().unwrap();
    let c = TestConnector::new();
    c.busy.store(true, Ordering::SeqCst);
    let mut n = core(dir.path(), c.clone());
    let mut notices: Vec<Notification> = n.poll();
    // The screen receives the cause with the port (D-10); its words are in the catalog
    // (`controllerNotice.error.port_busy`, with «the test web page», the name it has in the rest of the app).
    let ControllerState::Error { cause } = n.controller_state() else {
        panic!("{:?}", n.controller_state());
    };
    assert_eq!(
        serde_json::to_value(cause).unwrap(),
        serde_json::json!({"kind": "port_busy", "port": "COM5"})
    );
    // The log keeps its line, in words.
    let text = n
        .recent_log(50)
        .into_iter()
        .map(|e| e.text)
        .find(|t| t.contains("COM5"))
        .expect("a log line with the port");
    assert!(text.contains("another program"), "{text}");
    assert!(text.contains("the bench web page"), "{text}");
    // It is retried, without repeating the notice in the log.
    let before = c.attempts.load(Ordering::SeqCst);
    for _ in 0..12 {
        notices.extend(n.poll());
    }
    assert!(
        c.attempts.load(Ordering::SeqCst) > before,
        "it is not retried"
    );
    let times = n
        .recent_log(200)
        .iter()
        .filter(|e| e.text.contains("another program"))
        .count();
    assert_eq!(times, 1, "{:?}", n.recent_log(200));
    // The other program closes the port.
    c.busy.store(false, Ordering::SeqCst);
    for _ in 0..6 {
        let _ = n.poll();
    }
    assert!(
        matches!(n.controller_state(), ControllerState::Connected { .. }),
        "{:?}",
        n.controller_state()
    );
    // And if it is unplugged while the port is busy, it goes back to there being no controller.
    c.busy.store(true, Ordering::SeqCst);
    lock(&c.sim).unplug();
    for _ in 0..6 {
        // The link thread has to see the drop before the poll handles it.
        thread::sleep(Duration::from_millis(50));
        let _ = n.poll();
    }
    assert_eq!(n.controller_state(), ControllerState::Searching);
}
