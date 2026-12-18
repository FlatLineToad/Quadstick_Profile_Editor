// SPDX-License-Identifier: GPL-3.0-or-later
//! The preference definitions: the settings a `Preferences` sheet (or a mode sheet) can carry.
//!
//! They live in `data/settings.json`, are checked against a strict schema and are read once.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Deserialize;

const SETTINGS_JSON: &str = include_str!("../data/settings.json");

/// How the value of a preference is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreferenceEditor {
    /// A whole number, perhaps within a range.
    Integer,
    /// `0` or `1`.
    Toggle,
    /// One of a list of keywords.
    Choice,
    /// Free text.
    Text,
}

/// One preference: its name and what the validator and the app need to know about its value.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PreferenceDefinition {
    /// The name as the profile writes it, with its exact case (`joystick_D_Pad_inner`).
    pub name: String,
    /// The kind of value.
    pub editor: PreferenceEditor,
    /// The value when nobody sets one, as text (numbers too).
    #[serde(default)]
    pub default: Option<String>,
    /// The lowest value, if there is a limit.
    #[serde(default)]
    pub minimum: Option<i32>,
    /// The highest value, if there is a limit.
    #[serde(default)]
    pub maximum: Option<i32>,
    /// `percent`, `milliseconds` or empty.
    #[serde(default)]
    pub unit: String,
    /// The keywords of a [`PreferenceEditor::Choice`].
    #[serde(default)]
    pub options: Vec<String>,
    /// It can also be set inside a mode sheet, for as long as that mode is active.
    #[serde(default)]
    pub mode_override: bool,
    /// Newer firmware may know more options than `options` lists.
    #[serde(default)]
    pub firmware_may_add_more: bool,
}

/// The definitions with the lookups the validator needs, built once.
pub(crate) struct Settings {
    pub list: Vec<PreferenceDefinition>,
    by_name: HashMap<String, usize>,
}

impl Settings {
    /// The definition of a preference, by its exact name.
    pub fn get(&self, name: &str) -> Option<&PreferenceDefinition> {
        self.by_name.get(name).map(|&i| &self.list[i])
    }

    /// The name is a preference that a mode sheet can set.
    pub fn is_mode_override(&self, name: &str) -> bool {
        self.get(name).is_some_and(|d| d.mode_override)
    }
}

fn read_settings() -> Result<Settings, String> {
    let list: Vec<PreferenceDefinition> =
        serde_json::from_str(SETTINGS_JSON).map_err(|e| e.to_string())?;
    let mut by_name = HashMap::new();
    for (i, d) in list.iter().enumerate() {
        if by_name.insert(d.name.clone(), i).is_some() {
            return Err(format!("preference listed twice: {}", d.name));
        }
    }
    Ok(Settings { list, by_name })
}

pub(crate) fn settings() -> Result<&'static Settings, String> {
    static SETTINGS: OnceLock<Result<Settings, String>> = OnceLock::new();
    SETTINGS
        .get_or_init(read_settings)
        .as_ref()
        .map_err(Clone::clone)
}

/// The preference definitions, in file order. They are embedded and read once.
pub fn load_preferences() -> Result<Vec<PreferenceDefinition>, String> {
    settings().map(|s| s.list.clone())
}
