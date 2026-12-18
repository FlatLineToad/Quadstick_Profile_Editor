// SPDX-License-Identifier: GPL-3.0-or-later
//! The validator: what is wrong, or worth a look, in a profile that could be read.

use std::collections::HashMap;

use crate::csv::{Grid, parse};
use crate::document::{Binding, ModeSheet, ProfileDocument, SheetType, project};
use crate::issue::{Issue, IssueCode};
use crate::settings::{PreferenceEditor, Settings, settings};
use crate::vocab::{
    CHANNELS, LEGACY_INPUTS, LEGACY_OUTPUTS, NONE_INPUT, Names, function_arity, names,
    parameter_bounds,
};

/// Reads a grid and checks it: the document, and every issue of the reader and of the validator.
pub(crate) fn read_and_validate(grid: &Grid) -> (ProfileDocument, Vec<Issue>) {
    let (document, mut issues) = project(grid);
    validate(&document, &mut issues);
    (document, issues)
}

/// Reads CSV text and checks it. The validator runs even when no sheet was found.
pub fn parse_and_validate(csv_text: &str) -> (ProfileDocument, Vec<Issue>) {
    read_and_validate(&parse(csv_text))
}

/// The columns of a value, by letter index.
const COL_A: usize = 0;
const COL_B: usize = 1;
const COL_C: usize = 2;

/// The most modes and the most rows per mode the controller keeps.
const MAX_MODES: usize = 16;
const MAX_ROWS: usize = 128;
/// The longest file name the controller takes, in UTF-16 units.
const MAX_FILE_NAME: usize = 31;
/// No function number may be larger than this (14 bits).
const MAX_FUNCTION_NUMBER: i64 = 16_383;

/// Settings the current firmware reads and ignores.
const WITHOUT_EFFECT: [&str; 5] = [
    "enable_auto_zero",
    "usb_2_dead_zone",
    "joystick_warning",
    "joystick_alarm",
    "watchdog_disable",
];
/// Settings whose value is a word, not a number.
const WORD_VALUED: [&str; 3] = [
    "bluetooth_device_mode",
    "bluetooth_connection_mode",
    "bluetooth_remote_address",
];
/// The setting that chooses what the controller is on USB, and its values without the flash drive.
const USB_IDENTITY: &str = "enable_DS3_emulation";
const WITHOUT_DRIVE: [i32; 4] = [1, 5, 6, 7];
/// Pairs of settings that must keep a distance: lower, upper, gap.
const PAIRS: [(&str, &str, i64); 4] = [
    ("sip_puff_threshold_soft", "sip_puff_threshold", 2),
    ("sip_puff_threshold", "sip_puff_maximum", 2),
    ("lip_position_minimum", "lip_position_maximum", 5),
    ("joystick_D_Pad_inner", "joystick_D_Pad_outer", 2),
];
const THRESHOLD_GAP: i64 = 2;

/// The values of one sheet that the order checks compare: value and row, by setting name.
type Recorded<'a> = HashMap<&'a str, (i32, usize)>;

struct Validator<'a> {
    names: &'a Names,
    settings: &'a Settings,
    /// The file is one the controller reads at power-on (`default.csv` or `prefs.csv`).
    boot_file: bool,
    issues: &'a mut Vec<Issue>,
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn is_reserved_name(file_name: &str) -> bool {
    let stem = file_name
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return true;
    }
    let numbered = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"));
    numbered.is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9']))
}

