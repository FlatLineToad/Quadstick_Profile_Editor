// SPDX-License-Identifier: GPL-3.0-or-later
//! The catalogue of names a profile can use: inputs, outputs and functions.
//!
//! The lists live in `data/names.json` and are read once. Outputs are one list where each name says
//! which naming convention it belongs to ([`Platform`]); [`ValidationCatalog`] gives the two views the
//! app works with.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use serde::Deserialize;

const NAMES_JSON: &str = include_str!("../data/names.json");
const TEMPLATE_CSV: &str = include_str!("../data/template.csv");

/// Old input names the QuadStick firmware still accepts, which are not in the catalogue.
pub const LEGACY_INPUTS: [&str; 5] = [
    "lip_soft",
    "push",
    "right_sip_long",
    "right_puff_long",
    "bluetooth_status",
];

/// Old output names the QuadStick firmware still accepts, which are not in the catalogue.
pub(crate) const LEGACY_OUTPUTS: [&str; 2] = ["gyroscope_cw", "gyroscope_ccw"];

/// The channels a mode sheet can name in the C cell of its header row.
pub(crate) const CHANNELS: [&str; 4] = ["none", "usb", "bluetooth", "both"];

/// The input cell that means "no input".
pub(crate) const NONE_INPUT: &str = "none";

/// The functions in the order the firmware lists them.
const FIRMWARE_FUNCTION_ORDER: [&str; 14] = [
    "normal",
    "toggle",
    "repeat",
    "pulse",
    "duty",
    "greater_than",
    "less_than",
    "force_off",
    "delayed_latch",
    "delay_off",
    "delay_on",
    "tap",
    "increment_value",
    "decrement_value",
];

/// Which naming convention an output name belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    /// Only among the PlayStation names (`circle`, `left_1`).
    Playstation,
    /// Only among the Xbox names (`A`, `left_bumper`).
    Xbox,
    /// The same name in both conventions (`dpad_N`, `kb_a`).
    Both,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OutputName {
    name: String,
    platform: Platform,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NamesFile {
    inputs: Vec<String>,
    outputs: Vec<OutputName>,
    functions: Vec<String>,
}

/// The name lists, as the app reads them: the outputs come as the PlayStation view and the Xbox view.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationCatalog {
    /// Input names (`mp_left_sip`, `lip`). `none` is not among them.
    pub inputs: Vec<String>,
    /// Output names valid with the PlayStation convention.
    pub outputs_ps3: Vec<String>,
    /// Output names valid with the Xbox convention.
    pub outputs_xbox: Vec<String>,
    /// Function names (`normal`, `delay_on`).
    pub functions: Vec<String>,
}

/// The catalogue with the lookups the validator needs, built once.
pub(crate) struct Names {
    pub catalog: ValidationCatalog,
    pub inputs: HashSet<String>,
    /// Every output name with its platform.
    pub outputs: HashMap<String, Platform>,
    /// Every output name in ASCII lowercase, to keep an action name from looking like an output.
    pub outputs_lowercase: HashSet<String>,
}

fn read_names() -> Result<Names, String> {
    let file: NamesFile = serde_json::from_str(NAMES_JSON).map_err(|e| e.to_string())?;
    let mut outputs = HashMap::new();
    for o in &file.outputs {
        if outputs.insert(o.name.clone(), o.platform).is_some() {
            return Err(format!("output listed twice: {}", o.name));
        }
    }
    let view = |skip: Platform| -> Vec<String> {
        file.outputs
            .iter()
            .filter(|o| o.platform != skip)
            .map(|o| o.name.clone())
            .collect()
    };
    let catalog = ValidationCatalog {
        outputs_ps3: view(Platform::Xbox),
        outputs_xbox: view(Platform::Playstation),
        inputs: file.inputs,
        functions: file.functions,
    };
    Ok(Names {
        inputs: catalog.inputs.iter().cloned().collect(),
        outputs_lowercase: outputs.keys().map(|o| o.to_ascii_lowercase()).collect(),
        outputs,
        catalog,
    })
}

pub(crate) fn names() -> Result<&'static Names, String> {
    static NAMES: OnceLock<Result<Names, String>> = OnceLock::new();
    NAMES.get_or_init(read_names).as_ref().map_err(Clone::clone)
}

/// The name lists. They are embedded and read once; an error would mean a broken `data/names.json`.
pub fn load_validation() -> Result<ValidationCatalog, String> {
    names().map(|n| n.catalog.clone())
}

/// The platform of an output name, or `None` if the catalogue does not have it.
pub fn output_platform(name: &str) -> Option<Platform> {
    names().ok()?.outputs.get(name).copied()
}

/// The catalogue's functions, in the firmware's order.
pub fn functions_in_firmware_order(catalog: &ValidationCatalog) -> Vec<String> {
    FIRMWARE_FUNCTION_ORDER
        .iter()
        .filter(|f| catalog.functions.iter().any(|c| c == *f))
        .map(|f| (*f).to_owned())
        .collect()
}

/// The text a new profile starts from: one mode sheet with a row for each output our controller runs.
pub fn default_template() -> &'static str {
    TEMPLATE_CSV
}

/// How many numbers a function takes at most, or `None` if it is not a function name (exact case).
pub(crate) fn function_arity(name: &str) -> Option<usize> {
    Some(match name {
        "normal" | "toggle" => 0,
        "duty" | "less_than" | "force_off" | "delayed_latch" | "delay_off" => 1,
        "repeat" | "pulse" | "greater_than" | "delay_on" | "tap" | "increment_value"
        | "decrement_value" => 2,
        _ => return None,
    })
}

/// The range of the number at `position` (0 or 1) of a function, if it has one.
pub(crate) fn parameter_bounds(function: &str, position: usize) -> Option<(i64, i64)> {
    const MAX: i64 = 16_383;
    match (function, position) {
        ("repeat", 0) => Some((1, 1000)),
        ("repeat", 1) => Some((0, MAX)),
        ("greater_than", 0 | 1) | ("less_than", 0) => Some((1, 100)),
        ("increment_value" | "decrement_value", 0) => Some((1, 100)),
        ("pulse" | "delay_on" | "tap", 0 | 1)
        | ("duty" | "force_off" | "delayed_latch" | "delay_off", 0)
        | ("increment_value" | "decrement_value", 1) => Some((1, MAX)),
        _ => None,
    }
}
