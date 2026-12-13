//! The session with the controller: a thread that owns the transport, requests matched by `id`,
//! files split into chunks, and events (telemetry, log, disconnection).
//!
//! # How it works
//!
//! The **link thread** is the only one that touches the [`Transport`]. On each turn it sends what the
//! session has left in its outgoing queue and waits a few milliseconds for a line. Each line
//! that arrives is decoded with `protocol::decode`:
//!
//! - a **response** goes to whoever is waiting for that request (by `id`). A response without `id` (those
//!   of the bench firmware, or a `line` from §4) is attributed to the oldest request that is
//!   waiting: the controller serves them one at a time and answers each one, in order (§1). After a request times
//!   out, replies without `id` are dropped until one with an `id` arrives: the late answer to the expired request
//!   must not be taken as the answer to the next one;
//! - a `t` or `log` event goes to the [`LinkEvent`] channel. If nobody reads it and the channel fills up, the **new**
//!   telemetry and log entries **are dropped** (telemetry is expendable: the app uses 30 Hz of
//!   the 100 available);
//! - whatever is not understood is ignored, never fatal (§1: unknown fields and events do not
//!   break anything).
//!
//! If the transport fails, the thread sends [`LinkEvent::Disconnected`] **once**, fails the
//! pending requests with [`LinkError::Disconnected`] and ends.
//!
//! The operations of [`Session`] **take turns** (one at a time): `stage` is several requests
//! in a row and the controller has only one file in progress (§2).

use std::fmt;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{
    self, Receiver, RecvTimeoutError, Sender, SyncSender, TryRecvError, TrySendError,
};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use protocol::{
    ControllerFile, ControllerHello, FrameError, FrameShape, Hello, Incoming, LogPage, LogRecord,
    MAX_CHUNK, PROTO_VERSION, ProtoError, ReadChunk, Request, StagedStatus, Telemetry, crc32,
    decode, encode,
};
use serde_json::{Map, Value};

use crate::transport::Transport;

/// How long to wait for the response to a request (PROTOCOL.md §1 recommends 1 s; here 2). It can be changed with
/// [`Session::open_with_timeout`] (tests shorten it).
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(2);
/// `commit` waits up to 5 s of idle time and then writes the whole store (§3). PROTOCOL.md §1 suggests 10 s, but the
/// firmware's idle wait plus the flash erase/program can come close to that: 20 s leaves margin so a save that is still
/// in progress is not reported as failed (exhaustive review, LNK-04).
const COMMIT_TIMEOUT: Duration = Duration::from_secs(20);
/// How long the link thread waits for a line before checking whether there is something to send. It is also
/// the longest a request can take to go out.
const LINE_WAIT: Duration = Duration::from_millis(4);
/// Events that fit in the channel unread (about 20 s of telemetry at 100 Hz).
const MAX_EVENTS: usize = 2048;
/// The most that fits in the controller (§6: 64 KiB across all files). A `read` that exceeds this
/// is a controller that does not respect the contract.
const MAX_FILE: usize = 65_536;

// ------------------------------------------------------------------------------ errors

/// Why a session operation failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkError {
    /// The controller speaks the protocol of the old bench firmware (§8): it must be updated, and
    /// the app writes nothing.
    BenchFirmware,
    /// The controller does not speak version 1 of the protocol. Carries the `proto` it reported, or 0 if it
    /// does not speak the protocol at all.
    IncompatibleProtocol(u32),
    /// The controller did not answer in time.
    Timeout,
    /// The link dropped (the controller was unplugged or the port was lost).
    Disconnected,
    /// The controller rejected the command (`ok:false`, §4).
    Controller(ProtoError),
    /// Something arrived that cannot be read as the expected response, or the command could not be written.
    Frame(FrameError),
}

