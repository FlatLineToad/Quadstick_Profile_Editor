//! The controller's event log (`log`, written in its flash by the loader A and the firmware B), as the app reads it:
//! saved to a text file, one line per entry, and the last ones in the diagnostics report. And `clock`, which the app
//! sends on connecting so that the entries of that boot can be dated.

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use app_core::{
    ControllerLogReason, ControllerState, Core, CoreError, Paths, SimConnector, UpdateDateStep,
};
use protocol::{LogEntry, LogEvent};
use simulator::{SimConfig, Simulator};

type Sim = Arc<Mutex<Simulator>>;

fn lock(s: &Sim) -> MutexGuard<'_, Simulator> {
    s.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Bench {
    core: Core,
    sim: Sim,
    tmp: tempfile::TempDir,
}

impl Bench {
    fn new(sim: Simulator) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let sim = Arc::new(Mutex::new(sim));
        let core = Core::new(
            Paths::new(
                tmp.path().join("Profiles"),
                tmp.path().join("backups"),
                None,
            ),
            Box::new(SimConnector::new(sim.clone())),
        )
        .with_request_timeout(Duration::from_millis(500));
        let mut b = Self { core, sim, tmp };
        b.core.poll();
        b
    }

    fn wait_state(&mut self, what: &str, pred: impl Fn(&ControllerState) -> bool) {
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            self.core.poll();
            let now = self.core.controller_state();
            if pred(&now) {
                return;
            }
            assert!(Instant::now() < end, "{what}: still {now:?}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    /// Saves the controller's log and gives its lines without the header.
    fn saved_log(&self) -> (usize, Vec<String>) {
        let path = self.tmp.path().join("controller-log.txt");
        let n = self
            .core
            .save_controller_log(&path)
            .expect("the log is saved");
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(
            !text.contains(&self.tmp.path().to_string_lossy().into_owned()),
            "no PC paths in the file"
        );
        let lines = text
            .lines()
            .filter(|l| !l.starts_with('#'))
            .map(str::to_owned)
            .collect();
        (n, lines)
    }

    fn diagnostics(&self) -> String {
        let path = self.tmp.path().join("diagnostics.txt");
        self.core.diagnostics(&path).unwrap();
        std::fs::read_to_string(path).unwrap()
    }
}

fn new_layout() -> SimConfig {
    SimConfig {
        fw: "0.3.0".into(),
        loader: Some("0.1.0".into()),
        ..SimConfig::default()
    }
}

fn now_s() -> i64 {
    i64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs(),
    )
    .unwrap()
}

/// The date the file gives an entry: the boot's last `CLOCK` plus the milliseconds between them, in UTC.
fn date(clock_s: u32, clock_ms: u32, ms: u32) -> String {
    let at = i64::from(clock_s) * 1000 + i64::from(ms) - i64::from(clock_ms);
    let t = time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(at) * 1_000_000).unwrap();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        t.year(),
        u8::from(t.month()),
        t.day(),
        t.hour(),
        t.minute(),
        t.second()
    )
}

fn writer(e: &LogEntry) -> &'static str {
    match e.writer {
        LogEntry::WRITER_A => "A",
        _ => "B",
    }
}

