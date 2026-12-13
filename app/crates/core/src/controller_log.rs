//! The controller's event log (`log`, `PROTOCOL.md` §3; `firmware/core/evlog.h`): the ring the loader A and the
//! firmware B write in its flash, which survives updates and power cuts. The app reads it whole, page by page, from the
//! firmware B or from A's rescue mode, and writes it as text: in a file ([`Core::save_controller_log`]) and, the last
//! [`DIAGNOSTICS_ENTRIES`], in the diagnostics report. It also says when the running firmware B was installed
//! ([`Core::firmware_update_date`]): its last `B_UPDATED`, dated like the file dates it.
//!
//! A read goes a page at a time ([`read_page`]) and is kept per connection: the app reads the date one page per turn of
//! the core, so the other commands never wait for more than one page.
//!
//! # The text
//!
//! One line per entry, in the order of `seq`, with its fields as `name=value` (all in English, no PC paths):
//!
//! ```text
//! seq=12 boot=4 writer=B ms=250 date=2026-11-28T10:00:05Z B_HEALTHY
//! seq=9 boot=3 writer=A ms=0 BOOT cause=watchdog boot_type=0x00 watchdog_reason=0x01 chip_reset=0x00000000 scratch0=0x51a40103 scratch1=0x51a50001
//! ```
//!
//! The controller has no clock: `date` (UTC) is there only for the entries of a boot with a `CLOCK` entry (the time the
//! app gave the firmware B on connecting, `clock`), and is that time plus the milliseconds between the entry and the
//! boot's last `CLOCK`. Those are B's milliseconds: A's entries of that boot count theirs from A's own start, before it
//! launched B, so they come out late by the time A took to launch it (under a second). The file's header says so. A
//! version is `MAJOR.MINOR.PATCH`, or `none` (0: no image seen, or one without a version); the partition table's
//! (`LAYOUT`) is `MAJOR.MINOR`.

use std::cell::RefCell;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::Path;
use std::thread;
use std::time::Duration;

use link::{LinkError, Session};
use protocol::uf2::FwVersion;
use protocol::{LogEntry, LogEvent};

use crate::controller::Connection;
use crate::{ControllerLogReason, Core, CoreError};

/// The entries asked for in each page (the most `log` gives).
const PAGE: u8 = 10;
/// How many times a page the controller answers `busy` is asked for, before giving up: enough to outlast the erase of
/// a sector of the log (up to ~400 ms) that the firmware may be doing while it writes an entry.
const BUSY_TRIES: u32 = 10;
/// Between two of those.
const BUSY_WAIT: Duration = Duration::from_millis(100);
/// The most pages read in one go: the ring holds 4096 entries, so even at one entry a page this is past its end. A
/// controller that keeps giving pages stops here (never a read without end).
const MAX_PAGES: usize = 4200;
/// The entries of the log the diagnostics report carries: the last ones.
pub(crate) const DIAGNOSTICS_ENTRIES: usize = 200;

/// What has been read of a controller's log while its session is open: the entries, the `seq` to ask for next, and the
/// read that is halfway, if there is one. The log only grows (the ring loses its oldest sector, but those entries were
/// real), so each read asks only for the new ones: a full ring is ~400 pages, some seconds on the controller.
#[derive(Debug, Default)]
pub(crate) struct LogCache {
    entries: Vec<LogEntry>,
    next: u32,
    /// A read that has not got to the end yet: the next [`read_page`] goes on with it, whoever asks.
    reading: Option<Reading>,
}

/// A read of the log halfway: the entries it got after [`LogCache::next`], the `seq` its next page asks from, how many
/// pages it got and how many `busy` in a row the page it is at was answered.
#[derive(Debug)]
struct Reading {
    fresh: Vec<LogEntry>,
    from: u32,
    pages: usize,
    busy: u32,
}

