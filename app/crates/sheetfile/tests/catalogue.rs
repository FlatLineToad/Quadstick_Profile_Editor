// SPDX-License-Identifier: GPL-3.0-or-later
//! The name catalogue, the preference definitions and the template, against our own sources: what the
//! controller says it runs (`capabilities_v1.json`) and the firmware's preference table (`qs_run.c`).

use std::collections::HashSet;
use std::path::Path;

use sheetfile::vocab::{
    LEGACY_INPUTS, default_template, functions_in_firmware_order, output_platform,
};
use sheetfile::{Platform, PreferenceEditor, load_preferences, load_validation};

const CAPABILITIES: &str = include_str!("../../../protocol/capabilities_v1.json");

/// `firmware/core/qs_run.c`, read from the source (read-only). `None`, with a warning, in a copy of `app/` without the
/// repository's firmware (the public one): there is nothing to compare against.
fn firmware_source() -> Option<String> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../firmware/core/qs_run.c");
    if !path.is_file() {
        eprintln!(
            "WARNING: test SKIPPED, {} is not there: this copy of app/ has no firmware",
            path.display()
        );
        return None;
    }
    Some(std::fs::read_to_string(&path).expect("cannot read the firmware's qs_run.c"))
}

fn capabilities() -> serde_json::Value {
    serde_json::from_str(CAPABILITIES).unwrap()
}

