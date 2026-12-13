//! The `link` session against the simulated controller (and against fake transports for what the
//! simulator does not do: stay silent, cut off, corrupt or delay).
//!
//! Contract: `app/PROTOCOL.md`. The timeouts are the real ones (2 s per request, 20 s for
//! `commit`), so the timeout tests last as long as the timeout does.

use std::collections::VecDeque;
use std::io;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use link::{
    LinkError, LinkEvent, SerialTransport, Session, SimTransport, Transport, find_controllers,
};
use protocol::{
    ControllerFile, ControllerHello, MAX_CHUNK, MAX_LINE, ProtoError, crc_to_hex, crc32,
};
use serde_json::{Value, json};
use simulator::{SimConfig, Simulator};

// ---------------------------------------------------------------------------- helpers

type SharedSim = Arc<Mutex<Simulator>>;
type Recording = Arc<Mutex<Vec<String>>>;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn controller(cfg: SimConfig) -> SharedSim {
    Arc::new(Mutex::new(Simulator::new(cfg)))
}

/// A session over a simulated rev04b controller.
fn open_sim() -> (Session, Receiver<LinkEvent>, SharedSim) {
    open_sim_with(SimConfig::default())
}

/// A session over a simulated controller with this configuration.
fn open_sim_with(cfg: SimConfig) -> (Session, Receiver<LinkEvent>, SharedSim) {
    let sim = controller(cfg);
    let (s, ev) = Session::open(Box::new(SimTransport::new(sim.clone()))).expect("open");
    (s, ev, sim)
}

/// A controller with the firmware prior to slots: a single profile.
fn no_slots() -> SimConfig {
    SimConfig {
        slots: false,
        ..SimConfig::default()
    }
}

/// What the app has sent, line by line, and how many times each command.
fn recorded() -> Recording {
    Arc::new(Mutex::new(Vec::new()))
}

fn count(r: &Recording, cmd: &str) -> usize {
    lock(r)
        .iter()
        .filter(|l| l.contains(&format!("\"cmd\":\"{cmd}\"")))
        .count()
}

fn error_of<T>(r: Result<T, LinkError>) -> LinkError {
    match r {
        Ok(_) => panic!("an error was expected"),
        Err(e) => e,
    }
}

fn controller_code(e: LinkError) -> String {
    match e {
        LinkError::Controller(ProtoError { code, .. }) => code,
        other => panic!("a controller error was expected and {other:?} arrived"),
    }
}

/// The `msg` of the controller's rejection: free text for people, the error's untranslated detail.
fn controller_msg(e: LinkError) -> String {
    match e {
        LinkError::Controller(ProtoError { msg, .. }) => msg,
        other => panic!("a controller error was expected and {other:?} arrived"),
    }
}

fn data_of(n: usize) -> Vec<u8> {
    // Bytes of all the values, not text: the protocol does not interpret the files.
    (0..n).map(|i| (i % 251) as u8).collect()
}

// -------------------------------------------------------------------- test transports

/// Sits in front of another transport and records what goes out.
struct Recorder {
    inside: Box<dyn Transport>,
    sent: Recording,
}

impl Transport for Recorder {
    fn send(&mut self, line: &str) -> io::Result<()> {
        lock(&self.sent).push(line.to_owned());
        self.inside.send(line)
    }
    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        self.inside.receive(wait)
    }
}

/// Flips a bit in the first byte of each `stage_data` that goes out (the CRC of `stage_begin` is already that
/// of the good file).
struct Corrupts {
    inside: Box<dyn Transport>,
}

impl Transport for Corrupts {
    fn send(&mut self, line: &str) -> io::Result<()> {
        let Ok(mut v) = serde_json::from_str::<Value>(line) else {
            return self.inside.send(line);
        };
        if v["cmd"] == "stage_data" {
            let mut data = STANDARD.decode(v["data"].as_str().unwrap()).unwrap();
            data[0] ^= 0x01;
            v["data"] = Value::String(STANDARD.encode(data));
            return self.inside.send(&format!("{v}\n"));
        }
        self.inside.send(line)
    }
    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        self.inside.receive(wait)
    }
}

/// Swallows everything and never answers: an open port with nobody on the other side.
struct Silent;

impl Transport for Silent {
    fn send(&mut self, _line: &str) -> io::Result<()> {
        Ok(())
    }
    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        thread::sleep(wait);
        Ok(None)
    }
}

/// Holds back the responses for `delay` from when a request with `cmd` goes out, like a controller
/// that is slow.
struct Delays {
    inside: Box<dyn Transport>,
    cmd: &'static str,
    delay: Duration,
    until: Option<Instant>,
    held: VecDeque<String>,
}

impl Delays {
    fn new(inside: Box<dyn Transport>, cmd: &'static str, delay: Duration) -> Self {
        Self {
            inside,
            cmd,
            delay,
            until: None,
            held: VecDeque::new(),
        }
    }
}

impl Transport for Delays {
    fn send(&mut self, line: &str) -> io::Result<()> {
        if line.contains(&format!("\"cmd\":\"{}\"", self.cmd)) {
            self.until = Some(Instant::now() + self.delay);
        }
        self.inside.send(line)
    }
    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if let Some(h) = self.until {
            if Instant::now() < h {
                if let Some(l) = self.inside.receive(wait.min(Duration::from_millis(2)))? {
                    self.held.push_back(l);
                }
                return Ok(None);
            }
            self.until = None;
        }
        if let Some(l) = self.held.pop_front() {
            return Ok(Some(l));
        }
        self.inside.receive(wait)
    }
}

/// Unplugs right when sending a request with `cmd`: the request goes out, the response does not arrive
/// and the next `receive` gives `BrokenPipe`.
struct CutsAt {
    inside: Box<dyn Transport>,
    cmd: &'static str,
    broken: bool,
}