impl fmt::Display for LinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BenchFirmware => write!(
                f,
                "the controller has the old bench firmware: update it before configuring it"
            ),
            Self::IncompatibleProtocol(0) => {
                write!(f, "the device does not speak the controller protocol")
            }
            Self::IncompatibleProtocol(v) => write!(
                f,
                "the controller speaks protocol version {v} and this app only knows version {PROTO_VERSION}"
            ),
            Self::Timeout => write!(f, "the controller did not reply in time"),
            Self::Disconnected => write!(f, "the controller has disconnected"),
            // `space` has two causes (PROTOCOL.md §6, «Capacidad»): the profile and the preferences together do not fit in
            // 64 KiB, or all the profiles the controller admits are already there (5 with slots; 1 with the previous firmware).
            // The text covers both, says what to do and keeps the exact reason the controller gives.
            Self::Controller(e) if e.code == "space" => {
                write!(
                    f,
                    "the controller has no room for this or already stores another profile (or all it admits): the profile and the preferences together must fit in the 64 KiB it stores, and at most 5 profiles fit (just one with the firmware older than slots). Remove assignments or advanced settings from the profile, or use a smaller profile, and try again"
                )?;
                if e.msg.trim().is_empty() {
                    Ok(())
                } else {
                    write!(f, " (the controller says: {})", e.msg.trim())
                }
            }
            Self::Controller(e) => write!(f, "the controller rejected the command: {e}"),
            Self::Frame(e) => write!(f, "unreadable reply from the controller: {e}"),
        }
    }
}

impl std::error::Error for LinkError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Controller(e) => Some(e),
            Self::Frame(e) => Some(e),
            _ => None,
        }
    }
}

/// What arrives from the controller without the app having asked for it.
#[derive(Debug, Clone, PartialEq)]
pub enum LinkEvent {
    /// A telemetry sample (`stream` on).
    Telemetry(Telemetry),
    /// A line of the controller log.
    Log(LogRecord),
    /// The active slot became this one (1 to 5; 0 = none), via the side tube gesture or a `slot` command
    /// (`slot` event, PROTOCOL.md §5). Only sent by a firmware with slots.
    Slot(u8),
    /// The link dropped. Emitted only once, and there are no more events afterwards.
    Disconnected,
}

// ------------------------------------------------------------- link thread state

/// What the one waiting for a request receives.
struct Reply {
    /// The response carried an `id`. Those of the bench firmware do not.
    has_id: bool,
    result: Result<Map<String, Value>, ProtoError>,
}

struct Waiters {
    /// The link thread is still alive. It shuts down once, and requests are no longer accepted.
    alive: bool,
    /// Requests waiting for a response, in order of departure.
    pending: Vec<(u32, Sender<Reply>)>,
    /// A request timed out and no reply with an `id` has arrived since. While set, a reply without `id` may be the
    /// late answer to the request that timed out, so it is dropped instead of being pinned on the oldest pending one.
    /// Cleared by any reply that carries an `id`.
    timed_out: bool,
}