#[test]
fn controller_log_is_saved_with_dates_after_clock() {
    // A first boot that B does not survive: its entries never get a `CLOCK`.
    let mut sim = Simulator::new(new_layout());
    assert!(sim.crash());
    let b = Bench::new(sim);
    assert!(matches!(
        b.core.controller_state(),
        ControllerState::Connected { .. }
    ));
    // The core gave the controller the time on connecting: B wrote it, in the second boot.
    let clocks: Vec<(u16, u32)> = lock(&b.sim)
        .event_log()
        .iter()
        .filter_map(|e| match e.event() {
            LogEvent::Clock { unix_s } => Some((e.boot, unix_s)),
            _ => None,
        })
        .collect();
    assert_eq!(clocks.len(), 1, "{clocks:?}");
    assert_eq!(clocks[0].0, 2);
    assert!(
        (i64::from(clocks[0].1) - now_s()).abs() < 60,
        "the PC's time: {clocks:?}"
    );
    // A later `CLOCK` (another connection) is the one that dates the boot.
    let t: u32 = 1_764_324_000;
    lock(&b.sim).handle(&format!("{{\"id\":901,\"cmd\":\"clock\",\"time\":{t}}}\n"));

    let entries = lock(&b.sim).event_log();
    let (n, lines) = b.saved_log();
    assert_eq!(n, entries.len());
    assert_eq!(lines.len(), entries.len(), "{lines:#?}");
    let last_clock = entries
        .iter()
        .rfind(|e| e.boot == 2 && e.kind == LogEntry::CLOCK)
        .unwrap();
    for (e, line) in entries.iter().zip(&lines) {
        let head = format!(
            "seq={} boot={} writer={} ms={}",
            e.seq,
            e.boot,
            writer(e),
            e.ms
        );
        assert!(line.starts_with(&head), "{line} / {head}");
        if e.boot == 2 {
            let d = date(t, last_clock.ms, e.ms);
            assert!(line.contains(&format!(" date={d} ")), "{line}: {d}");
        } else {
            assert!(
                !line.contains("date="),
                "a boot without CLOCK has no date: {line}"
            );
        }
    }
    // Each event by its name and its fields, decoded.
    let find = |what: &str| {
        lines
            .iter()
            .find(|l| l.contains(what))
            .unwrap_or_else(|| panic!("{what} in {lines:#?}"))
            .clone()
    };
    assert!(find(" BOOT cause=power_on ").starts_with("seq=1 boot=1 writer=A"));
    assert!(find(" BOOT cause=watchdog ").contains("boot=2"));
    assert!(find(" B_UPDATED ").ends_with("B_UPDATED from=none to=0.3.0"));
    assert!(find(" LAUNCH_B ").ends_with("LAUNCH_B version=0.3.0"));
    assert!(find(" B_FAILED ").ends_with("B_FAILED in_a_row=1"));
    assert!(find(" B_HEALTHY").ends_with("B_HEALTHY"));
    assert!(find(&format!("CLOCK time={}", date(t, 0, 0))).contains("boot=2"));
    // A (0.1.2 on) says what table and what A the log starts with.
    assert!(find(" LAYOUT ").ends_with("LAYOUT table=1.0"));
    assert!(find(" A_UPDATED ").ends_with("A_UPDATED version=0.1.0"));

    // The header: what it is, and how the dates were made. A's entries count their milliseconds from A's own start,
    // and are dated on B's: late by the time A took to launch B.
    let path = b.tmp.path().join("controller-log.txt");
    let text = std::fs::read_to_string(&path).unwrap();
    let header: Vec<&str> = text.lines().take_while(|l| l.starts_with('#')).collect();
    assert_eq!(header.len(), 2, "{header:#?}");
    assert!(
        header[0].starts_with(
            "# Controller event log · board rev04b · loader A 0.1.0 · firmware B 0.3.0 · "
        ),
        "{}",
        header[0]
    );
    assert!(
        header[1].starts_with("# date: ")
            && header[1].contains("CLOCK")
            && header[1].contains("writer=A")
            && header[1].contains("late"),
        "{}",
        header[1]
    );
}