/// What one request of a read of the log gave ([`read_page`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Progress {
    /// The read goes on: the next page is asked for after `wait` (a `busy` controller) or at once (zero).
    More { wait: Duration },
    /// The read got to the end: the cache has the whole log.
    Done,
}

/// One request of the read of the log through `session`: the next page of the read halfway, or the first of a new one
/// from what `cache` has. Nothing else is held between two of them: the session is free for any other command, and
/// another read (saving the log) goes on with the same one. The cache only takes a read that got to the end: an error
/// drops the read halfway, and the next one starts again from what the cache has.
///
/// A `busy` is asked for again after [`BUSY_WAIT`], up to [`BUSY_TRIES`] times for one page; `cmd` is a firmware without a
/// log ([`ControllerLogReason::NotSupported`]).
pub(crate) fn read_page(
    session: &Session,
    cache: &RefCell<LogCache>,
) -> Result<Progress, CoreError> {
    let mut c = cache.borrow_mut();
    let start = c.next;
    let mut r = c.reading.take().unwrap_or(Reading {
        fresh: Vec::new(),
        from: start,
        pages: 0,
        busy: 0,
    });
    // A controller that keeps giving pages stops here (never a read without end).
    if r.pages >= MAX_PAGES {
        return Err(CoreError::ControllerLog(ControllerLogReason::Unavailable));
    }
    let page = match session.log(r.from, PAGE) {
        Ok(p) => p,
        Err(LinkError::Controller(e)) if e.code == "cmd" => {
            return Err(CoreError::ControllerLog(ControllerLogReason::NotSupported));
        }
        Err(LinkError::Controller(e)) if e.code == "busy" => {
            r.busy += 1;
            if r.busy >= BUSY_TRIES {
                return Err(CoreError::ControllerLog(ControllerLogReason::Unavailable));
            }
            c.reading = Some(r);
            return Ok(Progress::More { wait: BUSY_WAIT });
        }
        Err(e) => return Err(CoreError::Link(e)),
    };
    r.pages += 1;
    r.busy = 0;
    // Only what comes after what was read, in order (a well-behaved controller gives nothing else).
    for e in page.entries {
        let after = r.fresh.last().map_or(start, |l| l.seq.saturating_add(1));
        if e.seq >= after {
            r.fresh.push(e);
        }
    }
    match page.next {
        None => {
            if let Some(last) = r.fresh.last() {
                c.next = last.seq.saturating_add(1);
            }
            c.entries.extend(r.fresh);
            Ok(Progress::Done)
        }
        // A page that does not move forward would be asked for again and again.
        Some(n) if n <= r.from => Err(CoreError::ControllerLog(ControllerLogReason::Unavailable)),
        Some(n) => {
            r.from = n;
            c.reading = Some(r);
            Ok(Progress::More {
                wait: Duration::ZERO,
            })
        }
    }
}

/// The whole log, through `session`: what `cache` has and the pages after it ([`read_page`], one after another, waiting
/// here when the controller is `busy`).
pub(crate) fn read_log(
    session: &Session,
    cache: &RefCell<LogCache>,
) -> Result<Vec<LogEntry>, CoreError> {
    loop {
        match read_page(session, cache)? {
            Progress::More { wait } => {
                if !wait.is_zero() {
                    thread::sleep(wait);
                }
            }
            Progress::Done => return Ok(cache.borrow().entries.clone()),
        }
    }
}

/// The last `CLOCK` of each boot of a log, which dates the entries of that boot (see the module).
pub(crate) struct Clocks(HashMap<u16, (u32, u32)>);

impl Clocks {
    /// The last `CLOCK` of each boot of `entries`: its time and its milliseconds.
    pub(crate) fn of(entries: &[LogEntry]) -> Self {
        let mut clocks = HashMap::new();
        for e in entries {
            if let LogEvent::Clock { unix_s } = e.event() {
                clocks.insert(e.boot, (unix_s, e.ms));
            }
        }
        Self(clocks)
    }