struct Shared {
    waiters: Mutex<Waiters>,
    /// The session was dropped: the link thread ends (without announcing a disconnection).
    close: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    // A thread that panicked while holding the lock does not leave the data half-done (only
    // additions and removals on a list are made): carry on with whatever is there.
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Shared {
    /// Gives the response to whoever is waiting for it. Without `id` it is attributed to the oldest request, unless a
    /// request timed out since the last reply with an `id` (see [`Waiters::timed_out`]): then it is dropped.
    fn deliver(&self, id: Option<u32>, result: Result<Map<String, Value>, ProtoError>) {
        let mut e = lock(&self.waiters);
        if id.is_some() {
            e.timed_out = false;
        } else if e.timed_out {
            log::debug!(
                "reply without id after a timeout: dropped, it may belong to the expired request"
            );
            return;
        }
        let pos = match id {
            Some(i) => e.pending.iter().position(|(x, _)| *x == i),
            None => (!e.pending.is_empty()).then_some(0),
        };
        match pos {
            Some(p) => {
                let (_, tx) = e.pending.remove(p);
                // It is sent with the lock held: if the waiter times out right now and does not find
                // its entry, the response is already in its channel (see `Link::wait`).
                let _ = tx.send(Reply {
                    has_id: id.is_some(),
                    result,
                });
            }
            None => log::debug!("reply with nobody waiting for it (id {id:?}): ignored"),
        }
    }

    /// The link ended: nobody is waiting for anything anymore and requests are not accepted.
    fn die(&self) {
        let mut e = lock(&self.waiters);
        e.alive = false;
        // Dropping the senders wakes whoever is waiting with «disconnected».
        e.pending.clear();
    }
}

/// Why the link loop ended.
enum LoopEnd {
    /// The session was dropped.
    Closed,
    /// The transport failed.
    Dropped,
}

fn emit(events: &SyncSender<LinkEvent>, ev: LinkEvent) {
    match events.try_send(ev) {
        Ok(()) => {}
        Err(TrySendError::Full(_)) => log::debug!("event channel full: event dropped"),
        Err(TrySendError::Disconnected(_)) => {}
    }
}

/// Announces the drop with somewhat more determination than an ordinary event: it is not discarded if the channel is
/// full of telemetry nobody has read (it retries for a moment).
fn warn_dropped(events: &SyncSender<LinkEvent>, shared: &Shared) {
    for _ in 0..50 {
        match events.try_send(LinkEvent::Disconnected) {
            Ok(()) | Err(TrySendError::Disconnected(_)) => return,
            Err(TrySendError::Full(_)) => {
                if shared.close.load(Ordering::Acquire) {
                    return;
                }
                thread::sleep(Duration::from_millis(2));
            }
        }
    }
    log::warn!("event channel full: could not report the disconnection");
}

fn handle_line(shared: &Shared, events: &SyncSender<LinkEvent>, line: &str) {
    match decode(line) {
        Ok(Incoming::Reply { id, result }) => shared.deliver(id, result),
        Ok(Incoming::Telemetry(t)) => emit(events, LinkEvent::Telemetry(t)),
        Ok(Incoming::Log(r)) => emit(events, LinkEvent::Log(r)),
        Ok(Incoming::Slot { n }) => emit(events, LinkEvent::Slot(n)),
        // Events we do not know and empty lines: simply ignored (§1).
        Err(FrameError::UnknownEvent(_) | FrameError::EmptyLine) => {}
        Err(e) => log::debug!("controller line ignored: {e}"),
    }
}

/// The body of the link thread. It owns the transport: when it ends it drops it (and with it closes
/// the port).
fn run_loop(
    mut t: Box<dyn Transport>,
    outgoing: &Receiver<String>,
    shared: &Shared,
    events: &SyncSender<LinkEvent>,
) {
    let end = 'principal: loop {
        if shared.close.load(Ordering::Acquire) {
            break LoopEnd::Closed;
        }
        loop {
            match outgoing.try_recv() {
                Ok(line) => {
                    if let Err(e) = t.send(&line) {
                        log::debug!("could not send: {e}");
                        break 'principal LoopEnd::Dropped;
                    }
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => break 'principal LoopEnd::Closed,
            }
        }
        match t.receive(LINE_WAIT) {
            Ok(Some(line)) => handle_line(shared, events, &line),
            Ok(None) => {}
            Err(e) => {
                log::debug!("transport failed: {e}");
                break LoopEnd::Dropped;
            }
        }
    };
    shared.die();
    if matches!(end, LoopEnd::Dropped) {
        warn_dropped(events, shared);
    }
    // `t` is dropped here, before the thread ends.
}

// ------------------------------------------------------------------------------ the link

/// The link thread and what is needed to talk to it: requests with a wait, knowing nothing about commands.
struct Link {
    shared: Arc<Shared>,
    outgoing: Sender<String>,
    next_id: AtomicU32,
    thread: Option<JoinHandle<()>>,
    /// How long to wait for the response to an ordinary request (not `commit`).
    timeout: Duration,
    /// Requests that timed out one after another, with no response in between.
    timed_out: AtomicU32,
}

impl Link {
    fn new_value(t: Box<dyn Transport>, timeout: Duration) -> (Self, Receiver<LinkEvent>) {
        let shared = Arc::new(Shared {
            waiters: Mutex::new(Waiters {
                alive: true,
                pending: Vec::new(),
                timed_out: false,
            }),
            close: AtomicBool::new(false),
        });
        let (outgoing_tx, outgoing_rx) = mpsc::channel();
        let (events_tx, events_rx) = mpsc::sync_channel(MAX_EVENTS);
        let comp_thread = shared.clone();
        let thread = thread::Builder::new()
            .name("link-controller".into())
            .spawn(move || run_loop(t, &outgoing_rx, &comp_thread, &events_tx))
            .expect("could not create the link thread");
        let link = Self {
            shared,
            outgoing: outgoing_tx,
            next_id: AtomicU32::new(1),
            thread: Some(thread),
            timeout,
            timed_out: AtomicU32::new(0),
        };
        (link, events_rx)
    }

