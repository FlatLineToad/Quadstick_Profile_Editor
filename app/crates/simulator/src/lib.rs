//! In-process simulated controller: the reference implementation of protocol v1
//! (`app/PROTOCOL.md`).
//!
//! It speaks the protocol line by line, exactly as the contract specifies it: the app tests and
//! the interface development are done against it, and the real firmware has to pass the same
//! conformance cases (`app/protocol/cases/*.jsonl`, §9). It does no input/output: whoever
//! uses it passes in the lines that would arrive over the serial port ([`Simulator::handle`]) and the
//! passage of time ([`Simulator::tick`]), and collects what it would answer.
//!
//! # Telemetry levels: approximate and not a reference
//!
//! The simulator's levels are **approximate and not a reference**: they are read from the staged or saved `prefs.csv`
//! (`sip_puff_threshold_soft`, `sip_puff_threshold`, and `sip_*`/`puff_*`
//! if they are not 0), in % of `fs_kpa` = 2.0, and from the `psN.*` rows of the `Preferences` sheet of the active profile.
//! It gives ±1 above
//! the soft threshold and ±2 above the hard one, without delays. The outputs come from the rows the firmware runs
//! ([`Capabilities::runs_input`](protocol::Capabilities::runs_input) and
//! [`runs_output`](protocol::Capabilities::runs_output) of [`Capabilities::v1()`](protocol::Capabilities::v1)), read like
//! the firmware reads the file (quotes, cells A to L, inputs from the non-empty cells C to J, K and L ignored, only a
//! blank line ends a mode: see `profile_csv.rs`), and run like `qs_step` runs them (`engine.rs`, held to the same
//! reference cases as the firmware: `app/protocol/function_vectors.txt`). Unlike the levels, **that part is a
//! reference**: with the same levels, joystick and lip, the engine gives the controller the firmware gives.
//!
//! Specifically:
//!
//! - the thresholds are those of the **active** `prefs.csv` (the staged one if there is one, otherwise the
//!   flash one), in % of each sensor's full scale (`hello.fs_kpa`; 2.0 kPa on the reference
//!   controller). Without `prefs.csv`, or with a value that is absent, not a number or not
//!   positive, the factory ones apply: 8 % for soft and 40 % for hard;
//! - **sensitivity is per game**: the rows of the six preferences `sip_puff_threshold_soft`,
//!   `sip_puff_threshold`, `sip_threshold_soft`, `sip_threshold`, `puff_threshold_soft` and `puff_threshold` of the
//!   `Preferences` sheet of the **active profile** override those of `prefs.csv` (like `qs_load`); a row that is not a
//!   number overrides nothing;
//! - the `Preferences` sheet of the **active profile** (the staged one if there is one, otherwise the saved one) takes precedence over
//!   all of that, sensor by sensor and direction by direction: the rows `psN.puff.soft`, `psN.puff.hard`,
//!   `psN.sip.soft` and `psN.sip.hard` (N from 1 to 4, in %); they are the profile's advanced settings (`PROTOCOL.md`
//!   §6.1). A value that is empty, not a number or not positive leaves the general one. **The other rows of
//!   the sheet (`psN.fs`, `psN.hyst`, `release`, `max`, `delay`, `joy.*`, `az.*`, the rest of the QuadStick
//!   preferences and whatever this version does not know) are accepted and stored, but do not change the
//!   simulation**: not even `psN.fs` (the full scale remains that of `hello.fs_kpa`). **The
//!   simulator is more tolerant than the firmware**: it reads row by row and skips only the row whose value is not a
//!   number, but it **does not check the range** that the firmware does require of each preference (it accepts `150`, `4` or `50.5`
//!   where the firmware would ignore the row) nor validate the order of the thresholds: it only asks for «finite and
//!   positive number». The sheet ends at the first blank line;
//!   without the `Preference,` header row there is nothing to read;
//! - the level is `+` for puff and `−` for sip, and is reached on arriving at the threshold: ±1 from the
//!   soft one, ±2 from the hard one. There is no soft delay, no hysteresis, no latching;
//! - an `*_puff` or `*_sip` input is active at level ±2 and a `*_puff_soft` or `*_sip_soft`
//!   at level ±1 (on moving to the hard one, the soft one is released); two or three mouthpiece tubes at the same level
//!   and direction are a combination (`mp_left_center_puff`...), and then the lone inputs of those tubes do not count.
//!   The joystick is always at rest: of its inputs only `center` is active (and `constant`, always). The lip, on a board
//!   that has it (`SimConfig::rev05b`), is what [`Simulator::set_lip`] says, with `lip_position_minimum` and `_maximum`
//!   and `lip_soft` as in the firmware; on the rest, at rest;
//! - each active output goes to full (the trigger at 255, an axis at ±32767): there is no proportional
//!   output;
//! - **all the modes run** (up to 16): `increment_mode` / `decrement_mode` change mode on the edge of their input, and
//!   the preferences a mode sheet sets (`sip_puff_threshold,normal,30`) count while that mode is active, the six of the
//!   sensitivity included: the levels take them from the next sample, like the firmware from the next ms. `status.mode`
//!   and the telemetry's `mode` say which one runs, from 1, like the firmware (since 2026-11-14). A change of the active
//!   profile or of `prefs.csv` starts again in mode 1, with the state at zero;
//! - the **mouse and the keyboard** run too (buttons, modifiers, keys and the movement with the speed and the curve of
//!   the active mode), but they are not in the telemetry, which only carries the XInput controller (`pad`): they come out
//!   through [`Simulator::hid`] and [`Simulator::take_mouse`];
//! - `zero` and `joycal` are answered and do nothing;
//! - **without an active profile** (§6): with the flash **without a profile** (new controller, or the deletion was saved) the
//!   controller runs the **factory profile** (`left_trigger`←`mp_left_sip`, `right_trigger`←`mp_left_puff`,
//!   `A`←`mp_center_puff_soft`, `B`←`mp_center_puff`, `X`←`mp_center_sip_soft`, `Y`←`mp_center_sip` and the
//!   left joystick ←`left`/`right`/`up`/`down`), with the thresholds of `prefs.csv`, and `status` gives
//!   `profile` `null` and `factory` `true`. With a saved profile on which `stage_rm` is done without saving, the
//!   controller stays at rest (`factory` `false`);
//! - **the simulator does not judge the profile content**: it does not simulate that an unusable saved profile (the
//!   mode 1 is not for USB, no `Profile` sheet, unrecognised file) or a missing `prefs.csv`
//!   fall back to the factory profile with `profile` = the profile name and `factory` `true`, nor that a
//!   bad preference in `prefs.csv` is reported with a `warn` `log`. It is a known difference from the
//!   firmware (`PROTOCOL.md` §6), which the conformance cases do not cover;
//! - **slots** ([`SimConfig::slots`], true by default), like `firmware/core/v1.c`: up to 5
//!   profiles (the sixth gives `space`), reserved `slots.csv`, `hello.slots` 5, `status.slot`/`slots`, the
//!   `slot` command (staged; `args` if `n` is not from 1 to 5 or the slot is empty) and the `slot` event,
//!   which comes out **before** the response to the command that causes it. The profile that runs is that of the
//!   active slot; without `slots.csv`, the first non-reserved file. `commit` saves the active slot;
//!   `revert`, a DTR edge and unplugging go back to the saved one (or, if it is empty, to the first with a
//!   profile). The side tube gesture is not measured: [`Simulator::switch_gesture`] does it;
//! - `raw` follows the rev04b, `[JOY_X, JOY_Y, PS1, PS2, REF]`, in 12-bit counts: the joystick
//!   centred (2048), `2048 + kPa · 819.2` for PS1 and PS2 (clamped to 0..=4095; a sensor that is not mounted
//!   stays at 2048) and `REF` fixed at 2658 (~0.649 of full scale).
//!
//! # The two layouts of the flash
//!
//! By default the flash has the layout of the v1 0.2.x images (an A/B pair with try before you buy, or no table:
//! [`SimConfig::partition_table`]), as the app's update flow of today expects. With [`SimConfig::loader`] it has the
//! layout of the loader A (`A | log | B | Bdata`, firmware B 0.3.0 on, `firmware/partitions/LEEME.md`):
//!
//! - every reset boots the loader A, which writes the event log (`log`, a ring in memory with what the firmware
//!   writes: `BOOT`, `B_UPDATED`, `LAUNCH_B`, `B_FAILED`, `RESCUE`, `BOOTSEL`, and B's `B_HEALTHY`, `CLOCK`,
//!   `RESCUE_REQ`) and decides with the firmware's own rule (`firmware/core/bootctl.c`) whether it launches B or stays
//!   in **rescue**: no valid B (`b_invalid`; also a B whose hash fails, [`Simulator::corrupt_b`]), three failed boots
//!   of B in a row (`b_failed`; [`Simulator::crash`], or a `-test-hang` image), or the `rescue` command
//!   (`requested`). Power-on puts the counts back to 0: B gets three new tries;
//! - the firmware B answers `hello` with `mode` `"normal"` and `loader`, and knows `log`, `clock` and `rescue`;
//! - in rescue the controller answers on another USB identity ([`Simulator::usb_pid`]) with its own `hello` and only
//!   `hello`, `log`, `bootsel` and `reboot`: no profiles, no telemetry;
//! - the BOOTSEL drive puts each UF2 in the partition whose family the table admits (the loader A's or the firmware
//!   B's of the board), and copying the table of the new layout over the old one is the migration (`boot.rs`).

