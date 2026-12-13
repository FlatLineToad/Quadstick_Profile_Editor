//! The engine of a profile's rows, with **state and a clock**: what `qs_step` (`firmware/core/qs_run.c`) does with them.
//!
//! It is a **separate** implementation, written apart on purpose but kept close to the C so that the two can be compared
//! line by line: what the two do identically is stated by the reference cases of `app/protocol/function_vectors.txt`,
//! which run the firmware (`firmware/tests/test_vectors.c`) and this engine (`meets_the_reference_vectors`).
//!
//! It runs every row the firmware runs ([`Capabilities::runs_input`], [`Capabilities::runs_output`]): the tubes and their
//! combinations, the joystick (its directions, its zones with their hysteresis and their delay, `any_direction` and
//! `center`), the lip and `lip_soft` (its soft level, `IN_LIP_SOFT`), `constant`, the twelve functions, the diagonal D-pad, the mode changes (up to 16 modes) and the
//! preferences a mode sheet sets ([`Capabilities::mode_setting`]), on top of those of `prefs.csv` and of the profile's
//! `Preferences` sheet.
//!
//! The mouse and the keyboard run too, like `hid_update` and `qs_hid_take_mouse`: the buttons, the modifiers and the keys
//! of each pass ([`Hid`]), and the movement integrated over time with the speed and the curve of the active mode
//! ([`MouseMotion`], collected by whoever asks for it). They do not travel in the telemetry, which only carries the XInput
//! [`Pad`] (`PROTOCOL.md` §5): the simulator gives them through [`crate::Simulator::hid`] and
//! [`crate::Simulator::take_mouse`].
//!
//! Two things are not simulated, because the simulator has no way to ask for them: the swap of the lip
//! (`enable_swap_inputs`, set off by the long gesture of the side tube, `qs_swap_toggle`), and the proportional output of
//! the tubes: with the simulator's levels a hard gesture is always at full (`prop` = 1, as in `test_vectors.c`).

use protocol::{Capabilities, Function, Pad};

use crate::profile_csv;

/// Rows per mode (`QS_MAX_ROWS`): the rest of a mode's rows are not run.
const MAX_ROWS: usize = 128;

// ------------------------------------------------------------------------------ inputs

/// An input the firmware runs (`input_id`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Input {
    /// A tube: its sensor (0 to 3: left, center, right and the side tube), puff or sip, soft or hard.
    Tube {
        sensor: usize,
        puff: bool,
        soft: bool,
    },
    /// A combination of mouthpiece tubes: the mask of its tubes (bit 0 left, 1 center, 2 right).
    Combination {
        mask: u8,
        puff: bool,
        soft: bool,
    },
    /// A joystick zone: its sector (1 = N, 2 = NE... clockwise) and its ring.
    Zone {
        sector: u8,
        inner: bool,
    },
    AnyDirection,
    Center,
    Constant,
    Left,
    Right,
    Up,
    Down,
    Lip,
    /// The lip held half way, between the minimum and the maximum for the soft delay (`IN_LIP_SOFT`).
    LipSoft,
    /// A push button of the IN jack: bit 0 `digital_in_1` (tip), bit 1 `digital_in_2` (ring) (`IN_DIN1`, `IN_DIN2`).
    DigitalIn(u8),
}

/// `sip` or `puff`, then `_soft` or nothing: (puff, soft).
fn gesture(rest: &str) -> Option<(bool, bool)> {
    let (puff, rest) = match rest.strip_prefix("sip") {
        Some(r) => (false, r),
        None => (true, rest.strip_prefix("puff")?),
    };
    match rest {
        "" => Some((puff, false)),
        "_soft" => Some((puff, true)),
        _ => None,
    }
}

/// The input of a token, like `input_id`: case-sensitive.
fn input(token: &str) -> Option<Input> {
    const TUBES: [&str; 4] = ["mp_left_", "mp_center_", "mp_right_", "right_"];
    const COMBINATIONS: [(&str, u8); 4] = [
        ("mp_left_center_", 0x3),
        ("mp_right_center_", 0x6),
        ("mp_left_right_", 0x5),
        ("mp_triple_", 0x7),
    ];
    const ZONES: [&str; 8] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    for (sensor, prefix) in TUBES.iter().enumerate() {
        if let Some((puff, soft)) = token.strip_prefix(prefix).and_then(gesture) {
            return Some(Input::Tube { sensor, puff, soft });
        }
    }
    for (prefix, mask) in COMBINATIONS {
        if let Some((puff, soft)) = token.strip_prefix(prefix).and_then(gesture) {
            return Some(Input::Combination { mask, puff, soft });
        }
    }
    for (sector, zone) in (1u8..).zip(ZONES) {
        if token == zone {
            return Some(Input::Zone {
                sector,
                inner: false,
            });
        }
        if token.strip_prefix(zone) == Some("_inner") {
            return Some(Input::Zone {
                sector,
                inner: true,
            });
        }
    }
    Some(match token {
        "any_direction" => Input::AnyDirection,
        "center" => Input::Center,
        "constant" => Input::Constant,
        "left" => Input::Left,
        "right" => Input::Right,
        "up" => Input::Up,
        "down" => Input::Down,
        "lip" => Input::Lip,
        "lip_soft" => Input::LipSoft,
        "digital_in_1" => Input::DigitalIn(1),
        "digital_in_2" => Input::DigitalIn(2),
        _ => return None,
    })
}

/// The level of a sensor in one direction, 0 none, 1 soft, 2 hard, from its telemetry level (±1 soft, ±2 hard).
fn level(n: i8, puff: bool) -> u8 {
    match if puff { n } else { n.saturating_neg() } {
        ..=0 => 0,
        1 => 1,
        _ => 2,
    }
}

/// The mouthpiece tubes (left, center, right) that are at once in that direction and level (`tube_set`).
fn tube_set(lvl: &[i8; 4], puff: bool, soft: bool) -> u8 {
    let want = if soft { 1 } else { 2 };
    (0..3)
        .filter(|&s| level(lvl[s], puff) == want)
        .fold(0, |m, s| m | 1 << s)
}

// ----------------------------------------------------------------------------- outputs

