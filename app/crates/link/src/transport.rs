//! How the lines travel: the real serial port and the simulated controller.
//!
//! [`Transport`] is all the session ([`crate::Session`]) knows about the connection: send a
//! line and wait for another with a timeout. A transport interprets nothing of the protocol.

use std::collections::VecDeque;
use std::io::{self, Read as _, Write as _};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use protocol::MAX_LINE;
use simulator::Simulator;

/// A channel of lines with the controller.
///
/// It is driven by a single thread (the session's): `send` and `receive` are not called at the same time.
pub trait Transport: Send {
    /// Sends a line as is (with its `\n`; the transport does not touch it).
    fn send(&mut self, line: &str) -> io::Result<()>;

    /// Waits up to `wait` for a complete line to arrive and returns it **without** `\n` or
    /// `\r`. `Ok(None)` means none arrived within that time. `Err(BrokenPipe)` (or any other
    /// error) means the controller is gone: the session considers the link dropped.
    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>>;

    /// The USB serial number of the port, when the system says it: the chip's unique id, which the firmware B and the
    /// rescue mode of the loader A both give, so it tells one controller from another of the same board. `None` by
    /// default (a transport that is not a USB port).
    fn usb_serial(&self) -> Option<String> {
        None
    }
}

// -------------------------------------------------------------------------- line splitter

/// Splits what arrives from the port into lines (PROTOCOL.md §1).
///
/// - ends each line at `\n` and trims a `\r` right before it; empty ones are ignored;
/// - **does not grow without bound**: a line longer than [`MAX_LINE`] bytes (counting the `\n`) is
///   discarded whole, up to the next `\n`, and noted in the log;
/// - a line that is not UTF-8 is also discarded.
#[derive(Debug, Default)]
pub(crate) struct LineSplitter {
    line: Vec<u8>,
    /// The maximum was exceeded: bytes are dropped up to the next `\n`.
    discarding: bool,
    ready: VecDeque<String>,
    discarded: u64,
}

impl LineSplitter {
    /// Feeds in what has just arrived.
    pub(crate) fn push(&mut self, bytes: &[u8]) {
        for &b in bytes {
            if b == b'\n' {
                self.close_line();
            } else if !self.discarding {
                // The longest that can be legal is MAX_LINE - 1 bytes of content, plus a
                // `\r` that is trimmed. One more byte and the line already exceeds MAX_LINE.
                if self.line.len() >= MAX_LINE {
                    self.discarding = true;
                    self.line.clear();
                } else {
                    self.line.push(b);
                }
            }
        }
    }

    fn close_line(&mut self) {
        let mut l = std::mem::take(&mut self.line);
        if std::mem::take(&mut self.discarding) {
            self.discard("longer than 1024 bytes");
            return;
        }
        if l.last() == Some(&b'\r') {
            l.pop();
        }
        if l.is_empty() {
            return;
        }
        if l.len() >= MAX_LINE {
            self.discard("longer than 1024 bytes");
            return;
        }
        match String::from_utf8(l) {
            Ok(s) => self.ready.push_back(s),
            Err(_) => self.discard("not UTF-8"),
        }
    }

    fn discard(&mut self, why: &str) {
        self.discarded += 1;
        log::warn!("controller line dropped ({why})");
    }

    /// The next complete line, if any.
    pub(crate) fn next(&mut self) -> Option<String> {
        self.ready.pop_front()
    }

    /// How many lines have been dropped for being too long or not UTF-8.
    pub(crate) fn discarded(&self) -> u64 {
        self.discarded
    }
}

// ----------------------------------------------------------------------- serial port

/// Speed configured on the port. It is a CDC port over USB: it does not matter (§1), but the
/// system requires one.
const BAUD_RATE: u32 = 115_200;
/// How long to wait for the system to accept a write.
const WRITE_TIMEOUT: Duration = Duration::from_secs(1);