/// The last 200 entries of the controller's log go in the diagnostics report, with or without the firmware B.
#[test]
fn diagnostics_has_controller_log() {
    let b = Bench::new(Simulator::new(new_layout()));
    {
        let mut s = lock(&b.sim);
        for i in 0..210 {
            s.handle(&format!(
                "{{\"id\":{},\"cmd\":\"clock\",\"time\":{}}}\n",
                1000 + i,
                1_764_324_000 + i
            ));
        }
    }
    let entries = lock(&b.sim).event_log();
    assert!(entries.len() > 200);
    let text = b.diagnostics();
    let section = text
        .split("== Controller log ==")
        .nth(1)
        .unwrap_or_else(|| panic!("no controller log section: {text}"));
    let lines: Vec<&str> = section
        .lines()
        .take_while(|l| !l.starts_with("=="))
        .filter(|l| l.starts_with("seq="))
        .collect();
    assert_eq!(lines.len(), 200, "{section}");
    let first = &entries[entries.len() - 200];
    assert!(
        lines[0].starts_with(&format!("seq={} ", first.seq)),
        "{}",
        lines[0]
    );
    assert!(lines[199].starts_with(&format!("seq={} ", entries.last().unwrap().seq)));

    // In A's rescue, too.
    let mut b = Bench::new(Simulator::new(SimConfig {
        b_empty: true,
        ..new_layout()
    }));
    b.wait_state("rescue", |s| matches!(s, ControllerState::Rescue { .. }));
    let text = b.diagnostics();
    let section = text.split("== Controller log ==").nth(1).unwrap();
    assert!(
        section.contains("RESCUE reason=b_invalid check=empty chain_result=0"),
        "{section}"
    );
    assert!(text.contains("rescue"), "{text}");

    // A firmware without a log, and no controller: the section says so.
    let b = Bench::new(Simulator::new(SimConfig {
        fw: "0.2.0".into(),
        ..SimConfig::default()
    }));
    let text = b.diagnostics();
    let section = text.split("== Controller log ==").nth(1).unwrap();
    assert!(section.contains("no event log"), "{section}");
    lock(&b.sim).unplug();
    let mut b = b;
    b.wait_state("searching", |s| *s == ControllerState::Searching);
    let text = b.diagnostics();
    let section = text.split("== Controller log ==").nth(1).unwrap();
    assert!(section.contains("no controller"), "{section}");
}

/// Saving the log again asks only for what is new (the read is kept per connection), and gives it all, in order and once.
#[test]
fn the_log_saved_again_has_the_new_entries_once() {
    let b = Bench::new(Simulator::new(new_layout()));
    let (n, first) = b.saved_log();
    assert_eq!(n, lock(&b.sim).event_log().len());
    {
        let mut s = lock(&b.sim);
        for i in 0..25 {
            s.handle(&format!(
                "{{\"id\":{},\"cmd\":\"clock\",\"time\":{}}}\n",
                2000 + i,
                1_764_324_000 + i
            ));
        }
    }
    let entries = lock(&b.sim).event_log();
    let (n, again) = b.saved_log();
    assert_eq!(n, entries.len());
    assert_eq!(again.len(), entries.len());
    // The same entries first; their dates move, since the boot's last CLOCK is a newer one now.
    let undated = |l: &String| {
        l.split(' ')
            .filter(|w| !w.starts_with("date="))
            .collect::<Vec<_>>()
            .join(" ")
    };
    assert_eq!(
        again[..first.len()].iter().map(undated).collect::<Vec<_>>(),
        first.iter().map(undated).collect::<Vec<_>>()
    );
    assert!(
        again[0].contains(" date=2025-11-28T10:00:"),
        "dated by the last CLOCK: {}",
        again[0]
    );
    for (e, line) in entries.iter().zip(&again) {
        assert!(line.starts_with(&format!("seq={} ", e.seq)), "{line}");
    }
}