    /// When `e` happened, in milliseconds since 1970: the last `CLOCK` of its boot plus the milliseconds between the two.
    /// `None` if its boot has no `CLOCK`.
    pub(crate) fn date(&self, e: &LogEntry) -> Option<i64> {
        self.0.get(&e.boot).map(|&(unix_s, clock_ms)| {
            i64::from(unix_s) * 1000 + i64::from(e.ms) - i64::from(clock_ms)
        })
    }
}

/// When the firmware B `running` was installed, in milliseconds since 1970: the date ([`Clocks`]) of the last `B_UPDATED`
/// of `entries` whose new version is `running`. `None` if there is no such entry, or if its boot has no `CLOCK` (a B
/// written from BOOTSEL with no app to give the time): never the date of an older install.
///
/// `None` too for a bench test image (`0.3.2-test-…`, [`FwVersion::is_test`]): its image carries one version below its
/// `hello.fw` (`firmware/CMakeLists.txt`), so A logs its install as `B_UPDATED … to=0.3.1`, and the last `B_UPDATED` to
/// 0.3.2 is an earlier install of the real one.
///
/// Writing the same version again leaves no `B_UPDATED` (A writes one only when B's version changes), so it is still the
/// date of the first install of that version.
pub(crate) fn update_date(entries: &[LogEntry], running: &FwVersion) -> Option<i64> {
    if running.is_test() {
        return None;
    }
    let installed = entries.iter().rfind(|e| match e.event() {
        LogEvent::BUpdated { to, .. } if to != 0 => {
            let v = FwVersion::from_word(to);
            (v.major, v.minor, v.patch) == (running.major, running.minor, running.patch)
        }
        _ => false,
    })?;
    Clocks::of(entries).date(installed)
}

/// The second line of the saved file's header: how the entries are dated (see the module).
const DATE_NOTE: &str = "# date: from the CLOCK the app sent in that boot, plus the milliseconds since it; the writer=A entries count their milliseconds from A's own start, before it launched B, so their date is late by the time A took to launch it (under a second)";

/// The lines of `entries` (in their order), dated where their boot has a `CLOCK`.
pub(crate) fn lines(entries: &[LogEntry]) -> Vec<String> {
    let clocks = Clocks::of(entries);
    entries.iter().map(|e| line(e, clocks.date(e))).collect()
}

/// One entry as a line. `date` is when it happened (milliseconds since 1970), if its boot has a `CLOCK`.
fn line(e: &LogEntry, date: Option<i64>) -> String {
    let mut s = format!("seq={} boot={} writer=", e.seq, e.boot);
    match e.writer {
        LogEntry::WRITER_A => s.push('A'),
        LogEntry::WRITER_B => s.push('B'),
        other => {
            let _ = write!(s, "{other}");
        }
    }
    let _ = write!(s, " ms={}", e.ms);
    if let Some(at) = date {
        let _ = write!(s, " date={}", utc_ms(at));
    }
    s.push(' ');
    s.push_str(&event_text(e));
    s
}