/// The controller's CDC serial port.
///
/// It is opened with **DTR asserted** (§1): the controller knows someone is on the other side through DTR, and
/// TinyUSB does not consider the CDC connected without it. Opening and closing it are DTR edges, and the controller
/// takes them as a `revert` and turns `stream` off: an app that hangs never leaves anything staged.
pub struct SerialTransport {
    port: Box<dyn serialport::SerialPort>,
    /// The USB serial number the system listed for the port ([`SerialTransport::with_usb_serial`]).
    usb_serial: Option<String>,
    splitter: LineSplitter,
    /// The timeout the port currently has (reading and writing share a setting), to avoid repeating the
    /// system call on every read.
    timeout: Duration,
}

impl SerialTransport {
    /// Opens `name` (`COM3`, `/dev/ttyACM0`…) and asserts DTR.
    pub fn open(name: &str) -> io::Result<Self> {
        let mut port = serialport::new(name, BAUD_RATE)
            .timeout(WRITE_TIMEOUT)
            .open()
            .map_err(io::Error::from)?;
        port.write_data_terminal_ready(true)
            .map_err(error_after_open)?;
        // What was left unread from a previous session does not belong to this one.
        let _ = port.clear(serialport::ClearBuffer::Input);
        Ok(Self {
            port,
            usb_serial: None,
            splitter: LineSplitter::default(),
            timeout: WRITE_TIMEOUT,
        })
    }

    /// The port's USB serial number, as [`crate::find_controllers`] found it ([`Transport::usb_serial`]).
    #[must_use]
    pub fn with_usb_serial(mut self, serial: Option<String>) -> Self {
        self.usb_serial = serial;
        self
    }

    /// How many controller lines have been discarded for being too long or not UTF-8.
    pub fn discarded_lines(&self) -> u64 {
        self.splitter.discarded()
    }

    fn with_timeout(&mut self, timeout: Duration) -> io::Result<()> {
        if self.timeout != timeout {
            self.port.set_timeout(timeout).map_err(io::Error::from)?;
            self.timeout = timeout;
        }
        Ok(())
    }
}

/// A failure with the port already open (raising DTR) is ours, not another program's: `serialport` can
/// report it as `NoDevice`, which converted to `io` is `NotFound`, the same as a port held by
/// another program. It is turned into `Other` so that whoever opens it does not mistake it for a busy port
///.
fn error_after_open(e: serialport::Error) -> io::Error {
    io::Error::other(e.description)
}

impl Drop for SerialTransport {
    fn drop(&mut self) {
        // Lowering DTR is the second edge: the controller does `revert` even if closing the port
        // does not end up lowering it.
        let _ = self.port.write_data_terminal_ready(false);
    }
}

impl Transport for SerialTransport {
    fn send(&mut self, line: &str) -> io::Result<()> {
        self.with_timeout(WRITE_TIMEOUT)?;
        self.port.write_all(line.as_bytes())?;
        self.port.flush()
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if let Some(l) = self.splitter.next() {
            return Ok(Some(l));
        }
        // A timeout of 0 means "no timeout" on some systems: at least 1 ms.
        self.with_timeout(wait.max(Duration::from_millis(1)))?;
        let mut tmp = [0u8; 1024];
        match self.port.read(&mut tmp) {
            // EOF: the port was closed from the other side (does not happen on Windows: an expired timeout
            // is `TimedOut`).
            Ok(0) => return Err(io::ErrorKind::BrokenPipe.into()),
            Ok(n) => self.splitter.push(&tmp[..n]),
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                        | io::ErrorKind::WouldBlock
                ) => {}
            Err(e) => return Err(e),
        }
        Ok(self.splitter.next())
    }

    fn usb_serial(&self) -> Option<String> {
        self.usb_serial.clone()
    }
}

// ------------------------------------------------------------------------ simulated controller

