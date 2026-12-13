//! Protocol v1 messages and their codec (PROTOCOL.md §1 and §3).
//!
//! `encode` writes a request; `decode` reads everything the controller sends (replies and
//! events). Fields the receiver does not know are ignored, in both directions, and the
//! order of the keys is not part of the contract.
//!
//! Each reply has a typed constructor that reads the field map of
//! [`Incoming::Reply`]: [`ControllerHello::from`] (`hello`, the firmware B's [`Hello`] or the rescue mode's
//! [`RescueHello`]), [`ControllerFile::list_from`] (`ls` and `commit`), [`ReadChunk::from`] (`read`),
//! [`StagedStatus::from`] (`status`) and [`LogPage::from`] (`log`).

use std::fmt;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::MAX_LINE;

// ------------------------------------------------------------------------------- errors

/// Why a line could not be written or read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameError {
    /// The line is longer than [`MAX_LINE`] bytes counting the `\n`.
    LineTooLong,
    /// The line is empty: the receiver ignores them (§1), so whoever reads lines can skip it.
    EmptyLine,
    /// Not JSON.
    NotJson(String),
    /// It is JSON but not shaped like a protocol message (a missing field or one of another type), or the reply does
    /// not fit what was asked: which, as data ([`FrameShape`]).
    Shape(FrameShape),
    /// An `ev` event that this crate does not know. It is simply ignored: events can be added without
    /// changing `proto` (§1).
    UnknownEvent(String),
}

impl fmt::Display for FrameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::LineTooLong => write!(f, "the line is over {MAX_LINE} bytes"),
            Self::EmptyLine => write!(f, "empty line"),
            Self::NotJson(e) => write!(f, "not JSON: {e}"),
            Self::Shape(e) => write!(f, "malformed message: {e}"),
            Self::UnknownEvent(ev) => write!(f, "unknown event: {ev}"),
        }
    }
}

impl std::error::Error for FrameError {}

/// What is wrong with a line that is JSON but not a protocol message, or with a reply that does not fit what was
/// asked (translations plan D-10: each one its own code, so the screen writes it). The [`fmt::Display`] text, in
/// English, is for the log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameShape {
    /// A field is missing or has another type (serde's text, in English: for the log).
    Malformed(String),
    /// A CRC that is not 8 lowercase hexadecimal digits (the value received).
    CrcBadFormat(String),
    /// A CRC that cannot be read as a number (the value and the parser's text).
    CrcInvalid(String, String),
    /// The line is not a JSON object.
    NotObject,
    /// `ev` is not a string.
    EvNotString,
    /// `ok` is a number other than 0 or 1.
    OkNot0Or1,
    /// `ok` is neither a boolean nor a number.
    OkNotBool,
    /// Neither `ev` nor `ok`.
    NoEvNoOk,
    /// `id` is not a `u32`.
    IdNotU32,
    /// An error reply without `err`.
    ErrorWithoutErr,
    /// The controller returned a chunk of more than 512 bytes.
    ChunkTooBig,
    /// The controller returned a file of more than 64 KiB.
    FileTooBigDevice,
    /// The controller returned an empty chunk without reaching the end.
    EmptyChunk,
    /// The file to send is too large (it does not fit a `u32`).
    FileTooBigLocal,
}

impl fmt::Display for FrameShape {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(e) => f.write_str(e),
            Self::CrcBadFormat(s) => {
                write!(f, "crc {s:?}: must be 8 lowercase hexadecimal digits")
            }
            Self::CrcInvalid(s, e) => write!(f, "crc {s:?}: {e}"),
            Self::NotObject => f.write_str("the line is not a JSON object"),
            Self::EvNotString => f.write_str("`ev` is not a string"),
            Self::OkNot0Or1 => f.write_str("`ok` is neither 0 nor 1"),
            Self::OkNotBool => f.write_str("`ok` is not a boolean"),
            Self::NoEvNoOk => f.write_str("neither `ev` nor `ok`"),
            Self::IdNotU32 => f.write_str("`id` is not a u32"),
            Self::ErrorWithoutErr => f.write_str("error reply without `err`"),
            Self::ChunkTooBig => {
                f.write_str("the controller returned a chunk of more than 512 bytes")
            }
            Self::FileTooBigDevice => {
                f.write_str("the controller returned a file of more than 64 KiB")
            }
            Self::EmptyChunk => {
                f.write_str("the controller returned an empty chunk without reaching the end")
            }
            Self::FileTooBigLocal => f.write_str("the file is too big"),
        }
    }
}

/// An `ok:false` reply from the controller (§4). `code` is the `err` (`line`, `cmd`, `args`, `name`,
/// `nofile`, `size`, `crc`, `space`, `busy`...); `msg` is free text for people and nothing is
/// decided by reading it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProtoError {
    pub code: String,
    pub msg: String,
}

impl fmt::Display for ProtoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.msg)
    }
}

impl std::error::Error for ProtoError {}

// --------------------------------------------------------------------------------- CRC

/// CRC-32 IEEE (zlib's): that of `123456789` is `cbf43926`.
pub fn crc32(data: &[u8]) -> u32 {
    crc32fast::hash(data)
}

/// The CRC as it travels over the wire: 8 lowercase hexadecimal digits.
pub fn crc_to_hex(crc: u32) -> String {
    format!("{crc:08x}")
}

/// Reads a CRC from the wire. It is strict like the controller: exactly 8 lowercase hexadecimal digits.
pub fn crc_from_hex(s: &str) -> Result<u32, FrameError> {
    let valid = s.len() == 8 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if !valid {
        return Err(FrameError::Shape(FrameShape::CrcBadFormat(s.to_owned())));
    }
    u32::from_str_radix(s, 16)
        .map_err(|e| FrameError::Shape(FrameShape::CrcInvalid(s.to_owned(), e.to_string())))
}

/// `#[serde(with = "crc_hex")]`: the CRC as a string of 8 hexadecimal digits.
mod crc_hex {
    use serde::de::Error as _;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(crc: &u32, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&super::crc_to_hex(*crc))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
        let s = String::deserialize(d)?;
        super::crc_from_hex(&s).map_err(D::Error::custom)
    }
}

/// `#[serde(with = "b64")]`: bytes as standard base64 with padding (RFC 4648 §4).
mod b64 {
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD;
    use serde::de::Error as _;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(data: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&STANDARD.encode(data))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        let s = String::deserialize(d)?;
        STANDARD.decode(s).map_err(D::Error::custom)
    }
}

/// Reads a type from a field map, like the one `Incoming::Reply` carries.
fn from_map<T: DeserializeOwned>(m: &Map<String, Value>) -> Result<T, FrameError> {
    T::deserialize(m).map_err(|e| FrameError::Shape(FrameShape::Malformed(e.to_string())))
}

// ------------------------------------------------------------------------- requests

/// What the app asks of the controller (§3). The `id` is not part of the request: it is set by
/// [`encode`].
///
/// It can also be read from a line (`serde_json::from_str`): this serves the simulated controller and the
/// tests. That reading only checks the shape (types, hexadecimal CRC, base64); the ranges
/// (`len` from 1 to 512, chunks of 1 to 512 bytes, names) are the business of whoever serves the request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Request {
    Hello,
    Ls,
    Read {
        name: String,
        off: u32,
        len: u32,
    },
    StageBegin {
        name: String,
        size: u32,
        #[serde(with = "crc_hex")]
        crc: u32,
    },
    StageData {
        name: String,
        off: u32,
        #[serde(with = "b64")]
        data: Vec<u8>,
    },
    StageEnd {
        name: String,
    },
    StageRm {
        name: String,
    },
    Status,
    Commit,
    Revert,
    Stream {
        on: bool,
    },
    Zero,
    Joycal,
    /// Switches to slot `n` (1 to 5). The firmware answers `args` if `n` is not an integer from 1 to 5 or
    /// the slot is empty (PROTOCOL.md §3, `slot`).
    Slot {
        n: u8,
    },
    /// Reboots the controller into the RP2350 bootrom's USB boot (BOOTSEL): it answers `ok`, its serial port goes
    /// and a drive appears in its place. Whatever is staged and not saved is lost, as with a DTR edge. Only on a
    /// firmware that says `hello.bootsel`; any other answers `cmd` (PROTOCOL.md §3, `bootsel`). The rescue mode of
    /// the loader A knows it too.
    Bootsel,
    /// A page of the controller's event log ([`LogPage`]): up to `n` entries (1 to 10) with `seq` from `from` on (0 =
    /// from the oldest). The firmware answers `args` if `n` is not from 1 to 10, and `busy` if the log cannot be read
    /// (PROTOCOL.md §3, `log`). Also in the rescue mode.
    Log {
        from: u32,
        n: u8,
    },
    /// The time of the PC, in unix seconds, for the firmware B to write in its log (an `EV_CLOCK`) and date the
    /// entries of that boot. A firmware B from 0.3.0 knows it when it could open its event log; one without the log, an
    /// earlier firmware and the rescue mode answer `cmd`. No field of `hello` says it beforehand: the app sends it and
    /// takes a `cmd` as "this controller cannot date its log" (PROTOCOL.md §3, `clock`).
    Clock {
        time: u32,
    },
    /// The firmware B answers `ok` and reboots into the rescue mode of the loader A (reason `requested`). Only with A
    /// (`hello.loader`); any other answers `cmd` (PROTOCOL.md §3, `rescue`).
    Rescue,
    /// Only in the rescue mode of the loader A: it answers `ok`, leaves the rescue and A tries the firmware B again
    /// (PROTOCOL.md, «Modo rescate»). The firmware B answers `cmd`.
    Reboot,
}

impl Request {
    /// The `cmd` of the request on the wire (`"hello"`, `"stage_begin"`...).
    pub fn command(&self) -> &'static str {
        match self {
            Self::Hello => "hello",
            Self::Ls => "ls",
            Self::Read { .. } => "read",
            Self::StageBegin { .. } => "stage_begin",
            Self::StageData { .. } => "stage_data",
            Self::StageEnd { .. } => "stage_end",
            Self::StageRm { .. } => "stage_rm",
            Self::Status => "status",
            Self::Commit => "commit",
            Self::Revert => "revert",
            Self::Stream { .. } => "stream",
            Self::Zero => "zero",
            Self::Joycal => "joycal",
            Self::Slot { .. } => "slot",
            Self::Bootsel => "bootsel",
            Self::Log { .. } => "log",
            Self::Clock { .. } => "clock",
            Self::Rescue => "rescue",
            Self::Reboot => "reboot",
        }
    }
}

/// Writes a request as a compact JSON line terminated by `\n`:
/// `{"id":1,"cmd":"hello"}\n`.
///
/// Gives [`FrameError::LineTooLong`] if the line, counting the `\n`, exceeds [`MAX_LINE`] bytes (exactly 1024
/// is legal).
pub fn encode(id: u32, p: &Request) -> Result<String, FrameError> {
    #[derive(Serialize)]
    struct Frame<'a> {
        id: u32,
        #[serde(flatten)]
        request: &'a Request,
    }
    let mut line = serde_json::to_string(&Frame { id, request: p })
        .map_err(|e| FrameError::NotJson(e.to_string()))?;
    line.push('\n');
    if line.len() > MAX_LINE {
        return Err(FrameError::LineTooLong);
    }
    Ok(line)
}

// --------------------------------------------------------------------------- incoming