fn strings(v: &serde_json::Value, key: &str) -> Vec<String> {
    v[key]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s.as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn the_lists_have_no_repeats_and_the_expected_size() {
    let c = load_validation().unwrap();
    for list in [&c.inputs, &c.outputs_ps3, &c.outputs_xbox, &c.functions] {
        let set: HashSet<&String> = list.iter().collect();
        assert_eq!(set.len(), list.len());
        assert!(list.iter().all(|n| !n.is_empty() && n.trim() == n));
    }
    assert_eq!(c.inputs.len(), 140);
    assert_eq!(c.functions.len(), 14);
    assert!(c.outputs_ps3.len() > 380 && c.outputs_xbox.len() > 370);
    assert!(!c.inputs.iter().any(|i| i == "none"));
}

#[test]
fn each_output_has_one_platform() {
    let c = load_validation().unwrap();
    assert_eq!(output_platform("circle"), Some(Platform::Playstation));
    assert_eq!(output_platform("left_1"), Some(Platform::Playstation));
    assert_eq!(output_platform("A"), Some(Platform::Xbox));
    assert_eq!(output_platform("left_bumper"), Some(Platform::Xbox));
    assert_eq!(output_platform("dpad_N"), Some(Platform::Both));
    assert_eq!(output_platform("kb_a"), Some(Platform::Both));
    assert_eq!(output_platform("a"), None);
    assert!(c.outputs_ps3.contains(&"circle".to_owned()));
    assert!(!c.outputs_xbox.contains(&"circle".to_owned()));
    assert!(c.outputs_xbox.contains(&"A".to_owned()));
    assert!(!c.outputs_ps3.contains(&"A".to_owned()));
    for both in ["start", "mouse_left", "ir_play", "mouse_speed"] {
        assert!(c.outputs_ps3.iter().any(|o| o == both), "{both}");
        assert!(c.outputs_xbox.iter().any(|o| o == both), "{both}");
    }
}

#[test]
fn the_playstation_buttons_have_their_xbox_partner() {
    // The pairs the app converts (`profiles::xbox`): each side is in its own view only.
    let pairs = [
        ("x", "A"),
        ("circle", "B"),
        ("square", "X"),
        ("triangle", "Y"),
        ("left_1", "left_bumper"),
        ("right_1", "right_bumper"),
        ("left_2", "left_trigger"),
        ("right_2", "right_trigger"),
        ("left_3", "left_stick"),
        ("right_3", "right_stick"),
        ("select", "back"),
        ("ps3", "guide"),
    ];
    for (ps, xbox) in pairs {
        assert_eq!(output_platform(ps), Some(Platform::Playstation), "{ps}");
        assert_eq!(output_platform(xbox), Some(Platform::Xbox), "{xbox}");
    }
}

#[test]
fn everything_our_controller_runs_is_in_the_catalogue() {
    let caps = capabilities();
    let c = load_validation().unwrap();
    for input in strings(&caps, "inputs")
        .into_iter()
        .chain(strings(&caps, "extra_inputs"))
    {
        assert!(
            c.inputs.contains(&input) || LEGACY_INPUTS.contains(&input.as_str()),
            "{input}"
        );
    }
    for output in strings(&caps, "outputs")
        .into_iter()
        .chain(strings(&caps, "extra_outputs"))
    {
        assert!(c.outputs_xbox.contains(&output), "{output}");
    }
    for key in strings(&caps, "keyboard") {
        let output = format!("kb_{key}");
        assert_eq!(output_platform(&output), Some(Platform::Both), "{output}");
    }
    for function in strings(&caps, "functions") {
        assert!(c.functions.contains(&function), "{function}");
    }
    let prefs = load_preferences().unwrap();
    for (name, range) in caps["mode_settings"].as_object().unwrap() {
        let d = prefs.iter().find(|p| &p.name == name).expect(name);
        assert!(d.mode_override, "{name}");
        assert_eq!(
            i64::from(d.minimum.unwrap()),
            range[0].as_i64().unwrap(),
            "{name}"
        );
        assert_eq!(
            i64::from(d.maximum.unwrap()),
            range[1].as_i64().unwrap(),
            "{name}"
        );
    }
}

#[test]
fn the_legacy_inputs_are_not_in_the_catalogue() {
    let c = load_validation().unwrap();
    for legacy in LEGACY_INPUTS {
        assert!(!c.inputs.iter().any(|i| i == legacy), "{legacy}");
    }
    assert!(LEGACY_INPUTS.contains(&"push") && LEGACY_INPUTS.contains(&"lip_soft"));
}

#[test]
fn the_functions_come_in_the_firmware_order() {
    let c = load_validation().unwrap();
    let ordered = functions_in_firmware_order(&c);
    assert_eq!(ordered.len(), 14);
    assert_eq!(ordered[0], "normal");
    assert_eq!(ordered[1], "toggle");
    assert_eq!(&ordered[12..], ["increment_value", "decrement_value"]);
    let mut fewer = c.clone();
    fewer.functions.retain(|f| f != "tap");
    assert_eq!(functions_in_firmware_order(&fewer).len(), 13);
}

/// The rows of `PREFS` in `qs_run.c`: `P("name", field, min, max, mode)`.
fn firmware_prefs(source: &str) -> Vec<(String, i32, i32, bool)> {
    let table = source
        .split("static const pref_def_t PREFS[] = {")
        .nth(1)
        .unwrap()
        .split("};")
        .next()
        .unwrap();
    table
        .split("P(\"")
        .skip(1)
        .map(|entry| {
            let (name, rest) = entry.split_once('"').unwrap();
            let args: Vec<&str> = rest
                .split(')')
                .next()
                .unwrap()
                .split(',')
                .map(str::trim)
                .collect();
            (
                name.to_owned(),
                args[2].parse().unwrap(),
                args[3].parse().unwrap(),
                args[4] == "1",
            )
        })
        .collect()
}

#[test]
fn the_firmware_preferences_have_its_ranges_and_defaults() {
    // The defaults are those of `prefs_defaults` in `qs_run.c`; what it does not set is 0.
    let defaults = [
        ("sip_puff_threshold_soft", 8),
        ("sip_puff_threshold", 40),
        ("sip_puff_maximum", 70),
        ("sip_puff_delay_soft", 1300),
        ("joystick_deflection_maximum", 25),
        ("joystick_deflection_minimum", 8),
        ("deflection_multiplier_up", 140),
        ("deflection_multiplier_down", 130),
        ("deflection_multiplier_left", 100),
        ("deflection_multiplier_right", 100),
        ("joystick_D_Pad_inner", 25),
        ("joystick_D_Pad_outer", 80),
        ("joystick_dead_zone_shape", 1),
        ("lip_position_minimum", 8),
        ("lip_position_maximum", 35),
        ("brightness", 75),
        ("volume", 40),
        ("mouse_speed", 100),
        ("mouse_response_curve", 1),
    ];
    let Some(source) = firmware_source() else {
        return;
    };
    let firmware = firmware_prefs(&source);
    assert_eq!(firmware.len(), 28);
    let prefs = load_preferences().unwrap();
    for (name, min, max, mode) in firmware {
        let d = prefs.iter().find(|p| p.name == name).expect(&name);
        assert_eq!((d.minimum, d.maximum), (Some(min), Some(max)), "{name}");
        assert_eq!(d.mode_override, mode, "{name}");
        let expected = defaults
            .iter()
            .find(|(n, _)| *n == name)
            .map_or(0, |(_, v)| *v);
        assert_eq!(
            d.default.as_deref(),
            Some(expected.to_string().as_str()),
            "{name}"
        );
        assert_ne!(d.editor, PreferenceEditor::Text, "{name}");
    }
}

#[test]
fn the_definitions_are_well_formed() {
    let prefs = load_preferences().unwrap();
    let names: HashSet<&str> = prefs.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names.len(), prefs.len());
    for p in &prefs {
        assert_eq!(
            p.editor == PreferenceEditor::Choice,
            !p.options.is_empty(),
            "{}",
            p.name
        );
        assert!(
            ["", "percent", "milliseconds"].contains(&p.unit.as_str()),
            "{}",
            p.name
        );
        if let (Some(min), Some(max)) = (p.minimum, p.maximum) {
            assert!(min <= max, "{}", p.name);
        }
        if let Some(default) = &p.default
            && p.editor == PreferenceEditor::Choice
        {
            assert!(p.options.contains(default), "{}", p.name);
        }
    }
    let soft = prefs
        .iter()
        .find(|p| p.name == "sip_puff_threshold_soft")
        .unwrap();
    assert_eq!(soft.editor, PreferenceEditor::Integer);
    assert_eq!(soft.unit, "percent");
    assert_eq!(soft.default.as_deref(), Some("8"));
    let relay = prefs.iter().find(|p| p.name == "digital_out_1").unwrap();
    assert_eq!(relay.editor, PreferenceEditor::Toggle);
    assert!(!relay.mode_override);
    let emulation = prefs
        .iter()
        .find(|p| p.name == "enable_DS3_emulation")
        .unwrap();
    assert!(emulation.firmware_may_add_more && emulation.mode_override);
    assert_eq!(prefs.iter().filter(|p| p.firmware_may_add_more).count(), 1);
}

