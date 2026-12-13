//! Conformance cases from `app/protocol/cases/*.jsonl` (PROTOCOL.md §9) against the codec.
//!
//! A session against a controller is not replayed here (the simulator and the firmware do that):
//! this checks that the codec understands everything the cases say travels over the wire.
//! The fields of a request and their order are not part of the contract, so
//! requests are compared as JSON and not byte by byte.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use protocol::{
    ControllerFile, ControllerHello, Incoming, LogPage, MAX_CHUNK, MAX_LINE, ReadChunk, Request,
    StagedStatus, crc_to_hex, crc32, decode, encode,
};
use serde_json::{Map, Value};

/// The 18 commands of the firmware (B) in protocol v1 (PROTOCOL.md §3), written here by hand on purpose:
/// it is the oracle, independent of what the crate implements.
const COMMANDS: [&str; 18] = [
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
    "slot",
    "bootsel",
    "log",
    "clock",
    "rescue",
];

/// The 4 commands of the loader A's rescue mode (PROTOCOL.md §3, «Modo rescate»): any other is `cmd` there,
/// also those of [`COMMANDS`].
const RESCUE_COMMANDS: [&str; 4] = ["hello", "log", "bootsel", "reboot"];

/// The commands the controller knows once it has answered `hello` in `mode` (`rescue`, or the normal one).
fn commands_of(rescue: bool) -> &'static [&'static str] {
    if rescue { &RESCUE_COMMANDS } else { &COMMANDS }
}

/// The `rx` is a `hello` of the rescue mode.
fn is_rescue_hello(rx: &Map<String, Value>) -> bool {
    rx.get("mode").and_then(Value::as_str) == Some("rescue")
}

/// PROTOCOL.md §9, «Estado inicial»: a case named `NN_rescue_<what>.jsonl` starts in the rescue mode of the loader A
/// (reason `b_invalid`, no valid firmware B); every other one, in the firmware B. The same rule as
/// `firmware/tests/run_v1_cases.py` and `crates/simulator/tests/cases.rs`.
fn starts_in_rescue(name: &str) -> bool {
    name.split_once('_').is_some_and(|(number, rest)| {
        !number.is_empty()
            && number.bytes().all(|b| b.is_ascii_digit())
            && rest.starts_with("rescue_")
    })
}

enum Line {
    Tx(Map<String, Value>),
    Rx(Map<String, Value>),
}

struct Case {
    name: String,
    lines: Vec<Line>,
}

fn read_cases() -> Vec<Case> {
    let folder = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../protocol/cases");
    let mut files: Vec<PathBuf> = fs::read_dir(&folder)
        .unwrap_or_else(|e| panic!("cannot open {}: {e}", folder.display()))
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            let text = fs::read_to_string(&p).unwrap();
            // `lines()` also strips the `\r` of a `\r\n` (PROTOCOL.md §9, line endings).
            let lines = text
                .lines()
                .filter(|l| !l.trim().is_empty())
                .enumerate()
                .map(|(i, l)| {
                    let location = format!("{name}:{}", i + 1);
                    let Value::Object(mut o) = serde_json::from_str::<Value>(l)
                        .unwrap_or_else(|e| panic!("{location}: {e}"))
                    else {
                        panic!("{location}: the line is not an object");
                    };
                    assert_eq!(
                        o.len(),
                        1,
                        "{location}: it must be {{\"tx\":..}} or {{\"rx\":..}}"
                    );
                    if let Some(Value::Object(m)) = o.remove("tx") {
                        Line::Tx(m)
                    } else if let Some(Value::Object(m)) = o.remove("rx") {
                        Line::Rx(m)
                    } else {
                        panic!("{location}: neither tx nor rx");
                    }
                })
                .collect();
            Case { name, lines }
        })
        .collect()
}