/// The controller outputs by their `OUT_*` id (`mapping.h`), 1 to 25: the order in which they are applied to the pad.
const PAD_OUTPUTS: [&str; 25] = [
    "A",
    "B",
    "X",
    "Y",
    "left_bumper",
    "right_bumper",
    "back",
    "start",
    "left_stick",
    "right_stick",
    "dpad_N",
    "dpad_S",
    "dpad_W",
    "dpad_E",
    "guide",
    "left_trigger",
    "right_trigger",
    "left_joy_right",
    "left_joy_left",
    "left_joy_up",
    "left_joy_down",
    "right_joy_right",
    "right_joy_left",
    "right_joy_up",
    "right_joy_down",
];
/// The XInput bit of each button, by its id (`BTN` of `mapping.c`).
const BUTTONS: [u16; 16] = [
    0, 0x1000, 0x2000, 0x4000, 0x8000, 0x0100, 0x0200, 0x0020, 0x0010, 0x0040, 0x0080, 0x0001,
    0x0002, 0x0004, 0x0008, 0x0400,
];
const OUT_LT: u8 = 16;
const OUT_RT: u8 = 17;
/// From here on the outputs are axes: their rows add up.
const OUT_LX_POS: u8 = 18;
/// The diagonal D-pad and the ids of the two buttons of each (`DIAG_A` and `DIAG_B` of `qs_step`).
const DIAGONALS: [(&str, u8, u8); 4] = [
    ("dpad_NE", 11, 14),
    ("dpad_SE", 12, 14),
    ("dpad_SW", 12, 13),
    ("dpad_NW", 11, 13),
];
/// The mouse outputs in the order of `MOUSE` of `output_id`: the first [`MOUSE_AXES`] are movements, which add up like the
/// joystick axes; then back, forward and the left, right and middle buttons.
const MOUSE: [&str; 13] = [
    "mouse_left",
    "mouse_right",
    "mouse_up",
    "mouse_down",
    "mouse_wheel_up",
    "mouse_wheel_down",
    "mouse_pan_left",
    "mouse_pan_right",
    "mouse_back",
    "mouse_forward",
    "mouse_left_button",
    "mouse_right_button",
    "mouse_middle_button",
];
const MOUSE_AXES: usize = 8;
/// The first modifier of the key table (`QS_KB_MOD0`): from there on each key is a bit of the modifiers.
const KB_MODIFIER0: usize = 207;
/// Mouse counts per ms at full with `mouse_speed` 100 (`MOUSE_COUNTS_PER_MS_AT_100`) and wheel or pan notches per ms at full
/// (`WHEEL_PER_MS`).
const MOUSE_COUNTS_PER_MS_AT_100: f32 = 1.0;
const WHEEL_PER_MS: f32 = 0.008;

/// What an output is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Out {
    /// A controller output: its `OUT_*` id (1 to 25).
    Pad(u8),
    /// The diagonal D-pad: its index in [`DIAGONALS`].
    Diagonal(usize),
    /// A mouse output: its index in [`MOUSE`].
    Mouse(usize),
    /// A key: its index in the key table ([`Capabilities::keyboard`], the order of `qs_kb_names.inc`).
    Key(usize),
    Increment,
    Decrement,
}

/// The output takes an analog value (`out_is_analog` of `mapping.c`: the triggers and the stick axes; and the mouse
/// movement, the wheel and the pan, the first eight mouse outputs).
fn analog(kind: Out) -> bool {
    matches!(kind, Out::Pad(id) if id >= OUT_LT) || matches!(kind, Out::Mouse(i) if i < 8)
}

/// What an output token is, if the firmware runs it (`output_id`, and `increment_mode` / `decrement_mode`).
fn output(token: &str, caps: &Capabilities) -> Option<Out> {
    if !caps.runs_output(token) {
        return None;
    }
    Some(match token {
        "increment_mode" => Out::Increment,
        "decrement_mode" => Out::Decrement,
        _ => {
            if let Some(i) = PAD_OUTPUTS.iter().position(|o| *o == token) {
                Out::Pad(i as u8 + 1)
            } else if let Some(d) = DIAGONALS.iter().position(|(o, ..)| *o == token) {
                Out::Diagonal(d)
            } else if let Some(m) = MOUSE.iter().position(|o| *o == token) {
                Out::Mouse(m)
            } else {
                let name = token.strip_prefix("kb_")?;
                Out::Key(caps.keyboard.iter().position(|k| k == name)?)
            }
        }
    })
}

// ------------------------------------------------------------------------- preferences

/// The preferences that change what `qs_step` gives, with their names as `PREFS` of `qs_run.c` has them (compared without
/// regard to case): the thresholds (the engine only checks that a mode's can be met, as `mode_compose` does, and keeps the
/// soft delay, which the inner ring of the joystick waits), the joystick multipliers, the D-pad rings, the lip range and
/// the mouse speed and curve. The rest (`brightness`, `volume`...) are read and change nothing that is simulated.
const PREF_NAMES: [&str; 20] = [
    "sip_puff_threshold_soft",
    "sip_puff_threshold",
    "sip_puff_maximum",
    "sip_puff_delay_soft",
    "sip_threshold_soft",
    "sip_threshold",
    "sip_maximum",
    "puff_threshold_soft",
    "puff_threshold",
    "puff_maximum",
    "deflection_multiplier_up",
    "deflection_multiplier_down",
    "deflection_multiplier_left",
    "deflection_multiplier_right",
    "joystick_D_Pad_inner",
    "joystick_D_Pad_outer",
    "lip_position_minimum",
    "lip_position_maximum",
    "mouse_speed",
    "mouse_response_curve",
];
const SOFT: usize = 0;
const HARD: usize = 1;
const MAXIMUM: usize = 2;
const DELAY: usize = 3;
/// `sip_threshold_soft`; the sip threshold and maximum follow it.
const SIP: usize = 4;
/// `puff_threshold_soft`; the puff threshold and maximum follow it.
const PUFF: usize = 7;
/// The thresholds and the soft delay are the first ten (`copy_thresholds`).
const THRESHOLDS: usize = 10;
const UP: usize = 10;
const DOWN: usize = 11;
const LEFT: usize = 12;
const RIGHT: usize = 13;
const INNER: usize = 14;
const OUTER: usize = 15;
const LIP_MIN: usize = 16;
const LIP_MAX: usize = 17;
/// `mouse_speed`: 100 = 1000 counts per second at full.
const MOUSE_SPEED: usize = 18;
/// `mouse_response_curve`: 0 linear, 1 mixed, 2 parabolic.
const MOUSE_CURVE: usize = 19;
/// The firmware's defaults (`prefs_defaults`); a 0 in `sip_*` and `puff_*` is «use the common one».
const DEFAULTS: Prefs = [
    8, 40, 70, 1300, 0, 0, 0, 0, 0, 0, 140, 130, 100, 100, 25, 80, 8, 35, 100, 1,
];
/// The six preferences that change the simulator's levels (`telemetry::Thresholds`).
const SENSITIVITY: [usize; 6] = [SOFT, HARD, SIP, SIP + 1, PUFF, PUFF + 1];

/// The values of [`PREF_NAMES`], in its order.
type Prefs = [i32; 20];

fn pref_index(name: &str) -> Option<usize> {
    PREF_NAMES.iter().position(|n| n.eq_ignore_ascii_case(name))
}

/// A preference row the firmware applies (`on_pref`, `mode_setting`): a known name with a single whole number in its
/// range. `None` if it is not one; the index is `None` for a valid preference that does not change the pad.
fn pref_value<S: AsRef<str>>(
    name: &str,
    inputs: &[S],
    caps: &Capabilities,
) -> Option<(Option<usize>, i32)> {
    let range = caps.mode_setting(name)?;
    if !Capabilities::mode_setting_value_ok(range, inputs) {
        return None;
    }
    // In range, so it fits in an i32.
    let v = inputs[0].as_ref().parse::<i64>().ok()? as i32;
    Some((pref_index(name), v))
}

