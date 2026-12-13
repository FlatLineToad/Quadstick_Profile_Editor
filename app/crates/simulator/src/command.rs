//! Reading of a raw request (PROTOCOL.md §3 and §4).
//!
//! `Request` can read itself from a line, but it gives a single serde error for any defect, and
//! the precedence of §4 (`line`, `cmd`, `args` of the request alone, `name`, state) requires looking at
//! the JSON by hand. Here everything that can be seen **by looking only at the request** is checked (types,
//! ranges, `id`, base64) and the already validated typed `Request` is built; the `name` and the state
//! are checked by whoever handles it.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use protocol::{MAX_CHUNK, Request, crc_from_hex};
use serde_json::{Map, Value};

use crate::ProtoFailure;
use crate::messages;

/// The v1 commands (§3).
const COMMANDS: [&str; 13] = [
    "hello",
    "ls",
    "read",
    "stage_begin",
    "stage_data",
    "stage_end",
    "stage_rm",
    "status",
    "commit",
    "revert",
    "stream",
    "zero",
    "joycal",
];

/// The `msg` of the `args` error of the `slot` command, for an `n` that is invalid or an empty slot.
pub(crate) const SLOT_ERROR: &str = messages::SLOT_ERROR;

/// The commands of the rescue mode of the loader A (PROTOCOL.md, «Modo rescate»): only these four.
const RESCUE_COMMANDS: [&str; 4] = ["hello", "log", "bootsel", "reboot"];

/// What the running image can do, which decides the commands it knows (§4: one it cannot do is unknown, `cmd`).
#[derive(Debug, Clone, Copy)]
pub(crate) struct Knows {
    /// It is the rescue mode of the loader A: only [`RESCUE_COMMANDS`].
    pub(crate) rescue_mode: bool,
    /// `slot`: a firmware with slots.
    pub(crate) slots: bool,
    /// `bootsel`: a firmware from 0.2.0 on.
    pub(crate) bootsel: bool,
    /// `log` and `clock`: a firmware B with its event log (0.3.0 on).
    pub(crate) log: bool,
    /// `rescue`: a firmware B that the loader A launched.
    pub(crate) rescue: bool,
}

/// This controller knows the command.
pub(crate) fn is_command(cmd: &str, k: Knows) -> bool {
    if k.rescue_mode {
        return RESCUE_COMMANDS.contains(&cmd);
    }
    COMMANDS.contains(&cmd)
        || match cmd {
            "slot" => k.slots,
            "bootsel" => k.bootsel,
            "log" | "clock" => k.log,
            "rescue" => k.rescue,
            _ => false,
        }
}

/// The `id` of the request: an integer from 0 to 4294967295. `None` if missing or invalid (a decimal
/// such as `1.0`, a negative, a string...).
pub(crate) fn id_of(m: &Map<String, Value>) -> Option<u32> {
    m.get("id")?.as_u64().and_then(|n| u32::try_from(n).ok())
}

/// `name` of a command that carries one, which has to be a string (its validity is up to `name`).
fn name_field(m: &Map<String, Value>) -> Result<String, ProtoFailure> {
    match m.get("name") {
        Some(Value::String(s)) => Ok(s.clone()),
        Some(_) => Err(ProtoFailure::args(messages::NAME_NOT_STRING)),
        None => Err(ProtoFailure::args(messages::MISSING_NAME)),
    }
}

/// An integer with no decimal part and non-negative (`off`, `len`, `size`), 32-bit as in
/// `Request`.
fn integer(m: &Map<String, Value>, key: &str) -> Result<u32, ProtoFailure> {
    match m.get(key) {
        None => Err(ProtoFailure::args(messages::missing_field(key))),
        Some(v) => v
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .ok_or_else(|| ProtoFailure::args(messages::not_integer(key))),
    }
}

/// Reads the `cmd` request from the fields of the line. All the defects it gives are `args`
/// (except an unknown command, which is `cmd`).
pub(crate) fn read(cmd: &str, m: &Map<String, Value>) -> Result<Request, ProtoFailure> {
    Ok(match cmd {
        "hello" => Request::Hello,
        "ls" => Request::Ls,
        "status" => Request::Status,
        "commit" => Request::Commit,
        "revert" => Request::Revert,
        "zero" => Request::Zero,
        "joycal" => Request::Joycal,
        "bootsel" => Request::Bootsel,
        "read" => {
            let name = name_field(m)?;
            let off = integer(m, "off")?;
            let len = integer(m, "len")?;
            if !(1..=MAX_CHUNK as u32).contains(&len) {
                return Err(ProtoFailure::args(messages::len_out_of_range(MAX_CHUNK)));
            }
            Request::Read { name, off, len }
        }
        "stage_begin" => {
            let name = name_field(m)?;
            let size = integer(m, "size")?;
            let crc = match m.get("crc") {
                Some(Value::String(s)) => {
                    crc_from_hex(s).map_err(|_| ProtoFailure::args(messages::CRC_MALFORMED))?
                }
                _ => return Err(ProtoFailure::args(messages::MISSING_CRC)),
            };
            Request::StageBegin { name, size, crc }
        }
        "stage_data" => {
            let name = name_field(m)?;
            let off = integer(m, "off")?;
            let data = match m.get("data") {
                Some(Value::String(s)) => STANDARD
                    .decode(s)
                    .map_err(|_| ProtoFailure::args(messages::DATA_NOT_BASE64))?,
                _ => return Err(ProtoFailure::args(messages::MISSING_DATA)),
            };
            if !(1..=MAX_CHUNK).contains(&data.len()) {
                return Err(ProtoFailure::args(messages::data_out_of_range(MAX_CHUNK)));
            }
            Request::StageData { name, off, data }
        }
        "stage_end" => Request::StageEnd {
            name: name_field(m)?,
        },
        "stage_rm" => Request::StageRm {
            name: name_field(m)?,
        },
        "stream" => match m.get("on") {
            Some(Value::Bool(on)) => Request::Stream { on: *on },
            _ => return Err(ProtoFailure::args(messages::MISSING_ON)),
        },
        "rescue" => Request::Rescue,
        "reboot" => Request::Reboot,
        "log" => {
            let from = m
                .get("from")
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok());
            match (from, m.get("n").and_then(Value::as_u64)) {
                (Some(from), Some(n @ 1..=10)) => Request::Log { from, n: n as u8 },
                _ => return Err(ProtoFailure::args(messages::LOG_ARGS)),
            }
        }
        "clock" => match m
            .get("time")
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
        {
            Some(time) => Request::Clock { time },
            None => return Err(ProtoFailure::args(messages::CLOCK_ARGS)),
        },
        // Whether the slot has a profile is checked by whoever handles it; it also gives `args` (like the firmware).
        "slot" => match m.get("n").and_then(Value::as_u64) {
            Some(n @ 1..=5) => Request::Slot { n: n as u8 },
            _ => return Err(ProtoFailure::args(SLOT_ERROR)),
        },
        another => return Err(ProtoFailure::cmd(messages::unknown_command(another))),
    })
}

/// The file name of a request that carries one.
pub(crate) fn name_of(p: &Request) -> Option<&str> {
    match p {
        Request::Read { name, .. }
        | Request::StageBegin { name, .. }
        | Request::StageData { name, .. }
        | Request::StageEnd { name }
        | Request::StageRm { name } => Some(name),
        _ => None,
    }
}
