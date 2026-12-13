//! What controller v1 can execute from a profile (PROTOCOL.md §7).
//!
//! The list does not travel over the wire: it is fixed by the protocol version. A profile row whose
//! input, output or function token is not here is not executed, and the app says so.
//!
//! Two questions, two answers: [`Capabilities::input`] and [`Capabilities::output`] are what the **editor offers** (the
//! mouthpiece tubes, the joystick, the lip and the Xbox controller), and [`Capabilities::runs_input`],
//! [`Capabilities::runs_output`] and [`Capabilities::mode_setting`] are what the **controller runs**, which is more (tube
//! combinations, joystick zones, mouse, keyboard, mode changes and preferences set in a mode sheet). The import report and
//! the editor's verdict use the second; what can be assigned from the editor, the first.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Text of `app/protocol/capabilities_v1.json`, the same file used by the firmware and the app.
const CAPABILITIES_V1: &str = include_str!("../../../protocol/capabilities_v1.json");

/// The outputs that change the controller's mode. The controller runs them (they are in
/// [`Capabilities::extra_outputs`]) and the editor does not offer them as plain outputs
/// ([`Capabilities::output`] says no), but the profile editor does let them be assigned.
pub const MODE_CHANGE_OUTPUTS: [&str; 2] = ["increment_mode", "decrement_mode"];

/// Inputs, outputs and functions executed by a protocol version, with the names from the
/// `qcm-config` catalogue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Capabilities {
    pub version: u32,
    /// The inputs the editor offers, one row each. The controller runs them all.
    pub inputs: Vec<String>,
    /// The outputs the editor can assign. The controller runs them all.
    pub outputs: Vec<String>,
    pub functions: Vec<String>,
    /// Inputs the controller runs and the editor does not offer: mouthpiece tube combinations, joystick zones (`N`,
    /// `NE_inner`...), `any_direction`, `center`, `constant` and `lip_soft`
    /// (`input_id` of `firmware/core/qs_run.c`).
    pub extra_inputs: Vec<String>,
    /// Outputs the controller runs and the editor does not assign: the diagonal D-pad, the mouse and the mode change
    /// (`output_id` and `on_binding` of `qs_run.c`).
    pub extra_outputs: Vec<String>,
    /// The keyboard keys the controller runs: the output is `kb_` and the name (`firmware/core/qs_kb_names.inc`).
    pub keyboard: Vec<String>,
    /// The preferences a row of a mode sheet can set while that mode is active (`mouse_speed,normal,200`), with the
    /// range of their value, both ends included: the `PREFS` entries of `qs_run.c` with the per-mode flag.
    pub mode_settings: BTreeMap<String, (i32, i32)>,
}

impl Capabilities {
    /// The protocol v1 capabilities (an owned copy; see [`Capabilities::v1_ref`] to only look at them).
    pub fn v1() -> Self {
        Self::v1_ref().clone()
    }

