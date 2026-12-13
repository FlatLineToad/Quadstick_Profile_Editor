//! Conformance cases of `app/protocol/cases/*.jsonl` (PROTOCOL.md §9) against the simulator.
//!
//! Each case starts from a new `Simulator` with the rev04b reference configuration
//! (that of the cases: `fs_kpa` `[2.0, 2.0, 2.0, 2.0]`, not the `Default` of `SimConfig`), as the firmware B that the
//! loader A launches (cases 20 and 21 ask for its event log), or in A's rescue for a `NN_rescue_*` case; cases 01 to 19
//! are replayed a second time against the v1 firmware of the 0.2.x images, the layout before A. Each
//! `tx` is sent **as raw text**, compact and terminated in `\n`, without going through any
//! encoder that would reject or change its length (cases 07 and 10); after each `tx` the
//! lines the controller answers are read, the `ev` events are ignored and exactly one
//! `rx` must remain, which is compared with the expected one.

use std::fs;
use std::path::PathBuf;

use protocol::{Fitted, MAX_LINE};
use serde_json::{Map, Value, json};
use simulator::{SimConfig, Simulator};

/// The configuration the cases take for granted (§9, «Estado inicial»): the firmware B launched by the loader A, with its
/// event log, or (`rescue`) the rescue mode of A with no valid firmware B (reason `b_invalid`, `fw` null). With
/// `old_layout`, the v1 firmware of the 0.2.x images instead ([`OLD_LAYOUT_CASES`]).
fn cases_config(rescue: bool, old_layout: bool) -> SimConfig {
    SimConfig {
        fitted: Fitted {
            ps: [true, true, false, false],
            lip: false,
            joy: true,
            in_jack: false,
        },
        fs_kpa: [2.0; 4],
        board: "rev04b".into(),
        fw: "sim".into(),
        built: None,
        legacy: false,
        slots: true,
        bootsel: true,
        partition_table: true,
        loader: (!old_layout).then(|| "0.1.0".into()),
        b_empty: rescue,
        store_lost_in_move: false,
    }
}

/// The cases that are also replayed against the v1 firmware of the 0.2.x images (the layout before the loader A), while
/// the simulator keeps it and controllers with it are still out there: those up to `bootsel` (19), which ask nothing of
/// the event log nor of the rescue mode.
const OLD_LAYOUT_CASES: u32 = 19;

/// The number in front of a case's name (`19_bootsel.jsonl` → 19).
fn case_number(name: &str) -> Option<u32> {
    name.split_once('_')?.0.parse().ok()
}

// ------------------------------------------------------------------------- comparator

/// Compares an actual `rx` with the expected one using the rules of PROTOCOL.md §9 (written only
/// once, here):
///
/// - the actual one carries at least all the fields of the expected one, with the same value, also inside
///   nested objects; lists are compared element by element and with the same length;
/// - key order does not count and numbers are compared by value (`2` and `2.0`);
/// - `msg` (free text), `fw` and `loader` (the implementer's versions) are not compared, but must be
///   present and be text; except a `fw` that the expected one gives as `null` (the rescue `hello` with no valid
///   firmware B), which has to be `null`;
/// - if the expected one carries no `id`, neither does the actual one.
fn compare(expected: &Map<String, Value>, real: &Map<String, Value>) -> Result<(), String> {
    if !expected.contains_key("id") && real.contains_key("id") {
        return Err(format!(
            "the expected rx carries no `id` and the real one does: {}",
            real["id"]
        ));
    }
    for (key, value) in expected {
        let Some(r) = real.get(key) else {
            return Err(format!("the field `{key}` is missing"));
        };
        if key == "fw" && value.is_null() {
            if !r.is_null() {
                return Err(format!("`fw` has to be null and is {r}"));
            }
            continue;
        }
        if key == "msg" || key == "fw" || key == "loader" {
            if !r.is_string() {
                return Err(format!("`{key}` has to be text and is {r}"));
            }
            continue;
        }
        contains(value, r, key)?;
    }
    Ok(())
}