/// How often, at most, the simulator clock is checked for whether it should emit telemetry while waiting: the telemetry
/// period (one sample every 10 ms, 100 Hz, PROTOCOL.md §5). The simulator is passive: a line arises from time passing
/// (or from someone talking to it, and those are answered at `send`), so there is nothing to wait for with a `Condvar`
/// and checking more often does not yield any sample sooner, it only wakes the thread. With 1 ms there were ~70 polls per 100 ms
/// (about 700 per second, almost all system time). A sample that arrives a little late is neither lost nor reordered:
/// it carries the simulator clock time and the next `tick` releases any that are missing. The wait always ends within the
/// timeout requested by the caller (4 ms in the session), so an unplugged controller is noticed just as fast as before.
const SIM_STEP: Duration = Duration::from_millis(10);

fn lock(sim: &Mutex<Simulator>) -> MutexGuard<'_, Simulator> {
    sim.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A [`Simulator`] seen as a serial port: whatever is `send`ed is handled by the simulator, and whatever it
/// answers (and its telemetry, with its own clock running in real time) comes out through `receive`.
///
/// It shares the simulator with whoever created it (`Arc<Mutex<_>>`) so that it can be
/// [unplugged](Simulator::unplug), have the pressure set or the flash inspected while the session
/// is open.
///
/// It behaves like a real port: creating it raises DTR and dropping it lowers it (both are a
/// `revert` on the controller), and when unplugged, `send` and `receive` give `BrokenPipe`. So they do once the
/// controller has rebooted ([`Simulator::reboots`]): its USB device enumerated again, so this port is gone even if one
/// is there again (the firmware B going into the rescue of the loader A, `reboot` from there, a crash). What it had
/// already answered is still read first. And so it does when the port that is there now has another USB identity than the
/// one this was opened on ([`Simulator::usb_pid`]: the firmware B and the rescue of the loader A), even if no reboot was
/// counted (unplugged in B and plugged back in, coming up in rescue): it is another USB device.
pub struct SimTransport {
    sim: Arc<Mutex<Simulator>>,
    /// The controller's [`Simulator::reboots`] when this port was opened.
    boot: u32,
    /// The USB identity of the port this was opened on ([`Simulator::usb_pid`]).
    pid: Option<u16>,
    start: Instant,
    /// What the simulator answered, split into lines with the same rules as a real port: a line longer than
    /// [`MAX_LINE`] is dropped, as the app would drop it from the controller (exhaustive review, LNK-10).
    lines: LineSplitter,
    /// How many times the simulator clock has been checked (only to test that the wait is not a 1 ms poll).
    #[cfg(test)]
    polls: usize,
}

impl SimTransport {
    /// "Opens the port" of the simulator: raises DTR.
    pub fn new(sim: Arc<Mutex<Simulator>>) -> Self {
        let (boot, pid) = {
            let mut s = lock(&sim);
            s.dtr(true);
            (s.reboots(), s.usb_pid())
        };
        Self {
            sim,
            boot,
            pid,
            start: Instant::now(),
            lines: LineSplitter::default(),
            #[cfg(test)]
            polls: 0,
        }
    }
}

impl SimTransport {
    /// Lines from the simulator, as they would arrive through the port. Each one is closed with `\n` if it lacks it,
    /// so that two never merge.
    fn arrives(&mut self, lines: Vec<String>) {
        for l in lines {
            self.lines.push(l.as_bytes());
            if !l.ends_with('\n') {
                self.lines.push(b"\n");
            }
        }
    }
}

impl SimTransport {
    /// The port this was opened on is gone, though the controller has power: it rebooted, or the port there now is
    /// another USB device (another identity).
    fn port_gone(&self, sim: &Simulator) -> bool {
        sim.reboots() != self.boot || (sim.plugged_in() && sim.usb_pid() != self.pid)
    }
}

impl Drop for SimTransport {
    fn drop(&mut self) {
        let mut sim = lock(&self.sim);
        // A port that is already gone does not touch the one that came after it.
        if !self.port_gone(&sim) {
            sim.dtr(false);
        }
    }
}