use std::collections::BTreeMap;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use protocol::{
    Capabilities, ControllerFile, Fitted, Hello, LogEntry, MAX_CHUNK, MAX_LINE, PROTO_VERSION,
    Request, RescueHello, SlotDto, Telemetry, valid_name,
};
use serde::Serialize;
use serde_json::{Map, Value};

mod boot;
mod command;
mod engine;
mod evlog;
mod files;
mod loader;
mod messages;
mod profile_csv;
mod slots;
mod telemetry;

pub use boot::{BootromWrite, NEVER_BUY_HELLOS, new_layout_table};
pub use engine::{Hid, MouseMotion};
use files::Files;

/// Every how many milliseconds the controller emits a telemetry sample (100 Hz, §5).
const PERIOD_MS: u32 = 10;
/// The most samples a single [`Simulator::tick`] releases (10 s). A longer clock jump
/// (a laptop that suspends) does not fill the memory: the last ones are emitted.
const MAX_SAMPLES_PER_TICK: u32 = 1000;

/// The bench firmware's error line for a command it does not understand (§8).
const BENCH_CMD: &str = "{\"ok\":0,\"err\":\"cmd\"}\n";
/// The bench firmware's one for a line that is not JSON (§8).
const BENCH_JSON: &str = "{\"ok\":0,\"err\":\"json\"}\n";
/// The bench firmware's response to `{"cmd":"ping"}` (§8).
const BENCH_PONG: &str = "{\"ok\":1,\"pong\":1}\n";

// ---------------------------------------------------------------------------- errors

/// A protocol error (§4): the code that travels in `err` and a text for people.
#[derive(Debug)]
pub(crate) struct ProtoFailure {
    code: &'static str,
    msg: String,
}

macro_rules! constructors {
    ($($name:ident),*) => {
        impl ProtoFailure {
            $(
                pub(crate) fn $name(msg: impl Into<String>) -> Self {
                    Self { code: stringify!($name), msg: msg.into() }
                }
            )*
        }
    };
}
constructors!(line, cmd, args, name, nofile, size, crc, space, busy);

// ------------------------------------------------------------------------- responses

/// `{"id":N,"ok":true,...rest}`.
#[derive(Serialize)]
struct OkReply<T: Serialize> {
    id: u32,
    ok: bool,
    #[serde(flatten)]
    rest: T,
}

/// `{"id":N,"ok":false,"err":"...","msg":"..."}`; without `id` if it cannot be attributed to a request.
#[derive(Serialize)]
struct ErrorReply<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<u32>,
    ok: bool,
    err: &'a str,
    msg: &'a str,
}

/// The response to `hello`: that of `Hello` plus the frame limits.
#[derive(Serialize)]
struct HelloReply {
    #[serde(flatten)]
    hello: Hello,
    max_line: usize,
    max_chunk: usize,
}

/// The response to `ls` and `commit`.
#[derive(Serialize)]
struct FileList {
    files: Vec<ControllerFile>,
}