/// A `busy` (a log the firmware could not read) is retried a few times and then reported as unavailable: never a wait
/// without end.
#[test]
fn a_busy_log_is_retried_and_then_reported_unavailable() {
    let mut b = Bench::new(Simulator::new(new_layout()));
    lock(&b.sim).fail_next_logs(1);
    let (n, _) = b.saved_log();
    assert_eq!(n, lock(&b.sim).event_log().len());

    lock(&b.sim).fail_next_logs(1000);
    let started = Instant::now();
    let e = b
        .core
        .save_controller_log(&b.tmp.path().join("log.txt"))
        .unwrap_err();
    assert!(
        matches!(
            e,
            CoreError::ControllerLog(ControllerLogReason::Unavailable)
        ),
        "{e:?}"
    );
    assert!(started.elapsed() < Duration::from_secs(3));
    // The controller is still there.
    b.core.poll();
    assert!(matches!(
        b.core.controller_state(),
        ControllerState::Connected { .. }
    ));
}

/// A firmware older than 0.3.0 has no log: saving it says so, and the `clock` it does not know (it answers `cmd`) is
/// not a problem nor a warning.
#[test]
fn a_firmware_without_a_log_says_so_and_clock_is_quiet() {
    let b = Bench::new(Simulator::new(SimConfig {
        fw: "0.2.0".into(),
        ..SimConfig::default()
    }));
    assert!(matches!(
        b.core.controller_state(),
        ControllerState::Connected { .. }
    ));
    let log: Vec<String> = b.core.recent_log(50).into_iter().map(|e| e.text).collect();
    assert!(
        !log.iter()
            .any(|t| t.contains("clock") || t.contains("time")),
        "{log:?}"
    );
    let e = b
        .core
        .save_controller_log(&b.tmp.path().join("log.txt"))
        .unwrap_err();
    assert!(
        matches!(
            e,
            CoreError::ControllerLog(ControllerLogReason::NotSupported)
        ),
        "{e:?}"
    );
    assert!(!Path::new(&b.tmp.path().join("log.txt")).exists());

    let tmp = tempfile::tempdir().unwrap();
    let core = Core::new(
        Paths::new(tmp.path().join("P"), tmp.path().join("b"), None),
        Box::new(app_core::SilentConnector),
    );
    assert!(matches!(
        core.save_controller_log(&tmp.path().join("log.txt")),
        Err(CoreError::NoController)
    ));
}

/// A firmware without a log (older than 0.3.0) cannot say when it was installed: not known, and no error. Without a
/// controller running its firmware B (none, or A's rescue) there is nothing to date.
#[test]
fn firmware_without_log_gives_none() {
    let b = Bench::new(Simulator::new(SimConfig {
        fw: "0.2.0".into(),
        ..SimConfig::default()
    }));
    assert!(matches!(
        b.core.controller_state(),
        ControllerState::Connected { .. }
    ));
    let before = b.core.recent_log(200);
    assert_eq!(b.core.firmware_update_date().unwrap(), None);
    assert_eq!(b.core.recent_log(200), before, "nothing in the app's log");

    let mut b = Bench::new(Simulator::new(SimConfig {
        b_empty: true,
        ..new_layout()
    }));
    b.wait_state("rescue", |s| matches!(s, ControllerState::Rescue { .. }));
    assert!(matches!(
        b.core.firmware_update_date(),
        Err(CoreError::NoController)
    ));

    let tmp = tempfile::tempdir().unwrap();
    let core = Core::new(
        Paths::new(tmp.path().join("P"), tmp.path().join("b"), None),
        Box::new(app_core::SilentConnector),
    );
    assert!(matches!(
        core.firmware_update_date(),
        Err(CoreError::NoController)
    ));
}