impl Transport for SimTransport {
    fn send(&mut self, line: &str) -> io::Result<()> {
        let mut sim = lock(&self.sim);
        if !sim.plugged_in() || self.port_gone(&sim) {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        let replies = sim.handle(line);
        drop(sim);
        self.arrives(replies);
        Ok(())
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        let limit = Instant::now() + wait;
        loop {
            #[cfg(test)]
            {
                self.polls += 1;
            }
            {
                let mut sim = lock(&self.sim);
                if !sim.plugged_in() {
                    return Err(io::ErrorKind::BrokenPipe.into());
                }
                if self.port_gone(&sim) {
                    // The controller rebooted (or came back as another USB device): what it answered before is still
                    // read, and then the port is gone.
                    drop(sim);
                    return self
                        .lines
                        .next()
                        .map(Some)
                        .ok_or_else(|| io::ErrorKind::BrokenPipe.into());
                }
                // Milliseconds since the port was opened: the simulator emits one sample for
                // every 10 ms that pass. Truncated to u32 (49 days), which is what the controller counts.
                let now =
                    u32::try_from(self.start.elapsed().as_millis() % (1 << 32)).unwrap_or_default();
                let samples = sim.tick(now);
                drop(sim);
                self.arrives(samples);
            }
            if let Some(l) = self.lines.next() {
                return Ok(Some(l));
            }
            let now = Instant::now();
            if now >= limit {
                return Ok(None);
            }
            thread::sleep(SIM_STEP.min(limit - now));
        }
    }

    fn usb_serial(&self) -> Option<String> {
        lock(&self.sim).usb_serial()
    }
}

// ------------------------------------------------------------------- controller that does not answer

/// A device that is there but never answers: it accepts what is sent to it and returns not
/// a single line. It is what the app sees if something with the controller's USB identifier is plugged in and is not
/// the controller (or is hung, or the port is half-open).
///
/// Only to test that the app does not keep waiting for such a controller: no real path creates it.
/// `receive` waits the whole timeout, like a real port with no data.
#[derive(Debug, Default, Clone, Copy)]
pub struct SilentTransport;

impl Transport for SilentTransport {
    fn send(&mut self, _line: &str) -> io::Result<()> {
        Ok(())
    }

    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        thread::sleep(wait);
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use simulator::SimConfig;

    fn lines(t: &mut LineSplitter) -> Vec<String> {
        std::iter::from_fn(|| t.next()).collect()
    }

    // ----------------------------------------------------------------------- line splitter

    #[test]
    fn splits_on_newline_and_trims_the_carriage_return() {
        let mut t = LineSplitter::default();
        t.push(b"{\"a\":1}\n{\"b\":2}\r\n");
        assert_eq!(lines(&mut t), ["{\"a\":1}", "{\"b\":2}"]);
    }

    #[test]
    fn joins_what_arrives_in_pieces() {
        let mut t = LineSplitter::default();
        t.push(b"{\"a\"");
        assert_eq!(t.next(), None);
        t.push(b":1}");
        assert_eq!(t.next(), None);
        t.push(b"\n{\"b\"");
        assert_eq!(lines(&mut t), ["{\"a\":1}"]);
        t.push(b":2}\r");
        assert_eq!(t.next(), None, "without `\\n` there is no line");
        t.push(b"\n");
        assert_eq!(lines(&mut t), ["{\"b\":2}"]);
    }

    #[test]
    fn ignores_empty_lines() {
        let mut t = LineSplitter::default();
        t.push(b"\n\r\n\n{\"a\":1}\n\n");
        assert_eq!(lines(&mut t), ["{\"a\":1}"]);
        assert_eq!(t.discarded(), 0);
    }