/// One direction of the thresholds can be met (`dir_cfg` and `dir_valid` of `sippuff.c`, in `f32` like them).
fn direction_ok(soft: i32, hard: i32, max: i32, delay: i32) -> bool {
    const GAP: f32 = 0.01;
    const EPS: f32 = 1e-6;
    let release = soft as f32 / 200.0;
    let (soft, hard, max) = (soft as f32 / 100.0, hard as f32 / 100.0, max as f32 / 100.0);
    release >= 0.0
        && release + GAP <= soft + EPS
        && soft + GAP <= hard + EPS
        && hard + GAP <= max + EPS
        && max <= 1.0
        && (delay as u16) <= 10000
}

/// The thresholds can be met (`apply_prefs_to`); `sip_*` and `puff_*` replace the common ones when they are not 0.
fn thresholds_ok(p: &Prefs) -> bool {
    let pick = |own: usize, common: usize| if p[own] != 0 { p[own] } else { p[common] };
    [SIP, PUFF].into_iter().all(|d| {
        direction_ok(
            pick(d, SOFT),
            pick(d + 1, HARD),
            pick(d + 2, MAXIMUM),
            p[DELAY],
        )
    })
}

/// The profile's preferences (`qs_load`): the defaults with the valid rows of `prefs.csv` and then those of the profile's
/// `Preferences` sheets on top. Impossible rings take the factory ones, and so do impossible thresholds.
fn profile_prefs<'a>(
    rows: impl Iterator<Item = &'a (String, String)>,
    caps: &Capabilities,
) -> Prefs {
    let mut p = DEFAULTS;
    for (name, value) in rows {
        if let Some((Some(i), v)) = pref_value(name, std::slice::from_ref(value), caps) {
            p[i] = v;
        }
    }
    if p[INNER] >= p[OUTER] {
        p[INNER] = DEFAULTS[INNER];
        p[OUTER] = DEFAULTS[OUTER];
    }
    if !thresholds_ok(&p) {
        p[SOFT..DELAY].copy_from_slice(&DEFAULTS[SOFT..DELAY]);
        p[SIP..THRESHOLDS].fill(0);
    }
    p
}

/// A mode's preferences (`mode_compose`): the profile's with what the mode sets on top. Impossible rings go back to the
/// profile's, and impossible thresholds too (all of them, the soft delay included): then the second value is `false`.
fn mode_prefs(profile: &Prefs, set: &[(usize, i32)]) -> (Prefs, bool) {
    let mut p = *profile;
    for &(i, v) in set {
        p[i] = v;
    }
    if p[INNER] >= p[OUTER] {
        p[INNER] = profile[INNER];
        p[OUTER] = profile[OUTER];
    }
    let kept = thresholds_ok(&p);
    if !kept {
        p[..THRESHOLDS].copy_from_slice(&profile[..THRESHOLDS]);
    }
    (p, kept)
}

// --------------------------------------------------------------------------------- engine

#[derive(Debug, Clone, Copy)]
struct Row {
    /// Index of its output in [`Engine::outputs`].
    out: usize,
    function: Function,
    input: Input,
}