fn text(o: &Map<String, Value>, key: &str) -> Option<String> {
    o.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// The `rx` that follows line `i` (which must be a `tx`): each `tx` carries exactly one.
fn rx_of(case: &Case, i: usize) -> &Map<String, Value> {
    match case.lines.get(i + 1) {
        Some(Line::Rx(rx)) => rx,
        _ => panic!("{}:{}: the tx is not followed by an rx", case.name, i + 1),
    }
}

fn id_of(tx: &Map<String, Value>, location: &str) -> u32 {
    tx.get("id")
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .unwrap_or_else(|| panic!("{location}: the tx carries no u32 id"))
}

/// `capabilities_v1.json` (§7) lists the same commands as this oracle: the firmware B's in `commands` and the rescue
/// mode's in `rescue_commands`.
#[test]
fn the_capabilities_list_the_commands() {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../protocol/capabilities_v1.json");
    let json: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    let list = |k: &str| -> Vec<String> {
        json[k]
            .as_array()
            .unwrap_or_else(|| panic!("{k} is not a list"))
            .iter()
            .map(|v| v.as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(list("commands"), COMMANDS);
    assert_eq!(list("rescue_commands"), RESCUE_COMMANDS);
    // Every command of the rescue mode but `reboot` is one of the firmware B's too.
    for c in RESCUE_COMMANDS.iter().filter(|c| **c != "reboot") {
        assert!(COMMANDS.contains(c), "{c}");
    }
    assert!(!COMMANDS.contains(&"reboot"));
}

#[test]
fn the_cases_are_there() {
    let cases = read_cases();
    // The 22 conformance cases (16 to 18: slots; 19: `bootsel`; 20 and 21: `log` and `clock`; 22: the rescue mode). The
    // advanced settings have no cases: they are profile content (§6.1), the protocol knows nothing about them. If a case
    // is added, this figure is raised on purpose.
    assert_eq!(
        cases.len(),
        22,
        "the cases are: {:?}",
        cases.iter().map(|c| &c.name).collect::<Vec<_>>()
    );
    for c in &cases {
        assert!(!c.lines.is_empty(), "{} is empty", c.name);
        assert_eq!(c.lines.len() % 2, 0, "{}: each tx has an rx", c.name);
        // The name says how the case starts, and its first `hello` agrees.
        let first_hello = c.lines.iter().enumerate().find_map(|(i, l)| match l {
            Line::Tx(tx) if text(tx, "cmd").as_deref() == Some("hello") => Some(rx_of(c, i)),
            _ => None,
        });
        if let Some(rx) = first_hello {
            assert_eq!(
                is_rescue_hello(rx),
                starts_in_rescue(&c.name),
                "{}: the name and the first hello do not say the same mode",
                c.name
            );
        }
    }
    assert_eq!(
        cases.iter().filter(|c| starts_in_rescue(&c.name)).count(),
        1,
        "only 22_rescue_hello starts in the rescue mode"
    );
    assert!(starts_in_rescue("22_rescue_hello.jsonl"));
    assert!(!starts_in_rescue("19_bootsel.jsonl") && !starts_in_rescue("rescue_x.jsonl"));
    assert!(!starts_in_rescue("2x_rescue_x.jsonl") && !starts_in_rescue("22_rescues.jsonl"));
}

/// Each `tx` is JSON with a known command (except those the case expects to give `cmd`) and
/// a length that matches what the case expects (`line` only if it exceeds 1024); each `rx`
/// is decoded, and the typed constructors read its replies. Which commands are known depends on the mode the
/// controller said in its `hello`: the rescue mode knows only [`RESCUE_COMMANDS`].
#[test]
fn cases_parse() {
    for case in read_cases() {
        let mut last_command = String::new();
        let mut rescue = starts_in_rescue(&case.name);
        for (i, line) in case.lines.iter().enumerate() {
            let location = format!("{}:{}", case.name, i + 1);
            match line {
                Line::Tx(tx) => {
                    let rx = rx_of(&case, i);
                    let err = text(rx, "err");
                    let command = text(tx, "cmd");
                    id_of(tx, &location);
                    if command.as_deref() == Some("hello") && err.is_none() {
                        rescue = is_rescue_hello(rx);
                    }
                    let known = commands_of(rescue);

                    let bytes = serde_json::to_string(tx).unwrap().len() + 1;
                    if err.as_deref() == Some("line") {
                        assert!(
                            bytes > MAX_LINE,
                            "{location}: it is {bytes} long and `line` is expected"
                        );
                    } else {
                        assert!(
                            bytes <= MAX_LINE,
                            "{location}: it is {bytes} long and it is expected to be accepted"
                        );
                    }
                    if err.as_deref() == Some("cmd") {
                        assert!(
                            command.as_deref().is_none_or(|o| !known.contains(&o)),
                            "{location}: `cmd` is expected but the command is known"
                        );
                    } else {
                        let o =
                            command.unwrap_or_else(|| panic!("{location}: the tx carries no cmd"));
                        assert!(
                            known.contains(&o.as_str()),
                            "{location}: unknown command {o}"
                        );
                        last_command = o;
                    }
                }
                Line::Rx(rx) => {
                    let line_rx = serde_json::to_string(rx).unwrap();
                    let incoming = decode(&line_rx).unwrap_or_else(|e| panic!("{location}: {e}"));
                    let Incoming::Reply { id, result } = incoming else {
                        panic!("{location}: the cases only carry replies");
                    };
                    assert_eq!(
                        id.map(u64::from),
                        rx.get("id").and_then(Value::as_u64),
                        "{location}"
                    );
                    match (rx["ok"].as_bool().expect("ok bool"), result) {
                        (true, Ok(fields)) => {
                            let expected = rx.len() - 1 - usize::from(id.is_some());
                            assert_eq!(fields.len(), expected, "{location}: fields of the reply");
                            for (k, v) in rx.iter().filter(|(k, _)| *k != "id" && *k != "ok") {
                                assert_eq!(fields.get(k), Some(v), "{location}: {k}");
                            }
                            typed_constructors(&last_command, rx, &fields, &location);
                        }
                        (false, Err(e)) => {
                            assert_eq!(Some(e.code.as_str()), rx["err"].as_str(), "{location}");
                            // `msg` is free text for people: a case may omit it (it stays empty).
                            assert_eq!(
                                e.msg.as_str(),
                                rx.get("msg").and_then(Value::as_str).unwrap_or(""),
                                "{location}"
                            );
                        }
                        (ok, r) => panic!("{location}: ok={ok} but the result is {r:?}"),
                    }
                }
            }
        }
    }
}

fn typed_constructors(
    command: &str,
    rx: &Map<String, Value>,
    fields: &Map<String, Value>,
    location: &str,
) {
    let optional_text = |k: &str| rx.get(k).and_then(Value::as_str);
    match command {
        "hello" => {
            assert_eq!(rx["max_line"], MAX_LINE, "{location}");
            assert_eq!(rx["max_chunk"], MAX_CHUNK, "{location}");
            let h =
                match ControllerHello::from(fields).unwrap_or_else(|e| panic!("{location}: {e}")) {
                    ControllerHello::Normal(h) => h,
                    ControllerHello::Rescue(r) => {
                        assert!(is_rescue_hello(rx), "{location}");
                        assert_eq!(r.proto, 1, "{location}");
                        assert_eq!(r.board, "rev04b", "{location}");
                        assert_eq!(
                            Some(r.loader.as_str()),
                            optional_text("loader"),
                            "{location}"
                        );
                        // `fw` is the version of the firmware B, or `null` when A found no valid B.
                        assert_eq!(r.fw.as_deref(), optional_text("fw"), "{location}");
                        assert!(rx["fw"].is_null() || rx["fw"].is_string(), "{location}");
                        assert_eq!(
                            Some(r.reason.as_str()),
                            optional_text("reason"),
                            "{location}"
                        );
                        assert_eq!(u64::from(r.max_line), MAX_LINE as u64, "{location}");
                        assert_eq!(u64::from(r.max_chunk), MAX_CHUNK as u64, "{location}");
                        return;
                    }
                };
            assert!(!is_rescue_hello(rx), "{location}");
            // `mode` (`normal`) and `loader` are optional: only a firmware B launched by the loader A sends them.
            assert_eq!(h.mode.as_deref(), optional_text("mode"), "{location}");
            assert_eq!(h.loader.as_deref(), optional_text("loader"), "{location}");
            assert_eq!(h.proto, 1, "{location}");
            assert_eq!(h.board, "rev04b", "{location}");
            assert_eq!(h.fitted.ps, [true, true, false, false], "{location}");
            assert!(!h.fitted.lip && h.fitted.joy, "{location}");
            assert_eq!(h.fs_kpa, [2.0; 4], "{location}");
            // `slots` is optional (a firmware without slots does not send it).
            assert_eq!(
                h.slots,
                rx.get("slots")
                    .and_then(Value::as_u64)
                    .map(|n| u8::try_from(n).unwrap()),
                "{location}"
            );
            // `bootsel`, `part` and `trial` are optional too (a firmware older than 0.2.0 sends none).
            assert_eq!(
                h.bootsel,
                rx.get("bootsel").and_then(Value::as_bool).unwrap_or(false),
                "{location}"
            );
            assert_eq!(
                h.part.as_deref(),
                rx.get("part").and_then(Value::as_str),
                "{location}"
            );
            assert_eq!(
                h.trial,
                rx.get("trial").and_then(Value::as_bool).unwrap_or(false),
                "{location}"
            );
        }
        "ls" | "commit" => {
            let files =
                ControllerFile::list_from(fields).unwrap_or_else(|e| panic!("{location}: {e}"));
            let expected = rx["files"].as_array().unwrap();
            assert_eq!(files.len(), expected.len(), "{location}");
            for (f, e) in files.iter().zip(expected) {
                assert_eq!(Some(f.name.as_str()), e["name"].as_str(), "{location}");
                assert_eq!(Some(u64::from(f.size)), e["size"].as_u64(), "{location}");
                assert_eq!(
                    Some(crc_to_hex(f.crc).as_str()),
                    e["crc"].as_str(),
                    "{location}"
                );
            }
        }
        "read" => {
            let t = ReadChunk::from(fields).unwrap_or_else(|e| panic!("{location}: {e}"));
            assert!(t.data.len() <= MAX_CHUNK, "{location}");
            assert_eq!(Some(t.eof), rx["eof"].as_bool(), "{location}");
        }
        "log" => {
            let page = LogPage::from(fields).unwrap_or_else(|e| panic!("{location}: {e}"));
            let expected = rx["entries"].as_array().unwrap();
            assert_eq!(page.entries.len(), expected.len(), "{location}");
            assert!(page.entries.len() <= 10, "{location}");
            for (entry, e) in page.entries.iter().zip(expected) {
                // Written back, the entry is the array of the wire: [seq,boot,ms,type,writer,"<32 hex>"].
                assert_eq!(&serde_json::to_value(entry).unwrap(), e, "{location}");
            }
            assert_eq!(
                page.next.map(u64::from),
                rx["next"].as_u64(),
                "{location}: next"
            );
            assert!(page.next.is_some() || rx["next"].is_null(), "{location}");
        }
        // Some slots case has a partial `status` (only `profile` and `slot`): the firmware always
        // sends `staged`, so the type is only checked on complete replies.
        "status" if rx.contains_key("staged") => {
            let s = StagedStatus::from(fields).unwrap_or_else(|e| panic!("{location}: {e}"));
            let list = |k: &str| -> Vec<String> {
                rx[k]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| v.as_str().unwrap().to_owned())
                    .collect()
            };
            assert_eq!(s.staged, list("staged"), "{location}");
            assert_eq!(s.removed, list("removed"), "{location}");
            assert_eq!(s.profile.as_deref(), rx["profile"].as_str(), "{location}");
            // `factory` is not in the cases (the extra field is ignored): without it, it is `false`.
            let factory = rx.get("factory").and_then(Value::as_bool);
            assert_eq!(s.factory, factory.unwrap_or(false), "{location}");
            // `slot` is `null`, a number or missing; `slots` carries one entry per slot.
            assert_eq!(
                s.slot,
                rx.get("slot")
                    .and_then(Value::as_u64)
                    .map(|n| u8::try_from(n).unwrap()),
                "{location}"
            );
            let slots = rx.get("slots").and_then(Value::as_array);
            assert_eq!(
                s.slots.as_ref().map(Vec::len),
                slots.map(Vec::len),
                "{location}"
            );
            for (r, e) in s.slots.iter().flatten().zip(slots.into_iter().flatten()) {
                assert_eq!(u64::from(r.n), e["n"].as_u64().unwrap(), "{location}");
                assert_eq!(r.file.as_deref(), e["file"].as_str(), "{location}");
                assert_eq!(Some(r.color.as_str()), e["color"].as_str(), "{location}");
            }
        }
        _ => {}
    }
}

/// `Request` reads each `tx` and `encode` writes it out again with the same fields and values
/// (without the `pad` field of case 10, which is unknown on purpose). The order of the keys does not
/// matter. Lines of more than 1024 bytes refuse to go out.
#[test]
fn encoding_reproduces_the_requests_of_the_cases() {
    let mut checked = 0;
    for case in read_cases() {
        let mut rescue = starts_in_rescue(&case.name);
        for (i, line) in case.lines.iter().enumerate() {
            let Line::Tx(tx) = line else { continue };
            let location = format!("{}:{}", case.name, i + 1);
            let rx = rx_of(&case, i);
            let err = text(rx, "err");
            let command = text(tx, "cmd");
            if command.as_deref() == Some("hello") && err.is_none() {
                rescue = is_rescue_hello(rx);
            }
            let parsed = serde_json::from_value::<Request>(Value::Object(tx.clone()));
            if err.as_deref() == Some("cmd") {
                // Not a command of this controller in its mode. Outside the rescue mode there is no `Request`
                // that represents it; in the rescue mode it is one of the firmware B's, which A does not know.
                let of_b = command.as_deref().is_some_and(|c| COMMANDS.contains(&c));
                assert_eq!(parsed.is_ok(), rescue && of_b, "{location}");
                if parsed.is_err() {
                    continue;
                }
            }
            let p: Request = match parsed {
                Ok(p) => p,
                Err(e) => {
                    // A field that has to be an integer of its width and is not (missing, text, negative, or
                    // above it: an `off`, `len`, `size`, `from` or `time` above u32::MAX, a `slot` or `log` `n`
                    // above 255) is `args` and there is no `Request` that represents it: it is checked that it
                    // is that and not some other defect.
                    assert_eq!(err.as_deref(), Some("args"), "{location}: {e}");
                    let not_int = |k: &str, max: u64| {
                        tx.get(k).and_then(Value::as_u64).is_none_or(|n| n > max)
                    };
                    let u32_max = u64::from(u32::MAX);
                    let bad_field = match command.as_deref() {
                        Some("slot") => not_int("n", 255),
                        Some("log") => not_int("from", u32_max) || not_int("n", 255),
                        Some("clock") => not_int("time", u32_max),
                        _ => false,
                    };
                    assert!(
                        bad_field
                            || ["off", "len", "size"].iter().any(|k| {
                                tx.get(*k)
                                    .and_then(Value::as_u64)
                                    .is_some_and(|n| n > u32_max)
                            }),
                        "{location}: not an integer of more than 32 bits: {e}"
                    );
                    continue;
                }
            };
            let id = id_of(tx, &location);

            if err.as_deref() == Some("line") {
                if !tx.contains_key("pad") {
                    assert_eq!(
                        encode(id, &p),
                        Err(protocol::FrameError::LineTooLong),
                        "{location}"
                    );
                }
                continue;
            }
            let line = encode(id, &p).unwrap_or_else(|e| panic!("{location}: {e}"));
            assert!(line.ends_with('\n') && line.len() <= MAX_LINE, "{location}");
            let Value::Object(encoded) = serde_json::from_str(&line).unwrap() else {
                unreachable!()
            };
            for (k, v) in &encoded {
                assert_eq!(tx.get(k), Some(v), "{location}: {k}");
            }
            for k in tx.keys() {
                assert!(
                    encoded.contains_key(k) || k == "pad",
                    "{location}: {k} is lost on encoding"
                );
            }
            checked += 1;
        }
    }
    assert!(checked >= 40, "only {checked} requests were checked");
}

/// The case data is real (§9): the CRC declared in `stage_begin` is that of the bytes
/// of the `stage_data`, except in the case where a bad CRC is invented on purpose.
#[test]
fn the_crcs_of_the_cases_are_those_of_their_data() {
    let mut squares = 0;
    let mut bad = 0;
    for case in read_cases() {
        // lowercase name -> (size, declared crc, bytes received)
        let mut in_progress: HashMap<String, (u32, u32, Vec<u8>)> = HashMap::new();
        for (i, line) in case.lines.iter().enumerate() {
            let Line::Tx(tx) = line else { continue };
            let location = format!("{}:{}", case.name, i + 1);
            let rx = rx_of(&case, i);
            let accepted = rx["ok"].as_bool() == Some(true);
            let Ok(p) = serde_json::from_value::<Request>(Value::Object(tx.clone())) else {
                continue;
            };
            match p {
                Request::StageBegin { name, size, crc } if accepted => {
                    in_progress.insert(name.to_ascii_lowercase(), (size, crc, Vec::new()));
                }
                Request::StageData { name, data, .. } if accepted => {
                    in_progress
                        .get_mut(&name.to_ascii_lowercase())
                        .expect(&location)
                        .2
                        .extend(data);
                }
                // A `commit` (with or without anything staged) and a `revert` discard the file in progress
                // (§3): the `stage_end` that follows gives `nofile` (case 13).
                Request::Commit | Request::Revert if accepted => in_progress.clear(),
                Request::StageEnd { name }
                    if rx.get("err").and_then(Value::as_str) == Some("nofile") =>
                {
                    assert!(
                        !in_progress.contains_key(&name.to_ascii_lowercase()),
                        "{location}: the case expects `nofile` but there was a file in progress"
                    );
                }
                Request::StageEnd { name } => {
                    let (size, crc, bytes) = in_progress
                        .remove(&name.to_ascii_lowercase())
                        .expect(&location);
                    assert_eq!(bytes.len(), size as usize, "{location}: size");
                    if accepted {
                        assert_eq!(crc32(&bytes), crc, "{location}: crc");
                        squares += 1;
                    } else {
                        assert_eq!(rx["err"].as_str(), Some("crc"), "{location}");
                        assert_ne!(crc32(&bytes), crc, "{location}: the crc had to be bad");
                        bad += 1;
                    }
                }
                _ => {}
            }
        }
    }
    assert!(squares >= 10, "only {squares} files checked");
    assert_eq!(
        bad, 1,
        "case 04 is the only one with a CRC that does not match"
    );
}