/// The event's name and its fields.
fn event_text(e: &LogEntry) -> String {
    let name = |code: u8, names: Option<&'static str>| {
        names.map_or_else(|| code.to_string(), str::to_owned)
    };
    match e.event() {
        LogEvent::Boot {
            cause,
            boot_type,
            watchdog_reason,
            chip_reset,
            scratch0,
            scratch1,
        } => format!(
            "BOOT cause={} boot_type=0x{boot_type:02x} watchdog_reason=0x{watchdog_reason:02x} chip_reset=0x{chip_reset:08x} scratch0=0x{scratch0:08x} scratch1=0x{scratch1:08x}",
            name(cause, LogEvent::boot_cause_name(cause))
        ),
        LogEvent::BUpdated { from, to } => {
            format!("B_UPDATED from={} to={}", version(from), version(to))
        }
        LogEvent::LaunchB { version: v } => format!("LAUNCH_B version={}", version(v)),
        LogEvent::BHealthy => "B_HEALTHY".to_owned(),
        LogEvent::BFailed { in_a_row } => format!("B_FAILED in_a_row={in_a_row}"),
        LogEvent::Rescue {
            reason,
            check,
            chain_result,
        } => format!(
            "RESCUE reason={} check={} chain_result={chain_result}",
            name(reason, LogEvent::rescue_reason_name(reason)),
            name(check, LogEvent::b_check_name(check))
        ),
        LogEvent::Fault {
            pc,
            lr,
            cfsr,
            flags,
            record_crc,
        } => format!(
            "FAULT pc=0x{pc:08x} lr=0x{lr:08x} cfsr=0x{cfsr:08x} flags=0x{flags:04x} record_crc=0x{record_crc:04x}"
        ),
        LogEvent::AUpdated { version: v } => format!("A_UPDATED version={}", version(v)),
        LogEvent::Layout { table } => format!("LAYOUT table={}.{}", table >> 16, table & 0xffff),
        LogEvent::Clock { unix_s } => format!("CLOCK time={}", utc_ms(i64::from(unix_s) * 1000)),
        LogEvent::Bootsel => "BOOTSEL".to_owned(),
        LogEvent::RescueRequested => "RESCUE_REQ".to_owned(),
        LogEvent::Unknown => format!("UNKNOWN type={} data={}", e.kind, hex(&e.data)),
    }
}

/// An image's version word as `MAJOR.MINOR.PATCH`, `none` for 0.
fn version(word: u32) -> String {
    if word == 0 {
        "none".to_owned()
    } else {
        FwVersion::from_word(word).to_string()
    }
}

/// Milliseconds since 1970 as a UTC date to the second.
fn utc_ms(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).map_or_else(
        || format!("{ms}ms"),
        |d| d.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
    )
}