/// The response to `read`.
#[derive(Serialize)]
struct Chunk {
    data: String,
    eof: bool,
}

/// The response to `status`.
#[derive(Serialize)]
struct StatusReply {
    staged: Vec<String>,
    removed: Vec<String>,
    profile: Option<String>,
    mode: u8,
    /// The controller runs the factory profile instead of `profile` (§6).
    factory: bool,
    /// The active slot (`null` if none); absent on a controller without slots.
    #[serde(skip_serializing_if = "Option::is_none")]
    slot: Option<Option<u8>>,
    /// The 5 slots; absent on a controller without slots.
    #[serde(skip_serializing_if = "Option::is_none")]
    slots: Option<Vec<SlotDto>>,
}

/// The `slot` event: `{"ev":"slot","n":N}`.
#[derive(Serialize)]
struct SlotEvent {
    ev: &'static str,
    n: u8,
}

/// The `t` event: `{"ev":"t",...}`.
#[derive(Serialize)]
struct TelemetryEvent<'a> {
    ev: &'static str,
    #[serde(flatten)]
    t: &'a Telemetry,
}

fn line<T: Serialize>(v: &T) -> String {
    // Serializing these types cannot fail: there are no keys that are not strings, and a number that
    // is not finite comes out as `null`.
    let mut s = serde_json::to_string(v).expect("serializing a reply does not fail");
    s.push('\n');
    s
}

fn ok_reply<T: Serialize>(id: u32, rest: T) -> String {
    line(&OkReply { id, ok: true, rest })
}

fn empty(id: u32) -> String {
    ok_reply(id, Map::<String, Value>::new())
}

fn error_reply(id: Option<u32>, f: &ProtoFailure) -> String {
    line(&ErrorReply {
        id,
        ok: false,
        err: f.code,
        msg: &f.msg,
    })
}

// ------------------------------------------------------------------------ configuration

/// What the simulated controller is like.
#[derive(Debug, Clone, PartialEq)]
pub struct SimConfig {
    /// What is mounted (`hello.fitted`).
    pub fitted: Fitted,
    /// Full scale of each sensor, in kPa (`hello.fs_kpa`).
    pub fs_kpa: [f32; 4],
    /// The board (`hello.board`).
    pub board: String,
    /// The firmware version (`hello.fw`).
    pub fw: String,
    /// When the firmware was compiled (`hello.built`); `None` = `hello` does not send it.
    pub built: Option<String>,
    /// Speaks like the frozen bench firmware (§8) and not v1: `hello` gives
    /// `{"ok":0,"err":"cmd"}` without `id`, `{"cmd":"ping"}` gives `{"ok":1,"pong":1}` and any other
    /// command `cmd`. It emits no telemetry.
    pub legacy: bool,
    /// The firmware has slots (the current one): up to 5 profiles, reserved `slots.csv`, `hello.slots`,
    /// `status.slot`/`slots`, the `slot` command and event. `false` reproduces the previous firmware, with
    /// a single profile: without those fields, the second profile gives `space` and `slot` is an unknown command.
    pub slots: bool,
    /// The firmware knows the `bootsel` command and the 1200-baud touch (`hello.bootsel`, 0.2.0 on). `false`
    /// reproduces a v1 firmware older than 0.2.0: `bootsel` is an unknown command.
    pub bootsel: bool,
    /// The flash has the partition table (0.2.0 on): `hello.part` is `"A"` at first. `false` is a v1 older than 0.2.0,
    /// programmed at the start of the flash: no `part`, and an update copies the table first. With
    /// [`loader`](Self::loader) it does not count: that layout always has its table.
    pub partition_table: bool,
    /// The flash has the layout of the loader A (`A | log | B | Bdata`, firmware B 0.3.0 on), with A of this version
    /// (`hello.loader`, `"0.1.0"`) and `fw` as the firmware B (a version such as `"0.3.0"`: A reads it from the image;
    /// a text that is not a version is an image without one). `None` (the default): the layout of the 0.2.x images,
    /// as [`partition_table`](Self::partition_table) says. Ignored with [`legacy`](Self::legacy), which knows no table.
    pub loader: Option<String>,
    /// With [`loader`](Self::loader): partition B is empty, so A stays in rescue (`b_invalid`, `fw` null) from the first
    /// boot.
    pub b_empty: bool,
    /// Without [`loader`](Self::loader): the store comes back **empty** from the move to the layout of the loader A (when
    /// the bootrom takes the new partition table), as on a board whose store did not survive the move; it is for the
    /// app's offer to give the profiles back from its backup. `false` (the default): the store survives the move, as the
    /// rev05b's did on 2026-11-28.
    pub store_lost_in_move: bool,
}

impl Default for SimConfig {
    /// The rev04b bench board: sensors 1 and 2 mounted, joystick, no lip; full scales
    /// 2, 2, 6 and 16 kPa.
    fn default() -> Self {
        Self {
            fitted: Fitted {
                ps: [true, true, false, false],
                lip: false,
                joy: true,
                in_jack: false,
            },
            fs_kpa: [2.0, 2.0, 6.0, 16.0],
            board: "rev04b".into(),
            fw: "sim".into(),
            built: None,
            legacy: false,
            slots: true,
            bootsel: true,
            partition_table: true,
            loader: None,
            b_empty: false,
            store_lost_in_move: false,
        }
    }
}

/// The profile the engine runs: the active one or, with no active or saved profile, the factory one (§6).
fn engine_profile(files: &Files) -> Option<&[u8]> {
    match files.profile() {
        Some((_, data)) => Some(data),
        None if files.at_factory() => Some(telemetry::FACTORY_PROFILE.as_bytes()),
        None => None,
    }
}

/// The engine's mode (from 0) as the protocol counts it, from 1.
fn mode_number(mode: usize) -> u8 {
    u8::try_from(mode + 1).unwrap_or(u8::MAX)
}

impl SimConfig {
    /// The rev05b (ordered on 2026-11-10), as its firmware announces itself: the four sensors (MPXV7002, 2 kPa of full
    /// scale), the lip by the middle minijack and the joystick.
    pub fn rev05b() -> Self {
        Self {
            fitted: Fitted {
                ps: [true; 4],
                lip: true,
                joy: true,
                in_jack: true,
            },
            fs_kpa: [2.0; 4],
            board: "rev05b".into(),
            ..Self::default()
        }
    }