/// What arrives from the controller (§1): the reply to a request, or an event with no request.
#[derive(Debug, Clone, PartialEq)]
pub enum Incoming {
    /// A reply. `id` is that of the request; it is missing on those that cannot be attributed to one
    /// (`line`) and on those from the bench firmware (§8). `result` carries, if it went well, **the rest
    /// of the fields** (without `id` or `ok`), ready for that command's typed constructor.
    Reply {
        id: Option<u32>,
        result: Result<Map<String, Value>, ProtoError>,
    },
    /// `t` event (§5).
    Telemetry(Telemetry),
    /// `log` event (§5).
    Log(LogRecord),
    /// `slot` event (§5): the active slot became `n`, through the side-tube gesture or a
    /// `slot` command.
    Slot { n: u8 },
}

/// Reads a line from the controller. Accepts the terminator (`\n` or `\r\n`) or not.
///
/// `ok` can be a boolean (v1) or a number (`1`/`0`, bench firmware, §8). An event
/// that this crate does not know gives [`FrameError::UnknownEvent`]; a line with neither `ev` nor `ok`
/// (the bench firmware's telemetry, for example) gives [`FrameError::Shape`].
pub fn decode(line: &str) -> Result<Incoming, FrameError> {
    let l = line.strip_suffix('\n').unwrap_or(line);
    let l = l.strip_suffix('\r').unwrap_or(l);
    if l.is_empty() {
        return Err(FrameError::EmptyLine);
    }
    if l.len() + 1 > MAX_LINE {
        return Err(FrameError::LineTooLong);
    }
    let Value::Object(mut m) =
        serde_json::from_str(l).map_err(|e| FrameError::NotJson(e.to_string()))?
    else {
        return Err(FrameError::Shape(FrameShape::NotObject));
    };

    if let Some(ev) = m.get("ev") {
        return match ev.as_str() {
            Some("t") => Telemetry::from(&m).map(Incoming::Telemetry),
            Some("log") => LogRecord::from(&m).map(Incoming::Log),
            Some("slot") => {
                #[derive(Deserialize)]
                struct Ev {
                    n: u8,
                }
                from_map::<Ev>(&m).map(|e| Incoming::Slot { n: e.n })
            }
            Some(other) => Err(FrameError::UnknownEvent(other.to_owned())),
            None => Err(FrameError::Shape(FrameShape::EvNotString)),
        };
    }

    let ok = match m.remove("ok") {
        Some(Value::Bool(b)) => b,
        Some(Value::Number(n)) => match n.as_u64() {
            Some(0) => false,
            Some(1) => true,
            _ => return Err(FrameError::Shape(FrameShape::OkNot0Or1)),
        },
        Some(_) => return Err(FrameError::Shape(FrameShape::OkNotBool)),
        None => return Err(FrameError::Shape(FrameShape::NoEvNoOk)),
    };
    let id = match m.remove("id") {
        None => None,
        Some(v) => Some(
            v.as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .ok_or(FrameError::Shape(FrameShape::IdNotU32))?,
        ),
    };
    let result = if ok {
        Ok(m)
    } else {
        let code = match m.remove("err") {
            Some(Value::String(code)) => code,
            _ => return Err(FrameError::Shape(FrameShape::ErrorWithoutErr)),
        };
        let msg = match m.remove("msg") {
            Some(Value::String(msg)) => msg,
            _ => String::new(),
        };
        Err(ProtoError { code, msg })
    };
    Ok(Incoming::Reply { id, result })
}

// ------------------------------------------------------------------ typed replies

/// What is fitted on the board (`fitted`). What is not fitted can be edited in a profile, but the
/// controller does not measure it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Fitted {
    /// `ps[i]` is the sensor `PS(i+1)`.
    pub ps: [bool; 4],
    pub lip: bool,
    pub joy: bool,
    /// The IN jack, two push buttons (`digital_in_1` on the tip, `digital_in_2` on the ring). Optional on the wire: the
    /// firmware only sends it when it is `true` (from the rev04d on), and a firmware that does not know it leaves it
    /// `false`.
    #[serde(default, rename = "in", skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub in_jack: bool,
}

/// Reply to `hello`. The `max_line` and `max_chunk` limits it also carries are those of
/// [`MAX_LINE`] and [`MAX_CHUNK`](crate::MAX_CHUNK) in v1 and are not stored.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Hello {
    pub proto: u32,
    pub fw: String,
    pub board: String,
    pub fitted: Fitted,
    /// Full scale of sensor `i+1`, in kPa.
    pub fs_kpa: [f32; 4],
    /// When the firmware was built, `YYYY-MM-DD HH:MM` (time of the machine that built it). Optional:
    /// firmware that does not know it does not send it, and then it is `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub built: Option<String>,
    /// How many profile slots the firmware has (5). Optional: the earlier, single-profile firmware
    /// does not send it and then it is `None` (the app shows no slots).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slots: Option<u8>,
    /// The firmware knows the `bootsel` command. It is the only way to know it before sending it, since the command
    /// reboots the controller. Optional: an earlier firmware does not send it and then it is `false`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub bootsel: bool,
    /// `"normal"`: the loader A launched this firmware (B), which is not A's rescue mode (that one answers a
    /// [`RescueHello`]). Optional: missing on a firmware older than 0.3.0 and on a B running without A. Text, so that a
    /// mode this app does not know is read as it comes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    /// The version of the loader A that launched this firmware (`MAJOR.MINOR.PATCH`). Optional, with `mode`: missing
    /// without A.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loader: Option<String>,
    /// The flash partition the firmware booted from, `"A"` or `"B"`. Optional: `None` means a flash without a
    /// partition table (a firmware older than 0.2.0), and an update copies the table first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    /// The image is on trial (try before you buy): it has not bought itself yet, and the bootrom brings the previous
    /// image back if it does not. It goes away a moment after USB comes up. Only the 0.2.x images send it: the 0.3.0
    /// one has no try before you buy. Optional: missing is `false`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub trial: bool,
}

/// `#[serde(deserialize_with = "present")]` on an `Option`: the key has to be there, with `null` for `None`. (Without it
/// serde reads a missing key as `None`.)
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    Option::<T>::deserialize(d)
}

/// For `skip_serializing_if` (which passes a reference): an optional flag that is off is not written, so a `hello`
/// without it stays as it was.
fn is_false(b: &bool) -> bool {
    !*b
}

impl Hello {
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        from_map(m)
    }
}

/// Reply to `hello` from the rescue mode of the loader A (PROTOCOL.md, «Modo rescate»): A did not launch the firmware
/// B, and it answers on its own USB identity ([`USB_PID_RESCUE`](crate::USB_PID_RESCUE)). There is no `fitted` and no
/// `fs_kpa`: A measures nothing. On the wire it carries `"mode":"rescue"`, which is what tells it from a [`Hello`]
/// ([`ControllerHello::from`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename = "rescue")]
pub struct RescueHello {
    pub proto: u32,
    pub board: String,
    /// The version of the loader A (`MAJOR.MINOR.PATCH`).
    pub loader: String,
    /// The version of the firmware B that A found in its partition, or `None` (`null` on the wire) when there is no
    /// valid one. The key is always there: without it the reply is malformed.
    #[serde(deserialize_with = "present")]
    pub fw: Option<String>,
    /// Why A stayed in rescue: `b_invalid` (no valid firmware B), `b_failed` (B failed to boot 3 times in a row) or
    /// `requested` (the `rescue` command). Text: A may also send `unknown`, and a reason this app does not know is read
    /// as it comes.
    pub reason: String,
    /// The limits of the line and of each chunk, as in a normal `hello`: 1024 and 512 in v1.
    pub max_line: u32,
    pub max_chunk: u32,
}

impl RescueHello {
    /// The `mode` of its `hello`.
    pub const MODE: &'static str = "rescue";
    /// The reasons the loader A gives today (`firmware/core/rescue.c`), besides `unknown`.
    pub const REASONS: [&'static str; 3] = ["b_invalid", "b_failed", "requested"];

    /// Reads the fields of a rescue `hello`. It does not look at `mode`: [`ControllerHello::from`] is what tells the
    /// two replies apart.
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        from_map(m)
    }
}

/// Reply to `hello`, whoever answers it: the firmware B ([`Hello`]) or the rescue mode of the loader A
/// ([`RescueHello`]). Written back, each one is its own line (the rescue one with its `mode`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum ControllerHello {
    Normal(Hello),
    Rescue(RescueHello),
}

impl ControllerHello {
    /// Reads the reply to `hello`: a `mode` of `"rescue"` is the rescue mode, anything else (no `mode`, `"normal"`, or
    /// one this app does not know) a normal `hello`.
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        match m.get("mode") {
            Some(Value::String(mode)) if mode == RescueHello::MODE => {
                RescueHello::from(m).map(Self::Rescue)
            }
            _ => Hello::from(m).map(Self::Normal),
        }
    }

    pub fn proto(&self) -> u32 {
        match self {
            Self::Normal(h) => h.proto,
            Self::Rescue(r) => r.proto,
        }
    }

    pub fn board(&self) -> &str {
        match self {
            Self::Normal(h) => &h.board,
            Self::Rescue(r) => &r.board,
        }
    }

    /// The version of the loader A: the one that launched the firmware, or the one in rescue. `None` without A.
    pub fn loader(&self) -> Option<&str> {
        match self {
            Self::Normal(h) => h.loader.as_deref(),
            Self::Rescue(r) => Some(&r.loader),
        }
    }
}

/// A file stored in the controller's flash (`ls` and `commit`). In JSON the `crc` is a string
/// of 8 hexadecimal digits, also when serialising it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ControllerFile {
    pub name: String,
    pub size: u32,
    #[serde(with = "crc_hex")]
    pub crc: u32,
}

impl ControllerFile {
    /// Reads `files` from the reply to `ls` or `commit`.
    pub fn list_from(m: &Map<String, Value>) -> Result<Vec<Self>, FrameError> {
        #[derive(Deserialize)]
        struct FileList {
            files: Vec<ControllerFile>,
        }
        from_map::<FileList>(m).map(|l| l.files)
    }
}

/// A profile slot in `status.slots`: its number (1 to 5), the profile it holds (`None` if it is
/// empty) and the colour of its LEDs as 6 uppercase hexadecimal digits, without `#`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SlotDto {
    pub n: u8,
    pub file: Option<String>,
    pub color: String,
}

/// Reply to `read`: the bytes read and whether the end of the file was reached.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReadChunk {
    #[serde(with = "b64")]
    pub data: Vec<u8>,
    pub eof: bool,
}

impl ReadChunk {
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        from_map(m)
    }
}

/// Reply to `status` (§3): what is staged and which profile is running. It does not say
/// what is stored: that is `ls`. The `mode` (the one running, from 1; always 1 before the firmware of 2026-11-14)
/// is not stored.
///
/// `factory` was added without changing `proto`: a firmware that does not send it leaves `false`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StagedStatus {
    /// Files written provisionally (already active, pending `commit`).
    pub staged: Vec<String>,
    /// Flash files deleted provisionally.
    pub removed: Vec<String>,
    /// The profile the controller is running now, or `None` if there is none.
    pub profile: Option<String>,
    /// The controller is running the built-in **factory profile** instead of `profile` (§6): the flash holds
    /// no profile, or the stored one cannot be used. If the field is missing (an earlier firmware),
    /// it is `false`.
    #[serde(default)]
    pub factory: bool,
    /// The active slot (1 to 5), or `None` if there is none (the firmware sends `null`) or if the firmware
    /// has no slots (the field is missing).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot: Option<u8>,
    /// The slots, in order, with what each one holds. Missing on a firmware without slots.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slots: Option<Vec<SlotDto>>,
}

impl StagedStatus {
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        from_map(m)
    }
}

// --------------------------------------------------------------------------- event log