/// The actual value contains the expected one (without `msg`/`fw`, which only count at the root).
fn contains(expected: &Value, real: &Value, path: &str) -> Result<(), String> {
    match (expected, real) {
        (Value::Object(e), Value::Object(r)) => {
            for (key, value) in e {
                let Some(rv) = r.get(key) else {
                    return Err(format!("{path}: `{key}` is missing"));
                };
                contains(value, rv, &format!("{path}.{key}"))?;
            }
            Ok(())
        }
        (Value::Array(e), Value::Array(r)) => {
            if e.len() != r.len() {
                return Err(format!(
                    "{path}: the list has {} items and {} were expected",
                    r.len(),
                    e.len()
                ));
            }
            for (i, (ev, rv)) in e.iter().zip(r).enumerate() {
                contains(ev, rv, &format!("{path}[{i}]"))?;
            }
            Ok(())
        }
        (Value::Number(e), Value::Number(r)) => {
            if e.as_f64() == r.as_f64() {
                Ok(())
            } else {
                Err(format!("{path}: {r} and {e} was expected"))
            }
        }
        (e, r) if e == r => Ok(()),
        (e, r) => Err(format!("{path}: {r} and {e} was expected")),
    }
}

fn object(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        other => panic!("not an object: {other}"),
    }
}

#[test]
fn the_comparator_applies_the_rules_of_section_9() {
    let ok = |e: Value, r: Value| compare(&object(e), &object(r));

    // Extra fields and key order: they do not count.
    assert!(
        ok(
            json!({"id":1,"ok":true}),
            json!({"ok":true,"extra":5,"id":1})
        )
        .is_ok()
    );
    // Numbers are compared by value.
    assert!(ok(json!({"id":1,"v":2.0}), json!({"id":1,"v":2})).is_ok());
    assert!(ok(json!({"id":1,"v":2}), json!({"id":1,"v":2.0})).is_ok());
    assert!(ok(json!({"id":1,"v":2}), json!({"id":1,"v":3})).is_err());
    // `ok` is a boolean, not a number.
    assert!(ok(json!({"id":1,"ok":true}), json!({"id":1,"ok":1})).is_err());
    assert!(ok(json!({"id":1,"ok":false}), json!({"id":1,"ok":0})).is_err());
    // A field is missing.
    assert!(ok(json!({"id":1,"ok":true,"x":1}), json!({"id":1,"ok":true})).is_err());
    // Nested: subset in objects, equal length in lists.
    assert!(
        ok(
            json!({"id":1,"files":[{"name":"a"}]}),
            json!({"id":1,"files":[{"name":"a","size":3}]})
        )
        .is_ok()
    );
    assert!(
        ok(
            json!({"id":1,"files":[{"name":"a"}]}),
            json!({"id":1,"files":[{"name":"a"},{"name":"b"}]})
        )
        .is_err()
    );
    assert!(
        ok(
            json!({"id":1,"files":[]}),
            json!({"id":1,"files":[{"name":"a"}]})
        )
        .is_err()
    );
    // `msg` and `fw`: not compared, but they must be present and be text.
    assert!(ok(json!({"id":1,"msg":"a"}), json!({"id":1,"msg":"another"})).is_ok());
    assert!(ok(json!({"id":1,"msg":"a"}), json!({"id":1})).is_err());
    assert!(ok(json!({"id":1,"msg":"a"}), json!({"id":1,"msg":3})).is_err());
    assert!(ok(json!({"id":1,"fw":"0.1.0"}), json!({"id":1,"fw":"sim"})).is_ok());
    assert!(ok(json!({"id":1,"fw":"0.1.0"}), json!({"id":1,"fw":2})).is_err());
    assert!(ok(json!({"id":1,"fw":"0.1.0"}), json!({"id":1,"fw":null})).is_err());
    // `loader` is a version too; a `fw` expected `null` (rescue without a valid firmware B) has to be `null`.
    assert!(
        ok(
            json!({"id":1,"loader":"0.1.0"}),
            json!({"id":1,"loader":"sim"})
        )
        .is_ok()
    );
    assert!(
        ok(
            json!({"id":1,"loader":"0.1.0"}),
            json!({"id":1,"loader":null})
        )
        .is_err()
    );
    assert!(ok(json!({"id":1,"loader":"0.1.0"}), json!({"id":1})).is_err());
    assert!(ok(json!({"id":1,"fw":null}), json!({"id":1,"fw":null})).is_ok());
    assert!(ok(json!({"id":1,"fw":null}), json!({"id":1,"fw":"0.3.0"})).is_err());
    assert!(ok(json!({"id":1,"fw":null}), json!({"id":1})).is_err());
    // An expected `rx` without `id` admits no `id` in the actual one; with `id`, the same is needed.
    assert!(ok(json!({"ok":false}), json!({"ok":false,"id":1})).is_err());
    assert!(ok(json!({"ok":false}), json!({"ok":false})).is_ok());
    assert!(ok(json!({"id":1,"ok":true}), json!({"ok":true})).is_err());
    assert!(ok(json!({"id":1,"ok":true}), json!({"id":2,"ok":true})).is_err());
    // `null` is a value.
    assert!(ok(json!({"id":1,"p":null}), json!({"id":1,"p":null})).is_ok());
    assert!(ok(json!({"id":1,"p":null}), json!({"id":1,"p":"x"})).is_err());
    assert!(ok(json!({"id":1,"p":null}), json!({"id":1})).is_err());
}