#[test]
fn the_template_has_a_row_for_each_output_our_controller_runs() {
    let lines: Vec<Vec<&str>> = default_template()
        .lines()
        .map(|l| l.split(',').collect())
        .collect();
    assert!(default_template().is_ascii());
    assert!(lines.iter().all(|l| l.len() == 11));
    assert_eq!(lines[0][0], "Profile Name");
    assert_eq!(lines[1][0], "default.csv");
    assert_eq!(&lines[2][..3], ["XBox Outputs", "Function", "usb"]);
    let rows = &lines[3..];
    let caps = capabilities();
    let outputs = strings(&caps, "outputs");
    assert_eq!(outputs.len(), 25);
    for output in &outputs {
        assert_eq!(
            rows.iter().filter(|r| r[0] == output).count(),
            1,
            "{output}"
        );
    }
    assert_eq!(rows.len(), outputs.len() + 1);
    assert!(rows.iter().all(|r| r[1] == "normal"));
    assert!(!rows.iter().any(|r| r[0] == "touch"));
    // The D-pad is left free, and the side tube changes mode.
    for r in rows.iter().filter(|r| r[0].starts_with("dpad_")) {
        assert!(r[2..].iter().all(|c| c.is_empty()));
    }
    let mode = rows.iter().find(|r| r[0] == "increment_mode").unwrap();
    assert_eq!(mode[2], "right_sip");
    // Each input is used once, and the controller reads all of them.
    let inputs = strings(&caps, "inputs");
    let used: Vec<&str> = rows
        .iter()
        .map(|r| r[2])
        .filter(|i| !i.is_empty())
        .collect();
    assert_eq!(used.iter().collect::<HashSet<_>>().len(), used.len());
    assert!(used.iter().all(|i| inputs.iter().any(|known| known == i)));
}