/// An entry of the controller's event log in flash (`firmware/core/evlog.h`), written by the loader A and by the
/// firmware B. On the wire, in a page of `log` ([`LogPage`]), it is the array `[seq,boot,ms,type,writer,"<32 hex>"]`:
/// its 16 bytes of data as 32 lowercase hexadecimal digits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "WireEntry", into = "WireEntry")]
pub struct LogEntry {
    /// 1, 2, 3...: only goes up, and the entries come in its order.
    pub seq: u32,
    /// The boot number the entry belongs to.
    pub boot: u16,
    /// Milliseconds since that boot, by the clock of whoever wrote it (A and B each start at 0).
    pub ms: u32,
    /// The event (`type` on the wire): [`LogEntry::BOOT`]... [`LogEntry::RESCUE_REQ`]. [`LogEntry::event`] reads it
    /// with its data.
    pub kind: u8,
    /// Who wrote it: [`LogEntry::WRITER_A`] or [`LogEntry::WRITER_B`].
    pub writer: u8,
    /// Its data; what the event does not use is 0.
    pub data: [u8; 16],
}

impl LogEntry {
    /// Written by the loader A.
    pub const WRITER_A: u8 = 1;
    /// Written by the firmware B.
    pub const WRITER_B: u8 = 2;

    // The event types (`EV_*` of `firmware/core/evlog.h`).
    pub const BOOT: u8 = 1;
    pub const B_UPDATED: u8 = 2;
    pub const LAUNCH_B: u8 = 3;
    pub const B_HEALTHY: u8 = 4;
    pub const B_FAILED: u8 = 5;
    pub const RESCUE: u8 = 6;
    pub const FAULT: u8 = 7;
    pub const A_UPDATED: u8 = 8;
    pub const LAYOUT: u8 = 9;
    pub const CLOCK: u8 = 10;
    pub const BOOTSEL: u8 = 11;
    pub const RESCUE_REQ: u8 = 12;

    /// The firmware's name of its event (`EV_BOOT` without `EV_`: `"BOOT"`), or `None` for a type this app does not
    /// know (a newer firmware's).
    pub fn kind_name(&self) -> Option<&'static str> {
        Some(match self.kind {
            Self::BOOT => "BOOT",
            Self::B_UPDATED => "B_UPDATED",
            Self::LAUNCH_B => "LAUNCH_B",
            Self::B_HEALTHY => "B_HEALTHY",
            Self::B_FAILED => "B_FAILED",
            Self::RESCUE => "RESCUE",
            Self::FAULT => "FAULT",
            Self::A_UPDATED => "A_UPDATED",
            Self::LAYOUT => "LAYOUT",
            Self::CLOCK => "CLOCK",
            Self::BOOTSEL => "BOOTSEL",
            Self::RESCUE_REQ => "RESCUE_REQ",
            _ => return None,
        })
    }

    /// The event and its data, read with the layouts of the firmware (`firmware/core/loader.h` for A's entries,
    /// `firmware/core/bboot.h` for B's).
    pub fn event(&self) -> LogEvent {
        let d = &self.data;
        let word = |at: usize| u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]);
        let half = |at: usize| u16::from_le_bytes([d[at], d[at + 1]]);
        match self.kind {
            Self::BOOT => LogEvent::Boot {
                cause: d[0],
                boot_type: d[1],
                watchdog_reason: d[2],
                chip_reset: word(4),
                scratch0: word(8),
                scratch1: word(12),
            },
            Self::B_UPDATED => LogEvent::BUpdated {
                from: word(0),
                to: word(4),
            },
            Self::LAUNCH_B => LogEvent::LaunchB { version: word(0) },
            Self::B_HEALTHY => LogEvent::BHealthy,
            Self::B_FAILED => LogEvent::BFailed { in_a_row: d[0] },
            Self::RESCUE => LogEvent::Rescue {
                reason: d[0],
                check: d[1],
                chain_result: i32::from_le_bytes([d[4], d[5], d[6], d[7]]),
            },
            Self::FAULT => LogEvent::Fault {
                pc: word(0),
                lr: word(4),
                cfsr: word(8),
                flags: half(12),
                record_crc: half(14),
            },
            Self::A_UPDATED => LogEvent::AUpdated { version: word(0) },
            Self::LAYOUT => LogEvent::Layout { table: word(0) },
            Self::CLOCK => LogEvent::Clock { unix_s: word(0) },
            Self::BOOTSEL => LogEvent::Bootsel,
            Self::RESCUE_REQ => LogEvent::RescueRequested,
            _ => LogEvent::Unknown,
        }
    }
}

/// What an entry of the event log says ([`LogEntry::event`]). The numbers are as the firmware writes them; the names
/// of the enums some of them carry come from [`LogEvent::boot_cause_name`], [`LogEvent::rescue_reason_name`] and
/// [`LogEvent::b_check_name`]. A version is the word of an `IMAGE_DEF`, `(major << 16) | (MINOR * 100 + PATCH)`
/// ([`FwVersion::from_word`](crate::uf2::FwVersion::from_word)); the partition table's ([`LogEvent::Layout`]) is
/// `(major << 16) | minor`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogEvent {
    /// The loader A booted: the cause it decided (`bc_cause_t`), the bootrom's boot type, the watchdog's `REASON`,
    /// POWMAN's `CHIP_RESET` and the watchdog's `SCRATCH0` and `SCRATCH1` as A found them.
    Boot {
        cause: u8,
        boot_type: u8,
        watchdog_reason: u8,
        chip_reset: u32,
        scratch0: u32,
        scratch1: u32,
    },
    /// A found another firmware B: its version before (0 if A had seen none) and now.
    BUpdated { from: u32, to: u32 },
    /// A is launching the firmware B of this version.
    LaunchB { version: u32 },
    /// B passed its self-test.
    BHealthy,
    /// The previous run of B failed: failed boots in a row, counting it.
    BFailed { in_a_row: u8 },
    /// A stays in rescue: why (`bc_reason_t`), what it found in B (`ldr_bcheck_t`) and what `rom_chain_image`
    /// returned (0 if A did not call it).
    Rescue {
        reason: u8,
        check: u8,
        chain_result: i32,
    },
    /// The POWMAN fault record: `pc`, `lr`, `cfsr`, its flags and the low half of its CRC.
    Fault {
        pc: u32,
        lr: u32,
        cfsr: u32,
        flags: u16,
        record_crc: u16,
    },
    /// The loader A of this version booted for the first time the log knows of: it was updated (or put there). A
    /// writes it from 0.1.2 on.
    AUpdated { version: u32 },
    /// The partition table, with its version as its VERSION item has it (`(major << 16) | minor`, not an image's): A
    /// writes it, from 0.1.2 on, with the first entries of an empty log, so right after the layout was put there.
    Layout { table: u32 },
    /// The app gave B the time with `clock`, in unix seconds: it dates the entries of that boot.
    Clock { unix_s: u32 },
    /// A or B went into the chip's BOOTSEL.
    Bootsel,
    /// B is rebooting into A's rescue (the `rescue` command).
    RescueRequested,
    /// A type this app does not know: its data stays in the entry.
    Unknown,
}

impl LogEvent {
    /// The name of `cause` of [`LogEvent::Boot`] (`bc_cause_t` of `firmware/core/bootctl.h`), or `None` for a value this
    /// app does not know.
    pub fn boot_cause_name(cause: u8) -> Option<&'static str> {
        const NAMES: [&str; 4] = ["power_on", "watchdog", "flash_update", "other"];
        NAMES.get(usize::from(cause)).copied()
    }

    /// The name of `reason` of [`LogEvent::Rescue`] (`bc_reason_t`): the same texts as `reason` in the rescue `hello`,
    /// and `none` for 0. `None` for a value this app does not know.
    pub fn rescue_reason_name(reason: u8) -> Option<&'static str> {
        const NAMES: [&str; 4] = ["none", "b_invalid", "b_failed", "requested"];
        NAMES.get(usize::from(reason)).copied()
    }

    /// The name of `check` of [`LogEvent::Rescue`] (`ldr_bcheck_t` of `firmware/core/loader.h`), or `None` for a value
    /// this app does not know.
    pub fn b_check_name(check: u8) -> Option<&'static str> {
        const NAMES: [&str; 7] = [
            "ok",
            "empty",
            "no_image_def",
            "not_launchable",
            "refused",
            "bad_hash",
            "no_hash",
        ];
        NAMES.get(usize::from(check)).copied()
    }
}

/// [`LogEntry`] as it travels: `[seq,boot,ms,type,writer,"<32 hex>"]`.
#[derive(Serialize, Deserialize)]
struct WireEntry(u32, u16, u32, u8, u8, String);

impl TryFrom<WireEntry> for LogEntry {
    type Error = String;

    fn try_from(w: WireEntry) -> Result<Self, String> {
        let WireEntry(seq, boot, ms, kind, writer, hex) = w;
        let digits = hex.as_bytes();
        if digits.len() != 32
            || !digits
                .iter()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        {
            return Err(format!(
                "log data {hex:?}: must be 32 lowercase hexadecimal digits"
            ));
        }
        let mut data = [0u8; 16];
        let (pairs, _) = digits.as_chunks::<2>();
        for (byte, [hi, lo]) in data.iter_mut().zip(pairs) {
            let nibble = |b: u8| if b <= b'9' { b - b'0' } else { b - b'a' + 10 };
            *byte = (nibble(*hi) << 4) | nibble(*lo);
        }
        Ok(Self {
            seq,
            boot,
            ms,
            kind,
            writer,
            data,
        })
    }
}

impl From<LogEntry> for WireEntry {
    fn from(e: LogEntry) -> Self {
        let hex = e.data.iter().map(|b| format!("{b:02x}")).collect();
        Self(e.seq, e.boot, e.ms, e.kind, e.writer, hex)
    }
}

/// Reply to `log` (PROTOCOL.md §3): up to 10 entries in order of `seq`, and the `seq` to ask for the next page, or
/// `None` (`null`) when there are no more.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogPage {
    pub entries: Vec<LogEntry>,
    /// Always there: `null` on the last page, and a page without it is malformed (not the last one).
    #[serde(deserialize_with = "present")]
    pub next: Option<u32>,
}

impl LogPage {
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        from_map(m)
    }
}

// ----------------------------------------------------------------------------- events

/// The virtual controller the controller is sending (`pad` field of the telemetry).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Pad {
    /// Bits of XInput's `wButtons`.
    pub buttons: u16,
    pub lt: u8,
    pub rt: u8,
    pub lx: i16,
    pub ly: i16,
    pub rx: i16,
    pub ry: i16,
}

/// `t` event (§5). With `stream` on it arrives every 10 ms.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Telemetry {
    /// Milliseconds since the controller booted.
    pub t: u32,
    /// Raw ADC readings, in 12-bit counts (0 to 4095), in the board's order: on the
    /// rev04b `[JOY_X, JOY_Y, PS1, PS2, REF]`. Optional on the wire (missing from a firmware that does not
    /// send it, in which case it is empty) and of variable length depending on the board. Any
    /// `u16` is accepted (the 12-bit range is not enforced) and the app treats it as numbers without
    /// interpreting them. **Lenient**: if it is not a list of `u16` (a negative, a decimal, one that
    /// exceeds `u16`, `null`, a text...), or only some of its elements are, it is taken as
    /// absent (empty) and the rest of the sample stays intact.
    #[serde(default, deserialize_with = "lenient_raw")]
    pub raw: Vec<u16>,
    /// Pressure of the 4 sensors in kPa: + puff, - sip.
    pub kpa: [f32; 4],
    /// The same in % of full scale, signed.
    pub pct: [f32; 4],
    /// Level of each sensor, from -2 to 2: ±1 soft, ±2 hard, 0 at rest.
    pub lvl: [i8; 4],
    /// Joystick `[x, y]`, from -1 to 1.
    pub joy: [f32; 2],
    /// Lip position, from 0 to 1.
    pub lip: f32,
    pub pad: Pad,
    pub mode: u8,
    /// What the controller sends through its USB mouse. **Optional** (absent from a firmware that does not send it,
    /// and then the app shows no signal) and **lenient**: a malformed one is absent and the rest of the sample stays.
    #[serde(
        default,
        deserialize_with = "lenient_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub mouse: Option<MouseSample>,
    /// What the controller sends through its USB keyboard. Optional and lenient, like `mouse`.
    #[serde(
        default,
        deserialize_with = "lenient_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub keyboard: Option<KeyboardSample>,
    /// The plugs of the lip and IN jacks and the IN jack buttons. Optional and lenient, like `mouse`: absent from a
    /// firmware that does not send it and from a board without jacks (the rev04b).
    #[serde(
        default,
        deserialize_with = "lenient_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub jacks: Option<JacksSample>,
}