#[derive(Debug, Clone)]
struct Mode {
    rows: Vec<Row>,
    /// The mode has a row with `lip_soft` (`mode_lip_soft`): there `lip` only counts at the full level.
    lip_soft: bool,
    prefs: Prefs,
    /// The sensitivity preferences the mode sets and keeps, by name: for the simulator's levels.
    sensitivity: Vec<(&'static str, f64)>,
}

/// The joystick zone (`qs_zone_t`): active sector (0 none, 1 = N... clockwise), ring (0 none, 1 inner, 2 outer) and the
/// inner ring that is waiting.
#[derive(Debug, Clone, Copy, Default)]
struct Zone {
    sector: u8,
    pend_sector: u8,
    level: u8,
    pending: bool,
    pending_since: u32,
}

/// Half-width of the band around each of the eight directions where its sector is taken (`ZONE_DETECT_DEG`).
const ZONE_DETECT_DEG: f32 = 18.0;

impl Zone {
    /// `zone_update`: sector with hysteresis between sectors, inner ring after the soft delay and outer ring at once. Once
    /// the inner one has fired, the stick has to go back below half of it before the outer one can fire.
    fn update(&mut self, p: &Prefs, [jx, jy]: [f32; 2], now: u32) {
        let x = if jx > 0.0 {
            jx * p[RIGHT] as f32 / 100.0
        } else {
            jx * p[LEFT] as f32 / 100.0
        };
        let y = if jy > 0.0 {
            jy * p[UP] as f32 / 100.0
        } else {
            jy * p[DOWN] as f32 / 100.0
        };
        let rr = (x * x + y * y).sqrt();
        let (inner, outer) = (p[INNER] as f32 / 100.0, p[OUTER] as f32 / 100.0);
        if rr < inner * 0.5 {
            self.sector = 0;
            self.level = 0;
            self.pending = false;
            return;
        }
        // 0 = north, + toward the east. The `3.14159265f` of the C is this same f32.
        let mut th = x.atan2(y) * (180.0_f32 / std::f32::consts::PI);
        if th < 0.0 {
            th += 360.0;
        }
        let cand = ((th + 22.5) / 45.0) as i32 % 8;
        let mut d = (th - cand as f32 * 45.0).abs();
        if d > 180.0 {
            d = 360.0 - d;
        }
        if d <= ZONE_DETECT_DEG {
            self.sector = cand as u8 + 1; // outside that band the previous one is kept
        }
        if self.sector == 0 {
            self.pending = false;
            return;
        }
        if self.level == 0 {
            if rr >= outer {
                self.level = 2;
                self.pending = false;
            } else if rr >= inner {
                if !self.pending || self.pend_sector != self.sector {
                    self.pending = true;
                    self.pend_sector = self.sector;
                    self.pending_since = now;
                }
                if now.wrapping_sub(self.pending_since) >= p[DELAY] as u32 {
                    self.level = 1;
                    self.pending = false;
                }
            } else {
                self.pending = false;
            }
        }
    }
}

/// The modes of a profile with their state (`qs_run_t` and `qs_state_t`).
#[derive(Debug, Clone, Default)]
pub(crate) struct Engine {
    modes: Vec<Mode>,
    /// The outputs of all the modes, each once, and what each one is.
    outputs: Vec<String>,
    kinds: Vec<Out>,
    /// The active mode, from 0.
    mode: usize,
    /// Per row of the active mode: its input was already active, its state and when it last started.
    held: Vec<bool>,
    run: Vec<u8>,
    t0: Vec<u32>,
    /// Per output: the toggle state (it survives a mode change if the new mode toggles that output too).
    toggled: Vec<bool>,
    zone: Zone,
    /// The lip of the current pass, already within its range (0 to 1).
    lip: f32,
    /// The level of the lip (`lip_sp` and `lip_level`): 0 none, 1 soft, 2 full; and the soft one waiting since when.
    lip_level: u8,
    lip_pending: bool,
    lip_since: u32,
    /// The IN jack buttons (`qs_state_t.din`): bit 0 `digital_in_1`, bit 1 `digital_in_2`. The simulator has no jack:
    /// they stay released unless a test sets them.
    pub(crate) din: u8,
    /// The mouse buttons and the keyboard of the last pass (`qs_hid_t`).
    hid: Hid,
    /// The mouse movement accumulated and not collected yet, with its fraction: x, y, wheel and pan.
    motion: [f32; 4],
    /// The instant of the last pass, once there has been one (the first one does not move the mouse).
    last_ms: Option<u32>,
}

/// The HID usage of the key at `index` of the key table (`kb_usage`): 0x04 to 0xA4, then 0xB0 to 0xDD.
fn kb_usage(index: usize) -> u8 {
    if index <= 160 {
        (0x04 + index) as u8
    } else {
        (0xB0 + index - 161) as u8
    }
}

/// `curve`: the mouse response curve, 0 linear, 1 mixed, 2 parabolic.
fn curve(v: f32, kind: i32) -> f32 {
    let mut m = if v < 0.0 { -v } else { v };
    if kind == 1 {
        m = 0.5 * (m + m * m);
    } else if kind == 2 {
        m *= m;
    }
    if v < 0.0 { -m } else { m }
}

/// `take`: the whole part of an accumulated movement (toward zero), clipped to `lim`; the rest stays.
fn take(a: &mut f32, lim: i32) -> i32 {
    let v = (*a as i32).clamp(-lim, lim);
    *a -= v as f32;
    v
}

/// The output keeps its toggle into a mode that has a row with this function on it.
fn keeps_toggle(f: Function) -> bool {
    matches!(
        f,
        Function::Toggle | Function::DelayOn(_, 1) | Function::Tap(_, 1)
    )
}

impl Engine {
    /// The rows the firmware runs from `profile`, with the preferences of `prefs` (`prefs.csv`) and of the profile: the
    /// files are read like the firmware reads them ([`crate::profile_csv`]). Without a profile nothing runs.
    pub(crate) fn from_files(
        profile: Option<&[u8]>,
        prefs: Option<&[u8]>,
        caps: &Capabilities,
    ) -> Self {
        let prefs_file = prefs.map(profile_csv::read).unwrap_or_default();
        let sheets = profile.map(profile_csv::read).unwrap_or_default();
        let base = profile_prefs(prefs_file.prefs.iter().chain(&sheets.prefs), caps);
        let mut e = Self {
            held: vec![false; MAX_ROWS],
            run: vec![0; MAX_ROWS],
            t0: vec![0; MAX_ROWS],
            ..Self::default()
        };
        // A mode for another channel has no rows (`on_binding`), but it is still a mode.
        for sheet in &sheets.modes {
            let mut rows = Vec::new();
            let mut set: Vec<(usize, i32)> = Vec::new();
            for b in &sheet.rows {
                let Some(kind) = output(&b.output, caps) else {
                    // A preference set for this mode (`mouse_speed,normal,200`) is not a row; a bad value is skipped.
                    if let Some((Some(i), v)) = pref_value(&b.output, &b.inputs, caps) {
                        set.push((i, v));
                    }
                    continue;
                };
                // Several inputs in a row are a sequence in the QuadStick: not run, not even as «any of them».
                let [token] = b.inputs.as_slice() else {
                    continue;
                };
                let Some(input) = input(token).filter(|_| caps.runs_input(token)) else {
                    continue;
                };
                let Some(function) =
                    Function::read(&b.function).filter(|_| caps.function_cell(&b.function))
                else {
                    continue;
                };
                if rows.len() >= MAX_ROWS {
                    continue;
                }
                let out = match e.outputs.iter().position(|o| *o == b.output) {
                    Some(o) => o,
                    None => {
                        e.outputs.push(b.output.clone());
                        e.kinds.push(kind);
                        e.outputs.len() - 1
                    }
                };
                rows.push(Row {
                    out,
                    function,
                    input,
                });
            }
            let (prefs, kept) = mode_prefs(&base, &set);
            let sensitivity = if kept {
                SENSITIVITY
                    .iter()
                    .filter_map(|&i| {
                        let (_, v) = set.iter().rev().find(|(j, _)| *j == i)?;
                        Some((PREF_NAMES[i], f64::from(*v)))
                    })
                    .collect()
            } else {
                Vec::new()
            };
            let lip_soft = rows.iter().any(|r| r.input == Input::LipSoft);
            e.modes.push(Mode {
                rows,
                lip_soft,
                prefs,
                sensitivity,
            });
        }
        e.toggled = vec![false; e.outputs.len()];
        e
    }

    /// The active mode, from 0 (mode 1 is 0).
    pub(crate) fn mode(&self) -> usize {
        self.mode
    }

    /// How many modes the profile has (0 without a profile).
    pub(crate) fn modes(&self) -> usize {
        self.modes.len()
    }