    #[test]
    fn accepts_a_line_of_exactly_1024_bytes_with_the_newline() {
        let mut t = LineSplitter::default();
        let mut l = vec![b'x'; MAX_LINE - 1];
        l.push(b'\n');
        t.push(&l);
        assert_eq!(lines(&mut t).first().map(String::len), Some(MAX_LINE - 1));
        assert_eq!(t.discarded(), 0);

        // Also with `\r\n`: the `\r` does not count.
        let mut l = vec![b'y'; MAX_LINE - 1];
        l.extend_from_slice(b"\r\n");
        t.push(&l);
        assert_eq!(lines(&mut t).first().map(String::len), Some(MAX_LINE - 1));
        assert_eq!(t.discarded(), 0);
    }

    #[test]
    fn discards_the_1025_byte_line_and_goes_on_with_the_next() {
        let mut t = LineSplitter::default();
        let mut l = vec![b'x'; MAX_LINE];
        l.push(b'\n');
        l.extend_from_slice(b"{\"ok\":true}\n");
        t.push(&l);
        assert_eq!(lines(&mut t), ["{\"ok\":true}"]);
        assert_eq!(t.discarded(), 1);
    }

    #[test]
    fn does_not_grow_without_limit_if_a_newline_never_arrives() {
        let mut t = LineSplitter::default();
        for _ in 0..10_000 {
            t.push(&[b'z'; 1000]);
            assert!(
                t.line.capacity() < 4 * MAX_LINE,
                "the buffer grows without limit"
            );
        }
        assert_eq!(t.next(), None);
        // The newline finally arrives: the monster line is discarded and it recovers.
        t.push(b"\n{\"a\":1}\n");
        assert_eq!(lines(&mut t), ["{\"a\":1}"]);
        assert_eq!(t.discarded(), 1);
    }

    #[test]
    fn discards_what_is_not_utf8() {
        let mut t = LineSplitter::default();
        t.push(b"\xff\xfe{\"a\":1}\n{\"b\":2}\n");
        assert_eq!(lines(&mut t), ["{\"b\":2}"]);
        assert_eq!(t.discarded(), 1);
    }

    #[test]
    fn a_long_line_cut_across_two_reads_is_discarded_all_the_same() {
        let mut t = LineSplitter::default();
        t.push(&[b'x'; 700]);
        t.push(&[b'x'; 700]);
        t.push(b"\n{\"a\":1}\n");
        assert_eq!(lines(&mut t), ["{\"a\":1}"]);
        assert_eq!(t.discarded(), 1);
    }

    // ------------------------------------------------------------------ TransporteSim

    fn sim() -> Arc<Mutex<Simulator>> {
        Arc::new(Mutex::new(Simulator::new(SimConfig::default())))
    }

    #[test]
    fn the_sim_replies_through_receive_without_a_newline() {
        let mut t = SimTransport::new(sim());
        t.send("{\"id\":1,\"cmd\":\"ls\"}\n").unwrap();
        let l = t.receive(Duration::from_millis(100)).unwrap().unwrap();
        assert_eq!(l, "{\"id\":1,\"ok\":true,\"files\":[]}");
        assert_eq!(t.receive(Duration::from_millis(5)).unwrap(), None);
    }

    /// LNK-10: a simulator line longer than `max_line` is dropped, as the real port would drop it; the next one arrives.
    #[test]
    fn the_sim_transport_drops_a_line_longer_than_max_line() {
        let mut t = SimTransport::new(sim());
        let long = format!("{{\"ev\":\"log\",\"msg\":\"{}\"}}\n", "x".repeat(MAX_LINE));
        t.arrives(vec![long, "{\"ok\":1,\"pong\":1}".to_owned()]);
        let l = t.receive(Duration::from_millis(5)).unwrap().unwrap();
        assert_eq!(l, "{\"ok\":1,\"pong\":1}");
        assert_eq!(t.lines.discarded(), 1);
    }