    /// The simulated controller of a board, by the name `hello.board` gives it: `rev04b` (the [default](Self::default))
    /// or `rev05b`. `None` for any other.
    pub fn for_board(name: &str) -> Option<Self> {
        match name {
            "rev04b" => Some(Self::default()),
            "rev05b" => Some(Self::rev05b()),
            _ => None,
        }
    }
}

/// The bytes of the profile and of the `prefs.csv` an engine was built from (each `None` if there was none).
type EngineFiles = (Option<Vec<u8>>, Option<Vec<u8>>);

/// What is staged, as `status` gives it: files **written** (`staged`) and **deleted**
/// (`removed`), with their active name and sorted like `ls`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Staged {
    pub written: Vec<String>,
    pub deleted: Vec<String>,
}

// -------------------------------------------------------------------------- simulator

/// The simulated controller. See the crate documentation.
#[derive(Debug)]
pub struct Simulator {
    cfg: SimConfig,
    /// The USB serial number of its port ([`Simulator::usb_serial`]): the chip's unique id on a board.
    serial: Option<String>,
    caps: Capabilities,
    files: Files,
    /// Telemetry is on (`stream`).
    stream: bool,
    /// State of the DTR line: the port starts closed.
    dtr: bool,
    /// The controller has power (is plugged into USB). Without it, it neither answers nor emits anything.
    powered: bool,
    /// The flash and the bootrom: which image runs (or the BOOTSEL drive), the partitions and the trial.
    boot: boot::Boot,
    /// Pressure of each sensor, in kPa (+ puff, − sip).
    pressure: [f32; 4],
    /// Lip position, from 0 to 1 ([`set_lip`](Self::set_lip)).
    lip: f32,
    /// Instant of the last sample emitted (or skipped), in ms since boot.
    clock_ms: u32,
    /// The engine of the active profile's rows, with its state.
    engine: engine::Engine,
    /// The profile and the `prefs.csv` the engine was built with; `None` if it has to be built (a new controller, or
    /// power has just returned).
    engine_files: Option<EngineFiles>,
    /// The thresholds of the levels in each mode of the engine (one, the profile's, if it has no modes).
    thresholds: Vec<telemetry::Thresholds>,
    /// How many times the controller has rebooted ([`reboots`](Self::reboots)).
    reboots: u32,
    /// How many of the next `log` requests answer `busy` ([`fail_next_logs`](Self::fail_next_logs)).
    log_busy: u32,
}

/// The USB serial number of the simulated controller's port until [`Simulator::set_usb_serial`] changes it: on a board
/// it is the chip's unique id, 16 hexadecimal digits.
pub const SIM_SERIAL: &str = "51A0000000000001";

impl Simulator {
    /// A freshly plugged-in controller: empty flash, nothing staged, `stream` off, DTR low and
    /// the clock at 0.
    pub fn new(c: SimConfig) -> Self {
        Self {
            files: Files::new(c.slots),
            // The bench firmware is programmed without a partition table and knows nothing of `bootsel`.
            boot: boot::Boot::new(
                &c.board,
                &c.fw,
                c.bootsel && !c.legacy,
                c.partition_table && !c.legacy,
                c.loader.as_deref().filter(|_| !c.legacy),
                c.b_empty,
            ),
            cfg: c,
            serial: Some(SIM_SERIAL.to_owned()),
            caps: Capabilities::v1(),
            stream: false,
            dtr: false,
            powered: true,
            pressure: [0.0; 4],
            lip: 0.0,
            clock_ms: 0,
            engine: engine::Engine::default(),
            engine_files: None,
            thresholds: vec![telemetry::Thresholds::from_prefs(None, None, &[])],
            reboots: 0,
            log_busy: 0,
        }
    }

    /// Handles a line that arrives over the port and returns the lines the controller answers,
    /// each with its `\n`. It accepts the line with its `\n`, with `\r\n` or with no terminator (counts
    /// as if it had one); empty ones are ignored. If the text has several lines, it handles them
    /// in order.
    ///
    /// The checks follow the precedence of PROTOCOL.md §4: `line`, `cmd`, `args` of the
    /// request alone, `name` and, lastly, the state errors of each command.
    ///
    /// An [unplugged](Self::unplug) controller answers nothing.
    pub fn handle(&mut self, text: &str) -> Vec<String> {
        if !self.plugged_in() {
            return Vec::new();
        }
        // Whatever was pending (the `slot` event of a rising DTR edge) comes out first.
        let mut output = self.events();
        for l in text.split_inclusive('\n') {
            let reply = self.handle_one(l);
            // The events caused by the command come out before its response, as in the firmware.
            output.extend(self.events());
            output.extend(reply);
        }
        output
    }

    /// The lines of the pending `slot` events.
    fn events(&mut self) -> Vec<String> {
        self.files
            .take_events()
            .into_iter()
            .map(|n| line(&SlotEvent { ev: "slot", n }))
            .collect()
    }

    /// What the side tube gesture does (holding the puff): moves to the next slot with a
    /// profile, wrapping from 5 to 1 and skipping empty ones, **saves it** (it survives `revert`, DTR
    /// and unplugging) and returns the `slot` event. Without `slots.csv`, without another slot with a profile, without
    /// slots ([`SimConfig::slots`]) or unplugged it does nothing and returns nothing. It is a test
    /// aid: the simulator does not measure the gesture, and **does not look at the port state** (DTR or `stream`):
    /// it returns the event even if the port is closed, and what is done with it is up to the caller.
    pub fn switch_gesture(&mut self) -> Vec<String> {
        if !self.plugged_in() || self.legacy() || self.boot.in_rescue() {
            return Vec::new();
        }
        self.files.advance_slot();
        self.events()
    }

