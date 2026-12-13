//! The `msg` text of every `ok:false` reply of the simulator, in one table (translations plan D-11, phase 6 T7).
//!
//! The `msg` is free text for whoever reads the log; what the app and the conformance cases rely on is the `err` code
//! (`ProtoFailure::args`, `::cmd`, `::name`, `::nofile`, `::size`, `::crc`, `::space`, `::busy`, `::line`), which does not change.
//! The texts are in English, and the firmware's `msg` (`firmware/core/v1.c`) has to end up with the same words: **this
//! file is the table to copy from**. Each function says which `err` code its caller gives.
//!
//! Where the real firmware already phrased one differently (it has no accents and no backticks around the field
//! names), the English text here is the reference and the firmware follows it when it is translated.

use crate::slots::N_SLOTS;
use protocol::MAX_LINE;

/// The most characters of the app's own text (a command or a name it sent) that a `msg` repeats. The request may be
/// close to [`MAX_LINE`] by itself, and quoting and escaping can make it grow, so echoing it whole could give a reply
/// longer than a line (exhaustive review, LNK-10). The firmware echoes nothing.
const MAX_ECHO: usize = 64;

/// `text` cut to [`MAX_ECHO`] characters, with `…` when something was cut.
fn echo(text: &str) -> String {
    match text.char_indices().nth(MAX_ECHO) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_owned(),
    }
}

// ---------------------------------------------------------------------------------------------- `line`

/// `line`: more than [`MAX_LINE`] bytes.
pub(crate) fn line_too_long() -> String {
    format!("line of more than {MAX_LINE} bytes: dropped")
}

/// `line`: a JSON value that is not an object.
pub(crate) const LINE_NOT_OBJECT: &str = "the line is not a JSON object: dropped";

/// `line`: not JSON (`e` is the parser's text).
pub(crate) fn line_not_json(e: &impl std::fmt::Display) -> String {
    format!("the line is not JSON ({e}): dropped")
}

// ----------------------------------------------------------------------------------------------- `cmd`

/// `cmd`: there is no `cmd` field.
pub(crate) const MISSING_COMMAND: &str = "the command is missing";

/// `cmd`: `cmd` is not a string.
pub(crate) const CMD_NOT_STRING: &str = "`cmd` is not a string";

/// `cmd`: a command this controller does not know.
pub(crate) fn unknown_command(another: &str) -> String {
    format!("unknown command: {}", echo(another))
}

// ---------------------------------------------------------------------------------------------- `args`

/// `args`: the `id` is missing or invalid (the reply carries no `id`).
pub(crate) const INVALID_ID: &str = "`id` is missing or not an integer from 0 to 4294967295";

/// `args`: `name` is not a string.
pub(crate) const NAME_NOT_STRING: &str = "`name` is not a string";

/// `args`: there is no `name`.
pub(crate) const MISSING_NAME: &str = "`name` is missing";

/// `args`: a numeric field (`off`, `len`, `size`) is missing.
pub(crate) fn missing_field(key: &str) -> String {
    format!("`{key}` is missing")
}

/// `args`: a numeric field is not an integer in 0..=4294967295.
pub(crate) fn not_integer(key: &str) -> String {
    format!("`{key}` is not an integer from 0 to 4294967295")
}

/// `args`: `len` out of 1..=`max`.
pub(crate) fn len_out_of_range(max: usize) -> String {
    format!("`len` must be from 1 to {max}")
}

/// `args`: `crc` is not 8 lowercase hexadecimal digits.
pub(crate) const CRC_MALFORMED: &str = "`crc` must be 8 lowercase hexadecimal digits";

/// `args`: `crc` is missing or not a string.
pub(crate) const MISSING_CRC: &str = "`crc` is missing or not a string";

/// `args`: `data` is not valid base64.
pub(crate) const DATA_NOT_BASE64: &str = "`data` is not valid base64";

/// `args`: `data` is missing or not a string.
pub(crate) const MISSING_DATA: &str = "`data` is missing or not a string";

/// `args`: `data` decodes to fewer than 1 or more than `max` bytes.
pub(crate) fn data_out_of_range(max: usize) -> String {
    format!("`data` must decode to between 1 and {max} bytes")
}

/// `args`: `on` is missing or not a boolean.
pub(crate) const MISSING_ON: &str = "`on` is missing or not a boolean";