    #[test]
    fn the_sim_waits_the_whole_timeout_if_there_is_nothing() {
        let mut t = SimTransport::new(sim());
        let t0 = Instant::now();
        assert_eq!(t.receive(Duration::from_millis(50)).unwrap(), None);
        let dur = t0.elapsed();
        assert!(
            dur >= Duration::from_millis(45) && dur < Duration::from_millis(500),
            "{dur:?}"
        );
    }

    #[test]
    fn the_sim_waits_until_it_is_due_instead_of_polling_every_millisecond() {
        let mut t = SimTransport::new(sim());
        assert_eq!(t.receive(Duration::from_millis(100)).unwrap(), None);
        // With telemetry off there is nothing to watch, and with it on the simulator clock only has something
        // to say every 10 ms (PROTOCOL.md §5): checking every millisecond (~100 times in this timeout) only burns system
        // CPU. At most once per period, plus the first and the last.
        assert!(t.polls <= 12, "{} polls in 100 ms", t.polls);
    }

    #[test]
    fn the_sim_with_telemetry_delivers_each_sample_on_time_even_when_the_wait_is_shorter_than_the_period()
     {
        let mut t = SimTransport::new(sim());
        t.send("{\"id\":1,\"cmd\":\"stream\",\"on\":true}\n")
            .unwrap();
        let _ok = t.receive(Duration::from_millis(100)).unwrap().unwrap();
        // Like the session: calls of 4 ms (`LINE_WAIT`).
        let mut times = Vec::new();
        let end = Instant::now() + Duration::from_millis(300);
        while Instant::now() < end {
            if let Some(l) = t.receive(Duration::from_millis(4)).unwrap() {
                let (_, rest) = l.split_once("\"t\":").expect(&l);
                let n: u32 = rest
                    .split(|c: char| !c.is_ascii_digit())
                    .next()
                    .unwrap()
                    .parse()
                    .unwrap();
                times.push(n);
            }
        }
        // 100 Hz for 0.3 s: ~30, not one fewer for waiting longer nor one extra; and each 10 ms after the previous one.
        assert!((24..=31).contains(&times.len()), "{} samples", times.len());
        assert!(
            times.windows(2).all(|w| w[1] - w[0] == 10),
            "the samples are not 10 ms apart: {times:?}"
        );
    }

    #[test]
    fn the_sim_unplugged_during_a_wait_gives_broken_pipe_at_once() {
        let sim = sim();
        let mut t = SimTransport::new(sim.clone());
        let other = thread::spawn({
            let sim = sim.clone();
            move || {
                thread::sleep(Duration::from_millis(30));
                lock(&sim).unplug();
            }
        });
        let t0 = Instant::now();
        let e = t.receive(Duration::from_secs(5)).unwrap_err();
        let dur = t0.elapsed();
        other.join().unwrap();
        assert_eq!(e.kind(), io::ErrorKind::BrokenPipe);
        assert!(dur < Duration::from_millis(500), "{dur:?}");
    }

    #[test]
    fn the_sim_emits_telemetry_on_its_own_clock() {
        let sim = sim();
        let mut t = SimTransport::new(sim.clone());
        t.send("{\"id\":1,\"cmd\":\"stream\",\"on\":true}\n")
            .unwrap();
        let _ok = t.receive(Duration::from_millis(100)).unwrap().unwrap();
        let mut samples = 0;
        let end = Instant::now() + Duration::from_millis(300);
        while Instant::now() < end {
            if let Some(l) = t.receive(Duration::from_millis(20)).unwrap() {
                assert!(l.starts_with("{\"ev\":\"t\""), "{l}");
                samples += 1;
            }
        }
        // 100 Hz for ~0.3 s: ~30 (with margin for a loaded machine).
        assert!((10..=45).contains(&samples), "{samples} samples");
    }