    fn new_id(&self) -> u32 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    /// Removes the wait for `id`. `true` if it was still there (nobody had answered it). With `expired`, a request that
    /// was still waiting also marks the link as having a timed-out request, under the same lock, so that no id-less
    /// reply can slip in between.
    fn forget(&self, id: u32, expired: bool) -> bool {
        let mut e = lock(&self.shared.waiters);
        let before = e.pending.len();
        e.pending.retain(|(x, _)| *x != id);
        let removed = e.pending.len() != before;
        if removed && expired {
            e.timed_out = true;
        }
        removed
    }

    /// Registers the wait for `id`, sends `line` and waits for the response until `timeout`.
    fn wait(&self, id: u32, line: String, timeout: Duration) -> Result<Reply, LinkError> {
        let (tx, rx) = mpsc::channel();
        {
            let mut e = lock(&self.shared.waiters);
            if !e.alive {
                return Err(LinkError::Disconnected);
            }
            e.pending.push((id, tx));
        }
        if self.outgoing.send(line).is_err() {
            self.forget(id, false);
            return Err(LinkError::Disconnected);
        }
        let r = match rx.recv_timeout(timeout) {
            Ok(r) => Ok(r),
            Err(RecvTimeoutError::Disconnected) => Err(LinkError::Disconnected),
            Err(RecvTimeoutError::Timeout) => {
                if self.forget(id, true) {
                    Err(LinkError::Timeout)
                } else {
                    // They answered right as it timed out: the response is already in the channel.
                    rx.try_recv().map_err(|_| LinkError::Timeout)
                }
            }
        };
        match r {
            Ok(_) => self.timed_out.store(0, Ordering::Relaxed),
            Err(LinkError::Timeout) => {
                self.timed_out.fetch_add(1, Ordering::Relaxed);
            }
            Err(_) => {}
        }
        r
    }

    /// A protocol request: returns the fields of the correct response.
    fn request(&self, p: &Request, timeout: Duration) -> Result<Map<String, Value>, LinkError> {
        let id = self.new_id();
        let line = encode(id, p).map_err(LinkError::Frame)?;
        self.wait(id, line, timeout)?
            .result
            .map_err(LinkError::Controller)
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        self.shared.close.store(true, Ordering::Release);
        if let Some(h) = self.thread.take() {
            // Ends as soon as the line wait in progress finishes. By the time it returns, the transport has
            // already been dropped (port closed, DTR low).
            let _ = h.join();
        }
    }
}

// ------------------------------------------------------------------------------ the greeting

/// `hello`, the first command of every session (§3), with detection of the bench firmware (§8). Whoever answers it:
/// the firmware ([`ControllerHello::Normal`]) or the rescue mode of the loader A ([`ControllerHello::Rescue`]).
fn greet(e: &Link) -> Result<ControllerHello, LinkError> {
    let id = e.new_id();
    let line = encode(id, &Request::Hello).map_err(LinkError::Frame)?;
    let r = e.wait(id, line, e.timeout)?;
    match r.result {
        Ok(map) => {
            // The version is read from the raw map BEFORE shaping `Hello`: a controller of another
            // version may carry a shape we do not know, and the answer is «incompatible».
            if let Some(proto) = map.get("proto").and_then(Value::as_u64)
                && proto != u64::from(PROTO_VERSION)
            {
                return Err(LinkError::IncompatibleProtocol(
                    u32::try_from(proto).unwrap_or(u32::MAX),
                ));
            }
            ControllerHello::from(&map).map_err(LinkError::Frame)
        }
        // The bench firmware does not understand `hello` and answers without `id` (§8).
        Err(ref err) if !r.has_id && err.code == "cmd" => Err(if replies_pong(e)? {
            LinkError::BenchFirmware
        } else {
            LinkError::IncompatibleProtocol(0)
        }),
        Err(err) => Err(LinkError::Controller(err)),
    }
}

/// Confirms the bench firmware with its `ping` (§8). The only thing that is not a «no» is the link
/// dropping.
fn replies_pong(e: &Link) -> Result<bool, LinkError> {
    // `ping` is not part of protocol v1 and carries no `id`; the wait is registered with its own, and the
    // response (without `id`) is attributed to it as the oldest.
    let id = e.new_id();
    match e.wait(id, "{\"cmd\":\"ping\"}\n".to_owned(), e.timeout) {
        Ok(Reply { result: Ok(m), .. }) => Ok(match m.get("pong") {
            Some(Value::Bool(b)) => *b,
            Some(Value::Number(n)) => n.as_i64().is_some_and(|n| n != 0),
            _ => false,
        }),
        Err(LinkError::Disconnected) => Err(LinkError::Disconnected),
        Ok(_) | Err(_) => Ok(false),
    }
}

// ------------------------------------------------------------------------------ the session

/// A session open with a controller that speaks protocol v1: its firmware, or the rescue mode of the loader A
/// ([`Session::hello`]). In rescue only [`log`](Self::log), [`bootsel`](Self::bootsel) and [`reboot`](Self::reboot)
/// do anything; the rest is answered `cmd` (PROTOCOL.md, «Modo rescate»).
///
/// It can be shared between threads (`&Session` or `Arc<Session>`): operations take turns.
/// Dropping it closes the transport; with a serial port, that lowers DTR and the controller discards
/// whatever is staged (§1).
pub struct Session {
    link: Link,
    hello: ControllerHello,
    /// One operation at a time: `stage` is several requests and they must not be mixed with those of
    /// another thread.
    turn: Mutex<()>,
}

impl fmt::Debug for Session {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Session")
            .field("hello", &self.hello)
            .finish_non_exhaustive()
    }
}