fn is_unsafe_name(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    !lower.ends_with(".csv")
        || utf16_len(file_name) <= 4
        || file_name
            .chars()
            .any(|c| c.is_control() || r#"/\:*?"<>| "#.contains(c))
}

impl Validator<'_> {
    fn add(&mut self, code: IssueCode, col: usize, row: usize) {
        self.issues.push(Issue::at(code, col, row));
    }

    fn file_name(&mut self, document: &ProfileDocument) {
        let row = document.file_name_cell_row();
        let name = document.csv_file_name().unwrap_or("");
        if name.trim().is_empty() {
            self.add(IssueCode::FilenameMissing, COL_A, row);
            return;
        }
        if is_unsafe_name(name) {
            self.add(IssueCode::FilenameUnsafe, COL_A, row);
        }
        if is_reserved_name(name) {
            self.add(IssueCode::FilenameReserved, COL_A, row);
        }
        if utf16_len(name) > MAX_FILE_NAME {
            self.add(IssueCode::FilenameTooLong, COL_A, row);
        }
        if name.eq_ignore_ascii_case("prefs.csv") {
            self.add(IssueCode::FilenameIsPrefs, COL_A, row);
        }
        if name.eq_ignore_ascii_case("default.csv") {
            self.add(IssueCode::FilenameIsDefault, COL_A, row);
        }
    }

    /// The value of a setting against its definition.
    fn against_definition(
        &mut self,
        name: &str,
        value: &str,
        rejected: bool,
        col: usize,
        row: usize,
    ) {
        let Some(definition) = self.settings.get(name) else {
            return;
        };
        match definition.editor {
            PreferenceEditor::Integer => {
                if let Ok(number) = value.parse::<i64>() {
                    let below = definition
                        .minimum
                        .is_some_and(|min| number < i64::from(min));
                    let above = definition
                        .maximum
                        .is_some_and(|max| number > i64::from(max));
                    if below || above {
                        self.add(IssueCode::SettingOutOfRange, col, row);
                    }
                }
            }
            PreferenceEditor::Toggle => {
                if !rejected && value != "0" && value != "1" {
                    self.add(IssueCode::ToggleNotZeroOrOne, col, row);
                }
            }
            PreferenceEditor::Choice => {
                if !rejected && !definition.options.iter().any(|option| option == value) {
                    let code = if definition.firmware_may_add_more {
                        IssueCode::NewerChoice
                    } else {
                        IssueCode::UnknownChoice
                    };
                    self.add(code, col, row);
                }
            }
            PreferenceEditor::Text => {}
        }
    }

    /// Settings and values that do something the user may not expect.
    fn special_values(&mut self, name: &str, value: &str, col: usize, row: usize) {
        let Ok(number) = value.parse::<i32>() else {
            return;
        };
        if number != 0 && WITHOUT_EFFECT.contains(&name) {
            self.add(IssueCode::SettingHasNoEffect, col, row);
        }
        if (name == USB_IDENTITY && number == 5)
            || (name == "joystick_deflection_minimum" && number == 0)
        {
            self.add(IssueCode::ValueMeaningChanged, col, row);
        }
        if name == USB_IDENTITY && WITHOUT_DRIVE.contains(&number) {
            let code = if self.boot_file {
                IssueCode::BootUsbHidesDrive
            } else {
                IssueCode::ModeUsbHidesDrive
            };
            self.add(code, col, row);
        }
    }

    fn order(&mut self, recorded: &Recorded, col: usize) {
        for (lower, upper, gap) in PAIRS {
            if let (Some(&(low, _)), Some(&(high, row))) =
                (recorded.get(lower), recorded.get(upper))
                && i64::from(low) + gap > i64::from(high)
            {
                self.add(IssueCode::PairedSettingsTooClose, col, row);
            }
        }
        for direction in ["sip", "puff"] {
            // A direction's own value counts when it is set and not zero; otherwise the shared one does.
            let effective = |suffix: &str| {
                recorded
                    .get(format!("{direction}_{suffix}").as_str())
                    .filter(|(value, _)| *value != 0)
                    .or_else(|| recorded.get(format!("sip_puff_{suffix}").as_str()))
                    .copied()
            };
            let steps = [("threshold_soft", "threshold"), ("threshold", "maximum")];
            for (lower, upper) in steps {
                if let (Some((low, _)), Some((high, row))) = (effective(lower), effective(upper))
                    && i64::from(low) + THRESHOLD_GAP > i64::from(high)
                {
                    self.add(IssueCode::ThresholdsTooClose, col, row);
                }
            }
        }
    }

    /// A row of a mode sheet that sets a setting for as long as the mode is active.
    fn mode_setting<'b>(&mut self, binding: &'b Binding, recorded: &mut Recorded<'b>) {
        let row = binding.row;
        if binding.input_cols.first() != Some(&COL_C) {
            if binding.function.is_empty() {
                self.add(IssueCode::ModeSettingWithoutValue, COL_C, row);
            } else {
                self.add(IssueCode::ModeSettingInWrongColumn, COL_B, row);
            }
            return;
        }
        let value = binding.inputs[0].as_str();
        let number = value.parse::<i64>().map(i32::try_from);
        match number {
            Ok(Ok(_)) => {}
            Ok(Err(_)) => self.add(IssueCode::SettingTooLarge, COL_C, row),
            Err(_) => self.add(IssueCode::ModeSettingNotInteger, COL_C, row),
        }
        let rejected = !matches!(number, Ok(Ok(_)));
        self.against_definition(&binding.output, value, rejected, COL_C, row);
        self.special_values(&binding.output, value, COL_C, row);
        if let Ok(Ok(number)) = number {
            recorded.insert(&binding.output, (number, row));
        }
    }

    fn function(&mut self, binding: &Binding) {
        let row = binding.row;
        let mut pieces = binding
            .function
            .split(' ')
            .filter(|piece| !piece.is_empty());
        let Some(name) = pieces.next() else {
            self.add(IssueCode::EmptyFunction, COL_B, row);
            return;
        };
        let Some(arity) = function_arity(name) else {
            self.add(IssueCode::InexactFunction, COL_B, row);
            return;
        };
        let numbers: Vec<&str> = pieces.collect();
        if numbers.len() > arity {
            self.add(IssueCode::ExtraFunctionNumbers, COL_B, row);
        }
        for (position, text) in numbers.iter().enumerate() {
            let Ok(number) = text.parse::<i64>() else {
                self.add(IssueCode::FunctionNumberNotInteger, COL_B, row);
                continue;
            };
            if number < 0 {
                self.add(IssueCode::FunctionNumberNegative, COL_B, row);
            } else if position == 0 && number > MAX_FUNCTION_NUMBER {
                self.add(IssueCode::FunctionNumberTooLarge, COL_B, row);
            } else if parameter_bounds(name, position)
                .is_some_and(|(min, max)| number < min || number > max)
            {
                self.add(IssueCode::FunctionNumberOutOfRange, COL_B, row);
            }
        }
    }

    /// A row of a mode sheet that ties an output to inputs.
    fn binding(&mut self, binding: &Binding) {
        let row = binding.row;
        let output = binding.output.as_str();
        if output.is_empty() {
            self.add(IssueCode::RowWithoutOutput, COL_A, row);
        } else if !self.names.outputs.contains_key(output) {
            let code = if LEGACY_OUTPUTS.contains(&output) {
                IssueCode::LegacyOutputName
            } else {
                IssueCode::UnknownOutput
            };
            self.add(code, COL_A, row);
        }
        if output == "reset_quadstick" {
            self.add(IssueCode::ResetQuadstickBootloader, COL_A, row);
        }
        self.function(binding);
        for (input, &col) in binding.inputs.iter().zip(&binding.input_cols) {
            if self.names.inputs.contains(input) || input == NONE_INPUT {
                continue;
            }
            let code = if LEGACY_INPUTS.contains(&input.as_str()) {
                IssueCode::LegacyInputName
            } else {
                IssueCode::UnknownInput
            };
            self.add(code, col, row);
        }
    }

    fn mode_sheet(&mut self, sheet: &ModeSheet) {
        let settings = self.settings;
        let names = self.names;
        let is_setting = |b: &Binding| settings.is_mode_override(&b.output);
        let counted = sheet
            .bindings
            .iter()
            .filter(|b| is_setting(b) || names.outputs.contains_key(&b.output))
            .nth(MAX_ROWS);
        if let Some(first_ignored) = counted {
            self.add(IssueCode::TooManyRows, COL_A, first_ignored.row);
        }
        let header_row = sheet.start_row + 2;
        let channel = sheet.channel.as_str();
        if !channel.is_empty() && !CHANNELS.contains(&channel) {
            self.add(IssueCode::ChannelInexact, COL_C, header_row);
        }
        if channel == "both" {
            self.add(IssueCode::ChannelBothNeedsNewerFirmware, COL_C, header_row);
        }
        let uses_mouse_or_keys = || {
            sheet.bindings.iter().any(|b| {
                !is_setting(b) && (b.output.starts_with("mouse_") || b.output.starts_with("kb_"))
            })
        };
        if matches!(channel, "bluetooth" | "none") && uses_mouse_or_keys() {
            self.add(IssueCode::MouseKeyboardUsbOnly, COL_C, header_row);
        }
        let mut recorded = Recorded::new();
        for binding in &sheet.bindings {
            if is_setting(binding) {
                self.mode_setting(binding, &mut recorded);
            } else {
                self.binding(binding);
            }
        }
        self.order(&recorded, COL_C);
    }

    fn preferences_sheet(&mut self, sheet: &ModeSheet) {
        let mut recorded = Recorded::new();
        for binding in sheet.bindings.iter().filter(|b| !b.output.is_empty()) {
            let row = binding.row;
            let name = binding.output.as_str();
            let value = binding.function.as_str();
            if self.settings.get(name).is_none() {
                self.add(IssueCode::UnknownSetting, COL_A, row);
            }
            if value.is_empty() {
                let code = if binding.input_cols.first() == Some(&COL_C) {
                    IssueCode::SettingInWrongColumn
                } else {
                    IssueCode::SettingWithoutValue
                };
                self.add(code, COL_B, row);
                continue;
            }
            let number = value.parse::<i64>().map(i32::try_from);
            let mut rejected = false;
            if !WORD_VALUED.contains(&name) {
                match number {
                    Ok(Ok(_)) => {}
                    Ok(Err(_)) => self.add(IssueCode::SettingTooLarge, COL_B, row),
                    Err(_) => self.add(IssueCode::SettingNotInteger, COL_B, row),
                }
                rejected = !matches!(number, Ok(Ok(_)));
            }
            if let Ok(Ok(number)) = number {
                recorded.insert(name, (number, row));
            }
            self.against_definition(name, value, rejected, COL_B, row);
            self.special_values(name, value, COL_B, row);
        }
        self.order(&recorded, COL_B);
    }
}

fn validate(document: &ProfileDocument, issues: &mut Vec<Issue>) {
    // The catalogues are embedded in the program: they load, or a test of this crate fails.
    let (Ok(names), Ok(settings)) = (names(), settings()) else {
        return;
    };
    let mut validator = Validator {
        names,
        settings,
        boot_file: document.is_named("default.csv") || document.is_named("prefs.csv"),
        issues,
    };
    validator.file_name(document);
    let mut modes = 0;
    for sheet in &document.sheets {
        match sheet.sheet_type {
            SheetType::ProfileName => {
                modes += 1;
                if modes == MAX_MODES + 1 {
                    validator.add(IssueCode::TooManyModes, COL_A, sheet.start_row);
                }
                validator.mode_sheet(sheet);
            }
            SheetType::Preferences => validator.preferences_sheet(sheet),
            SheetType::Infrared => {}
        }
    }
}