    /// The sensitivity preferences that mode `mode` (from 0) sets, with their value (`sip_puff_threshold,normal,30`): what
    /// changes the simulator's levels while that mode is active. Empty if it sets none, if the thresholds they give cannot
    /// be met (then the mode keeps the profile's, like `mode_compose`) or if the mode does not exist.
    pub(crate) fn sensitivity(&self, mode: usize) -> &[(&'static str, f64)] {
        self.modes.get(mode).map_or(&[], |m| &m.sensitivity)
    }

    /// The mouse buttons and the keyboard after the last pass (all at rest before the first one).
    pub(crate) fn hid(&self) -> Hid {
        self.hid
    }

    /// Collects the movement accumulated since the last collection (`qs_hid_take_mouse`), keeping the fraction.
    pub(crate) fn take_mouse(&mut self) -> MouseMotion {
        let [x, y, wheel, pan] = &mut self.motion;
        // Clipped to the limits, so they fit.
        MouseMotion {
            dx: take(x, 32767) as i16,
            dy: take(y, 32767) as i16,
            wheel: take(wheel, 127) as i8,
            pan: take(pan, 127) as i8,
        }
    }

    /// `hid_update`: from what is accumulated per output to the mouse and the keyboard. Buttons and keys count from 0.5,
    /// like the controller buttons; the movement goes through the response curve of the active mode and is integrated
    /// over the time since the previous pass (at most 50 ms: a long gap does not make the pointer jump).
    fn hid_update(&mut self, acc: &[f32], now: u32) {
        let mut m = [0.0_f32; MOUSE.len()];
        let mut keys: Vec<usize> = Vec::new();
        for (&kind, &v) in self.kinds.iter().zip(acc) {
            match kind {
                Out::Mouse(i) => m[i] = v,
                Out::Key(k) if v >= 0.5 => keys.push(k),
                _ => {}
            }
        }
        // In the order of the key table, as the firmware walks it.
        keys.sort_unstable();
        let mut h = Hid::default();
        for (bit, i) in [10, 11, 12, 8, 9].into_iter().enumerate() {
            if m[i] >= 0.5 {
                h.mouse_buttons |= 1 << bit;
            }
        }
        for k in keys {
            if k >= KB_MODIFIER0 {
                h.modifiers |= 1 << (k - KB_MODIFIER0);
                continue;
            }
            if let Some(slot) = h.keys.get_mut(usize::from(h.pressed_keys)) {
                *slot = kb_usage(k);
            }
            h.pressed_keys = h.pressed_keys.saturating_add(1);
        }
        self.hid = h;
        let dt = self.last_ms.map_or(0, |t| now.wrapping_sub(t)).min(50) as f32;
        self.last_ms = Some(now);
        let p = &self.modes[self.mode].prefs;
        let clamp1 = |x: f32| clampf(x, -1.0, 1.0);
        let vx = curve(clamp1(m[1] - m[0]), p[MOUSE_CURVE]);
        let vy = curve(clamp1(m[3] - m[2]), p[MOUSE_CURVE]);
        let k = p[MOUSE_SPEED] as f32 / 100.0 * MOUSE_COUNTS_PER_MS_AT_100 * dt;
        self.motion[0] += vx * k;
        self.motion[1] += vy * k;
        self.motion[2] += clamp1(m[4] - m[5]) * WHEEL_PER_MS * dt;
        self.motion[3] += clamp1(m[7] - m[6]) * WHEEL_PER_MS * dt;
    }

    /// The level of the lip, with the machine of a tube (`dir_update` of `sippuff.c`): soft from the minimum after the
    /// soft delay, full from the maximum, the soft one released below half the minimum, the full one with the tubes'
    /// hysteresis; coming down from the full level the soft one waits the whole delay again.
    fn lip_level_update(&mut self, lip: f32, lo: i32, hi: i32, delay: i32, now: u32) {
        let (release, soft, hard) = (lo as f32 / 200.0, lo as f32 / 100.0, hi as f32 / 100.0);
        const HYST: f32 = 0.02;
        match self.lip_level {
            0 => {
                if lip >= hard {
                    self.lip_level = 2;
                    self.lip_pending = false;
                } else if lip >= soft {
                    if !self.lip_pending {
                        self.lip_pending = true;
                        self.lip_since = now;
                    }
                    if now.wrapping_sub(self.lip_since) >= delay as u32 {
                        self.lip_level = 1;
                        self.lip_pending = false;
                    }
                } else {
                    self.lip_pending = false;
                }
            }
            1 => {
                if lip >= hard {
                    self.lip_level = 2;
                } else if lip < release {
                    self.lip_level = 0;
                }
            }
            _ => {
                if lip < hard - HYST {
                    self.lip_level = 0;
                    self.lip_pending = lip >= soft;
                    self.lip_since = now;
                }
            }
        }
    }

    /// `val_raw`: how much an input gives with these levels and this joystick (0 to 1). The joystick directions use the
    /// multipliers of the active mode.
    fn value(&self, input: Input, lvl: &[i8; 4], [jx, jy]: [f32; 2]) -> f32 {
        let lit = |b: bool| if b { 1.0 } else { 0.0 };
        let p = &self.modes[self.mode].prefs;
        let v = match input {
            Input::Tube { sensor, puff, soft } => {
                let want = if soft { 1 } else { 2 };
                // several mouthpiece tubes at once are a combination: the lone ones do not count
                return lit(level(lvl[sensor], puff) == want
                    && (sensor >= 3 || tube_set(lvl, puff, soft).count_ones() < 2));
            }
            Input::Combination { mask, puff, soft } => {
                return lit(tube_set(lvl, puff, soft) == mask);
            }
            Input::Zone { sector, inner } => {
                let ring = if inner { 1 } else { 2 };
                return lit(self.zone.sector == sector && self.zone.level == ring);
            }
            Input::AnyDirection => return lit(self.zone.level != 0),
            Input::Center => {
                return lit(self.zone.sector == 0 && self.zone.level == 0 && !self.zone.pending);
            }
            Input::Constant => return 1.0,
            Input::Right if jx > 0.0 => jx * p[RIGHT] as f32 / 100.0,
            Input::Left if jx < 0.0 => -jx * p[LEFT] as f32 / 100.0,
            Input::Up if jy > 0.0 => jy * p[UP] as f32 / 100.0,
            Input::Down if jy < 0.0 => -jy * p[DOWN] as f32 / 100.0,
            Input::Right | Input::Left | Input::Up | Input::Down => 0.0,
            Input::Lip if self.modes[self.mode].lip_soft && self.lip_level != 2 => 0.0,
            Input::Lip => self.lip,
            Input::LipSoft => return lit(self.lip_level == 1),
            Input::DigitalIn(bit) => return lit(self.din & bit != 0),
        };
        if v > 1.0 { 1.0 } else { v }
    }

    /// One pass at `now` ms (`qs_step`) with the levels of the four sensors (±1 soft, ±2 hard; + puff, − sip), the joystick
    /// (−1 to 1, + = right / up) and the lip (0 at rest to 1): the virtual controller that comes out.
    pub(crate) fn step(&mut self, lvl: &[i8; 4], joy: [f32; 2], lip: f32, now: u32) -> Pad {
        if self.modes.is_empty() {
            return Pad::default();
        }
        if self.mode >= self.modes.len() {
            self.mode = 0;
        }
        // The preferences of the mode at the start of the pass: a mode change below takes effect in the next one for the
        // lip and the zone (the joystick directions already use the new mode's).
        let mp = self.modes[self.mode].prefs;
        let (lo, mut hi) = (mp[LIP_MIN], mp[LIP_MAX]);
        if hi < lo + 5 {
            hi = lo + 5; // the maximum goes at least 5 points above, as the catalogue requires
        }
        let x = (lip * 100.0 - lo as f32) / (hi - lo) as f32;
        self.lip = clampf(x, 0.0, 1.0);
        self.lip_level_update(lip, lo, hi, mp[DELAY], now);
        self.zone.update(&mp, joy, now);

        // 1. Mode changes, on the edge of their input.
        let n_modes = self.modes.len();
        let mut next = self.mode;
        for i in 0..self.modes[self.mode].rows.len() {
            let row = self.modes[self.mode].rows[i];
            let kind = self.kinds[row.out];
            if !matches!(kind, Out::Increment | Out::Decrement) {
                continue;
            }
            let on = self.value(row.input, lvl, joy) > 0.0;
            if on && !self.held[i] {
                next = if kind == Out::Increment {
                    (next + 1) % n_modes
                } else {
                    (next + n_modes - 1) % n_modes
                };
            }
            self.held[i] = on;
        }
        if next != self.mode {
            // The new mode starts from what is already active: a held gesture does not change it again.
            self.mode = next;
            self.held.fill(false);
            self.run.fill(0);
            for i in 0..self.modes[next].rows.len() {
                let row = self.modes[next].rows[i];
                self.held[i] = self.value(row.input, lvl, joy) > 0.0;
            }
            // A toggle only survives if the new mode has that output in toggle.
            let rows = &self.modes[next].rows;
            for (o, t) in self.toggled.iter_mut().enumerate() {
                if !rows.iter().any(|r| r.out == o && keeps_toggle(r.function)) {
                    *t = false;
                }
            }
        }

        // 2. The outputs of the active mode. They accumulate per output so that force_off can cancel the previous rows.
        let mut acc = vec![0.0_f32; self.outputs.len()];
        for i in 0..self.modes[self.mode].rows.len() {
            let Row {
                out,
                function,
                input,
            } = self.modes[self.mode].rows[i];
            let kind = self.kinds[out];
            if matches!(kind, Out::Increment | Out::Decrement) {
                continue;
            }
            let value = self.value(input, lvl, joy);
            let mut on = value > 0.0;
            let held = self.held[i];
            let (run, t0, toggled) = (&mut self.run[i], &mut self.t0[i], &mut self.toggled[out]);
            let lit = |b: bool| if b { 1.0 } else { 0.0 };
            let mut v = 0.0_f32;
            match function {
                // The lip on a button, a key or a mouse button counts from its minimum (`lip_value`), not from half the
                // ramp; on a trigger, an axis or the mouse movement it follows the ramp.
                Function::Normal if input == Input::Lip && !analog(kind) => v = lit(value > 0.0),
                Function::Normal => v = value,
                Function::Toggle => {
                    if on && !held {
                        *toggled = !*toggled;
                    }
                    v = lit(*toggled);
                }
                Function::Pulse(w, n) => {
                    if on && !held {
                        *run = 1;
                        *t0 = now;
                    }
                    if *run != 0 {
                        let ph = now.wrapping_sub(*t0);
                        if ph >= (2 * n - 1) * w {
                            *run = 0; // last pulse finished
                        } else {
                            v = lit((ph / w) & 1 == 0);
                        }
                    }
                }
                Function::Repeat(hz, wait) => {
                    if on && !held {
                        *t0 = now;
                    }
                    if on {
                        let ph = now.wrapping_sub(*t0);
                        if ph < wait {
                            v = 1.0; // the wait: on
                        } else {
                            let period = (1000 / hz).max(2);
                            v = lit((ph - wait) % period < period / 2);
                        }
                    }
                }
                Function::ForceOff(delay) => {
                    if on && !held {
                        *t0 = now;
                    }
                    if on && now.wrapping_sub(*t0) >= delay {
                        acc[out] = 0.0;
                        *toggled = false;
                    }
                }
                Function::DelayOn(delay, mode) => {
                    // run: 0 free, 1 waiting, 2 already fired (pulse or toggle), 3 on while the input lasts
                    if on && !held {
                        *run = 1;
                        *t0 = now;
                    }
                    if !on && (*run == 1 || *run == 3 || (*run == 2 && mode == 1)) {
                        *run = 0; // releasing before the delay cancels it
                    }
                    if *run == 1 && now.wrapping_sub(*t0) >= delay {
                        if mode == 0 {
                            *run = 3;
                        } else if mode == 1 {
                            *toggled = !*toggled;
                            *run = 2;
                        } else {
                            *run = 2; // a pulse of `mode` ms from now
                            *t0 = now;
                        }
                    }
                    if mode == 1 {
                        v = lit(*toggled);
                    } else if *run == 3 {
                        v = 1.0;
                    } else if *run == 2 {
                        if now.wrapping_sub(*t0) < mode {
                            v = 1.0;
                        } else {
                            *run = 0;
                        }
                    }
                }
                Function::Tap(limit, mode) => {
                    // run: 0 free, 1 pressing (may still be a tap), 2 outputting (`mode` ms since the release)
                    if on && !held {
                        *run = 1;
                        *t0 = now;
                        if mode != 1 {
                            *toggled = false;
                        }
                    }
                    if !on && held && *run == 1 {
                        if now.wrapping_sub(*t0) < limit {
                            if mode == 1 {
                                *toggled = !*toggled;
                                *run = 0;
                            } else {
                                *run = 2;
                                *t0 = now;
                            }
                        } else {
                            *run = 0;
                        }
                    }
                    if mode == 1 {
                        v = lit(*toggled);
                    } else if *run == 2 {
                        if now.wrapping_sub(*t0) < mode {
                            v = 1.0;
                        } else {
                            *run = 0;
                        }
                    }
                }
                Function::DelayOff(delay) => {
                    if on {
                        *run = 1;
                        *t0 = now;
                    }
                    if *run != 0 && now.wrapping_sub(*t0) >= delay {
                        *run = 0;
                    }
                    v = lit(on || *run != 0);
                }
                Function::DelayedLatch(delay) => {
                    // run: 0 normal, 1 just unlatched (it does not latch again until released)
                    if on && !held {
                        *t0 = now;
                        *run = 0;
                        if *toggled {
                            *toggled = false;
                            *run = 1;
                        }
                    }
                    if !on {
                        *run = 0;
                    }
                    if on && *run == 0 && now.wrapping_sub(*t0) >= delay {
                        *toggled = true;
                    }
                    v = lit(on || *toggled);
                }
                Function::GreaterThan(rises, falls) => {
                    let pc = value * 100.0;
                    if pc > rises as f32 {
                        *run = 1;
                    } else if falls == 0 || pc < falls as f32 {
                        *run = 0;
                    }
                    v = lit(*run != 0);
                    on = *run != 0;
                }
                Function::LessThan(threshold) => {
                    on = value * 100.0 < threshold as f32;
                    v = lit(on);
                }
                Function::Duty(period) => {
                    if on {
                        if !held {
                            *t0 = now;
                        }
                        let x = (value * period as f32).max(100.0);
                        if ((now.wrapping_sub(*t0) % period) as f32) < x {
                            v = 1.0;
                        }
                    }
                }
            }
            self.held[i] = on;
            if matches!(function, Function::ForceOff(_)) {
                continue;
            }
            // The axes add up, like pad_apply; the rest takes the largest.
            if matches!(kind, Out::Pad(id) if id >= OUT_LX_POS)
                || matches!(kind, Out::Mouse(m) if m < MOUSE_AXES)
            {
                acc[out] += v;
            } else if v > acc[out] {
                acc[out] = v;
            }
        }
        let pad = self.pad(&acc);
        self.hid_update(&acc, now);
        pad
    }

    /// From what is accumulated per output to the controller: each controller output in its id order with `pad_apply`
    /// (buttons from 0.5, the largest for the triggers, the axes added up and clamped after each one), then the diagonals.
    /// The mouse and the keyboard go to `hid_update`.
    fn pad(&self, acc: &[f32]) -> Pad {
        let mut by_id = [0.0_f32; PAD_OUTPUTS.len() + 1];
        let mut diagonal = [0.0_f32; DIAGONALS.len()];
        for (&kind, &v) in self.kinds.iter().zip(acc) {
            match kind {
                Out::Pad(id) => by_id[usize::from(id)] = v,
                Out::Diagonal(d) => diagonal[d] = v,
                _ => {}
            }
        }
        let mut p = PadF::default();
        for (id, &v) in (0u8..).zip(&by_id).skip(1) {
            if v > 0.0 {
                p.apply(id, v);
            }
        }
        for (&(_, a, b), &v) in DIAGONALS.iter().zip(&diagonal) {
            if v >= 0.5 {
                p.apply(a, 1.0);
                p.apply(b, 1.0);
            }
        }
        p.pad()
    }
}

/// What the controller sends through its HID mouse buttons and keyboard (`qs_hid_t`), recomputed on every pass.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Hid {
    /// The mouse buttons: bit 0 left, 1 right, 2 middle, 3 back, 4 forward.
    pub mouse_buttons: u8,
    /// The keyboard modifiers: bit 0 left control, 1 left shift, 2 left alt, 3 left gui, 4 to 7 the right-hand ones.
    pub modifiers: u8,
    /// The HID usages of the pressed keys in the order of the key table (not of the rows); only the first 6 fit, as in
    /// the boot report, and the free places are 0.
    pub keys: [u8; 6],
    /// How many keys are pressed, even beyond 6 (at most 255).
    pub pressed_keys: u8,
}

/// The mouse movement collected since the last collection (`qs_hid_take_mouse`): counts and notches, + = right / down /
/// wheel up / pan right, each clipped to its report field.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MouseMotion {
    pub dx: i16,
    pub dy: i16,
    pub wheel: i8,
    pub pan: i8,
}