// ---------------------------------------------------------------------------- cases

enum Line {
    Tx(Map<String, Value>),
    Rx(Map<String, Value>),
}

fn read_cases() -> Vec<(String, Vec<Line>)> {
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
            // `lines()` also trims a `\r\n` (§9, «Finales de linea»).
            let lines = text
                .lines()
                .filter(|l| !l.trim().is_empty())
                .enumerate()
                .map(|(i, l)| {
                    let mut o = object(
                        serde_json::from_str(l).unwrap_or_else(|e| panic!("{name}:{}: {e}", i + 1)),
                    );
                    if let Some(Value::Object(m)) = o.remove("tx") {
                        Line::Tx(m)
                    } else if let Some(Value::Object(m)) = o.remove("rx") {
                        Line::Rx(m)
                    } else {
                        panic!("{name}:{}: neither tx nor rx", i + 1);
                    }
                })
                .collect();
            (name, lines)
        })
        .collect()
}

/// PROTOCOL.md §9, «Estado inicial»: a case named `NN_rescue_<what>.jsonl` starts in the rescue mode of the loader A
/// (reason `b_invalid`, no valid firmware B); every other one, in the firmware B. The same rule as
/// `firmware/tests/run_v1_cases.py` (which starts its harness with `--rescue`) and `crates/protocol/tests/cases.rs`.
fn starts_in_rescue(name: &str) -> bool {
    name.split_once('_').is_some_and(|(number, rest)| {
        !number.is_empty()
            && number.bytes().all(|b| b.is_ascii_digit())
            && rest.starts_with("rescue_")
    })
}

/// Replays a case, against the firmware of the 0.2.x images with `old_layout`. `Err` carries the first failure, with the
/// line number of the file.
fn reproduce(name: &str, lines: &[Line], old_layout: bool) -> Result<(), String> {
    let rescue = starts_in_rescue(name);
    let mut sim = Simulator::new(cases_config(rescue, old_layout));
    if sim.in_rescue() != rescue {
        return Err(format!(
            "{name}: the simulator does not start in the mode of the case (rescue: {rescue})"
        ));
    }
    let mut i = 0;
    while i < lines.len() {
        let location = format!("{name}:{}", i + 1);
        let Line::Tx(tx) = &lines[i] else {
            return Err(format!("{location}: a tx was expected"));
        };
        let Some(Line::Rx(expected)) = lines.get(i + 1) else {
            return Err(format!("{location}: the tx is not followed by an rx"));
        };
        i += 2;

        // Raw, compact text with its `\n`: as it travels over the wire.
        let mut sent = serde_json::to_string(tx).unwrap();
        sent.push('\n');
        // So that the limit is really exercised: `line` only if it exceeds 1024 counting the `\n`.
        let line_wait = expected.get("err").and_then(Value::as_str) == Some("line");
        if line_wait != (sent.len() > MAX_LINE) {
            return Err(format!(
                "{location}: the tx is {} bytes long and the case expects {}",
                sent.len(),
                if line_wait {
                    "`line`"
                } else {
                    "it to be accepted"
                }
            ));
        }

        let lines_rx = sim.handle(&sent);
        let mut replies = Vec::new();
        for l in &lines_rx {
            if !l.ends_with('\n') || l[..l.len() - 1].contains('\n') {
                return Err(format!(
                    "{location}: the reply is not a line with its `\\n`: {l:?}"
                ));
            }
            if l.len() > MAX_LINE {
                return Err(format!("{location}: the reply is over {MAX_LINE} bytes"));
            }
            let v: Value = serde_json::from_str(l)
                .map_err(|e| format!("{location}: the reply is not JSON ({e}): {l:?}"))?;
            let m = object(v);
            if m.contains_key("ev") {
                continue; // any events that slip in are ignored
            }
            replies.push(m);
        }
        let [real] = replies.as_slice() else {
            return Err(format!(
                "{location}: exactly one reply was expected and there are {}: {lines_rx:?}",
                replies.len()
            ));
        };
        compare(expected, real)
            .map_err(|e| format!("{location}: {e}\n  real: {}", Value::Object(real.clone())))?;
    }
    Ok(())
}

