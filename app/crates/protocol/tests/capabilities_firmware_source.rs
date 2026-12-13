//! `capabilities_v1.json` says what the firmware runs: this test reads it from the firmware **source**
//! (`firmware/core/qs_run.c` and `qs_kb_names.inc`, read-only, no compiler needed) and compares.
//!
//! - The inputs (`inputs` and `extra_inputs`) are the tokens `input_id` recognises: the tubes, the tube combinations
//!   (`COMBO`), the joystick zones (`ZONE` and `_inner`), `any_direction`, `center`, `constant`, the joystick directions and
//!   the lip.
//! - The outputs (`outputs`, `extra_outputs` and `kb_` + `keyboard`) are those of `output_id` (its table, `DIAG`, `MOUSE`
//!   and `KB_NAMES`) and the mode change of `on_binding`.
//! - `mode_settings` are the `PREFS` entries with the per-mode flag, with their ranges.
//!
//! If the firmware learns or changes something, this fails until `app/protocol/capabilities_v1.json` says the same. If the
//! tree has no `firmware/` (a copy of `app/` only), it says so and checks nothing. The real reader (`qs_load`) is compared
//! row by row in `profiles/tests/firmware_contract.rs`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::PathBuf;

use protocol::Capabilities;

fn core() -> Option<PathBuf> {
    let core = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../firmware/core");
    if core.join("qs_run.c").is_file() {
        Some(core)
    } else {
        eprintln!(
            "without {}: the capabilities are not compared with the firmware",
            core.display()
        );
        None
    }
}

fn text(path: PathBuf) -> String {
    // With `core.autocrlf` the firmware sources are checked out with CRLF: read them with LF.
    fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("could not read {}: {e}", path.display()))
        .replace("\r\n", "\n")
}

/// The body of the C function or array that starts at `start` (from it to the first `marker` after it).
fn block<'a>(source: &'a str, start: &str, marker: &str) -> &'a str {
    let from = source
        .find(start)
        .unwrap_or_else(|| panic!("qs_run.c no longer has `{start}`: this test has to be updated"));
    let rest = &source[from..];
    let to = rest
        .find(marker)
        .unwrap_or_else(|| panic!("`{start}` does not end with `{marker}`"));
    &rest[..to]
}

/// The string literals (`"..."`) of a piece of C, in order.
fn literals(c: &str) -> Vec<String> {
    c.split('"').skip(1).step_by(2).map(str::to_owned).collect()
}

/// The string array `static const char *const NAME[...] = { ... };` of the source.
fn array(source: &str, name: &str) -> Vec<String> {
    literals(block(
        source,
        &format!("static const char *const {name}["),
        "};",
    ))
}

fn gestures(prefix: &str) -> Vec<String> {
    ["sip", "puff"]
        .iter()
        .flat_map(|d| [format!("{prefix}{d}"), format!("{prefix}{d}_soft")])
        .collect()
}

#[test]
fn the_inputs_are_those_of_input_id() {
    let Some(core) = core() else { return };
    let source = text(core.join("qs_run.c"));
    let input_id = block(&source, "static int input_id(", "\n}\n");
    let mut firmware = BTreeSet::new();
    // The four tubes: `{ "mp_left_", 0 }`... and the combinations, `COMBO`.
    let tubes = block(input_id, "tube[] = {", "};");
    for prefix in literals(tubes) {
        firmware.extend(gestures(&prefix));
    }
    for prefix in array(input_id, "COMBO") {
        firmware.extend(gestures(&prefix));
    }
    for zone in array(input_id, "ZONE") {
        firmware.insert(format!("{zone}_inner"));
        firmware.insert(zone);
    }
    // The rest, one by one: `if (!strcmp(s, "lip")) return IN_LIP;`.
    let tail = block(input_id, "\"any_direction\"", "return -1;");
    for line in tail.lines().filter(|l| l.contains("strcmp(s, \"")) {
        firmware.insert(literals(line).remove(0));
    }
    assert!(input_id.contains("strcmp(s, \"any_direction\")"));
    firmware.insert("any_direction".to_owned());
    let c = Capabilities::v1();
    let app: BTreeSet<String> = c.inputs.iter().chain(&c.extra_inputs).cloned().collect();
    assert_eq!(
        c.inputs.len() + c.extra_inputs.len(),
        app.len(),
        "an input is repeated in capabilities_v1.json"
    );
    assert_eq!(
        app, firmware,
        "capabilities_v1.json (left) and input_id of qs_run.c (right)"
    );
}

#[test]
fn the_outputs_are_those_of_output_id_and_the_mode_change() {
    let Some(core) = core() else { return };
    let source = text(core.join("qs_run.c"));
    let output_id = block(&source, "static int output_id(", "\n}\n");
    let mut firmware: BTreeSet<String> = literals(block(output_id, "} t[] = {", "};"))
        .into_iter()
        .collect();
    firmware.extend(array(output_id, "DIAG"));
    firmware.extend(array(output_id, "MOUSE"));
    let on_binding = block(&source, "static void on_binding(", "\n}\n");
    for name in ["increment_mode", "decrement_mode"] {
        assert!(
            on_binding.contains(&format!("strcmp(out, \"{name}\")")),
            "on_binding no longer reads {name}"
        );
        firmware.insert(name.to_owned());
    }
    let c = Capabilities::v1();
    let app: BTreeSet<String> = c.outputs.iter().chain(&c.extra_outputs).cloned().collect();
    assert_eq!(
        c.outputs.len() + c.extra_outputs.len(),
        app.len(),
        "an output is repeated in capabilities_v1.json"
    );
    assert_eq!(
        app, firmware,
        "capabilities_v1.json (left) and output_id of qs_run.c (right)"
    );

    // The keys: `kb_` + each name of KB_NAMES, in the same order.
    assert!(output_id.contains("strncmp(s, \"kb_\", 3)"));
    let inc = text(core.join("qs_kb_names.inc"));
    let names = literals(block(&inc, "KB_NAMES[", "};"));
    assert_eq!(
        c.keyboard, names,
        "the keyboard of capabilities_v1.json and qs_kb_names.inc"
    );
}

#[test]
fn the_mode_settings_are_the_per_mode_entries_of_prefs() {
    let Some(core) = core() else { return };
    let source = text(core.join("qs_run.c"));
    let table = block(&source, "static const pref_def_t PREFS[]", "};");
    let mut per_mode = BTreeMap::new();
    let mut entries = 0;
    // `P("mouse_speed", mouse_speed, 0, 1000, 1)`: name, field, minimum, maximum and per-mode flag.
    for chunk in table.split("P(\"").skip(1) {
        let (name, rest) = chunk.split_once('"').expect("a name");
        let args: Vec<&str> = rest
            .split_once(')')
            .expect("the entry closes")
            .0
            .split(',')
            .map(str::trim)
            .collect();
        let [_, _, min, max, mode] = args[..] else {
            panic!(
                "{name}: PREFS entries are no longer P(name, field, min, max, per_mode): update this test"
            )
        };
        entries += 1;
        if mode == "1" {
            per_mode.insert(
                name.to_owned(),
                (min.parse().unwrap(), max.parse().unwrap()),
            );
        } else {
            assert_eq!(mode, "0", "{name}");
        }
    }
    assert_eq!(entries, 28, "the PREFS table");
    let c = Capabilities::v1();
    assert_eq!(
        c.mode_settings, per_mode,
        "mode_settings of capabilities_v1.json (left) and PREFS (right)"
    );
}