    fn handle_one(&mut self, raw: &str) -> Option<String> {
        let without_break = raw.strip_suffix('\n').unwrap_or(raw);
        let l = without_break.strip_suffix('\r').unwrap_or(without_break);
        if l.is_empty() {
            return None;
        }
        if self.legacy() {
            return Some(Self::bench(l));
        }

        // 1. `line`: more than 1024 bytes counting the `\n` (even if absent), or not a JSON object.
        if raw.len() + usize::from(!raw.ends_with('\n')) > MAX_LINE {
            return Some(error_reply(
                None,
                &ProtoFailure::line(messages::line_too_long()),
            ));
        }
        let requested = match serde_json::from_str::<Value>(l) {
            Ok(Value::Object(m)) => m,
            Ok(_) => {
                return Some(error_reply(
                    None,
                    &ProtoFailure::line(messages::LINE_NOT_OBJECT),
                ));
            }
            Err(e) => {
                return Some(error_reply(
                    None,
                    &ProtoFailure::line(messages::line_not_json(&e)),
                ));
            }
        };
        let id = command::id_of(&requested);

        // 2. `cmd`.
        let cmd = match requested.get("cmd") {
            None => {
                return Some(error_reply(
                    id,
                    &ProtoFailure::cmd(messages::MISSING_COMMAND),
                ));
            }
            Some(Value::String(c)) if command::is_command(c, self.knows()) => c.as_str(),
            Some(Value::String(c)) => {
                return Some(error_reply(
                    id,
                    &ProtoFailure::cmd(messages::unknown_command(c)),
                ));
            }
            Some(_) => {
                return Some(error_reply(
                    id,
                    &ProtoFailure::cmd(messages::CMD_NOT_STRING),
                ));
            }
        };

        // 3. `args` of the request alone. An `id` that is invalid goes here, and comes out without `id`.
        let Some(id) = id else {
            return Some(error_reply(None, &ProtoFailure::args(messages::INVALID_ID)));
        };
        let request = match command::read(cmd, &requested) {
            Ok(p) => p,
            Err(f) => return Some(error_reply(Some(id), &f)),
        };

        // 4. `name`.
        if let Some(n) = command::name_of(&request)
            && !valid_name(n)
        {
            return Some(error_reply(
                Some(id),
                &ProtoFailure::name(messages::invalid_name(n)),
            ));
        }

        // 5. What depends on the state.
        Some(match self.run(id, request) {
            Ok(reply) => reply,
            Err(f) => error_reply(Some(id), &f),
        })
    }

    /// What the running image knows, for the commands it accepts.
    fn knows(&self) -> command::Knows {
        command::Knows {
            rescue_mode: self.boot.in_rescue(),
            slots: self.cfg.slots,
            bootsel: self.boot.knows_bootsel(),
            log: self.boot.has_log(),
            rescue: self.boot.knows_rescue(),
        }
    }

    /// It speaks like the bench firmware ([`SimConfig::legacy`]): until a v1 image is installed over it.
    fn legacy(&self) -> bool {
        self.cfg.legacy && self.boot.runs_first_image()
    }

    /// What the bench firmware answers (§8). It carries no `id` and `ok` is a number.
    fn bench(l: &str) -> String {
        match serde_json::from_str::<Value>(l) {
            Ok(Value::Object(m)) if m.get("cmd").and_then(Value::as_str) == Some("ping") => {
                BENCH_PONG.to_owned()
            }
            Ok(Value::Object(_)) => BENCH_CMD.to_owned(),
            _ => BENCH_JSON.to_owned(),
        }
    }

    fn run(&mut self, id: u32, p: Request) -> Result<String, ProtoFailure> {
        Ok(match p {
            Request::Hello => {
                if let Some(r) = self.boot.rescue() {
                    return Ok(ok_reply(
                        id,
                        RescueHello {
                            proto: PROTO_VERSION,
                            board: self.cfg.board.clone(),
                            loader: r.loader.to_owned(),
                            fw: r.fw.map(str::to_owned),
                            reason: r.reason.to_owned(),
                            max_line: MAX_LINE as u32,
                            max_chunk: MAX_CHUNK as u32,
                        },
                    ));
                }
                let loader = self.boot.loader().map(str::to_owned);
                let reply = ok_reply(
                    id,
                    HelloReply {
                        hello: Hello {
                            proto: PROTO_VERSION,
                            fw: self.boot.fw().to_owned(),
                            board: self.cfg.board.clone(),
                            fitted: self.cfg.fitted,
                            fs_kpa: self.cfg.fs_kpa,
                            built: self.cfg.built.clone(),
                            slots: self.cfg.slots.then_some(slots::N_SLOTS as u8),
                            bootsel: self.boot.knows_bootsel(),
                            // Launched by the loader A: `mode` and `loader` go together.
                            mode: loader.is_some().then(|| "normal".to_owned()),
                            loader,
                            part: self.boot.part(),
                            trial: self.boot.on_trial(),
                        },
                        max_line: MAX_LINE,
                        max_chunk: MAX_CHUNK,
                    },
                );
                // The image on trial buys itself (or the watchdog brings the previous one back) after answering.
                if self.boot.after_hello() {
                    self.restart();
                }
                reply
            }
            Request::Ls => ok_reply(
                id,
                FileList {
                    files: self.files.list(),
                },
            ),
            Request::Read { name, off, len } => {
                let (data, eof) = self.files.read(&name, off, len)?;
                ok_reply(
                    id,
                    Chunk {
                        data: STANDARD.encode(data),
                        eof,
                    },
                )
            }
            Request::StageBegin { name, size, crc } => {
                self.files.begin(&name, size, crc)?;
                empty(id)
            }
            Request::StageData { name, off, data } => {
                self.files.chunk(&name, off, &data)?;
                empty(id)
            }
            Request::StageEnd { name } => {
                self.files.finish(&name)?;
                empty(id)
            }
            Request::StageRm { name } => {
                self.files.remove(&name)?;
                empty(id)
            }
            Request::Status => {
                let prov = self.files.staged();
                ok_reply(
                    id,
                    StatusReply {
                        staged: prov.written,
                        removed: prov.deleted,
                        profile: self.files.profile().map(|(n, _)| n.to_owned()),
                        mode: self.active_mode(),
                        factory: self.files.at_factory(),
                        slot: self.files.active_slot(),
                        slots: self.files.slot_table(),
                    },
                )
            }
            Request::Commit => ok_reply(
                id,
                FileList {
                    files: self.files.commit()?,
                },
            ),
            Request::Revert => {
                self.files.revert();
                empty(id)
            }
            Request::Stream { on } => {
                self.stream = on;
                empty(id)
            }
            // They only request the operation; the simulator's pressure is exact and has no drift.
            Request::Zero | Request::Joycal => empty(id),
            // Staged, like a `stage_end`: not saved until the `commit` (§3, `slot`).
            Request::Slot { n } => {
                if !self.files.set_slot(n, false) {
                    return Err(ProtoFailure::args(command::SLOT_ERROR));
                }
                empty(id)
            }
            // The reply goes out first: the reboot into BOOTSEL happens on the next `tick` (or when the port closes).
            Request::Bootsel => {
                self.boot.request_bootsel();
                empty(id)
            }
            // `command::is_command` lets it through only with the event log, which is readable here unless a test asked
            // for `busy` ([`Simulator::fail_next_logs`]).
            Request::Log { .. } if self.log_busy > 0 => {
                self.log_busy -= 1;
                return Err(ProtoFailure::busy(messages::LOG_UNREADABLE));
            }
            Request::Log { from, n } => match self.boot.log_page(from, usize::from(n)) {
                Some(page) => ok_reply(id, page),
                None => return Err(ProtoFailure::cmd(messages::unknown_command("log"))),
            },
            // B writes `CLOCK` before the reply, as the firmware does.
            Request::Clock { time } => {
                self.boot.clock(time);
                empty(id)
            }
            // Like `bootsel`: the reply goes out first, and the reset happens on the next `tick` (or when the port
            // closes).
            Request::Rescue => {
                self.boot.request_rescue();
                empty(id)
            }
            Request::Reboot => {
                self.boot.request_reboot();
                empty(id)
            }
        })
    }