/// Whether a plug is in a jack, as the controller sees it (`lipdet_state_t`, `injack_plug_t`). On the wire and towards the
/// UI it is the number: 0 unknown, 1 plugged, 2 empty.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u8", into = "u8")]
pub enum PlugState {
    /// The board cannot tell (the IN jack before the rev05b) or has not looked yet.
    #[default]
    Unknown,
    Plugged,
    Empty,
}

impl TryFrom<u8> for PlugState {
    type Error = String;
    fn try_from(v: u8) -> Result<Self, Self::Error> {
        match v {
            0 => Ok(Self::Unknown),
            1 => Ok(Self::Plugged),
            2 => Ok(Self::Empty),
            _ => Err(format!("plug state {v}")),
        }
    }
}

impl From<PlugState> for u8 {
    fn from(p: PlugState) -> Self {
        match p {
            PlugState::Unknown => 0,
            PlugState::Plugged => 1,
            PlugState::Empty => 2,
        }
    }
}

/// The `jacks` field of the telemetry (§5).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct JacksSample {
    /// The lip jack. On the rev05b it is read from the lip channel: `Empty` also with a plug whose sensor does not
    /// reach ground (or a broken cable); from the rev05c, by the jack's own resting contact. 0 unknown, 1 plugged, 2 empty.
    #[cfg_attr(feature = "ts", ts(type = "0 | 1 | 2"))]
    pub lip: PlugState,
    /// The IN jack (`DET_IN`, from the rev05b), as `lip`.
    #[serde(rename = "in")]
    #[cfg_attr(feature = "ts", ts(type = "0 | 1 | 2"))]
    pub in_jack: PlugState,
    /// The IN jack buttons pressed: bit 0 `digital_in_1` (tip), bit 1 `digital_in_2` (ring).
    pub din: u8,
    /// A mono plug in the IN jack: its sleeve grounds the ring, and `digital_in_2` is not read.
    pub mono: bool,
}

/// The `mouse` field of the telemetry (§5).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct MouseSample {
    /// The buttons: bit 0 left, 1 right, 2 middle, 3 back, 4 forward.
    pub buttons: u8,
    /// What was sent to the PC since the previous sample: counts (+ = right / down) and wheel and pan notches (+ =
    /// wheel up / pan right).
    pub dx: i16,
    pub dy: i16,
    pub wheel: i8,
    pub pan: i8,
}

/// The `keyboard` field of the telemetry (§5).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct KeyboardSample {
    /// The modifiers: bit 0 left control, 1 left shift, 2 left alt, 3 left GUI, 4 to 7 the right-hand ones.
    pub modifiers: u8,
    /// The HID usages of the pressed keys, in the order of the key table: at most 6 (the boot report).
    pub keys: Vec<u8>,
    /// How many keys are pressed, also beyond 6.
    pub count: u8,
}

/// Reads an optional field without letting a defect in it bring down the sample: anything that is not a valid `T`
/// (`null` included) is absent.
fn lenient_option<'de, D: Deserializer<'de>, T: serde::de::DeserializeOwned>(
    d: D,
) -> Result<Option<T>, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(d)?).ok())
}

/// Reads `raw` without letting a defect in it bring down the sample: only a list of `u16` is valid; anything
/// else (or a list with a bad element) is an empty list.
fn lenient_raw<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u16>, D::Error> {
    let Value::Array(elements) = Value::deserialize(d)? else {
        return Ok(Vec::new());
    };
    Ok(elements
        .iter()
        .map(|e| e.as_u64().and_then(|n| u16::try_from(n).ok()))
        .collect::<Option<Vec<u16>>>()
        .unwrap_or_default())
}

impl Telemetry {
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        from_map(m)
    }
}

/// `log` event (§5): `level` is `info`, `warn` or `error`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct LogRecord {
    pub level: String,
    pub msg: String,
}