fn hex(data: &[u8]) -> String {
    data.iter().fold(String::with_capacity(32), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

/// What one step of [`Core::firmware_update_date_step`] gave.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdateDateStep {
    /// One page of the log was asked for and the read goes on: the next step after `wait` (zero, but 100 ms for a
    /// controller that answered `busy`).
    Reading { wait: Duration },
    /// The read is over: when the running firmware B was installed (milliseconds since 1970), or `None` if it is not
    /// known.
    Done(Option<i64>),
}

impl Core {
    /// When the firmware B the connected controller runs was installed, in milliseconds since 1970, from its event log:
    /// the last `B_UPDATED` to the version `hello.fw` says, dated by the last `CLOCK` of its boot, as the saved log
    /// dates it. It is right whatever PC or app installed it, as long as some app gave the controller the time in that
    /// boot. Never the date the firmware was built (`hello.built`).
    ///
    /// `Ok(None)` when it is not known: no such entry, or its boot has no `CLOCK`, or a firmware without a log (older
    /// than 0.3.0, it answers `cmd`), or a `hello.fw` that is not a version, or a bench test image (its log says one
    /// version below its `hello.fw`: [`update_date`]).
    ///
    /// It reads the log whole here, in one go. The app reads it a page at a time with [`Core::firmware_update_date_step`]
    /// instead, so as not to hold the core meanwhile: both go on the same read of the log of the connection, and leave
    /// what they read there for "Save the controller's log".
    ///
    /// Errors: [`CoreError::NoController`] without a controller running its firmware B (none, A's rescue, an update
    /// running); [`ControllerLogReason::Unavailable`] if it answered `busy` every time; a link error.
    pub fn firmware_update_date(&self) -> Result<Option<i64>, CoreError> {
        loop {
            match self.firmware_update_date_step()? {
                UpdateDateStep::Reading { wait } => {
                    if !wait.is_zero() {
                        thread::sleep(wait);
                    }
                }
                UpdateDateStep::Done(date) => return Ok(date),
            }
        }
    }

    /// One step of [`Core::firmware_update_date`]: asks the controller for one page of its log at most (the next of the
    /// connection's read, or the first of a new one with what is new since the last), and when the read gets to the end
    /// gives the date. A step never waits: a `busy` controller is [`UpdateDateStep::Reading`] with the wait for the
    /// caller to do, without the core.
    ///
    /// Between two steps the core is free: another command, or another read of the log, may come in between, and the
    /// read goes on where it was. If the controller is unplugged or another one is connected in between, the next step
    /// reads the one that is connected now (its own log, from the start).
    pub fn firmware_update_date_step(&self) -> Result<UpdateDateStep, CoreError> {
        let Connection::Connected(m) = &self.connection else {
            return Err(CoreError::NoController);
        };
        let Some(running) = FwVersion::parse(&m.hello.fw) else {
            return Ok(UpdateDateStep::Done(None));
        };
        match read_page(&m.session, &m.log_cache) {
            Ok(Progress::More { wait }) => Ok(UpdateDateStep::Reading { wait }),
            Ok(Progress::Done) => Ok(UpdateDateStep::Done(update_date(
                &m.log_cache.borrow().entries,
                &running,
            ))),
            Err(CoreError::ControllerLog(ControllerLogReason::NotSupported)) => {
                Ok(UpdateDateStep::Done(None))
            }
            Err(e) => Err(e),
        }
    }

    /// The connected controller's whole event log: from its firmware B or from A's rescue mode. It asks the controller
    /// (only what is new since the last read of this connection).
    pub(crate) fn controller_log(&self) -> Result<Vec<LogEntry>, CoreError> {
        match &self.connection {
            Connection::Connected(m) => read_log(&m.session, &m.log_cache),
            Connection::Rescue(r) => read_log(&r.session, &r.log_cache),
            _ => Err(CoreError::NoController),
        }
    }

    /// Reads the connected controller's event log whole (its firmware B from 0.3.0, or A's rescue mode) and writes it
    /// to `path` as text, one line per entry (see the module), after two header lines that start with `#`: what it is,
    /// and how the dates were made. Gives how many entries it wrote. Nothing is written if the log cannot be read.
    ///
    /// Errors: [`CoreError::NoController`]; [`ControllerLogReason::NotSupported`] for a firmware without a log;
    /// [`ControllerLogReason::Unavailable`] if the controller answered `busy` every time it was asked; a link error.
    pub fn save_controller_log(&self, path: &Path) -> Result<usize, CoreError> {
        let entries = self.controller_log()?;
        let mut text = String::new();
        let _ = writeln!(
            text,
            "# Controller event log · {} · {} entries · read {}",
            self.controller_identity(),
            entries.len(),
            chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ")
        );
        let _ = writeln!(text, "{DATE_NOTE}");
        for l in lines(&entries) {
            text.push_str(&l);
            text.push('\n');
        }
        std::fs::write(path, self.without_pc_paths(&text)).map_err(CoreError::Io)?;
        Ok(entries.len())
    }

    /// The connected controller in a few words, for the header of its log: board, loader A and firmware B.
    pub(crate) fn controller_identity(&self) -> String {
        match &self.connection {
            Connection::Connected(m) => format!(
                "board {} · loader A {} · firmware B {}",
                m.hello.board,
                m.hello.loader.as_deref().unwrap_or("none"),
                m.hello.fw
            ),
            Connection::Rescue(r) => format!(
                "board {} · loader A {} in rescue ({}) · firmware B {}",
                r.hello.board,
                r.hello.loader,
                r.hello.reason,
                r.hello.fw.as_deref().unwrap_or("none")
            ),
            _ => "no controller".to_owned(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(seq: u32, boot: u16, ms: u32, kind: u8, writer: u8, data: [u8; 16]) -> LogEntry {
        LogEntry {
            seq,
            boot,
            ms,
            kind,
            writer,
            data,
        }
    }

    fn words(a: u32, b: u32) -> [u8; 16] {
        let mut d = [0u8; 16];
        d[0..4].copy_from_slice(&a.to_le_bytes());
        d[4..8].copy_from_slice(&b.to_le_bytes());
        d
    }

    /// Each event with its fields decoded; dates only in a boot with a `CLOCK`, from its last one.
    #[test]
    fn the_lines_say_each_event_and_date_the_boots_with_a_clock() {
        let mut fault = [0u8; 16];
        fault[0..4].copy_from_slice(&0x1000_1234u32.to_le_bytes());
        fault[12..14].copy_from_slice(&1u16.to_le_bytes());
        fault[14..16].copy_from_slice(&0xabcdu16.to_le_bytes());
        let mut rescue = [0u8; 16];
        rescue[0] = 2;
        rescue[1] = 0;
        rescue[4..8].copy_from_slice(&(-17i32).to_le_bytes());
        let entries = [
            entry(1, 1, 0, LogEntry::LAUNCH_B, 1, words(300, 0)),
            entry(2, 1, 0, LogEntry::FAULT, 1, fault),
            entry(3, 2, 0, LogEntry::RESCUE, 1, rescue),
            entry(4, 3, 0, LogEntry::BOOT, 1, [9; 16]),
            entry(5, 3, 1_000, LogEntry::CLOCK, 2, words(1_000_000, 0)),
            entry(6, 3, 3_500, LogEntry::BOOTSEL, 2, [0; 16]),
            entry(7, 3, 4_000, LogEntry::CLOCK, 2, words(2_000_000, 0)),
            entry(8, 4, 0, 42, 7, [0xa5; 16]),
            entry(9, 5, 0, LogEntry::LAYOUT, 1, words(0x0001_0000, 0)),
            entry(10, 5, 1, LogEntry::A_UPDATED, 1, words(102, 0)),
            entry(11, 5, 2, LogEntry::LAYOUT, 1, words(0x0002_0011, 0)),
        ];
        let l = lines(&entries);
        assert_eq!(l[0], "seq=1 boot=1 writer=A ms=0 LAUNCH_B version=0.3.0");
        assert_eq!(
            l[1],
            "seq=2 boot=1 writer=A ms=0 FAULT pc=0x10001234 lr=0x00000000 cfsr=0x00000000 flags=0x0001 record_crc=0xabcd"
        );
        assert_eq!(
            l[2],
            "seq=3 boot=2 writer=A ms=0 RESCUE reason=b_failed check=ok chain_result=-17"
        );
        // The hash checks of B have their names too.
        for (check, name) in [(5u8, "bad_hash"), (6, "no_hash")] {
            let mut r = [0u8; 16];
            r[0] = 1;
            r[1] = check;
            let l = lines(&[entry(1, 1, 0, LogEntry::RESCUE, 1, r)]);
            assert_eq!(
                l[0],
                format!(
                    "seq=1 boot=1 writer=A ms=0 RESCUE reason=b_invalid check={name} chain_result=0"
                )
            );
        }
        // A cause the app does not know is its number.
        assert!(l[3].contains(" BOOT cause=9 boot_type=0x09 "), "{}", l[3]);
        // The last CLOCK of boot 3 (2000000 s at 4000 ms) dates all of it: 1000 ms is 3 s before.
        let at = |s: i64| utc_ms(s * 1000);
        assert!(
            l[3].contains(&format!(" date={} ", at(2_000_000 - 4))),
            "{}",
            l[3]
        );
        assert!(
            l[4].ends_with(&format!("CLOCK time={}", at(1_000_000))),
            "{}",
            l[4]
        );
        assert!(
            l[4].contains(&format!(" date={} ", at(1_999_997))),
            "{}",
            l[4]
        );
        assert!(l[5].contains(&format!(" date={} BOOTSEL", utc_ms(2_000_000_000 - 500))));
        assert_eq!(
            l[7],
            format!(
                "seq=8 boot=4 writer=7 ms=0 UNKNOWN type=42 data={}",
                "a5".repeat(16)
            )
        );
        // The partition table's version is `major.minor` (its VERSION item), not an image's.
        assert_eq!(l[8], "seq=9 boot=5 writer=A ms=0 LAYOUT table=1.0");
        assert_eq!(l[9], "seq=10 boot=5 writer=A ms=1 A_UPDATED version=0.1.2");
        assert_eq!(l[10], "seq=11 boot=5 writer=A ms=2 LAYOUT table=2.17");
        assert_eq!(utc_ms(1_764_324_000_000), "2025-11-28T10:00:00Z");
        assert_eq!(version(0), "none");
    }

    /// A version as its image word (`MAJOR << 16 | MINOR * 100 + PATCH`), as the log carries it.
    fn word(text: &str) -> u32 {
        let v = FwVersion::parse(text).unwrap();
        (v.major << 16) | (v.minor * 100 + v.patch)
    }

    fn b_updated(seq: u32, boot: u16, ms: u32, from: &str, to: &str) -> LogEntry {
        let from = if from.is_empty() { 0 } else { word(from) };
        entry(seq, boot, ms, LogEntry::B_UPDATED, 1, words(from, word(to)))
    }

    fn launch_b(seq: u32, boot: u16, ms: u32, v: &str) -> LogEntry {
        entry(seq, boot, ms, LogEntry::LAUNCH_B, 1, words(word(v), 0))
    }

    fn clock(seq: u32, boot: u16, ms: u32, unix_s: u32) -> LogEntry {
        entry(seq, boot, ms, LogEntry::CLOCK, 2, words(unix_s, 0))
    }

    fn running(text: &str) -> FwVersion {
        FwVersion::parse(text).unwrap()
    }

    /// The date of an entry: its boot's last `CLOCK` plus the milliseconds between them, as the file writes it.
    fn at(clock_s: u32, clock_ms: u32, ms: u32) -> i64 {
        i64::from(clock_s) * 1000 + i64::from(ms) - i64::from(clock_ms)
    }

    /// The date is that of the last `B_UPDATED` to the running version, dated by the last `CLOCK` of its boot.
    #[test]
    fn update_date_is_the_last_dated_b_update_of_the_running_version() {
        let entries = [
            b_updated(1, 1, 4, "", "0.3.1"),
            launch_b(2, 1, 5, "0.3.1"),
            clock(3, 1, 900, 1_764_000_000),
            b_updated(4, 2, 6, "0.3.1", "0.3.2"),
            launch_b(5, 2, 7, "0.3.2"),
            clock(6, 2, 1_200, 1_764_100_000),
            b_updated(7, 3, 6, "0.3.2", "0.3.1"),
            clock(8, 3, 1_000, 1_764_200_000),
            b_updated(9, 4, 8, "0.3.1", "0.3.2"),
            launch_b(10, 4, 9, "0.3.2"),
            clock(11, 4, 1_500, 1_764_300_000),
            // A later CLOCK of the same boot (another connection) is the one that dates it, as in the file.
            clock(12, 4, 61_500, 1_764_300_060),
        ];
        assert_eq!(
            update_date(&entries, &running("0.3.2")),
            Some(at(1_764_300_060, 61_500, 8))
        );
        assert_eq!(
            update_date(&entries, &running("0.3.1")),
            Some(at(1_764_200_000, 1_000, 6))
        );
        // The same date the saved file gives that entry.
        let l = lines(&entries);
        assert!(
            l[8].contains(&format!(" date={} ", utc_ms(at(1_764_300_060, 61_500, 8)))),
            "{}",
            l[8]
        );
    }

    /// The last `B_UPDATED` to the running version in a boot without `CLOCK` (a B written by hand, from BOOTSEL): not
    /// known, even if an earlier install of that version was dated.
    #[test]
    fn undated_b_update_gives_none() {
        let entries = [
            b_updated(1, 1, 4, "", "0.3.2"),
            clock(2, 1, 900, 1_764_000_000),
            b_updated(3, 2, 4, "0.3.2", "0.3.1"),
            clock(4, 2, 900, 1_764_100_000),
            b_updated(5, 3, 4, "0.3.1", "0.3.2"),
            launch_b(6, 3, 5, "0.3.2"),
        ];
        assert_eq!(update_date(&entries, &running("0.3.2")), None);
        // Nor without any.
        assert_eq!(update_date(&entries, &running("0.4.0")), None);
        assert_eq!(update_date(&[], &running("0.3.2")), None);
    }

    /// A bench test image running (`0.3.2-test-hang`): its image carries one version below its `hello.fw`, so A logged
    /// its install as `B_UPDATED from=0.3.2 to=0.3.1` (firmware/partitions/LEEME.md, the Spanish bench table, 6). The last
    /// `B_UPDATED` to 0.3.2 is an earlier install of the real one: not known, never that date, nor the date of its own
    /// `B_UPDATED` to 0.3.1.
    #[test]
    fn a_bench_test_image_has_no_update_date() {
        let entries = [
            b_updated(1, 1, 4, "0.3.1", "0.3.2"),
            launch_b(2, 1, 5, "0.3.2"),
            clock(3, 1, 900, 1_764_000_000),
            b_updated(4, 2, 6, "0.3.2", "0.3.1"),
            launch_b(5, 2, 7, "0.3.1"),
            clock(6, 2, 1_000, 1_764_100_000),
        ];
        // What a test image would wrongly take: the real 0.3.2's install, dated.
        assert_eq!(
            update_date(&entries, &running("0.3.2")),
            Some(at(1_764_000_000, 900, 4))
        );
        for fw in ["0.3.2-test-hang", "0.3.2-test-fault", "0.3.2-test"] {
            assert!(running(fw).is_test(), "{fw}");
            assert_eq!(update_date(&entries, &running(fw)), None, "{fw}");
        }
        // Not even with a dated `B_UPDATED` to its own numbers.
        assert_eq!(
            update_date(&entries, &running("0.3.1-test-hang")),
            None,
            "a dated B_UPDATED to 0.3.1 is there"
        );
    }

    /// A later `B_UPDATED` to another version (a B that was then refused, and A went back to the one before) is not the
    /// running one's.
    #[test]
    fn update_of_another_version_is_not_taken() {
        let entries = [
            b_updated(1, 1, 4, "0.3.1", "0.3.2"),
            clock(2, 1, 800, 1_764_000_000),
            b_updated(3, 2, 4, "0.3.2", "0.3.3"),
            clock(4, 2, 800, 1_764_100_000),
            launch_b(5, 3, 5, "0.3.2"),
            clock(6, 3, 800, 1_764_200_000),
        ];
        assert_eq!(
            update_date(&entries, &running("0.3.2")),
            Some(at(1_764_000_000, 800, 4))
        );
        // A `from` of the running version is not an install of it.
        assert_eq!(
            update_date(&entries[2..], &running("0.3.2")),
            None,
            "only its B_UPDATED from 0.3.2"
        );
    }

    /// The same version written again: A writes no `B_UPDATED` (its version did not change), so the date is still that
    /// of the first install of that version.
    #[test]
    fn reinstalling_the_same_version_keeps_the_first_date() {
        let entries = [
            b_updated(1, 1, 4, "0.3.1", "0.3.2"),
            launch_b(2, 1, 5, "0.3.2"),
            clock(3, 1, 700, 1_764_000_000),
            entry(4, 2, 0, LogEntry::BOOT, 1, [0; 16]),
            launch_b(5, 2, 5, "0.3.2"),
            clock(6, 2, 700, 1_764_500_000),
        ];
        assert_eq!(
            update_date(&entries, &running("0.3.2")),
            Some(at(1_764_000_000, 700, 4))
        );
    }
}