    /// Advances the clock to `now_ms` (milliseconds since the controller booted) and
    /// returns the telemetry for that time: with `stream` on, one `t` event for every
    /// 10 ms elapsed since the previous sample (or since boot), with its `t`. The
    /// clock advances even if `stream` is off, so when it is turned on there is no backlog
    /// to release all at once.
    ///
    /// A clock that goes backwards is re-anchored without emitting anything. A jump of more than 10 s
    /// emits only the last 10 s of samples. No telemetry in [`SimConfig::legacy`] mode nor
    /// with the controller [unplugged](Self::unplug).
    pub fn tick(&mut self, now_ms: u32) -> Vec<String> {
        if self.boot.settle() {
            self.restart();
        }
        if self.legacy() || !self.plugged_in() {
            return Vec::new();
        }
        let elapsed = now_ms.wrapping_sub(self.clock_ms);
        if elapsed > u32::MAX / 2 {
            self.clock_ms = now_ms;
            return Vec::new();
        }
        let mut samples = elapsed / PERIOD_MS;
        // The running image's own clock (the `ms` of its log entries, B's 30 s of stability).
        self.boot.advance(samples * PERIOD_MS);
        // In A's rescue there is no telemetry (and no `stream` to turn it on).
        if !self.stream || self.boot.in_rescue() {
            self.clock_ms = self.clock_ms.wrapping_add(samples * PERIOD_MS);
            return Vec::new();
        }
        if samples > MAX_SAMPLES_PER_TICK {
            self.clock_ms = self
                .clock_ms
                .wrapping_add((samples - MAX_SAMPLES_PER_TICK) * PERIOD_MS);
            samples = MAX_SAMPLES_PER_TICK;
        }
        let profile = engine_profile(&self.files);
        let prefs = self.files.prefs();
        // The engine is rebuilt when the active profile or `prefs.csv` changes, or after a power cut (its state, like the
        // controller's, starts from zero), and with it the thresholds of each mode.
        let built = self
            .engine_files
            .as_ref()
            .is_some_and(|(p, q)| p.as_deref() == profile && q.as_deref() == prefs);
        if !built {
            self.engine = engine::Engine::from_files(profile, prefs, &self.caps);
            self.engine_files = Some((profile.map(<[u8]>::to_vec), prefs.map(<[u8]>::to_vec)));
            self.thresholds = (0..self.engine.modes().max(1))
                .map(|m| {
                    telemetry::Thresholds::from_prefs(prefs, profile, self.engine.sensitivity(m))
                        .with_profile(profile)
                })
                .collect();
        }
        let mut model = telemetry::sample(&self.cfg.fitted, &self.cfg.fs_kpa, &self.pressure);
        // The lip only where it is fitted, with the three decimals the firmware sends.
        let lip = if self.cfg.fitted.lip { self.lip } else { 0.0 };
        model.lip = (lip * 1000.0).round() / 1000.0;
        (0..samples)
            .map(|_| {
                self.clock_ms = self.clock_ms.wrapping_add(PERIOD_MS);
                model.t = self.clock_ms;
                // The levels with the thresholds of the mode that is active (a mode change counts from the next sample,
                // like the firmware, which applies them from the next ms).
                model.lvl = telemetry::levels(
                    &self.thresholds[self.engine.mode()],
                    &self.cfg.fitted,
                    &self.cfg.fs_kpa,
                    &self.pressure,
                );
                // The joystick is not simulated: at rest.
                model.pad = self
                    .engine
                    .step(&model.lvl, [0.0; 2], model.lip, self.clock_ms);
                // The mode after the step, like the firmware: the sample that changes mode already says the new one.
                model.mode = mode_number(self.engine.mode());
                line(&TelemetryEvent { ev: "t", t: &model })
            })
            .collect()
    }

    /// The mode that runs, from 1, as `status` gives it: the engine's if it was built from the active profile and
    /// `prefs.csv`; if they changed (or power has just returned), 1, because the next sample rebuilds the engine and it
    /// starts in mode 1.
    fn active_mode(&self) -> u8 {
        let current = self.engine_files.as_ref().is_some_and(|(p, q)| {
            p.as_deref() == engine_profile(&self.files) && q.as_deref() == self.files.prefs()
        });
        if current {
            mode_number(self.engine.mode())
        } else {
            1
        }
    }