/// The controller with its analogue values in `f32` (`pad_t`).
#[derive(Debug, Default)]
struct PadF {
    buttons: u16,
    lt: f32,
    rt: f32,
    lx: f32,
    ly: f32,
    rx: f32,
    ry: f32,
}

/// `clampf` of `mapping.c`.
fn clampf(x: f32, lo: f32, hi: f32) -> f32 {
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

impl PadF {
    /// `pad_apply`.
    fn apply(&mut self, id: u8, v: f32) {
        if let Some(&bit) = BUTTONS.get(usize::from(id)) {
            if v >= 0.5 {
                self.buttons |= bit;
            }
            return;
        }
        if id == OUT_LT {
            if v > self.lt {
                self.lt = v;
            }
            return;
        }
        if id == OUT_RT {
            if v > self.rt {
                self.rt = v;
            }
            return;
        }
        let (axis, sign) = match id - OUT_LX_POS {
            0 => (&mut self.lx, 1.0),
            1 => (&mut self.lx, -1.0),
            2 => (&mut self.ly, 1.0),
            3 => (&mut self.ly, -1.0),
            4 => (&mut self.rx, 1.0),
            5 => (&mut self.rx, -1.0),
            6 => (&mut self.ry, 1.0),
            _ => (&mut self.ry, -1.0),
        };
        *axis = clampf(*axis + sign * v, -1.0, 1.0);
    }

    /// As the controller sends it (`xi_pack`).
    fn pad(&self) -> Pad {
        let trigger = |v: f32| (clampf(v, 0.0, 1.0) * 255.0).round() as u8;
        let axis = |v: f32| (clampf(v, -1.0, 1.0) * 32767.0).round() as i16;
        Pad {
            buttons: self.buttons,
            lt: trigger(self.lt),
            rt: trigger(self.rt),
            lx: axis(self.lx),
            ly: axis(self.ly),
            rx: axis(self.rx),
            ry: axis(self.ry),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = "QuadStick Configuration,Version 1.5,,v.csv\nProfile Name,,V,,,,,,,,Comments\nv.csv,,,,,,,,,,\nXbox Outputs,Function,usb,,,,,,,,\n";

    /// The profile of a case, built like `test_vectors.c` builds it: the head of mode 1, the rows, a mode sheet for each
    /// `mode` line and, if the case has `pref` lines, a Preferences sheet at the end.
    struct CaseProfile {
        text: String,
        prefs: String,
    }

    impl CaseProfile {
        fn new() -> Self {
            Self {
                text: HEAD.to_owned(),
                prefs: String::new(),
            }
        }

        /// `<output>|<function>|<input>`: the third field is the rest of the line, so it can carry more raw cells.
        fn row(&mut self, spec: &str) {
            let c: Vec<&str> = spec.splitn(3, '|').collect();
            assert_eq!(c.len(), 3, "malformed row: {spec}");
            self.text
                .push_str(&format!("{},{},{},,,,,,,,\n", c[0], c[1], c[2]));
        }

        fn mode(&mut self, channel: &str) {
            self.text.push_str(&format!(
                "\nProfile Name,,M,,,,,,,,Comments\nv.csv,,,,,,,,,,\nXbox Outputs,Function,{channel},,,,,,,,\n"
            ));
        }

        fn pref(&mut self, spec: &str) {
            let (name, value) = spec.split_once('|').expect("malformed pref");
            self.prefs.push_str(&format!("{name},{value},,,\n"));
        }

        fn bytes(&self) -> Vec<u8> {
            let mut t = self.text.clone();
            if !self.prefs.is_empty() {
                t.push_str("\nPreferences,,,,\nv.csv,,,,\nPreference,Value,,,\n");
                t.push_str(&self.prefs);
            }
            t.into_bytes()
        }
    }

    /// One step: `<ms> <n0,n1,n2,n3> <buttons> [joy=x,y] [lip=v] [lt=n] [rt=n] [lx=n] [ly=n] [rx=n] [ry=n] [mode=n]
    /// [mb=hex] [km=hex] [keys=hex,hex|-] [nk=n] [dx=n] [dy=n] [wh=n] [pan=n]`, like `test_vectors.c`: the movement is
    /// collected only if the step asks for it. Returns what does not match; empty if all does.
    fn step(engine: &mut Engine, args: &str) -> Vec<String> {
        let c: Vec<&str> = args.split_whitespace().collect();
        let ms: u32 = c[0].parse().unwrap();
        let l: Vec<i8> = c[1].split(',').map(|x| x.parse().unwrap()).collect();
        let buttons = u16::from_str_radix(c[2], 16).unwrap();
        let (mut joy, mut lip) = ([0.0_f32; 2], 0.0_f32);
        let mut want: Vec<(&str, i64)> = Vec::new();
        let mut want_keys: Option<Vec<u8>> = None;
        for field in &c[3..] {
            let (key, value) = field.split_once('=').expect("a step field is key=value");
            match key {
                "joy" => {
                    let (x, y) = value.split_once(',').expect("joy=x,y");
                    joy = [x.parse().unwrap(), y.parse().unwrap()];
                }
                "lip" => lip = value.parse().unwrap(),
                "keys" if value == "-" => want_keys = Some(Vec::new()),
                "keys" => {
                    let usages = value.split(',');
                    want_keys = Some(usages.map(|k| u8::from_str_radix(k, 16).unwrap()).collect());
                }
                "mb" | "km" => want.push((key, i64::from_str_radix(value, 16).unwrap())),
                "lt" | "rt" | "lx" | "ly" | "rx" | "ry" | "mode" | "nk" | "dx" | "dy" | "wh"
                | "pan" => {
                    want.push((key, value.parse().unwrap()));
                }
                _ => panic!("unknown field in step: {field}"),
            }
        }
        let pad = engine.step(&[l[0], l[1], l[2], l[3]], joy, lip, ms);
        let collect = want
            .iter()
            .any(|(k, _)| ["dx", "dy", "wh", "pan"].contains(k));
        let motion = if collect {
            engine.take_mouse()
        } else {
            MouseMotion::default()
        };
        let hid = engine.hid();
        let mut wrong = Vec::new();
        if pad.buttons != buttons {
            wrong.push(format!(
                "buttons {:04x}, expected {buttons:04x}",
                pad.buttons
            ));
        }
        for (key, expected) in want {
            let got = match key {
                "lt" => i64::from(pad.lt),
                "rt" => i64::from(pad.rt),
                "lx" => i64::from(pad.lx),
                "ly" => i64::from(pad.ly),
                "rx" => i64::from(pad.rx),
                "ry" => i64::from(pad.ry),
                "mb" => i64::from(hid.mouse_buttons),
                "km" => i64::from(hid.modifiers),
                "nk" => i64::from(hid.pressed_keys),
                "dx" => i64::from(motion.dx),
                "dy" => i64::from(motion.dy),
                "wh" => i64::from(motion.wheel),
                "pan" => i64::from(motion.pan),
                _ => engine.mode() as i64 + 1,
            };
            if got != expected {
                wrong.push(format!("{key} {got}, expected {expected}"));
            }
        }
        if let Some(keys) = want_keys {
            let n = usize::from(hid.pressed_keys).min(6);
            if hid.keys[..n] != keys[..] {
                wrong.push(format!(
                    "keys {:02x?}, expected {keys:02x?}",
                    &hid.keys[..n]
                ));
            }
        }
        wrong
    }

    /// The reference cases shared with the firmware (`firmware/tests/test_vectors.c`): same profile, same steps, same
    /// controller. Every mismatch is listed, not only the first.
    #[test]
    fn meets_the_reference_vectors() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../protocol/function_vectors.txt"
        );
        let text = std::fs::read_to_string(path).expect("function_vectors.txt");
        let caps = Capabilities::v1();
        let mut case = String::new();
        let mut profile = CaseProfile::new();
        let mut engine: Option<Engine> = None;
        let (mut steps, mut failures) = (0, Vec::new());
        for (n, line) in text.lines().enumerate() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some(name) = line.strip_prefix("case ") {
                case = name.to_owned();
                profile = CaseProfile::new();
                engine = None;
            } else if let Some(spec) = line.strip_prefix("row ") {
                profile.row(spec);
            } else if let Some(rest) = line.strip_prefix("rows ") {
                let (count, spec) = rest.split_once(' ').expect("rows <n> <row>");
                for _ in 0..count.parse::<usize>().unwrap() {
                    profile.row(spec);
                }
            } else if let Some(channel) = line.strip_prefix("mode ") {
                profile.mode(channel);
            } else if let Some(spec) = line.strip_prefix("pref ") {
                profile.pref(spec);
            } else if let Some(args) = line.strip_prefix("step ") {
                let m = engine
                    .get_or_insert_with(|| Engine::from_files(Some(&profile.bytes()), None, &caps));
                for w in step(m, args) {
                    failures.push(format!("{case}, line {}: {w}", n + 1));
                }
                steps += 1;
            } else {
                panic!("unknown line {}: {line}", n + 1);
            }
        }
        assert!(steps > 0);
        assert!(failures.is_empty(), "{}", failures.join("\n"));
    }

    /// Every input and output the controller runs is one the engine knows, and nothing else is.
    #[test]
    fn the_engine_knows_every_token_the_controller_runs() {
        let caps = Capabilities::v1();
        for t in caps.inputs.iter().chain(&caps.extra_inputs) {
            assert!(input(t).is_some(), "input {t}");
        }
        for t in [
            "mp_left_sip_hard",
            "ne",
            "N_outer",
            "Constant",
            "mp_triple",
            "right",
        ] {
            assert_eq!(input(t).is_some(), t == "right", "{t}");
        }
        let keys = caps.keyboard.iter().map(|k| format!("kb_{k}"));
        for t in caps
            .outputs
            .iter()
            .chain(&caps.extra_outputs)
            .cloned()
            .chain(keys)
        {
            assert!(output(&t, &caps).is_some(), "output {t}");
        }
        // The 25 controller outputs are exactly those of the editor's palette.
        for o in PAD_OUTPUTS {
            assert!(caps.output(o), "{o}");
        }
        assert_eq!(caps.outputs.len(), PAD_OUTPUTS.len());
        for t in ["mouse_speed", "kb_A", "x", "Increment_mode"] {
            assert!(output(t, &caps).is_none(), "{t}");
        }
        // Every preference the engine reads is one the controller lets a mode set.
        for n in PREF_NAMES {
            assert!(caps.mode_setting(n).is_some(), "{n}");
        }
    }

    #[test]
    fn the_sensitivity_a_mode_sets_is_kept_only_if_its_thresholds_can_be_met() {
        let caps = Capabilities::v1();
        let profile = format!(
            "{HEAD}sip_puff_threshold_soft,normal,15\nmouse_speed,normal,200\nA,normal,mp_left_puff\n\n\
             Profile Name,,M\nv.csv\nXbox Outputs,Function,usb\nsip_puff_threshold,normal,5\n\n\
             Profile Name,,M\nv.csv\nXbox Outputs,Function,usb\n"
        );
        let e = Engine::from_files(Some(profile.as_bytes()), None, &caps);
        assert_eq!(e.modes(), 3);
        assert_eq!(e.sensitivity(0), [("sip_puff_threshold_soft", 15.0)]);
        assert!(e.sensitivity(1).is_empty(), "hard 5 below soft 8");
        assert!(e.sensitivity(2).is_empty());
        assert!(e.sensitivity(3).is_empty(), "no such mode");
        // The settings are not rows.
        assert_eq!(e.modes[0].rows.len(), 1);
    }

    #[test]
    fn without_a_profile_nothing_runs() {
        let mut e = Engine::from_files(None, None, &Capabilities::v1());
        assert_eq!(e.modes(), 0);
        assert_eq!(e.step(&[2, 2, 2, 2], [1.0, 1.0], 1.0, 0), Pad::default());
        assert_eq!(e.mode(), 0);
    }
}