    /// The protocol v1 capabilities, parsed once per process.
    pub fn v1_ref() -> &'static Self {
        static V1: std::sync::OnceLock<Capabilities> = std::sync::OnceLock::new();
        // The file is embedded at compile time; `tests::capabilities_v1` checks it.
        V1.get_or_init(|| {
            serde_json::from_str(CAPABILITIES_V1).expect("capabilities_v1.json is not valid")
        })
    }

    /// The editor offers this input token (one of its rows). The controller also runs others: [`Self::runs_input`].
    pub fn input(&self, t: &str) -> bool {
        self.inputs.iter().any(|i| i == t)
    }

    /// The editor can assign this output token. The controller also runs others: [`Self::runs_output`].
    pub fn output(&self, t: &str) -> bool {
        self.outputs.iter().any(|o| o == t)
    }

    /// The mouthpiece tube combinations among [`Self::extra_inputs`] (`mp_left_center_sip`...), in the order of the
    /// JSON: the controller runs them and the editor can assign them, though they have no row of their own in
    /// [`Self::inputs`].
    pub fn combination_inputs(&self) -> impl Iterator<Item = &str> {
        self.extra_inputs
            .iter()
            .map(String::as_str)
            .filter(|i| crate::combination_sensors(i).is_some())
    }

    /// What the editor can assign: an input it offers as a row of its own ([`Self::input`]) or a tube combination
    /// ([`Self::combination_inputs`]). Case-sensitive, like the firmware.
    pub fn assignable_input(&self, t: &str) -> bool {
        self.input(t) || self.combination_inputs().any(|i| i == t)
    }

    /// The controller runs this input token: one the editor offers or one of [`Self::extra_inputs`]. Case-sensitive,
    /// like `input_id` of the firmware.
    pub fn runs_input(&self, t: &str) -> bool {
        self.input(t) || self.extra_inputs.iter().any(|i| i == t)
    }

    /// The controller runs this output token: one the editor assigns, one of [`Self::extra_outputs`] or a key
    /// (`kb_` and a name of [`Self::keyboard`]). Case-sensitive, like `output_id` of the firmware.
    pub fn runs_output(&self, t: &str) -> bool {
        self.output(t)
            || self.extra_outputs.iter().any(|o| o == t)
            || t.strip_prefix("kb_")
                .is_some_and(|k| self.keyboard.iter().any(|n| n == k))
    }

    /// If the output of a row is a preference the controller lets a mode set (`mouse_speed`), its range. The name is
    /// compared without regard to case, like `pref_name_cmp` of the firmware (`Mouse_Speed` is the same preference).
    pub fn mode_setting(&self, output: &str) -> Option<(i32, i32)> {
        self.mode_settings
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case(output))
            .map(|(_, range)| *range)
    }

    /// Whether the controller applies the value in the row of a mode setting with that `range`: a single input that is an
    /// integer inside it, read like `parse_int` of the firmware (`strtol` in base 10 over the whole cell: an optional sign
    /// and digits, nothing else). `inputs` are the cells as the controller reads them (see `controller_cell` in
    /// `profiles`).
    pub fn mode_setting_value_ok<S: AsRef<str>>(range: (i32, i32), inputs: &[S]) -> bool {
        let [value] = inputs else {
            return false;
        };
        value
            .as_ref()
            .parse::<i64>()
            .is_ok_and(|v| (i64::from(range.0)..=i64::from(range.1)).contains(&v))
    }

    /// The controller executes this function.
    pub fn function(&self, t: &str) -> bool {
        self.functions.iter().any(|f| f == t)
    }

    /// The controller executes the function in this `Function` cell: its name is in the table and its parameters are integers in range.
    pub fn function_cell(&self, cell: &str) -> bool {
        let name = cell
            .split([' ', '\t'])
            .find(|p| !p.is_empty())
            .unwrap_or("normal");
        self.function(name) && crate::Function::read(cell).is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{PROTO_VERSION, TUBES, input_sensor};

    #[test]
    fn the_sixteen_combinations_are_assignable() {
        let c = Capabilities::v1();
        let combos: Vec<&str> = c.combination_inputs().collect();
        assert_eq!(combos.len(), 16);
        assert_eq!(combos[0], "mp_left_center_sip");
        assert_eq!(combos[15], "mp_triple_puff_soft");
        for i in &combos {
            assert!(c.assignable_input(i) && !c.input(i), "{i}");
        }
        assert!(c.assignable_input("mp_left_sip") && c.assignable_input("lip"));
        for no in [
            "mp_right_mode_sip",
            "MP_LEFT_CENTER_SIP",
            "mp_center_left_sip",
            "NE",
            "lip_soft",
            "constant",
            "",
        ] {
            assert!(!c.assignable_input(no), "{no}");
        }
    }

    #[test]
    fn capabilities_v1() {
        let c = Capabilities::v1();
        assert_eq!(c.version, PROTO_VERSION);
        assert!(c.input("mp_left_sip"));
        assert!(c.output("A"));
        assert!(c.function("toggle"));
        assert!(!c.function("macro"));
        assert!(c.function("normal"));
    }

    #[test]
    fn mode_change_outputs_are_run_and_not_offered() {
        let c = Capabilities::v1();
        for name in MODE_CHANGE_OUTPUTS {
            assert!(c.extra_outputs.iter().any(|o| o == name), "{name}");
            assert!(c.runs_output(name), "{name}");
            assert!(!c.output(name), "{name}");
        }
    }

    #[test]
    fn what_is_not_in_the_table_is_not_executed() {
        let c = Capabilities::v1();
        assert!(!c.input("mp_left_sip_hard"));
        assert!(!c.input("A"), "an output is not an input");
        assert!(!c.output("lip"), "an input is not an output");
        assert!(!c.input(""));
        assert!(!c.output("a"), "it is case sensitive");
        assert!(!c.function(""));
    }

    #[test]
    fn what_the_controller_runs_beyond_the_editor() {
        let c = Capabilities::v1();
        // The editor's inputs and outputs are run too.
        for i in &c.inputs {
            assert!(c.runs_input(i), "{i}");
        }
        for o in &c.outputs {
            assert!(c.runs_output(o), "{o}");
        }
        // Run but not offered by the editor.
        for i in [
            "mp_left_center_puff",
            "mp_triple_sip_soft",
            "NE",
            "SW_inner",
            "any_direction",
            "center",
            "constant",
            "lip_soft",
        ] {
            assert!(c.runs_input(i) && !c.input(i), "{i}");
        }
        // The IN jack is offered by the editor (2026-12-01).
        assert!(c.input("digital_in_1") && c.input("digital_in_2"));
        for o in [
            "dpad_NE",
            "mouse_left",
            "mouse_middle_button",
            "kb_a",
            "kb_left_shift",
            "kb_f12",
            "increment_mode",
            "decrement_mode",
        ] {
            assert!(c.runs_output(o) && !c.output(o), "{o}");
        }
        // Not run: case-sensitive, and names the firmware does not have.
        for i in [
            "ne",
            "N_outer",
            "mp_left_center_puff_hard",
            "Constant",
            "digital_in_3",
            "digital_in_7",
        ] {
            assert!(!c.runs_input(i), "{i}");
        }
        for o in [
            "kb_",
            "kb_A",
            "KB_a",
            "kb_does_not_exist",
            "mouse_LEFT",
            "Increment_mode",
            "x",
            "touch",
            "mouse_speed",
        ] {
            assert!(!c.runs_output(o), "{o}");
        }
        // Every extra input is measured with a sensor combination, the joystick, the lip or the IN jack, except `constant`.
        for i in &c.extra_inputs {
            assert!(
                crate::combination_sensors(i).is_some()
                    || crate::joystick_input(i)
                    || crate::lip_input(i)
                    || crate::in_jack_input(i)
                    || i == "constant",
                "{i}"
            );
        }
    }

    #[test]
    fn mode_settings_and_their_values() {
        let c = Capabilities::v1();
        assert_eq!(c.mode_settings.len(), 26);
        assert_eq!(c.mode_setting("mouse_speed"), Some((0, 1000)));
        assert_eq!(
            c.mode_setting("Mouse_Speed"),
            Some((0, 1000)),
            "like pref_name_cmp"
        );
        assert_eq!(c.mode_setting("joystick_d_pad_inner"), Some((10, 100)));
        // The relays cannot be set by a mode, and a preference the firmware does not know is not one.
        assert_eq!(c.mode_setting("digital_out_1"), None);
        assert_eq!(c.mode_setting("enable_rumble"), None);
        assert_eq!(c.mode_setting("A"), None);
        let ok = |v: &[&str]| Capabilities::mode_setting_value_ok((0, 250), v);
        assert!(ok(&["0"]) && ok(&["250"]) && ok(&["+200"]) && ok(&["007"]) && ok(&["-0"]));
        assert!(!ok(&[]) && !ok(&[""]) && !ok(&["251"]) && !ok(&["-1"]) && !ok(&["200", "100"]));
        assert!(
            !ok(&["2e2"])
                && !ok(&["200.0"])
                && !ok(&["0x10"])
                && !ok(&["+"])
                && !ok(&["200 "])
                && !ok(&["abc"])
        );
        assert!(!ok(&["99999999999999999999"]));
    }

    #[test]
    fn the_tube_table_and_the_inputs_agree() {
        let c = Capabilities::v1();
        // Each tube has its four gestures among the inputs, and is assigned to its sensor.
        for (_, sensor, prefix) in TUBES {
            for suffix in ["sip", "puff", "sip_soft", "puff_soft"] {
                let token = format!("{prefix}_{suffix}");
                assert!(c.input(&token), "{token}");
                assert_eq!(input_sensor(&token), Some(sensor), "{token}");
            }
        }
        // And every input with a sensor belongs to a tube: the rest is lip, joystick or IN jack.
        let with_sensor = c
            .inputs
            .iter()
            .filter(|t| input_sensor(t).is_some())
            .count();
        assert_eq!(with_sensor, 16);
        for token in c.inputs.iter().filter(|t| input_sensor(t).is_none()) {
            assert!(
                [
                    "lip",
                    "left",
                    "right",
                    "up",
                    "down",
                    "digital_in_1",
                    "digital_in_2"
                ]
                .contains(&token.as_str()),
                "{token}"
            );
        }
    }
}