    #[test]
    fn a_dtr_failure_with_the_port_open_does_not_look_like_a_busy_port() {
        // `serialport` gives `NoDevice` (→ `NotFound`) also when DTR fails; with the port already open
        // it cannot be another program.
        let e = error_after_open(serialport::Error::new(
            serialport::ErrorKind::NoDevice,
            "Access is denied.",
        ));
        assert_ne!(e.kind(), io::ErrorKind::NotFound);
        assert!(e.to_string().contains("Access is denied."), "{e}");
    }

    #[test]
    fn the_unplugged_sim_gives_broken_pipe_in_both_directions() {
        let sim = sim();
        let mut t = SimTransport::new(sim.clone());
        lock(&sim).unplug();
        let e = t.send("{\"id\":1,\"cmd\":\"ls\"}\n").unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::BrokenPipe);
        let e = t.receive(Duration::from_millis(5)).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::BrokenPipe);
        // And it serves again once plugged in.
        lock(&sim).plug_in();
        t.send("{\"id\":2,\"cmd\":\"ls\"}\n").unwrap();
        assert!(t.receive(Duration::from_millis(100)).unwrap().is_some());
    }

    /// Unplugged in the firmware B and plugged back in, the controller comes up in the rescue mode of the loader A (its B
    /// no longer checks): no reboot is counted, but its port is another USB device, so the old one does not serve it.
    #[test]
    fn a_sim_that_comes_back_with_another_usb_identity_is_another_port() {
        let sim = Arc::new(Mutex::new(Simulator::new(SimConfig {
            fw: "0.3.0".into(),
            loader: Some("0.1.0".into()),
            ..SimConfig::default()
        })));
        let mut t = SimTransport::new(sim.clone());
        {
            let mut s = lock(&sim);
            s.corrupt_b();
            s.unplug();
            s.plug_in();
            assert!(s.in_rescue());
        }
        let e = t.send("{\"id\":1,\"cmd\":\"hello\"}\n").unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::BrokenPipe);
        let e = t.receive(Duration::from_millis(5)).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::BrokenPipe);
        drop(t);
        // A new port opened now is the rescue's, and serves.
        let mut t = SimTransport::new(sim.clone());
        t.send("{\"id\":2,\"cmd\":\"hello\"}\n").unwrap();
        let l = t.receive(Duration::from_millis(100)).unwrap().unwrap();
        assert!(l.contains("\"rescue\""), "{l}");
    }

    #[test]
    fn the_unplugged_sim_does_not_deliver_even_what_was_pending() {
        let sim = sim();
        let mut t = SimTransport::new(sim.clone());
        t.send("{\"id\":1,\"cmd\":\"ls\"}\n").unwrap();
        lock(&sim).unplug();
        assert!(t.receive(Duration::from_millis(5)).is_err());
    }

    #[test]
    fn opening_and_dropping_the_sim_are_dtr_edges() {
        let sim = sim();
        // Something staged from before the port was opened.
        {
            let mut s = lock(&sim);
            let _ = s.handle("{\"id\":1,\"cmd\":\"stage_begin\",\"name\":\"a.csv\",\"size\":0,\"crc\":\"00000000\"}\n");
            let _ = s.handle("{\"id\":2,\"cmd\":\"stage_end\",\"name\":\"a.csv\"}\n");
            assert_eq!(s.staged().written, ["a.csv"]);
        }
        let t = SimTransport::new(sim.clone());
        assert!(
            lock(&sim).staged().written.is_empty(),
            "opening the port is a revert"
        );

        {
            let mut s = lock(&sim);
            let _ = s.handle("{\"id\":3,\"cmd\":\"stage_begin\",\"name\":\"b.csv\",\"size\":0,\"crc\":\"00000000\"}\n");
            let _ = s.handle("{\"id\":4,\"cmd\":\"stage_end\",\"name\":\"b.csv\"}\n");
            assert_eq!(s.staged().written, ["b.csv"]);
        }
        drop(t);
        assert!(lock(&sim).staged().written.is_empty(), "so is closing it");
    }
}