    /// Sets the pressure measured by sensor `PS(sensor)` (1 to 4), in kPa: + puff, − sip. Whatever
    /// is not a number (NaN, infinity) is taken as 0. A sensor that is not mounted can be set, but
    /// the telemetry sends 0.
    ///
    /// # Panics
    ///
    /// If `sensor` is not between 1 and 4.
    pub fn set_pressure(&mut self, sensor: u8, kpa: f32) {
        assert!(
            (1..=4).contains(&sensor),
            "the sensor is 1 to 4 and {sensor} was requested"
        );
        self.pressure[usize::from(sensor) - 1] = if kpa.is_finite() { kpa } else { 0.0 };
    }

    /// Sets the lip position, from 0 (at rest) to 1 (the end of its travel), like the telemetry's `lip`: what is out of
    /// range is brought to it, and what is not a number (NaN, infinity) is taken as 0. On a board without a lip
    /// (`fitted.lip` false) it can be set, but the telemetry sends 0 and the profile sees the lip at rest.
    pub fn set_lip(&mut self, position: f32) {
        self.lip = if position.is_finite() {
            position.clamp(0.0, 1.0)
        } else {
            0.0
        };
    }

    /// Power is cut: RAM is lost (what is staged and the file in progress, as with a
    /// `revert`, and the state of the profile: toggles, the active mode, what the mouse and the keyboard give and the
    /// movement not collected), `stream` is left off and the port closed. The flash is kept. Until
    /// [`plug_in`](Self::plug_in) is called again, the controller neither answers ([`handle`](Self::handle)) nor
    /// emits telemetry ([`tick`](Self::tick)).
    pub fn unplug(&mut self) {
        // When power returns the controller boots with the flash and the saved slot, without notifying.
        self.lose_ram();
        self.dtr = false;
        self.powered = false;
        self.boot.power_off();
    }

    /// The controller reboots with power on (a new image, the bootrom bringing the previous one back, BOOTSEL, the
    /// rescue of the loader A and back, a crash): what is in RAM is lost, as on [`unplug`](Self::unplug), the flash is
    /// kept, and the port opened before is gone ([`reboots`](Self::reboots)).
    fn restart(&mut self) {
        self.reboots = self.reboots.wrapping_add(1);
        self.lose_ram();
        // The port that was open went with the old USB device; the next one starts closed.
        self.dtr = false;
    }

    /// What is in RAM is lost: what is staged, `stream` and the state of the profile.
    fn lose_ram(&mut self) {
        self.files.start();
        self.stream = false;
        // And the profile starts again from zero, even if it is the same one: the next sample builds the engine again.
        self.engine = engine::Engine::default();
        self.engine_files = None;
    }

    /// Power returns. The state is the one [`unplug`](Self::unplug) left: only the
    /// flash, with `stream` off and the port closed. The image that boots normally runs; with no image, the
    /// bootrom (the BOOTSEL drive). Plugging in a controller that already is does nothing.
    pub fn plug_in(&mut self) {
        if !self.powered {
            self.powered = true;
            self.boot.power_on(false);
        }
    }

    /// Unplugs the controller (if it was plugged in) and plugs it back in **holding BOOTSEL**: the bootrom runs and its
    /// drive appears, whatever the flash holds.
    pub fn plug_in_holding_bootsel(&mut self) {
        if self.powered {
            self.unplug();
        }
        self.powered = true;
        self.boot.power_on(true);
    }

    /// The controller's serial port is there: it has power and runs an image (not the bootrom). `true` on a new
    /// controller and after [`plug_in`](Self::plug_in) (if it has an image); `false` after
    /// [`unplug`](Self::unplug) and in BOOTSEL.
    pub fn plugged_in(&self) -> bool {
        self.powered && self.boot.port_up()
    }

    /// The controller is in BOOTSEL: it has power and the bootrom's drive is there (or is about to appear: a `bootsel`
    /// whose reply has just gone out).
    pub fn in_bootsel(&self) -> bool {
        self.powered && self.boot.in_bootrom()
    }

    /// The host opens the port at 1200 baud and closes it: a firmware that knows `bootsel` reboots into BOOTSEL.
    /// `true` if it did (a firmware older than 0.2.0, or no port, does nothing).
    pub fn touch_1200(&mut self) -> bool {
        if !self.plugged_in() {
            return false;
        }
        let done = self.boot.touch_1200();
        if done {
            self.restart();
            self.dtr = false;
        }
        done
    }

    /// A file copied to the BOOTSEL drive: what the bootrom does with it ([`BootromWrite`]). The data partition (the
    /// profiles) is never touched, except with [`SimConfig::store_lost_in_move`]: then the new partition table that moves
    /// the old layout to the loader A's leaves the store empty.
    pub fn bootrom_write(&mut self, uf2: &[u8]) -> BootromWrite {
        if !self.powered {
            return BootromWrite::NoDrive;
        }
        if self.boot.settle() {
            self.restart();
        }
        let was_old = !self.boot.has_new_layout();
        let r = self.boot.write(uf2);
        if r == BootromWrite::Accepted {
            if was_old && self.boot.has_new_layout() && self.cfg.store_lost_in_move {
                self.erase_store();
            }
            self.restart();
            self.dtr = false;
        }
        r
    }

    /// The port's DTR line changes to `active`. **Any edge** (rising when opening the
    /// port, falling when closing it) is equivalent to `revert` and to turning `stream` off (§1); setting the
    /// value it already had is not an edge and does nothing. The port starts closed (DTR low).
    ///
    /// The slot goes back to the saved one. If it changes, its `slot` event **does not come out here** (this function does not
    /// return lines): on a rising edge it goes ahead of whatever the next
    /// [`handle`](Self::handle) answers, alongside a response that is not its own, so clients have to
    /// match responses by `id` and not by position; on a falling edge it is lost with the port.
    pub fn dtr(&mut self, active: bool) {
        if !active && self.boot.settle() {
            // The host closed the port after the reply to `bootsel`: the controller reboots into BOOTSEL.
            self.restart();
            self.dtr = false;
            return;
        }
        if active != self.dtr {
            self.dtr = active;
            // A's rescue holds no profiles: nothing to discard.
            if self.boot.in_rescue() {
                return;
            }
            self.files.revert();
            self.stream = false;
            // The slot goes back to the saved one. With the port just opened, its event comes out with what
            // the controller answers next; with the port closed, it is lost.
            if !active {
                self.files.take_events();
            }
        }
    }