impl Transport for CutsAt {
    fn send(&mut self, line: &str) -> io::Result<()> {
        if self.broken {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        if line.contains(&format!("\"cmd\":\"{}\"", self.cmd)) {
            self.broken = true;
            return Ok(());
        }
        self.inside.send(line)
    }
    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if self.broken {
            thread::sleep(Duration::from_millis(20));
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        self.inside.receive(wait)
    }
}

type Replies = Box<dyn FnMut(&str) -> Vec<String> + Send>;

/// A scripted controller: each line that goes out passes through `replies`, which returns the lines that
/// arrive.
struct Script {
    replies: Replies,
    arrive: VecDeque<String>,
}

impl Script {
    fn new(replies: impl FnMut(&str) -> Vec<String> + Send + 'static) -> Box<Self> {
        Box::new(Self {
            replies: Box::new(replies),
            arrive: VecDeque::new(),
        })
    }
}

impl Transport for Script {
    fn send(&mut self, line: &str) -> io::Result<()> {
        let outputs = (self.replies)(line);
        self.arrive.extend(outputs);
        Ok(())
    }
    fn receive(&mut self, wait: Duration) -> io::Result<Option<String>> {
        if let Some(l) = self.arrive.pop_front() {
            return Ok(Some(l));
        }
        thread::sleep(wait.min(Duration::from_millis(2)));
        Ok(None)
    }
}

fn id_of(line: &str) -> Option<u64> {
    serde_json::from_str::<Value>(line)
        .ok()?
        .get("id")?
        .as_u64()
}

fn cmd_of(line: &str) -> String {
    serde_json::from_str::<Value>(line)
        .ok()
        .and_then(|v| v.get("cmd").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_default()
}

/// The response to `hello` of a rev04b with the given `proto`.
fn hello_with(id: u64, proto: u64) -> String {
    format!(
        "{}\n",
        json!({"id":id,"ok":true,"proto":proto,"fw":"script","board":"rev04b",
               "fitted":{"ps":[true,true,false,false],"lip":false,"joy":true},
               "fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512})
    )
}

// ------------------------------------------------------------------------- the brief ones

#[test]
fn hello_and_info() {
    let (s, _ev, _sim) = open_sim();
    let h = s.info().expect("the firmware B answered");
    assert_eq!(h.proto, 1);
    assert_eq!(h.board, "rev04b");
    assert_eq!(h.fitted.ps, [true, true, false, false]);
    assert!(h.fitted.joy);
    assert!(!h.fitted.lip);
    assert_eq!(h.fs_kpa, [2.0, 2.0, 6.0, 16.0]);
}

#[test]
fn writes_and_reads_5k() {
    let sim = controller(SimConfig::default());
    let sent = recorded();
    let t = Recorder {
        inside: Box::new(SimTransport::new(sim.clone())),
        sent: sent.clone(),
    };
    let (s, _ev) = Session::open(Box::new(t)).expect("open");
    let data = data_of(5000);

    s.stage("profile.csv", &data).expect("stage");
    // Active immediately, but not yet saved.
    let st = s.status().expect("status");
    assert_eq!(st.staged, ["profile.csv"]);
    assert_eq!(st.profile.as_deref(), Some("profile.csv"));
    assert!(s.list().expect("ls").is_empty(), "ls only sees the flash");

    let saved = s.commit().expect("commit");
    assert_eq!(
        saved,
        [ControllerFile {
            name: "profile.csv".into(),
            size: 5000,
            crc: crc32(&data)
        }]
    );
    assert_eq!(lock(&sim).flash()["profile.csv"], data);

    assert_eq!(s.read("profile.csv").expect("read"), data);

    // 5000 bytes are ceil(5000 / 512) = 10 chunks, in each direction.
    assert_eq!(count(&sent, "stage_begin"), 1);
    assert_eq!(count(&sent, "stage_data"), 10);
    assert_eq!(count(&sent, "stage_end"), 1);
    assert_eq!(count(&sent, "read"), 10);
    // And no chunk exceeds 512 bytes nor any line 1024.
    for l in lock(&sent).iter() {
        assert!(l.ends_with('\n') && l.len() <= MAX_LINE, "{l:?}");
        let v: Value = serde_json::from_str(l).unwrap();
        match v["cmd"].as_str().unwrap() {
            "stage_data" => {
                let n = STANDARD.decode(v["data"].as_str().unwrap()).unwrap().len();
                assert!((1..=MAX_CHUNK).contains(&n), "chunk of {n} bytes");
            }
            "read" => assert!((1..=MAX_CHUNK as u64).contains(&v["len"].as_u64().unwrap())),
            _ => {}
        }
    }
    // The write chunks go in order and without gaps.
    let offs: Vec<u64> = lock(&sent)
        .iter()
        .map(|l| serde_json::from_str::<Value>(l).unwrap())
        .filter(|v| v["cmd"] == "stage_data")
        .map(|v| v["off"].as_u64().unwrap())
        .collect();
    assert_eq!(offs, (0..10).map(|i| i * 512).collect::<Vec<u64>>());
}

#[test]
fn a_bad_crc_is_a_controller_error() {
    let sim = controller(SimConfig::default());
    let t = Corrupts {
        inside: Box::new(SimTransport::new(sim.clone())),
    };
    let (s, _ev) = Session::open(Box::new(t)).expect("open");

    let e = s.stage("profile.csv", &data_of(700)).unwrap_err();
    assert_eq!(controller_code(e), "crc");

    // The controller discarded the file: nothing active and nothing saved.
    let st = s.status().expect("status");
    assert!(st.staged.is_empty());
    assert_eq!(st.profile, None);
    assert!(lock(&sim).flash().is_empty());
}

#[test]
fn bench_firmware() {
    let sim = controller(SimConfig {
        legacy: true,
        ..SimConfig::default()
    });
    let sent = recorded();
    let t = Recorder {
        inside: Box::new(SimTransport::new(sim.clone())),
        sent: sent.clone(),
    };
    let e = Session::open(Box::new(t)).unwrap_err();
    assert_eq!(e, LinkError::BenchFirmware);
    // Only `hello` and the raw `ping` (without id): nothing is written.
    let l = lock(&sent).clone();
    assert_eq!(l.len(), 2, "{l:?}");
    assert_eq!(cmd_of(&l[0]), "hello");
    assert_eq!(l[1], "{\"cmd\":\"ping\"}\n");
}

#[test]
fn disconnection_emits_an_event() {
    let (s, ev, sim) = open_sim();
    lock(&sim).unplug();

    match ev.recv_timeout(Duration::from_secs(2)) {
        Ok(LinkEvent::Disconnected) => {}
        other => panic!("Disconnected was expected and {other:?} arrived"),
    }
    // Only once: afterwards the channel closes.
    assert!(
        matches!(
            ev.recv_timeout(Duration::from_millis(500)),
            Err(RecvTimeoutError::Disconnected)
        ),
        "there must be no more events"
    );
    // And the commands fail immediately, without waiting for the timeout.
    let t0 = Instant::now();
    assert_eq!(error_of(s.list()), LinkError::Disconnected);
    assert!(t0.elapsed() < Duration::from_millis(500));
}

#[test]
fn the_request_timeout_can_be_shortened() {
    let t0 = Instant::now();
    let e = Session::open_with_timeout(Box::new(Silent), Duration::from_millis(150)).unwrap_err();
    let dur = t0.elapsed();
    assert_eq!(e, LinkError::Timeout);
    assert!(dur >= Duration::from_millis(140), "{dur:?}");
    assert!(dur < Duration::from_millis(1000), "{dur:?}");

    // The session's other requests use the same timeout.
    let sim = controller(SimConfig::default());
    let t = Delays::new(
        Box::new(SimTransport::new(sim)),
        "ls",
        Duration::from_millis(600),
    );
    let (s, _ev) =
        Session::open_with_timeout(Box::new(t), Duration::from_millis(150)).expect("open");
    let t0 = Instant::now();
    assert_eq!(error_of(s.list()), LinkError::Timeout);
    assert!(t0.elapsed() < Duration::from_millis(1000));
}

#[test]
fn no_reply_is_a_timeout() {
    let t0 = Instant::now();
    let e = Session::open(Box::new(Silent)).unwrap_err();
    let dur = t0.elapsed();
    assert_eq!(e, LinkError::Timeout);
    assert!(dur >= Duration::from_millis(1900), "{dur:?}");
    assert!(dur < Duration::from_millis(2500), "{dur:?}");
}

// -------------------------------------------------------------- the rest of the session

#[test]
fn an_empty_file_sends_no_chunks() {
    let sim = controller(SimConfig::default());
    let sent = recorded();
    let t = Recorder {
        inside: Box::new(SimTransport::new(sim.clone())),
        sent: sent.clone(),
    };
    let (s, _ev) = Session::open(Box::new(t)).expect("open");

    s.stage("empty.csv", b"").expect("stage");
    assert_eq!(count(&sent, "stage_begin"), 1);
    assert_eq!(count(&sent, "stage_data"), 0);
    assert_eq!(count(&sent, "stage_end"), 1);

    let saved = s.commit().expect("commit");
    assert_eq!(saved.len(), 1);
    assert_eq!((saved[0].size, saved[0].crc), (0, 0));
    assert_eq!(s.read("empty.csv").expect("read"), Vec::<u8>::new());
    assert_eq!(count(&sent, "read"), 1, "an empty file is read in one go");
}

#[test]
fn a_file_of_exactly_two_chunks_does_not_ask_for_a_third() {
    let sim = controller(SimConfig::default());
    let sent = recorded();
    let t = Recorder {
        inside: Box::new(SimTransport::new(sim.clone())),
        sent: sent.clone(),
    };
    let (s, _ev) = Session::open(Box::new(t)).expect("open");
    let data = data_of(2 * MAX_CHUNK);
    s.stage("double.csv", &data).expect("stage");
    s.commit().expect("commit");
    assert_eq!(s.read("double.csv").expect("read"), data);
    assert_eq!(count(&sent, "stage_data"), 2);
    assert_eq!(count(&sent, "read"), 2);
}

#[test]
fn controller_errors_arrive_with_their_code() {
    let (s, _ev, _sim) = open_sim();
    assert_eq!(controller_code(error_of(s.read("nothing.csv"))), "nofile");
    assert_eq!(
        controller_code(error_of(s.stage("../x.csv", b"abc"))),
        "name"
    );
    assert_eq!(
        controller_code(error_of(s.stage_remove("nothing.csv"))),
        "nofile"
    );
    // The session keeps serving after an error.
    assert!(s.list().expect("ls").is_empty());
}

#[test]
fn a_space_error_from_the_controller_is_explained_in_plain_words_and_says_what_to_do() {
    // Without its own size limit, the profile with its advanced settings plus the
    // preferences may not fit in the controller's 64 KiB, and the message has to say so. The second profile is
    // rejected only by the firmware prior to slots (a single profile); the current one admits 5.
    let (s, _ev, _sim) = open_sim_with(no_slots());
    s.stage("prefs.csv", &data_of(600)).unwrap();
    let e = error_of(s.stage("game.csv", &data_of(70_000)));
    assert_eq!(controller_code(e.clone()), "space");
    let text = e.to_string();
    assert!(
        text.contains("has no room")
            && text.contains("64 KiB")
            && text.contains("the profile and the preferences")
            && text.contains("Remove"),
        "{text}"
    );
    // The same code serves for the other cause (there is already another profile, or all that fit), so the text
    // covers both and keeps the exact reason the controller gives.
    assert!(text.contains("already stores another profile"), "{text}");
    assert!(text.contains("5 profiles"), "{text}");
    // The controller's exact reason (its `msg`) is kept: in the log text and as the error's detail, which the screen
    // does not translate (D-10).
    assert!(
        text.contains("(the controller says: 70000 bytes do not fit"),
        "the controller's reason is kept: {text}"
    );
    assert!(controller_msg(e).starts_with("70000 bytes do not fit"));
    s.stage("game.csv", &data_of(300)).unwrap();
    s.commit().unwrap();
    let e = error_of(s.stage("other.csv", &data_of(300)));
    let other = e.to_string();
    assert!(other.contains("already stores another profile"), "{other}");
    assert_eq!(
        controller_msg(e),
        "the controller stores only one profile: remove game.csv first"
    );
    // And the controller code stays untouched for the other errors.
    let other = error_of(s.read("nothing.csv")).to_string();
    assert!(other.contains("nofile"), "{other}");
}

#[test]
fn with_slots_the_sixth_profile_is_the_one_that_does_not_fit() {
    let (s, _ev, _sim) = open_sim();
    for i in 1..=5 {
        s.stage(&format!("game{i}.csv"), &data_of(100)).unwrap();
    }
    s.commit().unwrap();
    let e = error_of(s.stage("sixth.csv", &data_of(100)));
    assert_eq!(controller_code(e.clone()), "space");
    let text = e.to_string();
    assert!(
        text.contains("all it admits") && text.contains("5 profiles"),
        "{text}"
    );
}

#[test]
fn switch_profile_and_revert() {
    // The single-profile flow of the firmware prior to slots (PROTOCOL.md §3, at the end).
    let (s, _ev, sim) = open_sim_with(no_slots());
    s.stage("game_a.csv", &data_of(300)).unwrap();
    s.stage("prefs.csv", &data_of(100)).unwrap();
    s.commit().unwrap();

    // A second profile does not fit until the old one is removed (PROTOCOL.md, «Cambiar de perfil»).
    assert_eq!(
        controller_code(error_of(s.stage("game_b.csv", &data_of(256)))),
        "space"
    );
    s.stage_remove("game_a.csv").unwrap();
    s.stage("game_b.csv", &data_of(256)).unwrap();

    let st = s.status().unwrap();
    assert_eq!(st.staged, ["game_b.csv"]);
    assert_eq!(st.removed, ["game_a.csv"]);
    assert_eq!(st.profile.as_deref(), Some("game_b.csv"));
    let saved: Vec<String> = s.list().unwrap().into_iter().map(|f| f.name).collect();
    assert_eq!(
        saved,
        ["game_a.csv", "prefs.csv"],
        "ls still has the old one"
    );

    s.revert().unwrap();
    let st = s.status().unwrap();
    assert!(st.staged.is_empty() && st.removed.is_empty());
    assert_eq!(st.profile.as_deref(), Some("game_a.csv"));

    // And the other way out: save the change.
    s.stage_remove("game_a.csv").unwrap();
    s.stage("game_b.csv", &data_of(256)).unwrap();
    let final_names: Vec<String> = s.commit().unwrap().into_iter().map(|f| f.name).collect();
    assert_eq!(final_names, ["game_b.csv", "prefs.csv"]);
    assert_eq!(lock(&sim).flash().len(), 2);
}

#[test]
fn with_slots_a_second_profile_goes_in_without_removing_the_first() {
    let (s, ev, _sim) = open_sim();
    assert_eq!(s.info().unwrap().slots, Some(5));
    s.stage("game_a.csv", &data_of(300)).unwrap();
    s.stage("prefs.csv", &data_of(100)).unwrap();
    s.commit().unwrap();
    s.stage("game_b.csv", &data_of(256)).unwrap();
    s.stage(
        "slots.csv",
        b"slot,1,game_a.csv,0050FF
slot,2,game_b.csv,FF8800
",
    )
    .unwrap();
    s.activate_slot(2).unwrap();
    // The `slot` event arrives through the events channel.
    let t0 = Instant::now();
    loop {
        assert!(t0.elapsed() < Duration::from_secs(2), "no slot event");
        match ev.recv_timeout(Duration::from_millis(200)) {
            // Writing `slots.csv` already activates 1 (the first with a profile); the command, 2.
            Ok(LinkEvent::Slot(2)) => break,
            Ok(_) | Err(RecvTimeoutError::Timeout) => {}
            Err(e) => panic!("{e:?}"),
        }
    }
    let st = s.status().unwrap();
    assert_eq!(st.slot, Some(2));
    assert_eq!(st.profile.as_deref(), Some("game_b.csv"));
    let final_names: Vec<String> = s.commit().unwrap().into_iter().map(|f| f.name).collect();
    assert_eq!(
        final_names,
        ["game_a.csv", "game_b.csv", "prefs.csv", "slots.csv"]
    );
    // An empty slot cannot be activated.
    assert_eq!(controller_code(error_of(s.activate_slot(4))), "args");
}

#[test]
fn zero_calibrate_and_telemetry_reply() {
    let (s, ev, sim) = open_sim();
    s.zero().unwrap();
    s.calibrate_joystick().unwrap();

    s.set_stream(true).unwrap();
    lock(&sim).set_pressure(1, 1.0);
    let t0 = Instant::now();
    let view = loop {
        assert!(t0.elapsed() < Duration::from_secs(2), "no telemetry");
        match ev.recv_timeout(Duration::from_millis(200)) {
            Ok(LinkEvent::Telemetry(t)) if t.kpa[0] > 0.5 => break t,
            Ok(_) => {}
            Err(e) => panic!("{e:?}"),
        }
    };
    assert!((view.kpa[0] - 1.0).abs() < 1e-3, "{view:?}");

    s.set_stream(false).unwrap();
    // Whatever was in flight is drained and it is checked that it goes quiet.
    thread::sleep(Duration::from_millis(100));
    while ev.try_recv().is_ok() {}
    assert!(matches!(
        ev.recv_timeout(Duration::from_millis(150)),
        Err(RecvTimeoutError::Timeout)
    ));
}

#[test]
fn garbage_events_and_old_replies_do_not_get_in_the_way() {
    let t = Script::new(|l| match cmd_of(l).as_str() {
        "hello" => vec![hello_with(id_of(l).unwrap(), 1)],
        "ls" => vec![
            "\n".into(),
            "this is not JSON\n".into(),
            "{\"ev\":\"made_up\",\"x\":1}\n".into(),
            "{\"ev\":\"log\",\"level\":\"warn\",\"msg\":\"hello\"}\n".into(),
            // A response to another request (already timed out): it is ignored.
            "{\"id\":4000000,\"ok\":true,\"files\":[]}\n".into(),
            "{\"ev\":\"t\",\"t\":5,\"kpa\":[0.5,0,0,0],\"pct\":[25,0,0,0],\"lvl\":[1,0,0,0],\
             \"joy\":[0,0],\"lip\":0,\"pad\":{\"buttons\":0,\"lt\":0,\"rt\":0,\"lx\":0,\"ly\":0,\
             \"rx\":0,\"ry\":0},\"mode\":1,\"new_field\":true}\n"
                .into(),
            format!(
                "{}\n",
                json!({"id":id_of(l).unwrap(),"ok":true,"new_field":1,
                       "files":[{"name":"prefs.csv","size":126,"crc":"013d1f1c"}]})
            ),
        ],
        other => panic!("unexpected command: {other}"),
    });
    let (s, ev) = Session::open(t).expect("open");

    let files = s.list().expect("ls");
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].name, "prefs.csv");
    assert_eq!(files[0].crc, 0x013d_1f1c);

    match ev.recv_timeout(Duration::from_secs(1)).unwrap() {
        LinkEvent::Log(r) => assert_eq!((r.level.as_str(), r.msg.as_str()), ("warn", "hello")),
        other => panic!("{other:?}"),
    }
    match ev.recv_timeout(Duration::from_secs(1)).unwrap() {
        LinkEvent::Telemetry(t) => assert_eq!((t.t, t.lvl[0]), (5, 1)),
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_telemetry_with_a_malformed_raw_arrives_whole_with_an_empty_raw() {
    // `raw` is optional and not interpreted: one that is not a list of u16 does not drop the sample.
    let t = Script::new(|l| match cmd_of(l).as_str() {
        "hello" => vec![hello_with(id_of(l).unwrap(), 1)],
        "stream" => {
            let with_raw = |t: u32, raw: &str| {
                format!(
                    "{{\"ev\":\"t\",\"t\":{t},{raw}\"kpa\":[0.5,0,0,0],\"pct\":[25,0,0,0],                     \"lvl\":[1,0,0,0],\"joy\":[0.25,0],\"lip\":0,\"pad\":{{\"buttons\":0,\"lt\":0,                     \"rt\":0,\"lx\":0,\"ly\":0,\"rx\":0,\"ry\":0}},\"mode\":1}}
"
                )
            };
            vec![
                format!(
                    "{}
",
                    json!({"id":id_of(l).unwrap(),"ok":true})
                ),
                with_raw(1, "\"raw\":[2048,2048,-3],"),
                with_raw(2, "\"raw\":null,"),
                with_raw(3, "\"raw\":[1,2,3,4,5],"),
                with_raw(4, ""),
            ]
        }
        other => panic!("unexpected command: {other}"),
    });
    let (s, ev) = Session::open(t).expect("open");
    s.set_stream(true).unwrap();
    let mut views = Vec::new();
    for _ in 0..4 {
        match ev.recv_timeout(Duration::from_secs(1)).unwrap() {
            LinkEvent::Telemetry(t) => views.push(t),
            other => panic!("{other:?}"),
        }
    }
    let raws: Vec<Vec<u16>> = views.iter().map(|t| t.raw.clone()).collect();
    assert_eq!(raws, [vec![], vec![], vec![1, 2, 3, 4, 5], vec![]]);
    for t in &views {
        assert_eq!((t.kpa[0], t.lvl[0], t.joy[0], t.mode), (0.5, 1, 0.25, 1));
    }
    assert_eq!(views.iter().map(|t| t.t).collect::<Vec<_>>(), [1, 2, 3, 4]);
}

#[test]
fn an_unknown_protocol_is_incompatible_even_if_the_shape_is_odd() {
    // `proto` is read from the raw map BEFORE shaping `Hello`: a controller of another version
    // may carry fields we do not know and the correct answer is «incompatible version».
    let t = Script::new(|l| {
        vec![format!(
            "{}\n",
            json!({"id":id_of(l).unwrap(),"ok":true,"proto":2,"something_new":{"x":1}})
        )]
    });
    assert_eq!(
        Session::open(t).unwrap_err(),
        LinkError::IncompatibleProtocol(2)
    );
    let t = Script::new(|l| vec![hello_with(id_of(l).unwrap(), 7)]);
    assert_eq!(
        Session::open(t).unwrap_err(),
        LinkError::IncompatibleProtocol(7)
    );
}

#[test]
fn a_hello_of_the_right_version_but_malformed_is_a_frame_error() {
    let t = Script::new(|l| {
        vec![format!(
            "{}\n",
            json!({"id":id_of(l).unwrap(),"ok":true,"proto":1})
        )]
    });
    assert!(matches!(Session::open(t).unwrap_err(), LinkError::Frame(_)));
}

#[test]
fn a_bench_that_does_not_say_pong_is_incompatible() {
    let t = Script::new(|_| vec!["{\"ok\":0,\"err\":\"cmd\"}\n".into()]);
    assert_eq!(
        Session::open(t).unwrap_err(),
        LinkError::IncompatibleProtocol(0)
    );
}

#[test]
fn a_hello_error_with_an_id_is_a_controller_error() {
    // With `id` it is not the bench firmware: it is a v1 response and is reported as is.
    let t = Script::new(|l| {
        vec![format!(
            "{}\n",
            json!({"id":id_of(l).unwrap(),"ok":false,"err":"cmd","msg":"no"})
        )]
    });
    assert_eq!(controller_code(Session::open(t).unwrap_err()), "cmd");
}

#[test]
fn requests_carry_distinct_ids() {
    let sim = controller(SimConfig::default());
    let sent = recorded();
    let t = Recorder {
        inside: Box::new(SimTransport::new(sim)),
        sent: sent.clone(),
    };
    let (s, _ev) = Session::open(Box::new(t)).expect("open");
    for _ in 0..5 {
        s.list().unwrap();
    }
    let ids: Vec<u64> = lock(&sent).iter().filter_map(|l| id_of(l)).collect();
    assert_eq!(ids.len(), 6);
    let mut unique = ids.clone();
    unique.sort_unstable();
    unique.dedup();
    assert_eq!(unique.len(), ids.len(), "repeated ids: {ids:?}");
}

#[test]
fn if_it_is_cut_off_mid_request_it_fails_with_disconnected() {
    let sim = controller(SimConfig::default());
    let t = CutsAt {
        inside: Box::new(SimTransport::new(sim)),
        cmd: "ls",
        broken: false,
    };
    let (s, ev) = Session::open(Box::new(t)).expect("open");

    let t0 = Instant::now();
    assert_eq!(error_of(s.list()), LinkError::Disconnected);
    assert!(
        t0.elapsed() < Duration::from_millis(1500),
        "the pending request fails when the link drops, not when the timeout expires"
    );
    assert!(matches!(
        ev.recv_timeout(Duration::from_secs(1)),
        Ok(LinkEvent::Disconnected)
    ));
    assert_eq!(error_of(s.status()), LinkError::Disconnected);
}

#[test]
fn a_normal_command_times_out_after_2_s() {
    let sim = controller(SimConfig::default());
    let t = Delays::new(
        Box::new(SimTransport::new(sim)),
        "ls",
        Duration::from_millis(2600),
    );
    let (s, _ev) = Session::open(Box::new(t)).expect("open");

    let t0 = Instant::now();
    assert_eq!(error_of(s.list()), LinkError::Timeout);
    let dur = t0.elapsed();
    assert!(dur >= Duration::from_millis(1900), "{dur:?}");
    assert!(dur < Duration::from_millis(2500), "{dur:?}");

    // The late response arrives afterwards, is ignored, and the session keeps serving.
    assert!(s.status().expect("status").staged.is_empty());
}

#[test]
fn commit_waits_longer_than_the_other_commands() {
    let sim = controller(SimConfig::default());
    let t = Delays::new(
        Box::new(SimTransport::new(sim)),
        "commit",
        Duration::from_millis(2600),
    );
    let (s, _ev) = Session::open(Box::new(t)).expect("open");
    s.stage("prefs.csv", &data_of(50)).unwrap();

    let t0 = Instant::now();
    let files = s
        .commit()
        .expect("commit takes 2.6 s and the timeout is 10");
    assert!(t0.elapsed() >= Duration::from_millis(2500));
    assert_eq!(files.len(), 1);
}

#[test]
fn closing_the_session_drops_what_is_staged() {
    let (s, ev, sim) = open_sim();
    s.stage("game.csv", &data_of(100)).unwrap();
    assert_eq!(lock(&sim).staged().written, ["game.csv"]);

    drop(s);

    // Closing the port lowers DTR and the controller does `revert` (PROTOCOL.md §1).
    assert!(lock(&sim).staged().written.is_empty());
    // Closing on purpose is not a disconnection: no event.
    assert!(matches!(
        ev.recv_timeout(Duration::from_millis(200)),
        Err(RecvTimeoutError::Disconnected)
    ));
}

#[test]
fn it_can_be_used_from_several_threads() {
    let (s, _ev, _sim) = open_sim();
    s.stage("prefs.csv", &data_of(900)).unwrap();
    s.commit().unwrap();
    let s = Arc::new(s);
    let threads: Vec<_> = (0..4)
        .map(|n| {
            let s = s.clone();
            thread::spawn(move || {
                for _ in 0..25 {
                    if n % 2 == 0 {
                        assert_eq!(s.list().unwrap().len(), 1);
                    } else {
                        assert_eq!(s.read("prefs.csv").unwrap().len(), 900);
                    }
                }
            })
        })
        .collect();
    for h in threads {
        h.join().unwrap();
    }
}

#[test]
fn the_session_is_send_and_sync() {
    fn checks<T: Send + Sync>() {}
    checks::<Session>();
}

#[test]
fn it_can_reconnect_after_unplugging_and_plugging_in() {
    let sim = controller(SimConfig::default());
    let (s, ev) = Session::open(Box::new(SimTransport::new(sim.clone()))).expect("open");
    s.stage("prefs.csv", &data_of(40)).unwrap();
    s.commit().unwrap();
    s.stage("game.csv", &data_of(40)).unwrap();

    lock(&sim).unplug();
    assert!(matches!(
        ev.recv_timeout(Duration::from_secs(2)),
        Ok(LinkEvent::Disconnected)
    ));
    drop(s);

    lock(&sim).plug_in();
    let (s2, _ev2) = Session::open(Box::new(SimTransport::new(sim))).expect("reopen");
    let files = s2.list().unwrap();
    assert_eq!(
        files.len(),
        1,
        "the flash is kept and what is staged is not"
    );
    assert!(s2.status().unwrap().staged.is_empty());
}

// ------------------------------------------------------------------- with the real board

/// With the rev04b plugged in: the controller is found by its VID/PID, opened with DTR and whatever is
/// inside is checked, **read-only**.
///
/// - With the **frozen bench firmware**, the session recognises it and does not open (`BenchFirmware`):
///   nothing is written to it.
/// - With the **v1 firmware**, the session opens and things that change nothing are inspected: `hello`, `ls`,
///   `status` and one second of telemetry.
///
/// **Do not touch the controller.** On a board with the v1 firmware this test never calls `stage`,
/// `save` or `remove` nor anything that writes or saves (`stage_*`, `commit`): the board may hold
/// the owner's files or those of another test. The only thing that changes anything is the final `discard`
/// (`revert`), which discards what is staged in RAM, and the controller already does that when the port closes.
///
/// Only one program opens the port at a time: **the configuration app (`configurator`) has to
/// be closed**.
///
/// `cargo test -p link -- --ignored --nocapture real_bench` (from `app/`)
#[test]
#[ignore = "needs the rev04b plugged in (bench or v1 firmware) and the port free: close the app"]
fn real_bench() {
    let controllers = find_controllers();
    println!("controllers found: {controllers:?}");
    let first = controllers
        .first()
        .expect("no controller is plugged in (USB 1209:0001)");
    let port = SerialTransport::open(&first.name).expect("open the port");
    match Session::open(Box::new(port)) {
        Err(e) => {
            println!("Session::open -> Err({e:?}): {e}");
            assert_eq!(
                e,
                LinkError::BenchFirmware,
                "the only expected error is the bench firmware one"
            );
        }
        Ok((s, events)) => real_bench_v1_read_only(&s, &events),
    }
}

/// What is inspected on a board with the v1 firmware. Read-only (see `real_bench`).
fn real_bench_v1_read_only(s: &Session, events: &Receiver<LinkEvent>) {
    // hello
    println!("hello: {:?}", s.hello());
    let h = s
        .info()
        .expect("the firmware B answered (the controller is not in the rescue mode)");
    assert_eq!(h.proto, 1);
    assert_eq!(h.board, "rev04b");
    assert_eq!(h.fitted.ps, [true, true, false, false]);
    assert!(
        h.fs_kpa.iter().all(|f| *f > 0.0),
        "fs_kpa without full scales: {:?}",
        h.fs_kpa
    );

    // ls: whatever the controller has saved, whoever it belongs to; nothing is asserted about its contents.
    let files = s.list().expect("ls");
    println!("ls: {} saved file(s)", files.len());
    for f in &files {
        println!("  {}  {} bytes  crc {}", f.name, f.size, crc_to_hex(f.crc));
    }

    // status
    let st = s.status().expect("status");
    println!("status: {st:?}");

    // One second of telemetry.
    s.set_stream(true).expect("stream on");
    let t0 = Instant::now();
    let mut lines = 0usize;
    let mut with_raw = 0usize;
    let mut defaults: Vec<String> = Vec::new();
    let mut last = None;
    let mut previous_ms: Option<u32> = None;
    let mut gaps_ms: Vec<u32> = Vec::new();
    while t0.elapsed() < Duration::from_secs(1) {
        match events.recv_timeout(Duration::from_millis(100)) {
            Ok(LinkEvent::Telemetry(t)) => {
                lines += 1;
                // Protocol ranges (§5): `joy` from -1 to 1, `lip` from 0 to 1, `lvl` from -2 to 2.
                if !t.joy.iter().all(|j| (-1.0..=1.0).contains(j))
                    || !(0.0..=1.0).contains(&t.lip)
                    || !t.lvl.iter().all(|n| (-2..=2).contains(n))
                    || !t.kpa.iter().chain(&t.pct).all(|x| x.is_finite())
                    || t.mode != 1
                {
                    defaults.push(format!("value out of range in the sample: {t:?}"));
                }
                if !t.raw.is_empty() {
                    with_raw += 1;
                    if t.raw.len() != 5 || t.raw.iter().any(|c| *c > 4095) {
                        defaults.push(format!("raw is not 5 values from 0 to 4095: {:?}", t.raw));
                    }
                }
                if let Some(a) = previous_ms {
                    gaps_ms.push(t.t.wrapping_sub(a));
                }
                previous_ms = Some(t.t);
                last = Some(t);
            }
            Ok(LinkEvent::Log(r)) => println!("controller log: [{}] {}", r.level, r.msg),
            Ok(LinkEvent::Slot(n)) => println!("active slot: {n}"),
            Ok(LinkEvent::Disconnected) => panic!("the controller disconnected during the test"),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => panic!("the event channel closed"),
        }
    }
    let seconds = t0.elapsed().as_secs_f64();
    // Turned off before asserting anything: a failure does not leave telemetry on.
    s.set_stream(false).expect("stream off");
    let per_second = lines as f64 / seconds;
    println!(
        "telemetry: {lines} lines in {seconds:.2} s = {per_second:.1} lines/s ({with_raw} with raw)"
    );
    if let Some(t) = &last {
        println!("last sample: {t:?}");
    }
    if !gaps_ms.is_empty() {
        let min = gaps_ms.iter().min().unwrap();
        let max = gaps_ms.iter().max().unwrap();
        let mean = f64::from(gaps_ms.iter().sum::<u32>()) / gaps_ms.len() as f64;
        println!(
            "interval between samples (field t): min {min} ms, mean {mean:.1} ms, max {max} ms"
        );
    }
    assert!(defaults.is_empty(), "{defaults:#?}");
    assert!(
        per_second >= 50.0,
        "telemetry arrives at {per_second:.1} lines/s and at least 50 were expected"
    );

    // The only thing that is "written": a revert, which only discards what is staged in RAM.
    s.revert().expect("revert");
}

/// The `real_bench` check (which only runs with the board plugged in) tried against the
/// simulator: it works from start to finish, accepts telemetry with `raw` as good and **only sends
/// read commands** (`hello`, `ls`, `status`, `stream` and the final `revert`): never `stage_*`
/// or `commit`.
#[test]
fn the_real_bench_check_only_reads_and_works_against_the_simulator() {
    let sim = controller(SimConfig::default());
    let sent = recorded();
    let t = Recorder {
        inside: Box::new(SimTransport::new(sim.clone())),
        sent: sent.clone(),
    };
    let (s, ev) = Session::open(Box::new(t)).expect("open");
    // Something saved from before, like the owner's controller: the check does not touch it.
    s.stage("prefs.csv", &data_of(300)).unwrap();
    s.commit().unwrap();
    lock(&sent).clear();

    real_bench_v1_read_only(&s, &ev);

    let commands: Vec<String> = lock(&sent).iter().map(|l| cmd_of(l)).collect();
    for o in &commands {
        assert!(
            ["ls", "status", "stream", "revert"].contains(&o.as_str()),
            "the read-only check sent `{o}`: {commands:?}"
        );
    }
    assert_eq!(lock(&sim).flash().len(), 1);
    assert_eq!(s.list().unwrap()[0].size, 300);
}

// ------------------------------------------- a controller that breaks the contract when reading

/// `read` asks for chunks of [`MAX_CHUNK`] bytes at most (§3). A controller that returns a longer one breaks the contract:
/// `read` rejects it as a bad frame instead of accepting whatever comes. Removing that limit was not
/// detected by any test. A chunk of exactly 512 is fine.
#[test]
fn a_read_chunk_of_more_than_512_bytes_is_a_frame_error() {
    for (len, valid) in [(MAX_CHUNK, true), (MAX_CHUNK + 1, false)] {
        let t = Script::new(move |l| match cmd_of(l).as_str() {
            "hello" => vec![hello_with(id_of(l).unwrap(), 1)],
            "read" => vec![format!(
                "{}\n",
                json!({"id":id_of(l).unwrap(),"ok":true,"data":STANDARD.encode(vec![b'x'; len]),"eof":true})
            )],
            other => panic!("unexpected command: {other}"),
        });
        let (s, _ev) = Session::open(t).expect("open");
        let r = s.read("prefs.csv");
        if valid {
            assert_eq!(r.unwrap().len(), MAX_CHUNK);
        } else {
            match error_of(r) {
                LinkError::Frame(protocol::FrameError::Shape(m)) => {
                    assert_eq!(m, protocol::FrameShape::ChunkTooBig);
                }
                other => panic!("{other:?}"),
            }
        }
    }
}

// ------------------------------------------- consecutive timeouts

/// The session counts the requests that time out **in a row**: it is the only one that knows whether the controller answers, and the core uses it
/// to drop a controller that has stopped doing so. Any response, even a «no» from the controller, resets the
/// count to zero: the link is fine.
#[test]
fn the_session_counts_consecutive_timed_out_requests() {
    let mute = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let mute_script = mute.clone();
    let t = Script::new(move |l| match cmd_of(l).as_str() {
        "hello" => vec![hello_with(id_of(l).unwrap(), 1)],
        "zero" if mute_script.load(std::sync::atomic::Ordering::SeqCst) => vec![],
        "zero" => vec![format!("{}\n", json!({"id":id_of(l).unwrap(),"ok":true}))],
        "joycal" => vec![format!(
            "{}\n",
            json!({"id":id_of(l).unwrap(),"ok":false,"err":"busy","msg":"busy"})
        )],
        other => panic!("unexpected command: {other}"),
    });
    let (s, _ev) = Session::open_with_timeout(t, Duration::from_millis(100)).expect("open");
    assert_eq!(s.consecutive_timeouts(), 0, "the hello replied");
    assert_eq!(error_of(s.zero()), LinkError::Timeout);
    assert_eq!(s.consecutive_timeouts(), 1);
    assert_eq!(error_of(s.zero()), LinkError::Timeout);
    assert_eq!(s.consecutive_timeouts(), 2);
    // A «no» from the controller is a response: the link answers.
    assert!(matches!(
        error_of(s.calibrate_joystick()),
        LinkError::Controller(_)
    ));
    assert_eq!(s.consecutive_timeouts(), 0);
    assert_eq!(error_of(s.zero()), LinkError::Timeout);
    mute.store(false, std::sync::atomic::Ordering::SeqCst);
    s.zero().expect("now it replies");
    assert_eq!(s.consecutive_timeouts(), 0);
}

/// LNK-06: request A times out; later an id-less reply arrives (a late `line` for A, say) while B is waiting. It must
/// not be pinned on B: B gets its own reply.
#[test]
fn an_idless_reply_after_a_timeout_is_not_pinned_on_the_next_request() {
    let mut ls_seen = 0;
    let t = Script::new(move |line| {
        let id = id_of(line).unwrap_or(0);
        match cmd_of(line).as_str() {
            "hello" => vec![hello_with(id, 1)],
            "ls" => {
                ls_seen += 1;
                if ls_seen == 1 {
                    // A: no reply at all, so it times out.
                    Vec::new()
                } else {
                    // B: first the id-less error (A's, late), then B's own reply.
                    vec![
                        "{\"ok\":false,\"err\":\"line\",\"msg\":\"late\"}\n".to_owned(),
                        format!("{}\n", json!({"id":id,"ok":true,"files":[]})),
                    ]
                }
            }
            _ => Vec::new(),
        }
    });
    // A generous timeout: the hello must not expire on a loaded machine; only A's silence should.
    let (s, _ev) = Session::open_with_timeout(t, Duration::from_millis(500)).expect("open");
    assert_eq!(error_of(s.list()), LinkError::Timeout);
    assert_eq!(s.list().expect("B gets its own reply"), Vec::new());
}

/// LNK-03: reading a file whose size `ls` declared, a controller that keeps sending chunks past that size (and never
/// says `eof`) is stopped as soon as the bytes exceed it, without asking for more; the exact size reads fine.
#[test]
fn reading_with_a_declared_size_stops_when_the_bytes_exceed_it() {
    let reads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let reads_script = reads.clone();
    let t = Script::new(move |l| match cmd_of(l).as_str() {
        "hello" => vec![hello_with(id_of(l).unwrap(), 1)],
        "read" => {
            reads_script.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            vec![format!(
                "{}\n",
                json!({"id":id_of(l).unwrap(),"ok":true,"data":STANDARD.encode(vec![b'x'; 10]),"eof":false})
            )]
        }
        other => panic!("unexpected command: {other}"),
    });
    let (s, _ev) = Session::open(t).expect("open");
    match error_of(s.read_with_size("prefs.csv", 15)) {
        LinkError::Frame(protocol::FrameError::Shape(_)) => {}
        other => panic!("{other:?}"),
    }
    assert_eq!(reads.load(std::sync::atomic::Ordering::Relaxed), 2);
}

/// LNK-03: with the declared size, a well-behaved controller reads the same as with `read`.
#[test]
fn reading_with_the_right_declared_size_returns_the_bytes() {
    let (s, _ev, _sim) = open_sim();
    let data = data_of(1100);
    s.stage("profile.csv", &data).expect("stage");
    let f = s
        .commit()
        .expect("commit")
        .into_iter()
        .find(|f| f.name == "profile.csv")
        .expect("saved");
    assert_eq!(s.read_with_size(&f.name, f.size).expect("read"), data);
}

/// `bootsel` (firmware 0.2.0 on): the controller answers `ok`, and then its port goes and the drive appears. An earlier
/// v1 (no `hello.bootsel`) answers `cmd` and stays.
#[test]
fn bootsel_answers_and_the_port_goes() {
    let (s, ev, sim) = open_sim();
    let h = s.info().unwrap();
    assert!(h.bootsel);
    assert_eq!(h.part.as_deref(), Some("A"));
    s.bootsel().expect("bootsel answers ok");
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        match ev.recv_timeout(Duration::from_millis(100)) {
            Ok(LinkEvent::Disconnected) => break,
            Ok(_) | Err(RecvTimeoutError::Timeout) => {
                assert!(Instant::now() < end, "the port did not go after bootsel");
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    assert!(lock(&sim).in_bootsel());
    drop(s);

    let (s, _ev, sim) = open_sim_with(SimConfig {
        bootsel: false,
        partition_table: false,
        ..SimConfig::default()
    });
    let h = s.info().unwrap();
    assert!(!h.bootsel && h.part.is_none());
    assert_eq!(controller_code(error_of(s.bootsel())), "cmd");
    assert!(lock(&sim).plugged_in() && !lock(&sim).in_bootsel());
}

// ------------------------------------------------------------ the loader A, its event log and the rescue mode

/// The layout of the loader A (firmware B 0.3.0 on): A 0.1.0 and B 0.3.0.
fn with_loader() -> SimConfig {
    SimConfig {
        loader: Some("0.1.0".into()),
        fw: "0.3.0".into(),
        ..SimConfig::default()
    }
}

/// Waits for the session's port to go (the controller rebooted): its `Disconnected` event.
fn port_goes(ev: &Receiver<LinkEvent>, what: &str) {
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        match ev.recv_timeout(Duration::from_millis(100)) {
            Ok(LinkEvent::Disconnected) | Err(RecvTimeoutError::Disconnected) => return,
            Ok(_) | Err(RecvTimeoutError::Timeout) => {
                assert!(Instant::now() < end, "the port did not go after {what}");
            }
        }
    }
}

/// A controller in the rescue mode of the loader A opens a session too, with its own `hello`: there is no `Hello` of
/// the firmware B, `log` works and anything of B's is `cmd`. `reboot` answers and the port goes; with no valid B the
/// controller is in rescue again.
#[test]
fn a_controller_in_rescue_opens_the_session_with_its_hello() {
    let (s, ev, sim) = open_sim_with(SimConfig {
        b_empty: true,
        ..with_loader()
    });
    match s.hello() {
        ControllerHello::Rescue(r) => assert_eq!(
            (r.reason.as_str(), r.fw.as_deref(), r.loader.as_str()),
            ("b_invalid", None, "0.1.0")
        ),
        other => panic!("a rescue hello was expected: {other:?}"),
    }
    assert!(s.info().is_none(), "no firmware B answered");
    let page = s.log(0, 10).unwrap();
    // BOOT, LAYOUT and A_UPDATED (the first boot of an empty log), and RESCUE.
    assert_eq!(page.entries.len(), 4);
    assert_eq!(page.next, None);
    assert_eq!(controller_code(error_of(s.status())), "cmd");
    assert_eq!(
        s.clock(1_795_824_000),
        Ok(false),
        "the rescue cannot date its log: a `cmd` that is not an error"
    );
    s.reboot().expect("reboot answers ok");
    port_goes(&ev, "reboot");
    drop(s);
    assert!(lock(&sim).in_rescue());
    let (s, _ev) = Session::open(Box::new(SimTransport::new(sim))).expect("reopen");
    assert!(matches!(s.hello(), ControllerHello::Rescue(_)));
}

/// The firmware B launched by A: `clock` dates its log (`Ok(true)`), `log` reads it in pages, and `rescue` answers and
/// takes the controller to A's rescue (`requested`), from where `reboot` brings B back.
#[test]
fn log_clock_rescue_and_reboot_through_the_session() {
    let (s, ev, sim) = open_sim_with(with_loader());
    let ControllerHello::Normal(h) = s.hello() else {
        panic!("the firmware B was expected: {:?}", s.hello());
    };
    assert_eq!(
        (h.mode.as_deref(), h.loader.as_deref()),
        (Some("normal"), Some("0.1.0"))
    );
    assert_eq!(s.info(), Some(h));
    assert_eq!(s.clock(1_795_824_000), Ok(true));
    let first = s.log(0, 2).unwrap();
    assert_eq!(first.entries.len(), 2);
    let next = first.next.expect("more than one page");
    let rest = s.log(next, 10).unwrap();
    assert_eq!(rest.next, None);
    assert_eq!(
        rest.entries.last().unwrap().event(),
        protocol::LogEvent::Clock {
            unix_s: 1_795_824_000
        }
    );
    assert_eq!(controller_code(error_of(s.reboot())), "cmd");

    s.rescue().expect("rescue answers ok");
    port_goes(&ev, "rescue");
    drop(s);
    assert!(lock(&sim).in_rescue());
    let (s, ev) = Session::open(Box::new(SimTransport::new(sim.clone()))).expect("reopen");
    match s.hello() {
        ControllerHello::Rescue(r) => assert_eq!(
            (r.reason.as_str(), r.fw.as_deref()),
            ("requested", Some("0.3.0"))
        ),
        other => panic!("a rescue hello was expected: {other:?}"),
    }
    s.reboot().expect("reboot answers ok");
    port_goes(&ev, "reboot");
    drop(s);
    let (s, _ev) = Session::open(Box::new(SimTransport::new(sim))).expect("reopen");
    assert!(
        s.info()
            .is_some_and(|h| h.mode.as_deref() == Some("normal"))
    );
}

/// A firmware older than 0.3.0 (or a B without its log) answers `clock` with `cmd`: the session says it cannot date
/// the log, it does not fail. `log` and `rescue` are an unknown command there.
#[test]
fn clock_on_a_firmware_without_a_log_is_not_an_error() {
    let (s, _ev, _sim) = open_sim();
    assert_eq!(s.clock(1_795_824_000), Ok(false));
    assert_eq!(controller_code(error_of(s.log(0, 10))), "cmd");
    assert_eq!(controller_code(error_of(s.rescue())), "cmd");
    assert!(s.status().is_ok(), "the session goes on");
}