impl Session {
    /// Opens the session: starts the link thread and performs `hello`, which the firmware or the rescue mode of the
    /// loader A may answer ([`Session::hello`]).
    ///
    /// Fails with [`LinkError::BenchFirmware`] if the controller is the old bench one,
    /// [`LinkError::IncompatibleProtocol`] if it speaks another version (and nothing is written), and
    /// [`LinkError::Timeout`] if it does not answer. The receiver delivers telemetry, the log and
    /// the disconnection.
    pub fn open(t: Box<dyn Transport>) -> Result<(Self, Receiver<LinkEvent>), LinkError> {
        Self::open_with_timeout(t, REQUEST_TIMEOUT)
    }

    /// Like [`Session::open`], but waiting `timeout` (and not [`REQUEST_TIMEOUT`]) for the response to each
    /// ordinary request, `hello` included. `commit` still waits its 20 s. For
    /// tests, which do not want to wait two seconds for a controller that does not answer.
    pub fn open_with_timeout(
        t: Box<dyn Transport>,
        timeout: Duration,
    ) -> Result<(Self, Receiver<LinkEvent>), LinkError> {
        let (link, events) = Link::new_value(t, timeout);
        let hello = greet(&link)?;
        Ok((
            Self {
                link,
                hello,
                turn: Mutex::new(()),
            },
            events,
        ))
    }

    /// What the controller said in `hello`: the firmware's (board, mounted parts, full scales...) or that of the rescue
    /// mode of the loader A (its version, the firmware B it found and why it stays in rescue).
    pub fn hello(&self) -> &ControllerHello {
        &self.hello
    }

    /// The `hello` of the controller's firmware: board, mounted parts and full scales. `None` when the rescue mode of
    /// the loader A answered (see [`hello`](Self::hello)).
    pub fn info(&self) -> Option<&Hello> {
        match &self.hello {
            ControllerHello::Normal(h) => Some(h),
            ControllerHello::Rescue(_) => None,
        }
    }

    /// How many requests have timed out **in a row** ([`LinkError::Timeout`]), with no response in
    /// between. Any response, even a «no» from the controller, resets it to 0: the link answers. With
    /// several in a row, the controller has stopped answering even though the port is still open (exhaustive
    /// review).
    pub fn consecutive_timeouts(&self) -> u32 {
        self.link.timed_out.load(Ordering::Relaxed)
    }