/// The cases this simulator does not pass yet, and is not asked to: none since task 11 of the loader plan
/// (`docs/superpowers/plans/2026-11-27-cargador-a-registro-reparto.md`) brought `log`, `clock` and the rescue mode of
/// the loader A. A case on the list that passes fails the test, so that the list does not outlive its reason.
const PENDING: [&str; 0] = [];

#[test]
fn conformance_cases() {
    let cases = read_cases();
    // The 22 conformance cases; advanced settings have none (they are profile rows, §6.1).
    assert_eq!(
        cases.len(),
        22,
        "the cases are: {:?}",
        cases.iter().map(|(n, _)| n).collect::<Vec<_>>()
    );
    // The three that fix readings at the edges that the protocol text did not state (13 to 15), the
    // three on slots (16 to 18), `bootsel` (19), `log` and `clock` (20 and 21) and the rescue mode (22).
    for prefix in [
        "13_", "14_", "15_", "16_", "17_", "18_", "19_", "20_", "21_", "22_",
    ] {
        assert!(
            cases.iter().any(|(n, _)| n.starts_with(prefix)),
            "case {prefix}* is missing"
        );
    }
    for pending in PENDING {
        assert!(
            cases.iter().any(|(n, _)| n == pending),
            "{pending} is pending but there is no such case"
        );
    }
    // The rule of §9 that says which cases start in the rescue mode.
    assert_eq!(
        cases
            .iter()
            .filter(|(n, _)| starts_in_rescue(n))
            .map(|(n, _)| n.as_str())
            .collect::<Vec<_>>(),
        ["22_rescue_hello.jsonl"]
    );
    assert!(!starts_in_rescue("rescue_x.jsonl") && !starts_in_rescue("22_rescues.jsonl"));
    let mut failures = Vec::new();
    let mut old_layout = 0;
    for (name, lines) in &cases {
        // The same case against the layout of the 0.2.x images, where it applies: it is not pending there.
        if case_number(name).is_some_and(|n| n <= OLD_LAYOUT_CASES) && !starts_in_rescue(name) {
            old_layout += 1;
            match reproduce(name, lines, true) {
                Ok(()) => println!("ok     {name} (0.2.x layout)"),
                Err(e) => {
                    println!("FAIL  {name} (0.2.x layout): {e}");
                    failures.push(format!("{e} (0.2.x layout)"));
                }
            }
        }
        let pending = PENDING.contains(&name.as_str());
        match (reproduce(name, lines, false), pending) {
            (Ok(()), false) => println!("ok     {name}"),
            (Err(e), true) => println!("skip   {name} (pending): {e}"),
            (Ok(()), true) => {
                failures.push(format!("{name} passes: take it off PENDING in this file"))
            }
            (Err(e), false) => {
                println!("FAIL  {name}: {e}");
                failures.push(e);
            }
        }
    }
    assert_eq!(
        old_layout, 19,
        "cases 01 to 19 against the 0.2.x layout too"
    );
    assert!(
        failures.is_empty(),
        "{} case(s) fail:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