impl LogRecord {
    pub fn from(m: &Map<String, Value>) -> Result<Self, FrameError> {
        from_map(m)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MAX_CHUNK;
    use serde_json::json;

    fn map(v: Value) -> Map<String, Value> {
        match v {
            Value::Object(m) => m,
            other => panic!("not an object: {other}"),
        }
    }

    /// Decodes a successful reply and returns its `id` and the remaining fields.
    fn resp_ok(line: &str) -> (Option<u32>, Map<String, Value>) {
        match decode(line).unwrap() {
            Incoming::Reply { id, result: Ok(m) } => (id, m),
            other => panic!("a successful reply was expected: {other:?}"),
        }
    }

    // ---------------------------------------------------------------- encode

    #[test]
    fn encodes_hello() {
        assert_eq!(
            encode(1, &Request::Hello).unwrap(),
            "{\"id\":1,\"cmd\":\"hello\"}\n"
        );
    }

    #[test]
    fn encodes_each_command() {
        let cases: Vec<(Request, Value)> = vec![
            (Request::Hello, json!({"id":7,"cmd":"hello"})),
            (Request::Ls, json!({"id":7,"cmd":"ls"})),
            (
                Request::Read {
                    name: "prefs.csv".into(),
                    off: 0,
                    len: 100,
                },
                json!({"id":7,"cmd":"read","name":"prefs.csv","off":0,"len":100}),
            ),
            (
                Request::StageBegin {
                    name: "prefs.csv".into(),
                    size: 126,
                    crc: 0x013d_1f1c,
                },
                json!({"id":7,"cmd":"stage_begin","name":"prefs.csv","size":126,"crc":"013d1f1c"}),
            ),
            (
                Request::StageBegin {
                    name: "v.csv".into(),
                    size: 0,
                    crc: 0,
                },
                json!({"id":7,"cmd":"stage_begin","name":"v.csv","size":0,"crc":"00000000"}),
            ),
            (
                Request::StageData {
                    name: "a.csv".into(),
                    off: 512,
                    data: vec![0xfb, 0xff, 0xfe],
                },
                json!({"id":7,"cmd":"stage_data","name":"a.csv","off":512,"data":"+//+"}),
            ),
            (
                Request::StageData {
                    name: "a.csv".into(),
                    off: 0,
                    data: vec![1],
                },
                json!({"id":7,"cmd":"stage_data","name":"a.csv","off":0,"data":"AQ=="}),
            ),
            (
                Request::StageEnd {
                    name: "a.csv".into(),
                },
                json!({"id":7,"cmd":"stage_end","name":"a.csv"}),
            ),
            (
                Request::StageRm {
                    name: "a.csv".into(),
                },
                json!({"id":7,"cmd":"stage_rm","name":"a.csv"}),
            ),
            (Request::Status, json!({"id":7,"cmd":"status"})),
            (Request::Commit, json!({"id":7,"cmd":"commit"})),
            (Request::Revert, json!({"id":7,"cmd":"revert"})),
            (
                Request::Stream { on: true },
                json!({"id":7,"cmd":"stream","on":true}),
            ),
            (
                Request::Stream { on: false },
                json!({"id":7,"cmd":"stream","on":false}),
            ),
            (Request::Zero, json!({"id":7,"cmd":"zero"})),
            (Request::Joycal, json!({"id":7,"cmd":"joycal"})),
            (Request::Bootsel, json!({"id":7,"cmd":"bootsel"})),
            (
                Request::Log { from: 0, n: 10 },
                json!({"id":7,"cmd":"log","from":0,"n":10}),
            ),
            (
                Request::Clock {
                    time: 1_795_824_000,
                },
                json!({"id":7,"cmd":"clock","time":1_795_824_000u32}),
            ),
            (Request::Rescue, json!({"id":7,"cmd":"rescue"})),
            (Request::Reboot, json!({"id":7,"cmd":"reboot"})),
        ];
        for (p, expected) in cases {
            let line = encode(7, &p).unwrap();
            assert!(line.ends_with('\n'), "{p:?}");
            assert!(!line[..line.len() - 1].contains('\n'), "{p:?}");
            let v: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(v, expected, "{p:?}");
            assert_eq!(Some(p.command()), expected["cmd"].as_str(), "{p:?}");
        }
    }

    #[test]
    fn line_too_long() {
        let p = Request::StageData {
            name: "a".repeat(1100),
            off: 0,
            data: vec![0; 10],
        };
        assert_eq!(encode(1, &p), Err(FrameError::LineTooLong));
    }

    #[test]
    fn the_line_limit_is_1024_with_the_newline() {
        let empty = encode(
            1,
            &Request::StageEnd {
                name: String::new(),
            },
        )
        .unwrap()
        .len();
        let exact = Request::StageEnd {
            name: "a".repeat(MAX_LINE - empty),
        };
        assert_eq!(encode(1, &exact).unwrap().len(), MAX_LINE);
        let too_long = Request::StageEnd {
            name: "a".repeat(MAX_LINE - empty + 1),
        };
        assert_eq!(encode(1, &too_long), Err(FrameError::LineTooLong));
    }

    #[test]
    fn the_longest_legitimate_line_is_784_long() {
        // PROTOCOL.md §3 (hello): 512 bytes, a 31-character name, a 10-digit id.
        let p = Request::StageData {
            name: format!("{}.csv", "a".repeat(27)),
            off: 65_024,
            data: vec![0xaa; MAX_CHUNK],
        };
        assert_eq!(encode(4_294_967_295, &p).unwrap().len(), 784);
    }

    #[test]
    fn the_request_is_read_back_and_ignores_what_it_does_not_know() {
        let p: Request = serde_json::from_str(
            r#"{"id":3,"pad":"x","cmd":"read","name":"a.csv","off":1,"len":2}"#,
        )
        .unwrap();
        assert_eq!(
            p,
            Request::Read {
                name: "a.csv".into(),
                off: 1,
                len: 2
            }
        );
        let p: Request = serde_json::from_str(r#"{"id":3,"pad":"x","cmd":"ls"}"#).unwrap();
        assert_eq!(p, Request::Ls);
    }

    #[test]
    fn the_request_rejects_malformed_crc_and_base64() {
        let crc = |c: &str| {
            serde_json::from_value::<Request>(
                json!({"cmd":"stage_begin","name":"a.csv","size":1,"crc":c}),
            )
        };
        assert!(crc("013d1f1c").is_ok());
        assert!(crc("013D1F1C").is_err(), "upper case");
        assert!(crc("13d1f1c").is_err(), "seven digits");
        assert!(crc("0013d1f1c").is_err(), "nine digits");
        assert!(crc("0x3d1f1c0").is_err());
        let data = |d: &str| {
            serde_json::from_value::<Request>(
                json!({"cmd":"stage_data","name":"a.csv","off":0,"data":d}),
            )
        };
        assert!(data("AQ==").is_ok());
        assert!(data("AQ").is_err(), "no padding");
        assert!(data("not base64!").is_err());
    }

    // -------------------------------------------------------------- decode

    #[test]
    fn decodes_telemetry() {
        let line = r#"{"ev":"t","t":123450,"kpa":[0.62,-0.05,0.0,0.0],"pct":[31.0,-2.5,0.0,0.0],"lvl":[1,0,-2,0],"joy":[0.5,-1.0],"lip":0.25,"pad":{"buttons":4096,"lt":0,"rt":255,"lx":-32768,"ly":32767,"rx":0,"ry":0},"mode":1}"#;
        let Incoming::Telemetry(t) = decode(line).unwrap() else {
            panic!("telemetry was expected");
        };
        assert_eq!(t.t, 123_450);
        assert_eq!(t.lvl, [1, 0, -2, 0]);
        assert!((t.kpa[0] - 0.62).abs() < 1e-6 && (t.kpa[1] + 0.05).abs() < 1e-6);
        assert_eq!(t.pct, [31.0, -2.5, 0.0, 0.0]);
        assert_eq!(t.joy, [0.5, -1.0]);
        assert_eq!(t.lip, 0.25);
        assert_eq!(
            t.pad,
            Pad {
                buttons: 4096,
                lt: 0,
                rt: 255,
                lx: -32768,
                ly: 32767,
                rx: 0,
                ry: 0
            }
        );
        assert_eq!(t.mode, 1);
        // Without `raw` in the line (old firmware or another board) the telemetry decodes just the same.
        assert!(t.raw.is_empty());
    }

    #[test]
    fn decodes_telemetry_with_raw() {
        let line = r#"{"ev":"t","t":123450,"raw":[2048,2050,2867,1229,2658],"kpa":[1.0,-1.0,0.0,0.0],"pct":[50.0,-50.0,0.0,0.0],"lvl":[2,-2,0,0],"joy":[0.0,0.0],"lip":0.0,"pad":{"buttons":0,"lt":0,"rt":0,"lx":0,"ly":0,"rx":0,"ry":0},"mode":1}"#;
        let Incoming::Telemetry(t) = decode(line).unwrap() else {
            panic!("telemetry was expected");
        };
        assert_eq!(t.raw, vec![2048, 2050, 2867, 1229, 2658]);
        assert_eq!(t.t, 123_450);
        assert_eq!(t.lvl, [2, -2, 0, 0]);
    }

    /// Template of a `t` line with the piece of `raw` that is passed (`""` to leave it out), with
    /// non-zero values in the rest to see that they are not lost.
    fn line_t(raw: &str) -> String {
        format!(
            r#"{{"ev":"t","t":77,{raw}"kpa":[0.5,-0.25,0.0,0.0],"pct":[25.0,-12.5,0.0,0.0],"lvl":[1,-1,0,0],"joy":[0.5,-0.5],"lip":0.75,"pad":{{"buttons":4096,"lt":0,"rt":255,"lx":-5,"ly":6,"rx":0,"ry":0}},"mode":1}}"#
        )
    }

    /// Decodes a `t` line and checks that everything but `raw` is intact.
    fn telemetry_of(raw: &str) -> Telemetry {
        let Incoming::Telemetry(t) = decode(&line_t(raw)).unwrap_or_else(|e| {
            panic!("{raw}: the sample does not decode ({e})");
        }) else {
            panic!("telemetry was expected");
        };
        assert_eq!(t.t, 77, "{raw}");
        assert_eq!(t.kpa, [0.5, -0.25, 0.0, 0.0], "{raw}");
        assert_eq!(t.pct, [25.0, -12.5, 0.0, 0.0], "{raw}");
        assert_eq!(t.lvl, [1, -1, 0, 0], "{raw}");
        assert_eq!(t.joy, [0.5, -0.5], "{raw}");
        assert_eq!(t.lip, 0.75, "{raw}");
        assert_eq!(t.pad.buttons, 4096, "{raw}");
        assert_eq!((t.pad.rt, t.pad.lx, t.pad.ly), (255, -5, 6), "{raw}");
        assert_eq!(t.mode, 1, "{raw}");
        t
    }

    #[test]
    fn raw_is_optional_of_variable_length_and_accepts_any_u16() {
        let raw_of = |chunk: &str| telemetry_of(chunk).raw;
        assert_eq!(raw_of(""), Vec::<u16>::new(), "absent: empty");
        assert_eq!(raw_of(r#""raw":[],"#), Vec::<u16>::new());
        assert_eq!(raw_of(r#""raw":[7],"#), vec![7]);
        assert_eq!(
            raw_of(r#""raw":[1,2,3,4,5,6,7,8],"#),
            vec![1, 2, 3, 4, 5, 6, 7, 8],
            "the length depends on the board"
        );
        // All u16 are accepted: 0 to 4095 is what is documented (12 bits), but the app does not enforce it.
        assert_eq!(
            raw_of(r#""raw":[0,4095,4096,65535],"#),
            vec![0, 4095, 4096, 65535]
        );
    }

    #[test]
    fn a_malformed_raw_is_taken_as_absent_and_the_rest_of_the_sample_stays_whole() {
        // `raw` is optional, depends on the board and is not interpreted: anything that is not a list of u16
        // does not bring down the sample, it only leaves `raw` empty. A list with only SOME bad elements
        // is also left empty, so as not to give a half truth halfway.
        for bad in [
            r#""raw":[65536],"#,
            r#""raw":[-1],"#,
            r#""raw":[1.5],"#,
            r#""raw":[2048.0],"#,
            r#""raw":["a"],"#,
            r#""raw":[null],"#,
            r#""raw":[1,2,3,-4,5],"#,
            r#""raw":[1,2,3,4,70000],"#,
            r#""raw":[1,"x",3],"#,
            r#""raw":5,"#,
            r#""raw":null,"#,
            r#""raw":"2048,2048","#,
            r#""raw":true,"#,
            r#""raw":{"a":1},"#,
        ] {
            assert!(telemetry_of(bad).raw.is_empty(), "{bad}");
        }
    }

    #[test]
    fn telemetry_with_mouse_and_keyboard() {
        let t = telemetry_of(
            r#""mouse":{"buttons":1,"dx":-3,"dy":4,"wheel":1,"pan":-1},"keyboard":{"modifiers":130,"keys":[4,5],"count":2},"#,
        );
        assert_eq!(
            t.mouse,
            Some(MouseSample {
                buttons: 1,
                dx: -3,
                dy: 4,
                wheel: 1,
                pan: -1
            })
        );
        assert_eq!(
            t.keyboard,
            Some(KeyboardSample {
                modifiers: 130,
                keys: vec![4, 5],
                count: 2
            })
        );
    }

    #[test]
    fn telemetry_without_mouse_and_keyboard_leaves_them_absent() {
        // A firmware from before (or the bench one) does not send them.
        let t = telemetry_of("");
        assert_eq!((t.mouse, &t.keyboard), (None, &None));
        // And absent ones are not written.
        let v = serde_json::to_value(&t).unwrap();
        assert!(
            v.get("mouse").is_none() && v.get("keyboard").is_none(),
            "{v}"
        );
    }

    #[test]
    fn a_malformed_mouse_or_keyboard_is_absent_and_the_rest_of_the_sample_stays_whole() {
        for bad in [
            r#""mouse":"x","keyboard":5,"#,
            r#""mouse":null,"keyboard":null,"#,
            r#""mouse":{"buttons":256,"dx":0,"dy":0,"wheel":0,"pan":0},"keyboard":{"modifiers":0,"keys":[300],"count":1},"#,
            r#""mouse":{"buttons":1,"dx":40000,"dy":0,"wheel":0,"pan":0},"keyboard":{"modifiers":-1,"keys":[],"count":0},"#,
            r#""mouse":{"buttons":1},"keyboard":{"keys":[4]},"#,
        ] {
            let t = telemetry_of(bad);
            assert_eq!((t.mouse, t.keyboard), (None, None), "{bad}");
        }
    }

    #[test]
    fn telemetry_with_the_jacks() {
        // As the firmware writes it: after the keyboard, the plugs (0 unknown, 1 plugged, 2 empty) and the buttons.
        let t = telemetry_of(r#""jacks":{"lip":2,"in":1,"din":3,"mono":true},"#);
        assert_eq!(
            t.jacks,
            Some(JacksSample {
                lip: PlugState::Empty,
                in_jack: PlugState::Plugged,
                din: 3,
                mono: true
            })
        );
        let v = serde_json::to_value(&t).unwrap();
        assert_eq!(
            v["jacks"],
            serde_json::json!({"lip":2,"in":1,"din":3,"mono":true})
        );
        // Absent on the rev04b and from an older firmware; lenient like the mouse.
        assert_eq!(telemetry_of("").jacks, None);
        for bad in [
            r#""jacks":null,"#,
            r#""jacks":{"lip":3,"in":0,"din":0,"mono":false},"#,
            r#""jacks":{"lip":1,"in":0,"din":0},"#,
            r#""jacks":"x","#,
        ] {
            assert_eq!(telemetry_of(bad).jacks, None, "{bad}");
        }
    }

    #[test]
    fn the_in_jack_in_hello_is_optional_and_only_written_when_there_is_one() {
        let f: Fitted =
            serde_json::from_str(r#"{"ps":[true,true,false,false],"lip":false,"joy":true}"#)
                .unwrap();
        assert!(!f.in_jack);
        assert!(serde_json::to_value(f).unwrap().get("in").is_none());
        let f: Fitted =
            serde_json::from_str(r#"{"ps":[true,true,true,true],"lip":true,"joy":true,"in":true}"#)
                .unwrap();
        assert!(f.in_jack);
        assert_eq!(
            serde_json::to_value(f).unwrap()["in"],
            serde_json::json!(true)
        );
    }

    #[test]
    fn telemetry_round_trips_with_mouse_and_keyboard() {
        let t = Telemetry {
            mouse: Some(MouseSample {
                buttons: 2,
                dx: 10,
                ..MouseSample::default()
            }),
            keyboard: Some(KeyboardSample {
                modifiers: 1,
                keys: vec![0x2C],
                count: 1,
            }),
            ..Telemetry::default()
        };
        let v = serde_json::to_value(&t).unwrap();
        assert_eq!(
            v["mouse"],
            json!({"buttons":2,"dx":10,"dy":0,"wheel":0,"pan":0})
        );
        let round_trip: Telemetry = serde_json::from_value(v).unwrap();
        assert_eq!(round_trip, t);
    }

    #[test]
    fn telemetry_round_trips_with_raw() {
        let t = Telemetry {
            raw: vec![1, 2, 3, 4, 5],
            ..Telemetry::default()
        };
        let v = serde_json::to_value(&t).unwrap();
        assert_eq!(v["raw"], json!([1, 2, 3, 4, 5]));
        // And it is read back the same.
        let round_trip: Telemetry = serde_json::from_value(v).unwrap();
        assert_eq!(round_trip, t);
    }

    #[test]
    fn decodes_with_the_line_terminator() {
        let line = "{\"ev\":\"log\",\"level\":\"warn\",\"msg\":\"zero rejected\"}";
        let expected = Incoming::Log(LogRecord {
            level: "warn".into(),
            msg: "zero rejected".into(),
        });
        assert_eq!(decode(line).unwrap(), expected);
        assert_eq!(decode(&format!("{line}\n")).unwrap(), expected);
        assert_eq!(decode(&format!("{line}\r\n")).unwrap(), expected);
    }

    #[test]
    fn an_unknown_event_is_told_apart_from_a_shape_error() {
        assert_eq!(
            decode(r#"{"ev":"zzz","x":1}"#),
            Err(FrameError::UnknownEvent("zzz".into()))
        );
        assert!(matches!(decode(r#"{"ev":3}"#), Err(FrameError::Shape(_))));
    }

    #[test]
    fn decodes_bench_firmware() {
        let e = decode(r#"{"ok":0,"err":"cmd"}"#).unwrap();
        assert_eq!(
            e,
            Incoming::Reply {
                id: None,
                result: Err(ProtoError {
                    code: "cmd".into(),
                    msg: String::new()
                }),
            }
        );
        let Incoming::Reply {
            id: None,
            result: Err(err),
        } = e
        else {
            unreachable!()
        };
        assert_eq!(err.code, "cmd");
        // {"ok":1,...} from the bench firmware: ok is a number.
        let (id, m) = resp_ok(r#"{"ok":1,"pong":1}"#);
        assert_eq!(id, None);
        assert_eq!(m, map(json!({"pong":1})));
    }

    #[test]
    fn decodes_a_successful_reply_without_id_or_ok_in_the_map() {
        let (id, m) = resp_ok(
            r#"{"id":8,"ok":true,"staged":["a.csv"],"removed":[],"profile":null,"mode":1}"#,
        );
        assert_eq!(id, Some(8));
        assert_eq!(
            m,
            map(json!({"staged":["a.csv"],"removed":[],"profile":null,"mode":1}))
        );
        let (id, m) = resp_ok(r#"{"id":4294967295,"ok":true}"#);
        assert_eq!(id, Some(u32::MAX));
        assert!(m.is_empty());
    }

    #[test]
    fn decodes_an_error_reply() {
        let e = decode(r#"{"id":14,"ok":false,"err":"crc","msg":"the checksum does not match"}"#)
            .unwrap();
        assert_eq!(
            e,
            Incoming::Reply {
                id: Some(14),
                result: Err(ProtoError {
                    code: "crc".into(),
                    msg: "the checksum does not match".into()
                }),
            }
        );
        // `line` errors carry no id.
        let e = decode(r#"{"ok":false,"err":"line","msg":"long"}"#).unwrap();
        assert!(matches!(
            e,
            Incoming::Reply {
                id: None,
                result: Err(_)
            }
        ));
    }

    #[test]
    fn decode_rejects_what_is_not_a_frame() {
        assert_eq!(decode(""), Err(FrameError::EmptyLine));
        assert_eq!(decode("\n"), Err(FrameError::EmptyLine));
        assert_eq!(decode("\r\n"), Err(FrameError::EmptyLine));
        assert!(matches!(
            decode("this is not json"),
            Err(FrameError::NotJson(_))
        ));
        assert!(matches!(decode("[1,2]"), Err(FrameError::Shape(_))));
        assert!(matches!(decode(r#"{"foo":1}"#), Err(FrameError::Shape(_))));
        assert!(matches!(
            decode(r#"{"id":-1,"ok":true}"#),
            Err(FrameError::Shape(_))
        ));
        assert!(matches!(
            decode(r#"{"id":4294967296,"ok":true}"#),
            Err(FrameError::Shape(_))
        ));
        assert!(matches!(
            decode(r#"{"id":1,"ok":"si"}"#),
            Err(FrameError::Shape(_))
        ));
        // A numeric `ok` is only 0 or 1 (bench firmware, §8): 2, -1 or 1.5 are malformed, not "true".
        for line in [
            r#"{"ok":2,"pong":1}"#,
            r#"{"ok":-1,"pong":1}"#,
            r#"{"ok":1.5,"pong":1}"#,
        ] {
            assert!(
                matches!(decode(line), Err(FrameError::Shape(FrameShape::OkNot0Or1))),
                "{line}"
            );
        }
        assert!(
            matches!(decode(r#"{"id":1,"ok":false}"#), Err(FrameError::Shape(_))),
            "error without err"
        );
        // A telemetry line missing a field is not a telemetry line.
        assert!(matches!(
            decode(r#"{"ev":"t","t":1}"#),
            Err(FrameError::Shape(_))
        ));
    }

    #[test]
    fn decode_rejects_lines_longer_than_1024_bytes() {
        let padding = "x".repeat(MAX_LINE);
        let line = format!(r#"{{"ev":"log","level":"info","msg":"{padding}"}}"#);
        assert_eq!(decode(&line), Err(FrameError::LineTooLong));
        // Right at the limit (1024 with the newline) it is accepted.
        let empty = r#"{"ev":"log","level":"info","msg":""}"#.len() + 1;
        let exact = format!(
            r#"{{"ev":"log","level":"info","msg":"{}"}}"#,
            "x".repeat(MAX_LINE - empty)
        );
        assert_eq!(exact.len() + 1, MAX_LINE);
        assert!(decode(&exact).is_ok());
        let too_long = format!(
            r#"{{"ev":"log","level":"info","msg":"{}"}}"#,
            "x".repeat(MAX_LINE - empty + 1)
        );
        assert_eq!(decode(&too_long), Err(FrameError::LineTooLong));
    }

    // ------------------------------------------------- constructors per reply

    #[test]
    fn hello_with_a_build_date() {
        let (_, m) = resp_ok(
            r#"{"id":1,"ok":true,"proto":1,"fw":"0.1.0","board":"rev04b","fitted":{"ps":[true,true,false,false],"lip":false,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512,"built":"2026-11-05 14:14"}"#,
        );
        let h = Hello::from(&m).unwrap();
        assert_eq!(h.built.as_deref(), Some("2026-11-05 14:14"));
        // Without `built` it is not serialised: the `hello` stays as it always was.
        let stem = Hello { built: None, ..h };
        assert!(!serde_json::to_string(&stem).unwrap().contains("built"));
    }

    #[test]
    fn hello_from_the_reply() {
        let (_, m) = resp_ok(
            r#"{"id":1,"ok":true,"proto":1,"fw":"0.1.0","board":"rev04b","fitted":{"ps":[true,true,false,false],"lip":false,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512}"#,
        );
        assert_eq!(
            Hello::from(&m).unwrap(),
            Hello {
                proto: 1,
                fw: "0.1.0".into(),
                board: "rev04b".into(),
                fitted: Fitted {
                    ps: [true, true, false, false],
                    lip: false,
                    joy: true,
                    in_jack: false
                },
                fs_kpa: [2.0; 4],
                built: None,
                slots: None,
                bootsel: false,
                mode: None,
                loader: None,
                part: None,
                trial: false,
            }
        );
        assert!(matches!(
            Hello::from(&map(json!({"proto":1}))),
            Err(FrameError::Shape(_))
        ));
    }

    /// The three fields of the update without buttons (firmware 0.2.0): optional, and a `hello` without them reads
    /// as a firmware that does not know `bootsel`, has no partition table and is not on trial.
    #[test]
    fn hello_with_bootsel_partition_and_trial() {
        let (_, m) = resp_ok(
            r#"{"id":1,"ok":true,"proto":1,"fw":"0.2.0","board":"rev05b","fitted":{"ps":[true,true,true,true],"lip":true,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512,"slots":5,"bootsel":true,"part":"B","trial":true}"#,
        );
        let h = Hello::from(&m).unwrap();
        assert!(h.bootsel && h.trial);
        assert_eq!(h.part.as_deref(), Some("B"));
        // Off, they are not serialised: the `hello` of an earlier firmware stays as it always was.
        let old = Hello {
            bootsel: false,
            part: None,
            trial: false,
            ..h
        };
        let text = serde_json::to_string(&old).unwrap();
        for field in ["bootsel", "part", "trial"] {
            assert!(!text.contains(field), "{field}: {text}");
        }
        let (_, m) = resp_ok(
            r#"{"id":1,"ok":true,"proto":1,"fw":"0.1.0","board":"rev04b","fitted":{"ps":[true,true,false,false],"lip":false,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512}"#,
        );
        let h = Hello::from(&m).unwrap();
        assert!(!h.bootsel && !h.trial && h.part.is_none());
        // A `bootsel` that is not a boolean is a malformed reply.
        let mut bad = m.clone();
        bad.insert("bootsel".into(), json!("yes"));
        assert!(matches!(Hello::from(&bad), Err(FrameError::Shape(_))));
    }

    #[test]
    fn files_from_ls_and_commit() {
        let (_, m) = resp_ok(
            r#"{"id":9,"ok":true,"files":[{"name":"game.csv","size":208,"crc":"4199ae0b"},{"name":"prefs.csv","size":0,"crc":"00000000"}]}"#,
        );
        assert_eq!(
            ControllerFile::list_from(&m).unwrap(),
            vec![
                ControllerFile {
                    name: "game.csv".into(),
                    size: 208,
                    crc: 0x4199_ae0b
                },
                ControllerFile {
                    name: "prefs.csv".into(),
                    size: 0,
                    crc: 0
                },
            ]
        );
        let (_, empty) = resp_ok(r#"{"id":2,"ok":true,"files":[]}"#);
        assert_eq!(ControllerFile::list_from(&empty).unwrap(), vec![]);
        assert!(matches!(
            ControllerFile::list_from(&Map::new()),
            Err(FrameError::Shape(_))
        ));
        // A crc that is not 8 lowercase hexadecimal digits is not valid.
        let bad = map(json!({"files":[{"name":"a.csv","size":1,"crc":"4199AE0B"}]}));
        assert!(matches!(
            ControllerFile::list_from(&bad),
            Err(FrameError::Shape(_))
        ));
    }

    #[test]
    fn controller_file_round_trips_with_the_crc_in_hexadecimal() {
        let f = ControllerFile {
            name: "a.csv".into(),
            size: 3,
            crc: 0xa,
        };
        assert_eq!(
            serde_json::to_value(&f).unwrap(),
            json!({"name":"a.csv","size":3,"crc":"0000000a"})
        );
    }

    #[test]
    fn read_chunk_from_read() {
        let m = map(json!({"data":"UXVhZA==","eof":false}));
        assert_eq!(
            ReadChunk::from(&m).unwrap(),
            ReadChunk {
                data: b"Quad".to_vec(),
                eof: false
            }
        );
        let end = map(json!({"data":"","eof":true}));
        assert_eq!(
            ReadChunk::from(&end).unwrap(),
            ReadChunk {
                data: vec![],
                eof: true
            }
        );
        assert!(matches!(
            ReadChunk::from(&map(json!({"data":"%%%","eof":true}))),
            Err(FrameError::Shape(_))
        ));
        assert!(matches!(
            ReadChunk::from(&map(json!({"data":"AQ=="}))),
            Err(FrameError::Shape(_))
        ));
    }

    #[test]
    fn staged_status_from_status() {
        let m = map(
            json!({"staged":["game_b.csv"],"removed":["game_a.csv"],"profile":"game_b.csv","mode":1}),
        );
        assert_eq!(
            StagedStatus::from(&m).unwrap(),
            StagedStatus {
                staged: vec!["game_b.csv".into()],
                removed: vec!["game_a.csv".into()],
                profile: Some("game_b.csv".into()),
                factory: false,
                slot: None,
                slots: None,
            }
        );
        // `factory` was added without changing `proto`: an earlier firmware does not send it and it comes out `false`; with
        // it, the factory profile can come without a name or with that of the unusable profile.
        let without_profile = map(json!({"staged":[],"removed":[],"profile":null,"mode":1}));
        assert_eq!(
            StagedStatus::from(&without_profile).unwrap(),
            StagedStatus {
                staged: vec![],
                removed: vec![],
                profile: None,
                factory: false,
                slot: None,
                slots: None,
            }
        );
        let factory = map(json!({"staged":[],"removed":[],"profile":null,"mode":1,"factory":true}));
        assert!(StagedStatus::from(&factory).unwrap().factory);
        let unusable =
            map(json!({"staged":[],"removed":[],"profile":"broken.csv","mode":1,"factory":true}));
        let e = StagedStatus::from(&unusable).unwrap();
        assert_eq!(
            (e.profile.as_deref(), e.factory),
            (Some("broken.csv"), true)
        );
        // A `factory` that is not a boolean is a malformed reply.
        let bad = map(json!({"staged":[],"removed":[],"profile":null,"factory":"si"}));
        assert!(matches!(
            StagedStatus::from(&bad),
            Err(FrameError::Shape(_))
        ));
        assert!(matches!(
            StagedStatus::from(&Map::new()),
            Err(FrameError::Shape(_))
        ));
    }

    // ------------------------------------------------------------------- slots

    #[test]
    fn hello_with_slots() {
        let (_, m) = resp_ok(
            r#"{"id":1,"ok":true,"proto":1,"fw":"0.1.0","board":"rev04b","fitted":{"ps":[true,true,false,false],"lip":false,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512,"slots":5}"#,
        );
        let h = Hello::from(&m).unwrap();
        assert_eq!(h.slots, Some(5));
        let stem = Hello { slots: None, ..h };
        assert!(!serde_json::to_string(&stem).unwrap().contains("slots"));
    }

    #[test]
    fn an_old_hello_without_slots_is_read() {
        let (_, m) = resp_ok(
            r#"{"id":1,"ok":true,"proto":1,"fw":"0.1.0","board":"rev04b","fitted":{"ps":[true,true,false,false],"lip":false,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512}"#,
        );
        assert_eq!(Hello::from(&m).unwrap().slots, None);
    }

    #[test]
    fn status_with_slots() {
        let m = map(json!({
            "staged":[],"removed":[],"profile":"b.csv","mode":1,"slot":2,
            "slots":[
                {"n":1,"file":"a.csv","color":"0050FF"},
                {"n":2,"file":"b.csv","color":"FF8800"},
                {"n":3,"file":null,"color":"0050FF"}
            ]
        }));
        let e = StagedStatus::from(&m).unwrap();
        assert_eq!(e.slot, Some(2));
        let r = e.slots.unwrap();
        assert_eq!(r.len(), 3);
        assert_eq!(
            r[1],
            SlotDto {
                n: 2,
                file: Some("b.csv".into()),
                color: "FF8800".into()
            }
        );
        assert_eq!(r[2].file, None);
        // With no active slot the firmware sends `slot:null`; an old firmware sends nothing.
        let null_slot = map(json!({"staged":[],"removed":[],"profile":null,"slot":null}));
        let e = StagedStatus::from(&null_slot).unwrap();
        assert_eq!((e.slot, e.slots), (None, None));
        let legacy = map(json!({"staged":[],"removed":[],"profile":null,"mode":1}));
        let e = StagedStatus::from(&legacy).unwrap();
        assert_eq!((e.slot, e.slots), (None, None));
    }

    #[test]
    fn a_status_with_an_unknown_field_is_read() {
        let m = map(json!({"staged":[],"removed":[],"profile":null,"slot":1,"future":{"x":1}}));
        assert_eq!(StagedStatus::from(&m).unwrap().slot, Some(1));
    }

    #[test]
    fn the_slot_command_is_serialized() {
        let v: Value = serde_json::from_str(&encode(12, &Request::Slot { n: 2 }).unwrap()).unwrap();
        assert_eq!(v, json!({"id":12,"cmd":"slot","n":2}));
        let p: Request = serde_json::from_str(r#"{"id":1,"cmd":"slot","n":5}"#).unwrap();
        assert_eq!(p, Request::Slot { n: 5 });
        // `n` as text or outside u8 is not a command of this crate.
        assert!(serde_json::from_str::<Request>(r#"{"cmd":"slot","n":"2"}"#).is_err());
        assert!(serde_json::from_str::<Request>(r#"{"cmd":"slot","n":300}"#).is_err());
    }

    #[test]
    fn the_slot_event_is_read() {
        assert_eq!(
            decode(
                "{\"ev\":\"slot\",\"n\":3}
"
            )
            .unwrap(),
            Incoming::Slot { n: 3 }
        );
        // 0 = no active slot (the active one was dropped and no other has a profile).
        assert_eq!(
            decode(r#"{"ev":"slot","n":0}"#).unwrap(),
            Incoming::Slot { n: 0 }
        );
        assert!(matches!(
            decode(r#"{"ev":"slot","n":"3"}"#),
            Err(FrameError::Shape(_))
        ));
        assert!(matches!(
            decode(r#"{"ev":"slot"}"#),
            Err(FrameError::Shape(_))
        ));
    }

    // ------------------------------------------------------- loader A, log and rescue

    /// The `hello` of the firmware B 0.3.0 launched by the loader A, as the rev05b gave it on the bench (2026-11-28).
    const HELLO_B_UNDER_A: &str = r#"{"id":1,"ok":true,"proto":1,"fw":"0.3.0","board":"rev05b","fitted":{"ps":[true,true,true,true],"lip":true,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512,"slots":5,"bootsel":true,"mode":"normal","loader":"0.1.0","part":"B"}"#;

    /// The `hello` of the loader A's rescue mode with no valid firmware B.
    const RESCUE_HELLO: &str = r#"{"id":1,"ok":true,"proto":1,"mode":"rescue","board":"rev05b","loader":"0.1.0","fw":null,"reason":"b_invalid","max_line":1024,"max_chunk":512}"#;

    #[test]
    fn hello_with_mode_and_loader() {
        let (_, m) = resp_ok(HELLO_B_UNDER_A);
        let h = Hello::from(&m).unwrap();
        assert_eq!(h.mode.as_deref(), Some("normal"));
        assert_eq!(h.loader.as_deref(), Some("0.1.0"));
        assert_eq!(h.part.as_deref(), Some("B"));
        assert!(h.bootsel && !h.trial, "0.3.0 sends no trial");
        assert_eq!(
            ControllerHello::from(&m).unwrap(),
            ControllerHello::Normal(h.clone())
        );
        // Without the loader A (a firmware older than 0.3.0, or B running on its own) neither comes, and neither is
        // written: the `hello` stays as it was.
        let alone = Hello {
            mode: None,
            loader: None,
            ..h.clone()
        };
        let text = serde_json::to_string(&alone).unwrap();
        assert!(!text.contains("mode") && !text.contains("loader"), "{text}");
        let mut without = m.clone();
        without.remove("mode");
        without.remove("loader");
        assert_eq!(
            ControllerHello::from(&without).unwrap(),
            ControllerHello::Normal(alone)
        );
        // A `mode` this app does not know is still a normal `hello`, read as it comes.
        let mut other = m.clone();
        other.insert("mode".into(), json!("future"));
        let ControllerHello::Normal(o) = ControllerHello::from(&other).unwrap() else {
            panic!("a normal hello was expected");
        };
        assert_eq!(o.mode.as_deref(), Some("future"));
        // A `loader` or a `mode` that is not text is a malformed reply.
        for (k, v) in [("loader", json!(1)), ("mode", json!(true))] {
            let mut bad = m.clone();
            bad.insert(k.into(), v);
            assert!(
                matches!(ControllerHello::from(&bad), Err(FrameError::Shape(_))),
                "{k}"
            );
        }
        // Written as a `ControllerHello`, the normal one is the `Hello` itself.
        assert_eq!(
            serde_json::to_value(ControllerHello::Normal(h.clone())).unwrap(),
            serde_json::to_value(&h).unwrap()
        );
    }

    #[test]
    fn rescue_hello_parses_with_null_fw() {
        let (_, m) = resp_ok(RESCUE_HELLO);
        let expected = RescueHello {
            proto: 1,
            board: "rev05b".into(),
            loader: "0.1.0".into(),
            fw: None,
            reason: "b_invalid".into(),
            max_line: 1024,
            max_chunk: 512,
        };
        assert_eq!(
            ControllerHello::from(&m).unwrap(),
            ControllerHello::Rescue(expected.clone())
        );
        assert_eq!(RescueHello::from(&m).unwrap(), expected);
        // It carries no `fitted` and no `fs_kpa`: it is not a `Hello`.
        assert!(matches!(Hello::from(&m), Err(FrameError::Shape(_))));
        // With a firmware B that A found (`b_failed`, `requested`), `fw` is its version; a `reason` this app does not
        // know (`unknown`, which A sends when it has no other) is read as it comes.
        for (fw, reason) in [
            (json!("0.3.0"), "b_failed"),
            (json!("0.3.0"), "requested"),
            (json!(null), "unknown"),
        ] {
            let mut r = m.clone();
            r.insert("fw".into(), fw.clone());
            r.insert("reason".into(), json!(reason));
            let ControllerHello::Rescue(h) = ControllerHello::from(&r).unwrap() else {
                panic!("a rescue hello was expected");
            };
            assert_eq!(h.fw.as_deref(), fw.as_str(), "{reason}");
            assert_eq!(h.reason, reason);
        }
        // Written back, it is the line of the wire: `mode` and a `fw` that is `null`.
        let mut wire = map(serde_json::from_str(RESCUE_HELLO).unwrap());
        wire.remove("id");
        wire.remove("ok");
        assert_eq!(
            serde_json::to_value(ControllerHello::Rescue(expected)).unwrap(),
            Value::Object(wire)
        );
        // Without one of the fields A always sends, or with one of another type, it is malformed.
        for k in [
            "proto",
            "board",
            "loader",
            "fw",
            "reason",
            "max_line",
            "max_chunk",
        ] {
            let mut r = m.clone();
            r.remove(k);
            assert!(
                matches!(ControllerHello::from(&r), Err(FrameError::Shape(_))),
                "without {k}"
            );
        }
        let mut bad = m.clone();
        bad.insert("fw".into(), json!(3));
        assert!(matches!(
            ControllerHello::from(&bad),
            Err(FrameError::Shape(_))
        ));
    }

    #[test]
    fn log_page_decodes() {
        // A's BOOT and RESCUE of a first boot with no valid B, and a CLOCK of B in the next boot.
        let (_, m) = resp_ok(
            r#"{"id":9,"ok":true,"entries":[[1,1,3,1,1,"00ff0000000000000000000000000000"],[2,1,41,6,1,"01010000000000000000000000000000"],[3,2,250,10,2,"80190a6b000000000000000000000000"]],"next":4}"#,
        );
        let page = LogPage::from(&m).unwrap();
        assert_eq!(page.next, Some(4));
        let mut boot = [0u8; 16];
        boot[1] = 0xff;
        let mut rescue = [0u8; 16];
        rescue[..2].copy_from_slice(&[1, 1]);
        let mut clock = [0u8; 16];
        clock[..4].copy_from_slice(&1_795_824_000u32.to_le_bytes());
        assert_eq!(
            page.entries,
            vec![
                LogEntry {
                    seq: 1,
                    boot: 1,
                    ms: 3,
                    kind: LogEntry::BOOT,
                    writer: LogEntry::WRITER_A,
                    data: boot
                },
                LogEntry {
                    seq: 2,
                    boot: 1,
                    ms: 41,
                    kind: LogEntry::RESCUE,
                    writer: LogEntry::WRITER_A,
                    data: rescue
                },
                LogEntry {
                    seq: 3,
                    boot: 2,
                    ms: 250,
                    kind: LogEntry::CLOCK,
                    writer: LogEntry::WRITER_B,
                    data: clock
                },
            ]
        );
        // Written back, it is the page of the wire.
        let mut wire = m.clone();
        wire.remove("id");
        assert_eq!(serde_json::to_value(&page).unwrap(), Value::Object(wire));
        // The last page: `next` is `null`.
        let (_, last) = resp_ok(r#"{"id":10,"ok":true,"entries":[],"next":null}"#);
        let last = LogPage::from(&last).unwrap();
        assert_eq!(
            last,
            LogPage {
                entries: vec![],
                next: None
            }
        );
        assert_eq!(
            serde_json::to_value(&last).unwrap(),
            json!({"entries":[],"next":null})
        );
        // What is not an entry of the log is a malformed page.
        let hex = "00000000000000000000000000000000";
        for bad in [
            json!([[1, 1, 3, 1, 1, "00FF0000000000000000000000000000"]]), // upper case
            json!([[1, 1, 3, 1, 1, "0000000000000000000000000000000"]]),  // 31 digits
            json!([[1, 1, 3, 1, 1, "000000000000000000000000000000000"]]), // 33 digits
            json!([[1, 1, 3, 1, 1, "zz000000000000000000000000000000"]]),
            json!([[1, 1, 3, 1, 1, "+0000000000000000000000000000000"]]),
            json!([[1, 1, 3, 1, 1, 0]]),
            json!([[1, 1, 3, 1, hex]]),
            json!([[1, 1, 3, 1, 1, hex, 0]]),
            json!([[-1, 1, 3, 1, 1, hex]]),
            json!([[4_294_967_296u64, 1, 3, 1, 1, hex]]),
            json!([[1, 65_536, 3, 1, 1, hex]]),
            json!([[1, 1, 1.5, 1, 1, hex]]),
            json!([[1, 1, 3, 256, 1, hex]]),
            json!([[1, 1, 3, 1, 256, hex]]),
            json!([{"seq":1}]),
            json!({"seq":1}),
        ] {
            let page = map(json!({"entries": bad, "next": null}));
            assert!(
                matches!(LogPage::from(&page), Err(FrameError::Shape(_))),
                "{page:?}"
            );
        }
        for next in [json!("4"), json!(-1), json!(4_294_967_296u64)] {
            let page = map(json!({"entries": [], "next": next}));
            assert!(
                matches!(LogPage::from(&page), Err(FrameError::Shape(_))),
                "{page:?}"
            );
        }
        assert!(matches!(
            LogPage::from(&map(json!({"next": null}))),
            Err(FrameError::Shape(_))
        ));
        // `next` is always there, `null` on the last page: a page without it is malformed, not the last one.
        assert!(matches!(
            LogPage::from(&map(json!({"entries": []}))),
            Err(FrameError::Shape(_))
        ));
    }

    #[test]
    fn the_widest_log_page_fits_a_line() {
        // Ten entries with every number at its widest (core/logcmd.c: about 790 bytes): the codec reads them.
        let widest = LogEntry {
            seq: u32::MAX,
            boot: u16::MAX,
            ms: u32::MAX,
            kind: u8::MAX,
            writer: u8::MAX,
            data: [0xff; 16],
        };
        let page = LogPage {
            entries: vec![widest; 10],
            next: Some(u32::MAX),
        };
        let mut reply = map(serde_json::to_value(&page).unwrap());
        reply.insert("id".into(), json!(u32::MAX));
        reply.insert("ok".into(), json!(true));
        let line = format!("{}\n", Value::Object(reply));
        assert!(line.len() <= MAX_LINE && line.len() > 700, "{}", line.len());
        let (_, m) = resp_ok(&line);
        assert_eq!(LogPage::from(&m).unwrap(), page);
    }

    #[test]
    fn clock_and_rescue_encode() {
        assert_eq!(
            encode(
                3,
                &Request::Clock {
                    time: 1_795_824_000
                }
            )
            .unwrap(),
            "{\"id\":3,\"cmd\":\"clock\",\"time\":1795824000}\n"
        );
        assert_eq!(
            encode(4, &Request::Rescue).unwrap(),
            "{\"id\":4,\"cmd\":\"rescue\"}\n"
        );
        assert_eq!(
            encode(5, &Request::Reboot).unwrap(),
            "{\"id\":5,\"cmd\":\"reboot\"}\n"
        );
        assert_eq!(
            encode(6, &Request::Log { from: 0, n: 10 }).unwrap(),
            "{\"id\":6,\"cmd\":\"log\",\"from\":0,\"n\":10}\n"
        );
        // Read back, as the simulated controller reads them; the ranges (`n` from 1 to 10) are its business.
        let read = |line: &str| serde_json::from_str::<Request>(line);
        assert_eq!(
            read(r#"{"id":1,"cmd":"clock","time":4294967295}"#).unwrap(),
            Request::Clock { time: u32::MAX }
        );
        assert_eq!(
            read(r#"{"id":1,"cmd":"log","from":4294967295,"n":0}"#).unwrap(),
            Request::Log {
                from: u32::MAX,
                n: 0
            }
        );
        assert_eq!(read(r#"{"cmd":"rescue"}"#).unwrap(), Request::Rescue);
        assert_eq!(read(r#"{"cmd":"reboot"}"#).unwrap(), Request::Reboot);
        for bad in [
            r#"{"cmd":"clock"}"#,
            r#"{"cmd":"clock","time":"1"}"#,
            r#"{"cmd":"clock","time":4294967296}"#,
            r#"{"cmd":"clock","time":-1}"#,
            r#"{"cmd":"clock","time":1.5}"#,
            r#"{"cmd":"log","n":10}"#,
            r#"{"cmd":"log","from":0}"#,
            r#"{"cmd":"log","from":4294967296,"n":10}"#,
            r#"{"cmd":"log","from":0,"n":256}"#,
        ] {
            assert!(read(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn log_entries_say_their_event() {
        let entry = |kind: u8, data: &[u8]| {
            let mut d = [0u8; 16];
            d[..data.len()].copy_from_slice(data);
            LogEntry {
                seq: 1,
                boot: 1,
                ms: 0,
                kind,
                writer: LogEntry::WRITER_A,
                data: d,
            }
        };
        let le = |v: u32| v.to_le_bytes();
        // EV_BOOT: cause, boot type, watchdog reason, then CHIP_RESET, SCRATCH0 and SCRATCH1 (core/loader.h).
        let mut boot = vec![1, 0x84, 0x01, 0];
        boot.extend(le(0x0001_0000));
        boot.extend(le(0x51a4_0001));
        boot.extend(le(0x51a5_0002));
        assert_eq!(
            entry(LogEntry::BOOT, &boot).event(),
            LogEvent::Boot {
                cause: 1,
                boot_type: 0x84,
                watchdog_reason: 1,
                chip_reset: 0x0001_0000,
                scratch0: 0x51a4_0001,
                scratch1: 0x51a5_0002
            }
        );
        let mut updated = le(0x0000_00c8).to_vec();
        updated.extend(le(0x0000_012c));
        assert_eq!(
            entry(LogEntry::B_UPDATED, &updated).event(),
            LogEvent::BUpdated {
                from: 0xc8,
                to: 0x12c
            }
        );
        assert_eq!(
            entry(LogEntry::LAUNCH_B, &le(0x12c)).event(),
            LogEvent::LaunchB { version: 0x12c }
        );
        assert_eq!(entry(LogEntry::B_HEALTHY, &[]).event(), LogEvent::BHealthy);
        assert_eq!(
            entry(LogEntry::B_FAILED, &[3]).event(),
            LogEvent::BFailed { in_a_row: 3 }
        );
        let mut rescue = vec![2, 4, 0, 0];
        rescue.extend((-4i32).to_le_bytes());
        assert_eq!(
            entry(LogEntry::RESCUE, &rescue).event(),
            LogEvent::Rescue {
                reason: 2,
                check: 4,
                chain_result: -4
            }
        );
        let mut fault = le(0x1000_a1b2).to_vec();
        fault.extend(le(0x1000_a0f1));
        fault.extend(le(0x0000_8200));
        fault.extend(0x0003u16.to_le_bytes());
        fault.extend(0xbeefu16.to_le_bytes());
        assert_eq!(
            entry(LogEntry::FAULT, &fault).event(),
            LogEvent::Fault {
                pc: 0x1000_a1b2,
                lr: 0x1000_a0f1,
                cfsr: 0x8200,
                flags: 3,
                record_crc: 0xbeef
            }
        );
        assert_eq!(
            entry(LogEntry::CLOCK, &le(1_795_824_000)).event(),
            LogEvent::Clock {
                unix_s: 1_795_824_000
            }
        );
        // EV_A_UPDATED: the version of the A that is running (core/loader.h); EV_LAYOUT: the partition table's,
        // `(major << 16) | minor` of its VERSION item.
        assert_eq!(
            entry(LogEntry::A_UPDATED, &le(0x66)).event(),
            LogEvent::AUpdated { version: 0x66 }
        );
        assert_eq!(
            entry(LogEntry::LAYOUT, &le(0x0001_0000)).event(),
            LogEvent::Layout { table: 0x0001_0000 }
        );
        for (kind, event) in [
            (LogEntry::BOOTSEL, LogEvent::Bootsel),
            (LogEntry::RESCUE_REQ, LogEvent::RescueRequested),
            (0, LogEvent::Unknown),
            (13, LogEvent::Unknown),
        ] {
            assert_eq!(entry(kind, &[]).event(), event, "{kind}");
        }
        // The names of the firmware (core/evlog.h, without EV_), for the text of the log.
        let names: Vec<_> = (0..=13).map(|k| entry(k, &[]).kind_name()).collect();
        assert_eq!(
            names,
            [
                None,
                Some("BOOT"),
                Some("B_UPDATED"),
                Some("LAUNCH_B"),
                Some("B_HEALTHY"),
                Some("B_FAILED"),
                Some("RESCUE"),
                Some("FAULT"),
                Some("A_UPDATED"),
                Some("LAYOUT"),
                Some("CLOCK"),
                Some("BOOTSEL"),
                Some("RESCUE_REQ"),
                None
            ]
        );
        // And the names of the enums the bytes carry (core/bootctl.h, core/loader.h).
        assert_eq!(LogEvent::boot_cause_name(0), Some("power_on"));
        assert_eq!(LogEvent::boot_cause_name(3), Some("other"));
        assert_eq!(LogEvent::rescue_reason_name(1), Some("b_invalid"));
        assert_eq!(LogEvent::rescue_reason_name(3), Some("requested"));
        assert_eq!(LogEvent::b_check_name(4), Some("refused"));
        // A byte out of range (a newer firmware's, or a damaged entry) has no name, and nothing panics.
        assert_eq!(LogEvent::boot_cause_name(4), None);
        assert_eq!(LogEvent::rescue_reason_name(255), None);
        assert_eq!(LogEvent::b_check_name(5), Some("bad_hash"));
        assert_eq!(LogEvent::b_check_name(6), Some("no_hash"));
        assert_eq!(LogEvent::b_check_name(7), None);
    }

    // ---------------------------------------------------------------------- crc

    #[test]
    fn crc32_ieee() {
        // Check vector from PROTOCOL.md §1.
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
        assert_eq!(crc32(b""), 0);
    }

    #[test]
    fn crc_in_hexadecimal() {
        assert_eq!(crc_to_hex(0x013d_1f1c), "013d1f1c");
        assert_eq!(crc_to_hex(0), "00000000");
        assert_eq!(crc_to_hex(0xa), "0000000a");
        assert_eq!(crc_to_hex(u32::MAX), "ffffffff");
        assert_eq!(crc_from_hex("013d1f1c"), Ok(0x013d_1f1c));
        assert_eq!(crc_from_hex("00000000"), Ok(0));
        for bad in [
            "",
            "13d1f1c",
            "0013d1f1c",
            "013D1F1C",
            "013d1f1g",
            "+13d1f1c",
            "0x3d1f1c0",
            " 13d1f1c",
        ] {
            assert!(
                matches!(crc_from_hex(bad), Err(FrameError::Shape(_))),
                "{bad:?}"
            );
        }
    }
}