    fn turn(&self) -> MutexGuard<'_, ()> {
        lock(&self.turn)
    }

    fn request(&self, p: &Request) -> Result<Map<String, Value>, LinkError> {
        self.link.request(p, self.link.timeout)
    }

    /// `ls`: the files saved in flash (never the staged ones).
    pub fn list(&self) -> Result<Vec<ControllerFile>, LinkError> {
        let _t = self.turn();
        let m = self.request(&Request::Ls)?;
        ControllerFile::list_from(&m).map_err(LinkError::Frame)
    }

    /// Reads a whole file **from flash**, in chunks of [`MAX_CHUNK`] bytes, when its size is not known. The read is
    /// bounded only by the 64 KiB of the controller; prefer [`read_with_size`](Self::read_with_size) with the size
    /// `ls` gave.
    pub fn read(&self, name: &str) -> Result<Vec<u8>, LinkError> {
        self.read_until(name, None)
    }

    /// Reads a whole file **from flash** whose size `ls` declared ([`ControllerFile::size`]). Fails with a bad frame as
    /// soon as the bytes received exceed `size`, and never asks for anything past it. It does **not** compare the
    /// result with `size` or the CRC: a short read (`eof` before `size`) comes back as is, and it is up to the caller,
    /// which has both from `ls`, to check `len() == size` and `crc32(..) == crc`.
    pub fn read_with_size(&self, name: &str, size: u32) -> Result<Vec<u8>, LinkError> {
        self.read_until(name, Some(size))
    }

    fn read_until(&self, name: &str, size: Option<u32>) -> Result<Vec<u8>, LinkError> {
        let _t = self.turn();
        let limit = size.map_or(MAX_FILE, |s| (s as usize).min(MAX_FILE));
        let mut data: Vec<u8> = Vec::new();
        loop {
            let m = self.request(&Request::Read {
                name: name.to_owned(),
                off: u32::try_from(data.len()).unwrap_or(u32::MAX),
                len: MAX_CHUNK as u32,
            })?;
            let chunk = ReadChunk::from(&m).map_err(LinkError::Frame)?;
            if chunk.data.len() > MAX_CHUNK {
                return Err(shape(FrameShape::ChunkTooBig));
            }
            data.extend_from_slice(&chunk.data);
            if data.len() > limit {
                return Err(match size {
                    Some(s) if data.len() <= MAX_FILE => shape(FrameShape::Malformed(format!(
                        "read of {name:?} returned {} bytes or more and `ls` declared {s}",
                        data.len()
                    ))),
                    _ => shape(FrameShape::FileTooBigDevice),
                });
            }
            if chunk.eof {
                return Ok(data);
            }
            if chunk.data.is_empty() {
                return Err(shape(FrameShape::EmptyChunk));
            }
        }
    }

    /// Writes a file **provisionally** (§2): `stage_begin` with the size and CRC,
    /// the `stage_data` chunks of [`MAX_CHUNK`] bytes at most, and `stage_end`. When finished it is
    /// active on the controller, but not saved: [`commit`](Self::commit) is needed.
    ///
    /// An empty file carries no `stage_data` (§3).
    pub fn stage(&self, name: &str, data: &[u8]) -> Result<(), LinkError> {
        let _t = self.turn();
        let size = u32::try_from(data.len()).map_err(|_| shape(FrameShape::FileTooBigLocal))?;
        self.request(&Request::StageBegin {
            name: name.to_owned(),
            size,
            crc: crc32(data),
        })?;
        for (i, chunk) in data.chunks(MAX_CHUNK).enumerate() {
            self.request(&Request::StageData {
                name: name.to_owned(),
                off: (i * MAX_CHUNK) as u32,
                data: chunk.to_vec(),
            })?;
        }
        self.request(&Request::StageEnd {
            name: name.to_owned(),
        })?;
        Ok(())
    }

    /// `stage_rm`: removes a file provisionally.
    pub fn stage_remove(&self, name: &str) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::StageRm {
            name: name.to_owned(),
        })
        .map(drop)
    }

    /// `status`: what is staged (`staged`, `removed`) and which profile is running.
    pub fn status(&self) -> Result<StagedStatus, LinkError> {
        let _t = self.turn();
        let m = self.request(&Request::Status)?;
        StagedStatus::from(&m).map_err(LinkError::Frame)
    }

    /// `commit`: saves everything staged to flash, or nothing. Waits up to 20 s. Returns the
    /// resulting flash.
    pub fn commit(&self) -> Result<Vec<ControllerFile>, LinkError> {
        let _t = self.turn();
        let m = self.link.request(&Request::Commit, COMMIT_TIMEOUT)?;
        ControllerFile::list_from(&m).map_err(LinkError::Frame)
    }

    /// `revert`: discards what is staged and goes back to what was saved.
    pub fn revert(&self) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Revert).map(drop)
    }

    /// `slot`: makes slot `n` (1 to 5) the active one, provisionally (a `revert` or a DTR edge
    /// go back to the saved one). The controller gives `args` if the slot is empty. Only on a firmware with slots
    /// (`hello.slots`).
    pub fn activate_slot(&self, n: u8) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Slot { n }).map(drop)
    }

    /// `stream`: turns telemetry on or off.
    pub fn set_stream(&self, on: bool) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Stream { on }).map(drop)
    }

    /// `zero`: asks to recalculate the zero of the pressure sensors.
    pub fn zero(&self) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Zero).map(drop)
    }

    /// `joycal`: asks to calibrate the joystick centre.
    pub fn calibrate_joystick(&self) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Joycal).map(drop)
    }

    /// `bootsel`: the controller answers and reboots into the bootrom's USB boot (BOOTSEL): its port goes and a drive
    /// appears ([`crate::find_bootsel_drives`]). Whatever is staged is lost. Only on a firmware with `hello.bootsel`;
    /// another one answers `cmd`. The reply may also be lost with the port ([`LinkError::Disconnected`]): whether the
    /// controller went is seen in the drive.
    pub fn bootsel(&self) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Bootsel).map(drop)
    }

    /// `log`: a page of the controller's event log, up to `n` entries (1 to 10) with `seq` from `from` on (0 = from the
    /// oldest). To read it whole, start at 0 and follow [`LogPage::next`] until it is `None`. The firmware B from 0.3.0
    /// knows it, and so does the rescue mode of the loader A; an earlier firmware answers `cmd`, and one that could not
    /// read its log, `busy` (both [`LinkError::Controller`]).
    pub fn log(&self, from: u32, n: u8) -> Result<LogPage, LinkError> {
        let _t = self.turn();
        let m = self.request(&Request::Log { from, n })?;
        LogPage::from(&m).map_err(LinkError::Frame)
    }

    /// `clock`: gives the controller the time of the PC (unix seconds) so that its firmware B dates the entries of this
    /// boot in its log. `Ok(true)` if it took it; `Ok(false)` if it answered `cmd`, which is not an error: a firmware B
    /// that could not open its log, one older than 0.3.0 and the rescue mode cannot date the log (PROTOCOL.md §3,
    /// `clock`). Any other failure is an error.
    pub fn clock(&self, unix_s: u32) -> Result<bool, LinkError> {
        let _t = self.turn();
        match self.request(&Request::Clock { time: unix_s }) {
            Ok(_) => Ok(true),
            Err(LinkError::Controller(e)) if e.code == "cmd" => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// `rescue`: the firmware B answers and reboots into the rescue mode of the loader A (reason `requested`): its port
    /// goes, and the rescue's comes up with another USB identity ([`crate::Identity::Rescue`]). Whatever is staged is
    /// lost. Only a B that A launched knows it (`hello.loader`); another answers `cmd`. As with
    /// [`bootsel`](Self::bootsel), the reply may be lost with the port ([`LinkError::Disconnected`]).
    pub fn rescue(&self) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Rescue).map(drop)
    }

    /// `reboot`, only in the rescue mode of the loader A: it answers, and A boots again and tries the firmware B, which
    /// gets three new tries. Its port goes. The firmware B answers `cmd`. The reply may be lost with the port.
    pub fn reboot(&self) -> Result<(), LinkError> {
        let _t = self.turn();
        self.request(&Request::Reboot).map(drop)
    }
}

