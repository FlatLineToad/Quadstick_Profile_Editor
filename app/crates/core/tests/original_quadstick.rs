//! An original QuadStick plugged in: the app says so instead of «No controller connected», and goes on
//! looking for ours on every poll.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use app_core::{Connector, ControllerState, Core, Notification, Paths, SearchOutcome};
use link::{SimTransport, Transport};
use simulator::{SimConfig, Simulator};

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What is plugged in.
#[derive(Clone, Copy)]
enum Plugged {
    Nothing,
    /// An original QuadStick, with its USB vendor and product ids.
    Original(u16, u16),
    Ours,
}

#[derive(Clone)]
struct TestConnector {
    plugged: Arc<Mutex<Plugged>>,
    sim: Arc<Mutex<Simulator>>,
}

impl TestConnector {
    fn new(p: Plugged) -> Self {
        Self {
            plugged: Arc::new(Mutex::new(p)),
            sim: Arc::new(Mutex::new(Simulator::new(SimConfig::default()))),
        }
    }

    fn plug(&self, p: Plugged) {
        *lock(&self.plugged) = p;
    }
}

impl Connector for TestConnector {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        match self.find() {
            SearchOutcome::Opened(t) => Some(t),
            _ => None,
        }
    }

    fn find(&mut self) -> SearchOutcome {
        match *lock(&self.plugged) {
            Plugged::Nothing => SearchOutcome::NoController,
            Plugged::Original(vid, pid) => SearchOutcome::OriginalQuadStick { vid, pid },
            Plugged::Ours => SearchOutcome::Opened(Box::new(SimTransport::new(self.sim.clone()))),
        }
    }
}

fn core(dir: &std::path::Path, c: impl Connector + 'static) -> Core {
    let paths = Paths::new(dir.join("profiles"), dir.join("backups"), None);
    Core::new(paths, Box::new(c))
}

fn states(notices: &[Notification]) -> Vec<ControllerState> {
    notices
        .iter()
        .filter_map(|n| match n {
            Notification::Controller(e) => Some(e.clone()),
            _ => None,
        })
        .collect()
}

#[test]
fn an_original_quadstick_is_reported_and_is_not_no_controller() {
    let dir = tempfile::tempdir().unwrap();
    let mut n = core(
        dir.path(),
        TestConnector::new(Plugged::Original(0x16D0, 0x092B)),
    );
    let notices = n.poll();
    let original = ControllerState::OriginalQuadStick {
        vid: 0x16D0,
        pid: 0x092B,
    };
    assert_eq!(n.controller_state(), original);
    assert_eq!(states(&notices), std::slice::from_ref(&original));
    // Still plugged in: nothing new is announced.
    assert!(states(&n.poll()).is_empty());
    assert_eq!(n.controller_state(), original);
}

#[test]
fn unplugging_it_goes_back_to_searching_on_the_next_poll() {
    let dir = tempfile::tempdir().unwrap();
    let c = TestConnector::new(Plugged::Original(0x16D0, 0x092E));
    let mut n = core(dir.path(), c.clone());
    let _ = n.poll();
    c.plug(Plugged::Nothing);
    assert_eq!(states(&n.poll()), [ControllerState::Searching]);
}

#[test]
fn plugging_ours_after_it_connects_on_the_next_poll() {
    let dir = tempfile::tempdir().unwrap();
    let c = TestConnector::new(Plugged::Original(0x16D0, 0x092C));
    let mut n = core(dir.path(), c.clone());
    let _ = n.poll();
    c.plug(Plugged::Ours);
    let _ = n.poll();
    assert!(
        matches!(n.controller_state(), ControllerState::Connected { .. }),
        "{:?}",
        n.controller_state()
    );
}

#[test]
fn the_diagnostics_report_says_it_is_an_original_quadstick() {
    let dir = tempfile::tempdir().unwrap();
    let mut n = core(
        dir.path(),
        TestConnector::new(Plugged::Original(0x16D0, 0x092B)),
    );
    let _ = n.poll();
    let file = dir.path().join("diagnostics.txt");
    n.diagnostics(&file).unwrap();
    let text = std::fs::read_to_string(file).unwrap();
    assert!(
        text.contains(
            "State: an original QuadStick (USB 16D0:092B): this app does not configure it"
        ),
        "{text}"
    );
}

#[test]
fn an_older_device_shows_its_own_vendor_in_the_diagnostics_report() {
    let dir = tempfile::tempdir().unwrap();
    let mut n = core(
        dir.path(),
        TestConnector::new(Plugged::Original(0x1FC9, 0x205B)),
    );
    let _ = n.poll();
    assert_eq!(
        n.controller_state(),
        ControllerState::OriginalQuadStick {
            vid: 0x1FC9,
            pid: 0x205B,
        }
    );
    let file = dir.path().join("diagnostics.txt");
    n.diagnostics(&file).unwrap();
    let text = std::fs::read_to_string(file).unwrap();
    assert!(
        text.contains(
            "State: an original QuadStick (USB 1FC9:205B): this app does not configure it"
        ),
        "{text}"
    );
}