    /// The next `commit` that has something to write answers `busy` and **changes nothing**: not the
    /// flash, nor what is staged, nor the file in progress, which can be continued (`PROTOCOL.md` §3). A
    /// `commit` with nothing staged writes nothing, cannot fail, discards the file in progress and does not
    /// consume this notice.
    pub fn fail_next_commit(&mut self) {
        self.files.fail_next_commit();
    }

    /// The next `commit` that has something to write answers `ok` **without writing anything**: it brings the previous flash list,
    /// and the flash, what is staged and the file in progress stay as they were («silent commit»). A real controller should not
    /// do this; it serves to check that the app does not consider saved what the controller did not save. A `commit` with nothing staged
    /// does not consume this notice.
    pub fn fake_next_commit(&mut self) {
        self.files.fake_next_commit();
    }

    /// The next `n` `log` requests answer `busy` and change nothing, as a firmware that could not read its event log
    /// (`PROTOCOL.md` §3, `log`). The ones after them answer as usual.
    pub fn fail_next_logs(&mut self, n: u32) {
        self.log_busy = n;
    }

    /// The store is erased: no file, no slot and nothing staged, as on a board whose store did not survive moving to
    /// the layout of the loader A (on the rev05b it did, bench of 2026-11-28; this is for the app's offer to restore the
    /// profiles from its backup). Neither the images nor the event log are touched.
    pub fn erase_store(&mut self) {
        self.files = Files::new(self.cfg.slots);
    }

    /// What is saved in the flash: name (with the capitalisation it was written with) and contents.
    pub fn flash(&self) -> &BTreeMap<String, Vec<u8>> {
        self.files.flash()
    }

    /// What is staged, the same as `status` would give in `staged` and `removed`.
    pub fn staged(&self) -> Staged {
        self.files.staged()
    }

    /// The USB identity of the controller's serial port: [`protocol::USB_PID`] for its firmware (B, or a v1 before the
    /// loader A), [`protocol::USB_PID_RESCUE`] in the rescue mode of the loader A, `None` with no port (no power, or
    /// BOOTSEL). The VID is always [`protocol::USB_VID`].
    pub fn usb_pid(&self) -> Option<u16> {
        if self.powered {
            self.boot.usb_pid()
        } else {
            None
        }
    }

    /// The USB serial number of its port, the same in every identity (the chip's unique id): [`SIM_SERIAL`] unless
    /// [`Simulator::set_usb_serial`] changed it.
    pub fn usb_serial(&self) -> Option<String> {
        self.serial.clone()
    }

    /// Another serial number for its port: to stand for another unit of the same board (or `None`, a system that does
    /// not say it). It counts from the next time the port is opened.
    pub fn set_usb_serial(&mut self, serial: Option<&str>) {
        self.serial = serial.map(str::to_owned);
    }

    /// The controller is in the rescue mode of the loader A (with power).
    pub fn in_rescue(&self) -> bool {
        self.powered && self.boot.in_rescue()
    }

    /// How many times the controller has rebooted with power on since it was created (BOOTSEL, a new image, `rescue`,
    /// `reboot`, a crash, the bootrom bringing an image back). Each one enumerates its USB device again: a port opened
    /// before it is gone, even if a port with the same identity is there again, and `link::SimTransport` fails then, as
    /// a real port would. Unplugging and plugging in is not counted: a transport kept across it serves again, as it
    /// always has in the simulator.
    pub fn reboots(&self) -> u32 {
        self.reboots
    }

    /// The running firmware hangs now and the watchdog resets the chip (only with the loader A's layout,
    /// [`SimConfig::loader`]): A counts a failed boot of B if B had not run 30 s yet ([`tick`](Self::tick)), launches
    /// it again, and after the third in a row stays in rescue (`b_failed`). In rescue it is A that resets, and it stays
    /// in rescue. `false` (and nothing happens) without power, in BOOTSEL or in the old layout.
    pub fn crash(&mut self) -> bool {
        if !self.powered || !self.boot.crash() {
            return false;
        }
        self.restart();
        self.dtr = false;
        true
    }

    /// The firmware B in its partition stops passing its hash check, as one copied with a bit flipped
    /// (`firmware/tools/v1_update.py --corrupt`): from the next boot, A finds its hash wrong, does not launch it and
    /// stays in rescue (`b_invalid`, `fw` null, `check` `bad_hash` in the log), until another B is copied. Only with
    /// the loader A's layout.
    pub fn corrupt_b(&mut self) {
        self.boot.corrupt_b();
    }

    /// The next firmware B copied to the BOOTSEL drive arrives with a bit flipped: the bootrom writes it (its blocks and
    /// family are right), but A finds its hash wrong and does not launch it, so the controller comes up in rescue
    /// (`b_invalid`, `fw` null) instead of with the new B: an update that does not start. The one after it is good
    /// again. Only with the loader A's layout.
    pub fn corrupt_next_b(&mut self) {
        self.boot.corrupt_next_b();
    }

    /// The next loader A copied to the BOOTSEL drive arrives broken (an update of A cut halfway): the bootrom writes it,
    /// but on booting it finds no valid image in partition A and boots the firmware B itself, so B answers `hello`
    /// without `mode` nor `loader`. Only with the loader A's layout.
    pub fn corrupt_next_a(&mut self) {
        self.boot.corrupt_next_a();
    }

    /// The event log in the flash, oldest first, as `log` gives it. Empty in the old layout (0.2.x and earlier have
    /// none).
    pub fn event_log(&self) -> Vec<LogEntry> {
        self.boot.log_entries()
    }

    /// What the controller sends through its HID mouse buttons and keyboard after the last telemetry sample. The
    /// telemetry does not carry it (`PROTOCOL.md` §5): this is the only way to see it. The profile runs once per
    /// sample, so it only changes while `stream` is on and [`tick`](Self::tick) emits samples.
    pub fn hid(&self) -> Hid {
        self.engine.hid()
    }

    /// Collects the mouse movement accumulated since the last call (or since the profile was loaded), as the firmware
    /// does for each mouse report: counts and notches, keeping the fraction for the next one. Like [`hid`](Self::hid),
    /// it only accumulates while telemetry samples are emitted.
    pub fn take_mouse(&mut self) -> MouseMotion {
        self.engine.take_mouse()
    }
}