fn shape(f: FrameShape) -> LinkError {
    LinkError::Frame(FrameError::Shape(f))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_errors_read_as_sentences_and_are_not_empty() {
        let cases = [
            LinkError::BenchFirmware,
            LinkError::IncompatibleProtocol(0),
            LinkError::IncompatibleProtocol(2),
            LinkError::Timeout,
            LinkError::Disconnected,
            LinkError::Controller(ProtoError {
                code: "crc".into(),
                msg: "does not match".into(),
            }),
            LinkError::Frame(FrameError::LineTooLong),
        ];
        for e in &cases {
            assert!(!e.to_string().is_empty(), "{e:?}");
        }
        assert!(LinkError::IncompatibleProtocol(2).to_string().contains('2'));
        assert!(
            LinkError::Controller(ProtoError {
                code: "crc".into(),
                msg: "does not match".into()
            })
            .to_string()
            .contains("crc")
        );
    }

    #[test]
    fn it_is_a_real_error_with_its_source() {
        use std::error::Error as _;
        fn is_error<E: std::error::Error + Send + Sync + 'static>() {}
        is_error::<LinkError>();
        let e = LinkError::Controller(ProtoError {
            code: "nofile".into(),
            msg: String::new(),
        });
        assert!(e.source().is_some());
        assert!(LinkError::Timeout.source().is_none());
    }
}