/// The date is read one page of the log at a time ([`Core::firmware_update_date_step`]): between two pages the session
/// is free, another command uses it, and the read goes on where it was. Another read of the log in between (saving it)
/// finishes the same read: every entry once. In the app each step takes the core's lock on its own (src-tauri,
/// `AppState::firmware_update_date`).
#[test]
fn update_date_read_does_not_hold_the_session() {
    let mut b = Bench::new(Simulator::new(new_layout()));
    // A known time for the boot, and a long log: ~250 entries, ~25 pages.
    let t: u32 = 1_764_324_000;
    {
        let mut s = lock(&b.sim);
        for i in 0..250 {
            s.handle(&format!(
                "{{\"id\":{},\"cmd\":\"clock\",\"time\":{}}}\n",
                3000 + i,
                t - 250 + i
            ));
        }
        s.handle(&format!("{{\"id\":3999,\"cmd\":\"clock\",\"time\":{t}}}\n"));
    }
    let entries = lock(&b.sim).event_log();
    let updated = *entries
        .iter()
        .rfind(|e| matches!(e.event(), LogEvent::BUpdated { .. }))
        .unwrap();
    let last_clock = *entries
        .iter()
        .rfind(|e| e.boot == updated.boot && e.kind == LogEntry::CLOCK)
        .unwrap();
    let expected = i64::from(t) * 1000 + i64::from(updated.ms) - i64::from(last_clock.ms);

    let step = |core: &Core| core.firmware_update_date_step().expect("a page");
    // One page, and the read is not over.
    assert!(matches!(step(&b.core), UpdateDateStep::Reading { .. }));
    // Another command between two pages: it uses the session, and the controller answers.
    b.core
        .zero()
        .expect("the controller answers between two pages");
    let mut pages = 1;
    for _ in 0..5 {
        assert!(matches!(step(&b.core), UpdateDateStep::Reading { .. }));
        pages += 1;
    }
    b.core.calibrate_joystick().unwrap();
    // Saving the log in between finishes the same read: each entry once, in order.
    let path = b.tmp.path().join("controller-log.txt");
    assert_eq!(b.core.save_controller_log(&path).unwrap(), entries.len());
    let text = std::fs::read_to_string(&path).unwrap();
    let seqs: Vec<&str> = text
        .lines()
        .filter(|l| l.starts_with("seq="))
        .map(|l| l.split(' ').next().unwrap())
        .collect();
    assert_eq!(seqs.len(), entries.len(), "each entry once");
    // The read of the date ends with what is new since (nothing): one page.
    let mut done = None;
    for _ in 0..3 {
        if let UpdateDateStep::Done(d) = step(&b.core) {
            done = Some(d);
            break;
        }
        pages += 1;
    }
    assert_eq!(done, Some(Some(expected)));
    assert!(pages >= 6, "{pages}");

    // From the start, step by step: one page each, `entries / 10` of them, and the same date.
    let b = Bench::new(Simulator::new(new_layout()));
    {
        let mut s = lock(&b.sim);
        for i in 0..95 {
            s.handle(&format!(
                "{{\"id\":{},\"cmd\":\"clock\",\"time\":{}}}\n",
                5000 + i,
                t + i
            ));
        }
    }
    let n = lock(&b.sim).event_log().len();
    let mut steps = 0;
    let date = loop {
        steps += 1;
        match step(&b.core) {
            UpdateDateStep::Reading { wait } => assert_eq!(wait, Duration::ZERO),
            UpdateDateStep::Done(d) => break d,
        }
    };
    assert_eq!(steps, n.div_ceil(10).max(1), "{n} entries");
    assert_eq!(b.core.firmware_update_date().unwrap(), date);
    assert!(date.is_some());
}

/// A's rescue mode reads its log too: it is how a controller that does not start can be looked at.
#[test]
fn the_rescue_mode_gives_its_log_too() {
    let mut b = Bench::new(Simulator::new(SimConfig {
        b_empty: true,
        ..new_layout()
    }));
    b.wait_state("rescue", |s| matches!(s, ControllerState::Rescue { .. }));
    let (n, lines) = b.saved_log();
    assert_eq!(n, lock(&b.sim).event_log().len());
    assert!(
        lines
            .iter()
            .any(|l| l.ends_with("RESCUE reason=b_invalid check=empty chain_result=0")),
        "{lines:#?}"
    );
    // No `CLOCK` in rescue: nothing is dated.
    assert!(lines.iter().all(|l| !l.contains("date=")), "{lines:#?}");
}