/// `args`: `n` of the `slot` command is not a slot from 1 to 5 with a profile.
pub(crate) const SLOT_ERROR: &str = "`n` must be a slot from 1 to 5 with a profile";

/// `args`: `from` or `n` of `log` missing or out of range (`firmware/core/logcmd.h`, `LOGCMD_MSG_ARGS`).
pub(crate) const LOG_ARGS: &str =
    "`from` must be an integer from 0 to 4294967295 and `n` from 1 to 10";

/// `args`: `time` of `clock` missing or not an integer of 32 bits (`firmware/core/v1.c`).
pub(crate) const CLOCK_ARGS: &str = "`time` must be an integer from 0 to 4294967295 (unix seconds)";

/// `args`: `off` of `read` is past the end of the file.
pub(crate) fn off_past_end(off: usize, len: usize) -> String {
    format!("`off` ({off}) is past the end of the file ({len} bytes)")
}

/// `args`: `off` of `stage_data` is not where the file in progress is.
pub(crate) fn expected_off(expected: usize) -> String {
    format!("`off` must be {expected}, the bytes received so far")
}

// ---------------------------------------------------------------------------------------------- `name`

/// `name`: not a valid file name.
pub(crate) fn invalid_name(n: &str) -> String {
    format!("invalid file name: {:?}", echo(n))
}

// -------------------------------------------------------------------------------------------- `nofile`

/// `nofile`: `read` of a file that exists only provisionally.
pub(crate) fn staged_only(name: &str) -> String {
    format!("{name} exists only provisionally: it is not saved")
}

/// `nofile`: `read` of a file that is not in the flash.
pub(crate) fn no_such_file(name: &str) -> String {
    format!("there is no saved file {name}")
}

/// `nofile`: `stage_data` or `stage_end` without a `stage_begin` in progress for that name.
pub(crate) fn without_stage_begin(name: &str) -> String {
    format!("there is no stage_begin in progress for {name}")
}

/// `nofile`: `stage_rm` of a file that is not active.
pub(crate) fn not_active(name: &str) -> String {
    format!("{name} is not among the active files")
}

// ---------------------------------------------------------------------------------------------- `size`

/// `size`: the chunk goes past the declared `size`.
pub(crate) fn chunk_past_size(declared: u32) -> String {
    format!("this chunk goes over the {declared} bytes declared")
}

/// `size`: `stage_end` with fewer bytes than declared.
pub(crate) fn size_mismatch(received: usize, declared: u32) -> String {
    format!(
        "{received} bytes were received and {declared} were declared: the file is not activated"
    )
}

// ------------------------------------------------------------------------------------------------ `crc`

/// `crc`: `stage_end` with a checksum that does not match.
pub(crate) const CRC_MISMATCH: &str = "the checksum does not match: the file is not activated";

// ---------------------------------------------------------------------------------------------- `space`

/// `space`: with slots, more than [`N_SLOTS`] profiles.
pub(crate) fn too_many_profiles() -> String {
    format!("the controller stores at most {N_SLOTS} profiles: remove another first")
}

/// `space`: without slots, a second profile.
pub(crate) fn only_one_profile(other: &str) -> String {
    format!("the controller stores only one profile: remove {other} first")
}

/// `space`: the flash is full.
pub(crate) fn no_room(size: u32, capacity: usize, total: usize) -> String {
    format!(
        "{size} bytes do not fit: the controller stores {capacity} in total and {total} are already used"
    )
}

// ---------------------------------------------------------------------------------------------- `busy`

/// `busy`: the `commit` could not write.
pub(crate) const COULD_NOT_WRITE: &str =
    "could not write to the flash: nothing changes, it can be retried";

/// `busy`: the `log` could not be read ([`crate::Simulator::fail_next_logs`]).
pub(crate) const LOG_UNREADABLE: &str = "the event log could not be read";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn echoed_text_is_cut_at_a_character_boundary() {
        assert_eq!(unknown_command("ping"), "unknown command: ping");
        let len = "ñ".repeat(MAX_ECHO + 10);
        let m = unknown_command(&len);
        assert_eq!(m, format!("unknown command: {}…", "ñ".repeat(MAX_ECHO)));
        assert!(invalid_name(&"\"".repeat(500)).len() < 2 * MAX_ECHO + 40);
    }
}
