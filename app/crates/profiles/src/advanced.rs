//! A profile's advanced settings: rows of the `Preferences` sheet.
//!
//! Fine parameters of the **sensors** (full scale, hysteresis, thresholds and soft delay per
//! sip and puff), of the **joystick** and of the **auto-zero**. They are **per profile**: `name,value` rows of the
//! `Preferences` sheet of its CSV. Keys, ranges and factory values are the firmware's
//! (`firmware/core/config.c`), with the sensors numbered 1 to 4 (`ps1`...`ps4`).
//!
//! # Precedence
//!
//! For each parameter, the following rules, in this order:
//!
//! 1. the **own** value, written in a row of the profile ([`Origin::Own`]);
//! 2. the **general** value from `prefs.csv` ([`Origin::General`]): soft, hard and maximum thresholds, soft
//!    delay, the **release** (half of the soft one) and, for the joystick, the travel and the dead zone;
//! 3. the **factory** value ([`Origin::Factory`]): the one the firmware really applies with nothing set
//!    (`qs_apply_prefs`, `firmware/core/qs_run.c`): soft 8, hard 40, maximum 70, delay 1300, deflection
//!    25 and 8, copied to the four sensors. Full scale, hysteresis, curve, inversion and auto-zero
//!    take those of `cfg_defaults`.
//!
//! # Format
//!
//! One row per own value, name in column A and value in B:
//!
//! ```text
//! Preferences
//!
//! Preference,Value,Units,Description
//! sip_puff_threshold,45,,
//! ps1.puff.soft,12
//! ```
//!
//! **No row means no own value.** The sheet is created when setting the first value and removed when resetting
//! the last one if it belongs to the app; the other rows (QuadStick preferences) are never touched.
//!
//! **Canonical form.** On opening or importing, the app's rows are normalised ([`normalize_rows`]):
//! lower-case name, decimals with a dot, no `%`, yes/no as 1 and 0, and a repeated key keeps
//! its last row. The disk does not change until saved. A row with an invalid value comes out as an error
//! of that row ([`AdvancedReport`]), as in the firmware, which only returns that preference to its default.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use sheetfile::{Binding, ProfileFile, SheetType, is_blank_line};

use crate::grid::{has_no_text, last_row};
use crate::prefs::MIN_SOFT_THRESHOLD;
use crate::{OrderReason, ProfileError, SettingReason, UnreadableReason};

/// How many points there must be, at minimum, between two consecutive thresholds (release < soft <
/// hard < maximum) **of the advanced settings**: **1**. It is the firmware's 0.01 fraction gap
/// (`SP_MIN_GAP` in `firmware/core/sippuff.c`, which `sp_cfg_valid` checks; `cfg_check` in
/// `core/config.c` and `dir_cfg` in `core/qs_run.c` apply it). It is not the same rule as that of the
/// preferences, [`PREFS_GAP`](crate::prefs), which is 2 because the validator ([`sheetfile`])
/// requires it.
pub(crate) const FIRMWARE_GAP: f64 = 1.0;
/// Tolerance when comparing decimals.
const EPS: f64 = 1e-9;
/// The boards' pressure sensors.
const SENSORS: u8 = 4;
/// The tube of each sensor, in board order: PS1 the left one, PS2 the centre one, PS3 the right one and PS4 the side one. It is the name by
/// which the person playing knows each sensor (the editor calls it the same); the "PSn" is only written by the screen, next to the board.
const TUBES: [&str; SENSORS as usize] = ["left", "center", "right", "side"];

/// The name of sensor `n` as said in a text: "left tube". A number that is not on the board (it can only come from a bug)
/// comes out as "sensor 7", so that the text still says something true.
fn tube_name(n: u8) -> String {
    usize::from(n)
        .checked_sub(1)
        .and_then(|i| TUBES.get(i))
        .map_or_else(|| format!("sensor {n}"), |t| format!("{t} tube"))
}

// ------------------------------------------------------------------------------ the types

/// A group of parameters, as the screen groups them. In JSON the variant goes in `kind`:
/// `{"kind":"sensor","n":2}`, `{"kind":"joystick"}`, `{"kind":"auto_zero"}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Group {
    /// A pressure sensor, from 1 to 4.
    Sensor {
        n: u8,
    },
    Joystick,
    AutoZero,
}

impl Group {
    /// A group that exists: the sensors are 1 to 4.
    fn check(self) -> Result<(), ProfileError> {
        match self {
            Self::Sensor { n } => check_sensor(n),
            _ => Ok(()),
        }
    }
}

/// The groups, in the order the screen shows them: the four sensors, the joystick and the
/// auto-zero.
pub fn groups() -> Vec<Group> {
    let mut v: Vec<Group> = (1..=SENSORS).map(|n| Group::Sensor { n }).collect();
    v.push(Group::Joystick);
    v.push(Group::AutoZero);
    v
}

/// Direction of the pressure of a per-direction parameter. In JSON, `"puff"` or `"sip"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Direction {
    Puff,
    Sip,
}

impl Direction {
    /// How it is written in the file key (`ps1.puff.soft`, `ps1.sip.soft`).
    fn in_key(self) -> &'static str {
        match self {
            Self::Puff => "puff",
            Self::Sip => "sip",
        }
    }

    fn text(self) -> &'static str {
        match self {
            Self::Puff => "puff",
            Self::Sip => "sip",
        }
    }
}

/// What kind of number a parameter is. In JSON, `"decimal"`, `"integer"` or `"boolean"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ParamKind {
    /// Any number in the range.
    Decimal,
    /// An integer in the range.
    Integer,
    /// 0 or 1.
    Boolean,
}

/// Where a parameter's effective value comes from. In JSON, `"own"`, `"general"` or
/// `"factory"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Origin {
    /// It is written in a row of the profile (`Preferences` sheet).
    Own,
    /// Given by `prefs.csv` (only soft, hard and maximum thresholds, and the soft delay).
    General,
    /// It is the firmware's factory value.
    Factory,
}

/// What a parameter is, without the sensor or the direction: the code by which the interface looks up its name and its
/// description in the catalog (`params.<code>`). The same code for the four sensors and both directions: `soft_threshold` is
/// the soft threshold of every tube, of the sip and of the puff. In JSON, `snake_case` English (`"soft_threshold"`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ParamCode {
    MaxPressure,
    GestureMargin,
    ReleaseThreshold,
    SoftThreshold,
    HardThreshold,
    Maximum,
    SoftDelay,
    UsefulTravel,
    DeadZone,
    Curve,
    InvertX,
    InvertY,
    StartupSamples,
    MaxZeroDistance,
    FlatBand,
    FlatTime,
    MaxRezeroStep,
}

impl ParamCode {
    /// The name in English, without the sensor or the direction: "Soft threshold". Only for the texts Rust writes for the
    /// log (the messages of [`ParamDef::full_name`]): the screen takes the name from its catalog by the code.
    fn label(self) -> &'static str {
        match self {
            Self::MaxPressure => "Maximum pressure",
            Self::GestureMargin => "Gesture margin",
            Self::ReleaseThreshold => "Release threshold",
            Self::SoftThreshold => "Soft threshold",
            Self::HardThreshold => "Hard threshold",
            Self::Maximum => "Maximum",
            Self::SoftDelay => "Soft delay",
            Self::UsefulTravel => "Useful travel",
            Self::DeadZone => "Dead zone",
            Self::Curve => "Curve",
            Self::InvertX => "Invert the X axis",
            Self::InvertY => "Invert the Y axis",
            Self::StartupSamples => "Startup samples",
            Self::MaxZeroDistance => "Maximum distance to the saved zero",
            Self::FlatBand => "Flat reading band",
            Self::FlatTime => "Flat reading time",
            Self::MaxRezeroStep => "Maximum re-zero step",
        }
    }

    /// What it does, in one sentence and in English (D-2): the `Description` column of the file. The screen shows its own,
    /// translated, from the catalog.
    fn description(self) -> &'static str {
        match self {
            Self::MaxPressure => "Pressure taken as 100 %",
            Self::GestureMargin => "Keeps the gesture from flickering on release",
            Self::ReleaseThreshold => "Below this the inputs are released",
            Self::SoftThreshold => "From here the soft input turns on",
            Self::HardThreshold => "From here the hard input turns on",
            Self::Maximum => "At this point the proportional output is at its maximum",
            Self::SoftDelay => "Wait before the soft input turns on",
            Self::UsefulTravel => {
                "How much of the joystick travel is used from the center to the end"
            }
            Self::DeadZone => "Central part of the travel that does not move the axis",
            Self::Curve => "Shape of the curve (1 = straight)",
            Self::InvertX => "Inverts the X axis (left ↔ right)",
            Self::InvertY => "Inverts the Y axis (up ↔ down)",
            Self::StartupSamples => "Samples used to work out the zero at startup",
            Self::MaxZeroDistance => "A new zero farther than this from the saved one is rejected",
            Self::FlatBand => "How much the reading can move and still count as flat",
            Self::FlatTime => "Time the reading stays flat before the zero is worked out again",
            Self::MaxRezeroStep => "The most the zero can change in one re-zero",
        }
    }

    /// The Spanish description that the app used before it went to English (2026-11-11). A profile that carries it in its
    /// `Description` column is still read the same and, on saving, comes out in English (N-2): [`normalize_rows`].
    /// It is compatibility data, not a text that is shown.
    fn old_description(self) -> &'static str {
        match self {
            Self::MaxPressure => "Presión que se toma como el 100 %",
            Self::GestureMargin => "Evita que el gesto parpadee al soltar",
            Self::ReleaseThreshold => "Por debajo se sueltan las entradas",
            Self::SoftThreshold => "Desde aquí se activa la entrada suave",
            Self::HardThreshold => "Desde aquí se activa la entrada fuerte",
            Self::Maximum => "Aquí llega al tope la salida proporcional",
            Self::SoftDelay => "Espera antes de activar la entrada suave",
            Self::UsefulTravel => {
                "Qué parte del recorrido del joystick se usa desde el centro hasta el tope"
            }
            Self::DeadZone => "Parte central del recorrido que no mueve el eje",
            Self::Curve => "Forma de la curva (1 = recta)",
            Self::InvertX => "Invierte el eje X (izquierda ↔ derecha)",
            Self::InvertY => "Invierte el eje Y (arriba ↔ abajo)",
            Self::StartupSamples => "Muestras con las que se calcula el cero al arrancar",
            Self::MaxZeroDistance => "Un cero nuevo más lejos que esto del guardado se rechaza",
            Self::FlatBand => "Cuánto puede moverse la lectura para considerarla plana",
            Self::FlatTime => "Tiempo de lectura plana antes de volver a calcular el cero",
            Self::MaxRezeroStep => "Lo más que puede cambiar el cero en un re-cero",
        }
    }
}

/// The units of the table that were in Spanish until 2026-11-11, with the English one that replaces each (D-5): a profile
/// that carries the old one in its `Units` column comes out with the new one on saving (N-2).
const OLD_UNITS: [(&str, &str); 2] = [("cuentas", "counts"), ("muestras", "samples")];

/// An advanced parameter with everything needed to show, check and write it. The
/// table ([`params`]) is the **only source**: the interface receives these fields as they are, and looks up the name
/// (and its own translated description) by `code`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ParamDef {
    /// The file and firmware key: `ps1.puff.soft`, `joy.dz`, `az.n`...
    pub key: String,
    pub group: Group,
    /// The direction, in parameters that are for puff or sip.
    pub direction: Option<Direction>,
    /// What the parameter is, without the sensor or the direction: the screen's name comes from its catalog by this code.
    pub code: ParamCode,
    /// What it does, in one sentence and in English: it is the `Description` column of the file (D-2).
    pub description: String,
    /// `%`, `kPa`, `ms`, `counts`, `samples` or empty (the yes/no and the numbers without a unit: the useful travel, the dead
    /// zone and the joystick curve). Metric and in English in every language (D-5): it is the `Units` column of the file, and
    /// the screen writes its catalog's word for it next to the field.
    pub unit: String,
    pub min: f64,
    pub max: f64,
    /// What the "−" and "+" buttons step by.
    pub step: f64,
    /// The factory value.
    pub default_value: f64,
    pub kind: ParamKind,
}

impl ParamDef {
    /// The full name, with the direction and the tube: "Soft threshold for puff on the left tube".
    pub fn full_name(&self) -> String {
        match (self.group, self.direction) {
            (Group::Sensor { n }, Some(d)) => {
                format!(
                    "{} for {} on the {}",
                    self.code.label(),
                    d.text(),
                    tube_name(n)
                )
            }
            (Group::Sensor { n }, None) => {
                format!("{} on the {}", self.code.label(), tube_name(n))
            }
            _ => self.code.label().to_owned(),
        }
    }

    /// A value already written in canonical form, with its unit, for the log's messages: `12 %`, `0.5 kPa`, `0.4`,
    /// `120 counts`.
    fn with_text_unit(&self, v: &str) -> String {
        let v = v.to_owned();
        match self.unit.as_str() {
            "" => v,
            "%" => format!("{v} %"),
            u => format!("{v} {u}"),
        }
    }
}

// ------------------------------------------------------------------------------ the table

/// The thresholds of one direction, from lowest to highest. In JSON, `release`, `soft`, `hard` or `maximum`
/// ([`OrderReason`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Threshold {
    Release,
    Soft,
    Hard,
    Maximum,
}

impl Threshold {
    const ALL: [Self; 4] = [Self::Release, Self::Soft, Self::Hard, Self::Maximum];

    fn in_key(self) -> &'static str {
        match self {
            Self::Release => "release",
            Self::Soft => "soft",
            Self::Hard => "hard",
            Self::Maximum => "max",
        }
    }

    /// "the release threshold", "the soft threshold"...
    fn with_article(self) -> &'static str {
        match self {
            Self::Release => "the release threshold",
            Self::Soft => "the soft threshold",
            Self::Hard => "the hard threshold",
            Self::Maximum => "the maximum",
        }
    }

    fn code(self) -> ParamCode {
        match self {
            Self::Release => ParamCode::ReleaseThreshold,
            Self::Soft => ParamCode::SoftThreshold,
            Self::Hard => ParamCode::HardThreshold,
            Self::Maximum => ParamCode::Maximum,
        }
    }
}

/// The factory thresholds of **all** the sensors and both directions, in % of full scale:
/// release, soft, hard and maximum. They are those of the firmware's default preferences (soft 8, hard
/// 40, maximum 70) and the release is half the soft one (`qs_run.c`: `release = soft / 2`).
const FACTORY_THRESHOLDS: [f64; 4] = [4.0, 8.0, 40.0, 70.0];
/// The firmware's default preferences (`prefs_defaults`).
const DEFAULT_SOFT: f64 = 8.0;
const DEFAULT_HARD: f64 = 40.0;
const DEFAULT_MAXIMUM: f64 = 70.0;
const DEFAULT_MAX_DEFLECTION: f64 = 25.0;
const DEFAULT_MIN_DEFLECTION: f64 = 8.0;

#[allow(clippy::too_many_arguments)]
fn def(
    key: String,
    group: Group,
    direction: Option<Direction>,
    code: ParamCode,
    unit: &str,
    (min, max, step, default_value): (f64, f64, f64, f64),
    kind: ParamKind,
) -> ParamDef {
    ParamDef {
        key,
        group,
        direction,
        code,
        description: code.description().to_owned(),
        unit: unit.to_owned(),
        min,
        max,
        step,
        default_value,
        kind,
    }
}

fn build() -> Vec<ParamDef> {
    use ParamKind::{Boolean, Decimal, Integer};
    let mut v = Vec::new();
    for n in 1..=SENSORS {
        let g = Group::Sensor { n };
        v.push(def(
            format!("ps{n}.fs"),
            g,
            None,
            ParamCode::MaxPressure,
            "kPa",
            (0.1, 2.0, 0.1, 2.0),
            Decimal,
        ));
        v.push(def(
            format!("ps{n}.hyst"),
            g,
            None,
            ParamCode::GestureMargin,
            "%",
            (0.0, 10.0, 0.5, 2.0),
            Decimal,
        ));
        for d in [Direction::Puff, Direction::Sip] {
            for (u, f) in Threshold::ALL.into_iter().zip(FACTORY_THRESHOLDS) {
                v.push(def(
                    format!("ps{n}.{}.{}", d.in_key(), u.in_key()),
                    g,
                    Some(d),
                    u.code(),
                    "%",
                    (0.0, 100.0, 1.0, f),
                    Decimal,
                ));
            }
            v.push(def(
                format!("ps{n}.{}.delay", d.in_key()),
                g,
                Some(d),
                ParamCode::SoftDelay,
                "ms",
                (0.0, 10_000.0, 50.0, 1300.0),
                Integer,
            ));
        }
    }
    let j = Group::Joystick;
    v.push(def(
        "joy.half".into(),
        j,
        None,
        ParamCode::UsefulTravel,
        "",
        (0.05, 0.5, 0.01, 0.25),
        Decimal,
    ));
    v.push(def(
        "joy.dz".into(),
        j,
        None,
        ParamCode::DeadZone,
        "",
        (0.0, 0.9, 0.01, 0.32),
        Decimal,
    ));
    v.push(def(
        "joy.expo".into(),
        j,
        None,
        ParamCode::Curve,
        "",
        (0.3, 4.0, 0.1, 1.0),
        Decimal,
    ));
    v.push(def(
        "joy.invx".into(),
        j,
        None,
        ParamCode::InvertX,
        "",
        (0.0, 1.0, 1.0, 0.0),
        Boolean,
    ));
    v.push(def(
        "joy.invy".into(),
        j,
        None,
        ParamCode::InvertY,
        "",
        (0.0, 1.0, 1.0, 0.0),
        Boolean,
    ));
    let a = Group::AutoZero;
    v.push(def(
        "az.n".into(),
        a,
        None,
        ParamCode::StartupSamples,
        "samples",
        (1.0, 65_535.0, 1.0, 500.0),
        Integer,
    ));
    v.push(def(
        "az.maxdev".into(),
        a,
        None,
        ParamCode::MaxZeroDistance,
        "counts",
        (1.0, 4095.0, 1.0, 120.0),
        Integer,
    ));
    v.push(def(
        "az.band".into(),
        a,
        None,
        ParamCode::FlatBand,
        "counts",
        (1.0, 4095.0, 1.0, 6.0),
        Integer,
    ));
    v.push(def(
        "az.ms".into(),
        a,
        None,
        ParamCode::FlatTime,
        "ms",
        (100.0, 65_535.0, 50.0, 3000.0),
        Integer,
    ));
    v.push(def(
        "az.step".into(),
        a,
        None,
        ParamCode::MaxRezeroStep,
        "counts",
        (0.0, 4095.0, 1.0, 30.0),
        Integer,
    ));
    v
}

/// All the advanced parameters, in the stable order in which they are written to the file: the
/// four sensors (each with `fs`, `hyst` and, for puff and sip, `release`, `soft`,
/// `hard`, `max` and `delay`), the joystick and the auto-zero.
pub fn params() -> &'static [ParamDef] {
    static TABLE: OnceLock<Vec<ParamDef>> = OnceLock::new();
    TABLE.get_or_init(build)
}

/// The `Preferences` sheet keys that today's v1 firmware reads: the names of the `PREFS` table in
/// `firmware/core/qs_run.c` (12 sensitivity, 4 `deflection_multiplier_*`, 2 `joystick_D_Pad_*` and 2 mouse ones), **all QuadStick's**. Any
/// other name is skipped by `on_pref`. The `advanced_controller` test compares it with the firmware source: if the latter learns a
/// new key (the `psN.*`, `joy.*`, `az.*` settings of `PROTOCOL.md` §6.1), that test fails until this is updated.
///
/// It is a list, not a boolean "the controller reads the advanced ones": the firmware will incorporate §6.1 in parts,
/// and a single flag would again claim false things as soon as it read only the thresholds. Negotiating it with the controller
/// (`hello`) is left for later.
pub const KEYS_READ_BY_CONTROLLER_V1: [&str; 28] = [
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
    "joystick_deflection_maximum",
    "joystick_deflection_minimum",
    "deflection_multiplier_up",
    "deflection_multiplier_down",
    "deflection_multiplier_left",
    "deflection_multiplier_right",
    // Added with the extended profile engine (firmware adc1280): they belong to no "Advanced" setting, so they do not
    // mark any as applied; they are there so the list remains that of the `PREFS` table.
    "joystick_D_Pad_inner",
    "joystick_D_Pad_outer",
    "mouse_speed",
    "mouse_response_curve",
    "joystick_dead_zone_shape",
    "brightness",
    "volume",
    "digital_out_1",
    "digital_out_2",
    "lip_position_minimum",
    "lip_position_maximum",
    "enable_swap_inputs",
];

/// Does today's v1 controller apply the row of this advanced setting? Only if its key is in
/// [`KEYS_READ_BY_CONTROLLER_V1`]; with the 58 settings (`psN.*`, `joy.*`, `az.*`) it does not. `false` also if the key
/// belongs to no setting.
pub fn controller_applies(key: &str) -> bool {
    find(key).is_some_and(|d| {
        KEYS_READ_BY_CONTROLLER_V1
            .iter()
            .any(|c| c.eq_ignore_ascii_case(&d.key))
    })
}

/// The parameter of that key, ignoring case.
fn find(key: &str) -> Option<&'static ParamDef> {
    let key = key.trim();
    params().iter().find(|d| d.key.eq_ignore_ascii_case(key))
}

/// From `ps2.puff.soft`: the sensor (1 to 4), the direction and the threshold. `None` if the key is not one of the
/// three-part threshold ones (`ps2.fs`, `ps2.puff.delay`, `joy.dz`...).
fn threshold_parts(key: &str) -> Option<(u8, Direction, Threshold)> {
    let (sensor, rest) = key.strip_prefix("ps")?.split_once('.')?;
    let (direction_word, level) = rest.split_once('.')?;
    let direction = match direction_word {
        "puff" => Direction::Puff,
        "sip" => Direction::Sip,
        _ => return None,
    };
    let threshold = Threshold::ALL.into_iter().find(|u| u.in_key() == level)?;
    Some((sensor.parse().ok()?, direction, threshold))
}

/// The four values of a sensor and direction's key: `ps{n}.{puff|sip}.{release|soft|hard|max}`.
fn key_of(n: u8, d: Direction, u: Threshold) -> String {
    format!("ps{n}.{}.{}", d.in_key(), u.in_key())
}

/// The sensor exists: they are 1 to 4.
fn check_sensor(n: u8) -> Result<(), ProfileError> {
    if (1..=SENSORS).contains(&n) {
        Ok(())
    } else {
        Err(ProfileError::InvalidSetting(
            SettingReason::SensorOutOfRange { n, max: SENSORS },
        ))
    }
}

fn text_of(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

fn round(x: f64, decimals: i32) -> f64 {
    let k = 10f64.powi(decimals);
    (x * k).round() / k
}

// --------------------------------------------------------------------- the general values

/// What `prefs.csv` says about a direction: the soft threshold, the hard one and the maximum. `None` where it says
/// nothing (the default preferences' one applies).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct DirectionThresholds {
    soft: Option<f64>,
    hard: Option<f64>,
    maximum: Option<f64>,
}

/// The values the firmware accepts in each preference (`PREFS` in `qs_run.c`): what is out
/// of range is ignored and the previous value stays (the default preferences' one, or an earlier
/// valid row).
///
/// Only used by the test that cross-checks it with the [`crate::prefs`] catalogue: reading the rows
/// ([`crate::sensitivity`]) takes the ranges from there.
#[cfg(test)]
pub(crate) const PREF_RANGES: [(&str, i64, i64); 28] = [
    ("sip_puff_threshold_soft", 5, 100),
    ("sip_puff_threshold", 1, 100),
    ("sip_puff_maximum", 10, 100),
    ("sip_puff_delay_soft", 100, 3000),
    ("sip_threshold_soft", 0, 100),
    ("sip_threshold", 0, 100),
    ("sip_maximum", 0, 100),
    ("puff_threshold_soft", 0, 100),
    ("puff_threshold", 0, 100),
    ("puff_maximum", 0, 100),
    ("joystick_deflection_maximum", 10, 100),
    ("joystick_deflection_minimum", 0, 100),
    ("deflection_multiplier_up", 1, 1000),
    ("deflection_multiplier_down", 1, 1000),
    ("deflection_multiplier_left", 1, 1000),
    ("deflection_multiplier_right", 1, 1000),
    ("joystick_D_Pad_inner", 10, 100),
    ("joystick_D_Pad_outer", 10, 100),
    ("mouse_speed", 0, 1000),
    ("mouse_response_curve", 0, 2),
    ("joystick_dead_zone_shape", 0, 1),
    ("brightness", 0, 100),
    ("volume", 0, 100),
    ("digital_out_1", 0, 1),
    ("digital_out_2", 0, 1),
    ("lip_position_minimum", 1, 100),
    ("lip_position_maximum", 5, 100),
    ("enable_swap_inputs", 0, 1),
];

/// The **general** values from `prefs.csv` that apply to the advanced parameters, as the v1
/// firmware computes them (`qs_apply_prefs`, see the module's `//!` and `PROTOCOL.md` §6.1):
///
/// - the soft, hard and maximum thresholds of puff and sip: the direction's own value if it is not 0 and,
///   if it is 0, the common one for sip and puff;
/// - the soft delay (`sip_puff_delay_soft`, the same for both directions);
/// - the **release**, which is half the general soft one;
/// - the joystick travel (`joystick_deflection_maximum` / 100) and its dead zone
///   (`joystick_deflection_minimum` / `joystick_deflection_maximum`, up to 0.9).
///
/// A row the firmware does not accept (out of its range) does not count, and if a direction's thresholds
/// cannot be satisfied (soft + 1 > hard, hard + 1 > maximum, maximum > 100) the firmware goes back to the
/// factory ones **in both directions**: they do not count here either. Without `prefs.csv` ([`GeneralPrefs::default`])
/// there is nothing general and everything is factory, with the same numbers.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct GeneralPrefs {
    puff: DirectionThresholds,
    sip: DirectionThresholds,
    delay: Option<f64>,
    max_deflection: Option<f64>,
    min_deflection: Option<f64>,
}

impl GeneralPrefs {
    /// The general values of a `prefs.csv`. A text that is not a QuadStick `prefs.csv`
    /// says nothing.
    pub fn from_csv(text: &str) -> Self {
        Self::from_archive(&ProfileFile::load(text))
    }

    pub(crate) fn from_archive(prefs: &ProfileFile) -> Self {
        Self::from_archives(&[prefs])
    }

    /// The general values of several files **in order**: each overrides the previous one, as `qs_load` does
    /// (first `prefs.csv` and then the profile's `Preferences` sheets, which override it). Sensitivity is
    /// per profile: what counts as "general" for a profile's advanced settings is what its
    /// sheet says and, if it does not say, `prefs.csv`.
    pub(crate) fn from_archives(profile_files: &[&ProfileFile]) -> Self {
        // Each valid row overrides the previous one and one the firmware does not accept overrides nobody: the last good row
        // of each preference, from the last file that has it (the same reading as that of `Editing`).
        let values: BTreeMap<&str, f64> = crate::prefs::defs()
            .iter()
            .filter_map(|d| {
                profile_files
                    .iter()
                    .rev()
                    .find_map(|a| crate::sensitivity::value_in(a, d))
                    .map(|v| (d.name, v as f64))
            })
            .collect();
        let v = |n: &str| values.get(n).copied();
        let non_zero = |n: &str| v(n).filter(|x| *x != 0.0);
        let direction = |own: [&str; 3]| DirectionThresholds {
            soft: non_zero(own[0]).or_else(|| v("sip_puff_threshold_soft")),
            hard: non_zero(own[1]).or_else(|| v("sip_puff_threshold")),
            maximum: non_zero(own[2]).or_else(|| v("sip_puff_maximum")),
        };
        let mut g = Self {
            puff: direction(["puff_threshold_soft", "puff_threshold", "puff_maximum"]),
            sip: direction(["sip_threshold_soft", "sip_threshold", "sip_maximum"]),
            delay: v("sip_puff_delay_soft"),
            max_deflection: v("joystick_deflection_maximum"),
            min_deflection: v("joystick_deflection_minimum"),
        };
        if !(g.puff.is_met() && g.sip.is_met()) {
            g.puff = DirectionThresholds::default();
            g.sip = DirectionThresholds::default();
        }
        g
    }

    fn direction(&self, d: Direction) -> &DirectionThresholds {
        match d {
            Direction::Puff => &self.puff,
            Direction::Sip => &self.sip,
        }
    }

    /// A parameter's general value, if `prefs.csv` has it (its valid rows).
    fn from(&self, def: &ParamDef) -> Option<f64> {
        match def.key.as_str() {
            "joy.half" => return self.max_deflection.map(|m| round(m / 100.0, 6)),
            "joy.dz" => {
                if self.max_deflection.is_none() && self.min_deflection.is_none() {
                    return None;
                }
                let maximum = self.max_deflection.unwrap_or(DEFAULT_MAX_DEFLECTION);
                let minimum = self.min_deflection.unwrap_or(DEFAULT_MIN_DEFLECTION);
                return Some(round((minimum / maximum).min(0.9), 6));
            }
            _ => {}
        }
        let d = def.direction?;
        if def.key.ends_with(".delay") {
            return self.delay;
        }
        let s = self.direction(d);
        match threshold_parts(&def.key)?.2 {
            Threshold::Release => s.soft.map(|x| x / 2.0),
            Threshold::Soft => s.soft,
            Threshold::Hard => s.hard,
            Threshold::Maximum => s.maximum,
        }
    }
}

impl DirectionThresholds {
    /// This direction's thresholds (with those of the default preferences where `prefs.csv` says
    /// nothing) can be satisfied: the release (soft / 2) one point below the soft one, the soft one one point
    /// below the hard one, the hard one one point below the maximum and the maximum up to 100.
    fn is_met(&self) -> bool {
        let soft = self.soft.unwrap_or(DEFAULT_SOFT);
        let hard = self.hard.unwrap_or(DEFAULT_HARD);
        let maximum = self.maximum.unwrap_or(DEFAULT_MAXIMUM);
        soft / 2.0 + FIRMWARE_GAP <= soft + EPS
            && soft + FIRMWARE_GAP <= hard + EPS
            && hard + FIRMWARE_GAP <= maximum + EPS
            && maximum <= 100.0 + EPS
    }
}

// --------------------------------------------------------------------------- the report

/// A profile row that deserves a note: the row (from 1, in the profile text), the key and what happens, as data
/// ([`AdvancedReason`]; several, in order). The interface composes the sentence; Rust writes it in English only for the log
/// ([`AdvancedRow::reason`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AdvancedRow {
    pub row: usize,
    pub key: String,
    pub reasons: Vec<AdvancedReason>,
}

impl AdvancedRow {
    /// What happens with the row, in English (each reason joined with "; "), for the log.
    pub fn reason(&self) -> String {
        self.reasons
            .iter()
            .map(|m| m.text(&self.key))
            .collect::<Vec<_>>()
            .join("; ")
    }
}

/// Which cell of a sensitivity row a [`AdvancedReason`] speaks of. In JSON, `"name"` or `"value"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum RowField {
    Name,
    Value,
}

/// What happens with a profile's advanced-settings row (or one of the 12 sensitivity rows) that deserves a note, as data:
/// the interface composes the sentence in its language. The numbers travel as text in the canonical form of the contract
/// (`PROTOCOL.md` §6.1: a dot as the decimal separator); the full name of the setting and its unit are those of the row's
/// key. In JSON the code goes in `code` and its parameters beside it (`{"code":"not_a_number","text":"abc"}`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum AdvancedReason {
    /// A key of the advanced space that this version of the app does not know: it is left as it is.
    UnknownSetting,
    /// The key appears more than once: the last row counts.
    RepeatedKey,
    /// A threshold strictly between 0 and 1: it looks like the fraction `value` and not the percentage `percent`.
    LooksLikeFraction { value: String, percent: String },
    /// The value carries at an edge (`at_start`, or at the end) a space the controller does not trim (`code_point`,
    /// U+00A0...), so the controller does not read it as a number.
    ValueEdgeSpace { code_point: u32, at_start: bool },
    /// An integer written with a comma or a dot and three digits after it: a thousand, or one with three decimals?
    /// `digits` is the same without separators.
    AmbiguousThousands { text: String, digits: String },
    /// `text` is not a number.
    NotANumber { text: String },
    /// The value is not a finite number.
    NotFinite,
    /// `value` is out of `min..=max`.
    OutOfRange {
        value: String,
        min: String,
        max: String,
    },
    /// The setting takes a whole number.
    NotInteger,
    /// The setting is a yes/no: 0 or 1.
    NotZeroOrOne,
    /// On putting it into canonical form: the key appeared `count` times and only the last row stays.
    RepeatedRows { count: usize },
    /// On putting it into canonical form: the name had extra spaces.
    NameHadSpaces,
    /// On putting it into canonical form: the name `name` is saved as the row's key.
    NameSavedAs { name: String },
    /// On putting it into canonical form: the value had extra spaces.
    ValueHadSpaces,
    /// On putting it into canonical form: the value `value` is saved as `saved`.
    ValueSavedAs { value: String, saved: String },
    /// A sensitivity row read as it is sent: the `field` carried at an edge a space the controller would not trim, but
    /// it does not reach it (the writer strips it): it is sent and saved without it.
    EdgeSpaceNotSent {
        field: RowField,
        code_point: u32,
        at_start: bool,
    },
    /// A sensitivity row read as it is sent: the `field` is sent and saved as `text`.
    SentAs { field: RowField, text: String },
}

impl AdvancedReason {
    /// The sentence in English for the log and for the errors Rust writes. `key`
    /// is the row's key: it gives the setting's full name and its unit.
    pub fn text(&self, key: &str) -> String {
        let d = find(key);
        let full_name = || d.map_or_else(|| key.to_owned(), ParamDef::full_name);
        let position = |at_start: bool| {
            if at_start {
                "at the start"
            } else {
                "at the end"
            }
        };
        let field_label = |c: RowField| match c {
            RowField::Name => "the name",
            RowField::Value => "the value",
        };
        let space = |c: u32| space_name(char::from_u32(c).unwrap_or(' '));
        let with_unit = |v: &str| d.map_or_else(|| v.to_owned(), |d| d.with_text_unit(v));
        match self {
            Self::UnknownSetting => {
                "this version of the app does not know this setting: it is left as it is".to_owned()
            }
            Self::RepeatedKey => "this key appears more than once: the last row counts".to_owned(),
            Self::LooksLikeFraction { value, percent } => {
                format!("looks like a fraction ({value}) and not a percentage ({percent})")
            }
            Self::ValueEdgeSpace {
                code_point,
                at_start,
            } => format!(
                "the value of \"{}\" has {} {}, which the controller does not strip, so it does not read it as a number; delete it",
                full_name(),
                space(*code_point),
                position(*at_start)
            ),
            Self::AmbiguousThousands { text, digits } => format!(
                "\"{text}\" is ambiguous in \"{}\": it is not known whether it is a thousand or one with three decimals; write it without separators ({digits})",
                full_name()
            ),
            Self::NotANumber { text } => {
                format!("\"{text}\" is not a number (in \"{}\")", full_name())
            }
            Self::NotFinite => format!("\"{}\" must be a number", full_name()),
            Self::OutOfRange { value, min, max } => format!(
                "{} is not valid for \"{}\": it must be between {} and {}",
                with_unit(value),
                full_name(),
                with_unit(min),
                with_unit(max)
            ),
            Self::NotInteger => format!("\"{}\" must be a whole number", full_name()),
            Self::NotZeroOrOne => format!("\"{}\" must be 0 or 1", full_name()),
            Self::RepeatedRows { count } => {
                format!("the key appeared {count} times: only the last row stays")
            }
            Self::NameHadSpaces => "the name had extra spaces".to_owned(),
            Self::NameSavedAs { name } => format!(
                "the name \"{name}\" is saved as {}",
                d.map_or(key, |d| d.key.as_str())
            ),
            Self::ValueHadSpaces => "the value had extra spaces".to_owned(),
            Self::ValueSavedAs { value, saved } => {
                format!("the value \"{value}\" is saved as {saved}")
            }
            Self::EdgeSpaceNotSent {
                field,
                code_point,
                at_start,
            } => format!(
                "{} had {} {}, which the controller would not strip, but it does not reach it: it is sent and saved without it",
                field_label(*field),
                space(*code_point),
                position(*at_start)
            ),
            Self::SentAs { field, text } => {
                format!("{} is sent and saved as \"{text}\"", field_label(*field))
            }
        }
    }
}

/// What reading a profile's advanced rows reports. On import it comes out inside
/// [`crate::ImportReport::problems`]; here it is structured for whoever opens a profile.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct AdvancedReport {
    /// How many parameters have ended up with an own value.
    pub loaded: usize,
    /// Rows with a value that is not valid: they were not loaded (the parameter stays as it was before
    /// that row).
    pub errors: Vec<AdvancedRow>,
    /// Rows that were loaded or kept but deserve a note: an advanced key that this
    /// version does not know (it is left as it is), a repeated key (the last row wins) or a threshold that looks like a
    /// fraction. (A value shaped like thousands, "1.200", is not a warning: in an integer it is an error and no decimal
    /// reaches a thousand.)
    pub warnings: Vec<AdvancedRow>,
}

/// New values for the threshold chain of a sensor and a direction (`set_thresholds`): those
/// missing are not touched. In JSON, only the keys to be changed (`{"soft":12,"hard":45}`).
///
/// **A key that is present has to be a number**: `{"soft":null,"hard":45}` is not read as "soft not
/// given" (it would apply only `hard`, silently) but is a read error. It is what JavaScript sends
/// with a `NaN` (`JSON.stringify` writes it as `null`), as in `set_advanced`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct AdvancedThresholds {
    #[serde(
        default,
        deserialize_with = "number_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub release: Option<f64>,
    #[serde(
        default,
        deserialize_with = "number_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub soft: Option<f64>,
    #[serde(
        default,
        deserialize_with = "number_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub hard: Option<f64>,
    #[serde(
        default,
        deserialize_with = "number_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub max: Option<f64>,
}

/// An optional field that, if present, is a number: `null` is not valid (with `#[serde(default)]` only the absent
/// key gives `None`).
fn number_if_present<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    f64::deserialize(d).map(Some)
}

/// What is reset. In JSON it carries a single key: `{"group": ...}`, `{"key": "ps1.puff.soft"}` or
/// `{"all": true}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ResetScope {
    /// All the values of a group.
    Group(Group),
    /// A single value.
    Key(String),
    /// Everything: all the profile's own values. (The sheet's other preferences are not touched.)
    All(bool),
}

// --------------------------------------------------------------------------- the edit

/// A profile's advanced settings, ready for editing: the own values of each parameter, read from
/// the rows of the `Preferences` sheet ([`AdvancedEditing::from_profile`]). **It is not a separate state**: it is a view
/// of those rows. [`crate::Editing::advanced`] gives one from the open profile and
/// [`crate::Editing::edit_advanced`] edits it and writes the result back, all or nothing.
///
/// [`AdvancedEditing::is_dirty`] says whether there are changes since it was last read or saved;
/// [`AdvancedEditing::discard`] goes back to that.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AdvancedEditing {
    own: BTreeMap<String, f64>,
    base_own: BTreeMap<String, f64>,
    /// The keys that have been reset: when writing to the profile **all** their rows are removed, also those
    /// that were not valid (which are not an own value, but remain in the file until that key is reset or
    /// changed).
    purge: BTreeSet<String>,
}

/// The key belongs to the advanced settings namespace (`psN....`, `joy....`, `az....`): if it is not in this version's
/// table, it is from another version of the app.
fn is_in_advanced_namespace(key: &str) -> bool {
    if key.starts_with("joy.") || key.starts_with("az.") {
        return true;
    }
    let Some(rest) = key.strip_prefix("ps") else {
        return false;
    };
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    digits > 0 && rest[digits..].starts_with('.')
}

/// The rows (from 1) of a profile's `Preferences` sheets that are advanced settings: from this version's
/// table or from the advanced namespace. The validator ([`sheetfile`]) does not know those names or their
/// decimals, and those rows are not a problem of its.
pub(crate) fn advanced_rows(profile: &ProfileFile) -> Vec<usize> {
    profile
        .document
        .sheets
        .iter()
        .filter(|s| s.sheet_type == SheetType::Preferences)
        .flat_map(|s| &s.bindings)
        .filter(|b| find(&b.output).is_some() || is_in_advanced_namespace(&b.output))
        .map(|b| b.row)
        .collect()
}

impl AdvancedEditing {
    /// An empty edit with no changes: no own values.
    pub fn new() -> Self {
        Self::default()
    }

    /// Reads the own values from the rows of a profile's `Preferences` sheet: one `name,value` row per
    /// parameter of the table ([`params`]). The other rows (the QuadStick preferences) are not its concern.
    ///
    /// The edit comes out **clean**: what is read is what is saved. A row with a value that is not valid (out of range,
    /// not a number, not an integer...) is not an own value -- the parameter takes the general or the
    /// factory one, as on the controller -- and comes out as an error of **that** row in the report, without preventing reading
    /// the others. An empty value is "undefined". A key that is not from this version but is in the advanced
    /// namespace comes out as a warning and is not touched.
    ///
    /// **If a key repeats, the last row wins**, good or bad: if it is bad, that parameter goes back to
    /// its default (error of that row) and the value of an earlier row is not kept. The firmware will do the same.
    ///
    /// Reading is tolerant (decimal comma, `%`, `sí`...); putting those forms into the contract's canonical one is up to
    /// [`normalize_rows`], which is done on opening and importing.
    pub fn from_profile(profile: &ProfileFile) -> (Self, AdvancedReport) {
        let mut e = Self::new();
        let mut report = AdvancedReport::default();
        let rows: Vec<&Binding> = profile
            .document
            .sheets
            .iter()
            .filter(|s| s.sheet_type == SheetType::Preferences)
            .flat_map(|s| &s.bindings)
            .collect();
        // The last row of each table parameter: the only one that counts.
        let mut last: BTreeMap<&str, usize> = BTreeMap::new();
        for b in &rows {
            if let Some(d) = find(&b.output) {
                last.insert(d.key.as_str(), b.row);
            }
        }
        let mut views: BTreeSet<&str> = BTreeSet::new();
        for b in rows {
            // The value is taken from the grid, **raw**: `b.function` already comes trimmed with Unicode by `sheetfile`
            // and does not reveal a non-breaking space at the edge. Without the space and tab at the edges
            // (the only thing the firmware trims), "empty" means "no own value".
            let raw = b
                .row
                .checked_sub(1)
                .and_then(|f| profile.grid.get(f))
                .and_then(|f| f.get(1))
                .map_or("", String::as_str);
            let (key, value) = (b.output.as_str(), raw.trim_matches([' ', '\t']));
            let note = |reason: AdvancedReason| AdvancedRow {
                row: b.row,
                key: key.to_owned(),
                reasons: vec![reason],
            };
            let Some(d) = find(key) else {
                if is_in_advanced_namespace(key) {
                    report.warnings.push(note(AdvancedReason::UnknownSetting));
                }
                continue;
            };
            if !views.insert(d.key.as_str()) {
                report.warnings.push(note(AdvancedReason::RepeatedKey));
            }
            if last.get(d.key.as_str()) != Some(&b.row) || value.is_empty() {
                // A repeated row that is not the last one does not count; an empty one is "undefined".
                continue;
            }
            match read_value(d, raw) {
                Ok(v) => {
                    e.own.insert(d.key.clone(), v);
                    // A threshold strictly between 0 and 1 looks like a fraction (0.12) and not a percentage (12).
                    if threshold_parts(&d.key).is_some() && v > 0.0 && v < 1.0 {
                        report
                            .warnings
                            .push(note(AdvancedReason::LooksLikeFraction {
                                value: text_of(v),
                                percent: text_of(round(v * 100.0, 6)),
                            }));
                    }
                    // "1.200" or "1,200" (Spanish-locale Excel writes thousands like that) is only ambiguous where both
                    // readings are valid, that is, where a thousand fits in the range. There the parameter is an integer and it is an error
                    // (`read_value`); in a decimal (`joy.expo` = 1.125, the full scale, a percentage) a thousand does not
                    // fit and it is read as is. A test makes sure no decimal reaches a thousand.
                }
                Err(reason) => report.errors.push(note(reason)),
            }
        }
        report.loaded = e.own.len();
        e.clear();
        (e, report)
    }

    /// Writes to `profile` what this edit changes relative to `before` (the own values there were when
    /// reading): one row per new or changed value -- the last row of that key is rewritten, or one is added at the
    /// end of the `Preferences` sheet, which is created if there is none -- and, for each reset key, all
    /// its rows are removed, also those that were not valid (and the sheet, if it is left without rows). The rest of the profile
    /// is not touched. Returns `None` if there is nothing to change.
    ///
    /// `own_sheet` says whether the `Preferences` sheet belongs to the app: only then is it removed when it is left without
    /// rows. It gives, along with the profile, whether the sheet belongs to the app **after** writing (this call creates it).
    pub(crate) fn write_to(
        &self,
        profile: &ProfileFile,
        before: &Self,
        own_sheet: bool,
    ) -> Result<Option<(ProfileFile, bool)>, ProfileError> {
        let mut copy = profile.clone();
        let mut done = false;
        let mut own = own_sheet;
        for d in params() {
            let (a, n) = (before.own.get(&d.key), self.own.get(&d.key));
            match n {
                Some(&v) if a != n => {
                    own |= set_row(&mut copy, d, v)?;
                    done = true;
                }
                Some(_) => {}
                None if a != n || self.purge.contains(&d.key) => {
                    done |= remove_rows(&mut copy, d, own);
                }
                None => {}
            }
        }
        Ok(done.then_some((copy, own)))
    }

    /// The own values, by key.
    pub(crate) fn own_values(&self) -> &BTreeMap<String, f64> {
        &self.own
    }

    /// Sets `base` as what is saved (to mark what differs from it).
    #[must_use]
    pub(crate) fn with_base(mut self, base: BTreeMap<String, f64>) -> Self {
        self.base_own = base;
        self
    }

    /// Sets a parameter's own value, or with `None` resets it (it is left undefined: the
    /// general or factory one applies). `prefs` are the general values from `prefs.csv`, which count
    /// for the order of the thresholds.
    ///
    /// Fails, changing nothing, if the key is not one the app edits
    /// ([`ProfileError::UnknownPreference`]), if the value is out of range
    /// ([`ProfileError::SettingOutOfRange`]), is not an integer or a 0 or 1 where required
    /// ([`ProfileError::InvalidSetting`]) or if it leaves the release, the soft threshold, the hard
    /// one and the maximum of a sensor and a direction in the wrong order, with the **effective** values
    /// ([`ProfileError::Order`]). Only the order of the pairs that the change moves is checked: a
    /// setting that already came in the wrong order does not prevent fixing it step by step.
    pub fn set(
        &mut self,
        key: &str,
        value: Option<f64>,
        prefs: &GeneralPrefs,
    ) -> Result<(), ProfileError> {
        let d = find(key).ok_or_else(|| ProfileError::UnknownPreference(key.trim().to_owned()))?;
        if let Some(v) = value {
            check_value(d, v)?;
        }
        if self.own.get(&d.key).copied() == value {
            if value.is_none() {
                // Resetting what has no own value removes, if there is one, the row that was not valid.
                self.purge.insert(d.key.clone());
            }
            return Ok(());
        }
        let mut after = self.clone();
        match value {
            Some(v) => {
                after.purge.remove(&d.key);
                after.own.insert(d.key.clone(), v)
            }
            None => {
                after.purge.insert(d.key.clone());
                after.own.remove(&d.key)
            }
        };
        if let Some((n, dir, _)) = threshold_parts(&d.key) {
            self.check_change(&after, prefs, prefs, n, dir)?;
        }
        *self = after;
        Ok(())
    }

    /// Changes at once the thresholds (release, soft, hard and maximum) of a sensor and a direction: the
    /// values given (the rest is not touched). It is **all or nothing**: each value is checked (range) and that
    /// the **effective** chain that results (with the general ones from `prefs.csv`) is entirely well ordered;
    /// if anything fails none changes. It serves to reorder a chain that value by value could not be
    /// changed, and for presets.
    ///
    /// Fails if the sensor does not exist (1 to 4), if no value is given or if some value is not valid.
    pub fn set_thresholds(
        &mut self,
        sensor: u8,
        direction: Direction,
        values: &AdvancedThresholds,
        prefs: &GeneralPrefs,
    ) -> Result<(), ProfileError> {
        self.set_chains(&[(sensor, direction, *values)], prefs)
    }

    /// Several threshold chains at once, all or nothing ([`AdvancedEditing::set_thresholds`]).
    pub fn set_chains(
        &mut self,
        changes: &[(u8, Direction, AdvancedThresholds)],
        prefs: &GeneralPrefs,
    ) -> Result<(), ProfileError> {
        let mut after = self.clone();
        for (sensor, direction, values) in changes {
            check_sensor(*sensor)?;
            let new_ones = [
                (Threshold::Release, values.release),
                (Threshold::Soft, values.soft),
                (Threshold::Hard, values.hard),
                (Threshold::Maximum, values.max),
            ];
            if new_ones.iter().all(|(_, v)| v.is_none()) {
                return Err(ProfileError::InvalidSetting(
                    SettingReason::NoThresholdValue {
                        sensor: *sensor,
                        direction: *direction,
                    },
                ));
            }
            for (threshold, value) in new_ones {
                let Some(v) = value else { continue };
                let d =
                    find(&key_of(*sensor, *direction, threshold)).expect("the key is in the table");
                check_value(d, v)?;
                after.purge.remove(&d.key);
                after.own.insert(d.key.clone(), v);
            }
        }
        for (sensor, direction, _) in changes {
            let o = after.command_of(*sensor, *direction, prefs);
            if let Some(m) = minimum_failure(*sensor, *direction, &o) {
                return Err(ProfileError::Order(m));
            }
            for i in 0..3 {
                if let Some(m) = command_failure(*sensor, *direction, i, &o) {
                    return Err(ProfileError::Order(m));
                }
            }
        }
        *self = after;
        Ok(())
    }

    /// Whether [`AdvancedEditing::set_chains`] with these `changes` **would overwrite** something already edited: some threshold that the
    /// change states (the `None`s do not count) today has an own value **different** from the one it would be given. An equal own
    /// value is not lost, a threshold without an own value has nothing to lose, and a bad row
    /// ([`AdvancedReport::errors`]) is not an edited value. A sensor that does not exist overwrites nothing (the failure is
    /// `set_chains`'s, not this question's).
    pub fn would_overwrite_values(&self, changes: &[(u8, Direction, AdvancedThresholds)]) -> bool {
        changes.iter().any(|(sensor, direction, values)| {
            [
                (Threshold::Release, values.release),
                (Threshold::Soft, values.soft),
                (Threshold::Hard, values.hard),
                (Threshold::Maximum, values.max),
            ]
            .into_iter()
            .any(|(threshold, new_value)| {
                let Some(new_value) = new_value else {
                    return false;
                };
                self.own
                    .get(&key_of(*sensor, *direction, threshold))
                    .is_some_and(|current| (current - new_value).abs() > EPS)
            })
        })
    }

    /// Resets what `scope` says: a value ([`AdvancedEditing::set`] with `None`, which can
    /// give an order error), a group (it does not fail, except for a sensor that does not exist) or everything (all the own
    /// values).
    pub fn reset(&mut self, scope: &ResetScope, prefs: &GeneralPrefs) -> Result<(), ProfileError> {
        match scope {
            ResetScope::Group(g) => {
                g.check()?;
                self.reset_group(*g);
                Ok(())
            }
            ResetScope::Key(k) => self.set(k, None, prefs),
            ResetScope::All(true) => {
                self.own.clear();
                self.purge.extend(params().iter().map(|d| d.key.clone()));
                Ok(())
            }
            ResetScope::All(false) => Err(ProfileError::InvalidSetting(
                SettingReason::ResetAllNeedsTrue,
            )),
        }
    }

    /// Resets all the parameters of a group: they are left undefined. It never fails (a sensor that does not exist has nothing to reset;
    /// [`AdvancedEditing::reset`] does report it).
    pub fn reset_group(&mut self, group: Group) {
        for d in params().iter().filter(|d| d.group == group) {
            self.own.remove(&d.key);
            self.purge.insert(d.key.clone());
        }
    }

    /// A parameter's own value, if defined.
    pub fn own_value(&self, key: &str) -> Option<f64> {
        self.own.get(&find(key)?.key).copied()
    }

    /// The **profile's** value: the own one, otherwise the general one from `prefs.csv` and, otherwise, the factory one. It is the one
    /// a controller that reads this setting's row would apply and the one that is checked (range, order of the thresholds) and
    /// saved. ⚠️ **It is not what today's v1 controller uses** if [`controller_applies`] is `false` (the 58 settings): for that
    /// there is [`Self::value_on_controller`]. `None` if the key is not a parameter's.
    pub fn effective_value(&self, key: &str, prefs: &GeneralPrefs) -> Option<f64> {
        self.resolve(find(key)?, prefs).map(|(v, _)| v)
    }

    /// Where the profile's effective value comes from. `None` if the key is not a parameter's.
    pub fn origin(&self, key: &str, prefs: &GeneralPrefs) -> Option<Origin> {
        self.resolve(find(key)?, prefs).map(|(_, o)| o)
    }

    /// The value **today's v1 controller** uses: the own one only if the controller reads its row ([`controller_applies`]); otherwise the
    /// general one from `prefs.csv` (which it does read, through the QuadStick keys) or the factory one. It is what the firmware's
    /// real `qs_load` reported in the verification. `None` if the key is not a parameter's.
    pub fn value_on_controller(&self, key: &str, prefs: &GeneralPrefs) -> Option<f64> {
        self.resolve_on_controller(find(key)?, prefs)
            .map(|(v, _)| v)
    }

    /// Where [`Self::value_on_controller`] comes from. `None` if the key is not a parameter's.
    pub fn origin_on_controller(&self, key: &str, prefs: &GeneralPrefs) -> Option<Origin> {
        self.resolve_on_controller(find(key)?, prefs)
            .map(|(_, o)| o)
    }

    /// What the thresholds (release, soft, hard and maximum) are worth in kPa: the effective % times the
    /// sensor's effective full scale (`psN.fs`) divided by 100. `None` if the key is not a
    /// threshold's. Rounded to 6 decimals.
    pub fn equivalent_kpa(&self, key: &str, prefs: &GeneralPrefs) -> Option<f64> {
        let d = find(key)?;
        let (n, _, _) = threshold_parts(&d.key)?;
        let pct = self.resolve(d, prefs)?.0;
        let fs = self.effective_value(&format!("ps{n}.fs"), prefs)?;
        Some(round(pct * fs / 100.0, 6))
    }

    /// What the v1 controller uses: like [`Self::resolve`], except that the own value only counts if the controller reads its row.
    fn resolve_on_controller(&self, d: &ParamDef, prefs: &GeneralPrefs) -> Option<(f64, Origin)> {
        if controller_applies(&d.key) {
            return self.resolve(d, prefs);
        }
        Some(
            prefs
                .from(d)
                .map_or((d.default_value, Origin::Factory), |v| (v, Origin::General)),
        )
    }

    fn resolve(&self, d: &ParamDef, prefs: &GeneralPrefs) -> Option<(f64, Origin)> {
        if let Some(&v) = self.own.get(&d.key) {
            return Some((v, Origin::Own));
        }
        if let Some(v) = prefs.from(d) {
            return Some((v, Origin::General));
        }
        Some((d.default_value, Origin::Factory))
    }

    /// There are unsaved changes: what is there is not what was last read or saved.
    pub fn is_dirty(&self) -> bool {
        self.own != self.base_own
    }

    /// What is there becomes what is saved.
    pub fn clear(&mut self) {
        self.base_own.clone_from(&self.own);
        self.purge.clear();
    }

    /// Throws the changes away: goes back to what was last read or saved.
    pub fn discard(&mut self) {
        self.own.clone_from(&self.base_own);
        self.purge.clear();
    }

    /// How many parameters have an own value.
    pub fn defined(&self) -> usize {
        self.own.len()
    }

    // ------------------------------------------------------------------------- the order

    /// The four effective values of a sensor and a direction: release, soft, hard and maximum.
    fn command_of(&self, n: u8, d: Direction, prefs: &GeneralPrefs) -> [f64; 4] {
        Threshold::ALL.map(|u| {
            self.effective_value(&key_of(n, d, u), prefs)
                .unwrap_or_default()
        })
    }

    /// Checks that going from `self` (with the general `before`) to `after` (with `general_prefs`)
    /// leaves the thresholds of sensor `n` and direction `d` well ordered, looking only at the pairs that
    /// the change moves.
    fn check_change(
        &self,
        after: &Self,
        prefs_before: &GeneralPrefs,
        prefs_after: &GeneralPrefs,
        n: u8,
        d: Direction,
    ) -> Result<(), ProfileError> {
        let a = self.command_of(n, d, prefs_before);
        let b = after.command_of(n, d, prefs_after);
        // The effective soft one, at least the firmware's minimum (only if the change moves it).
        if (a[1] - b[1]).abs() >= EPS
            && let Some(m) = minimum_failure(n, d, &b)
        {
            return Err(ProfileError::Order(m));
        }
        for i in 0..3 {
            if (a[i] - b[i]).abs() < EPS && (a[i + 1] - b[i + 1]).abs() < EPS {
                continue;
            }
            if let Some(m) = command_failure(n, d, i, &b) {
                return Err(ProfileError::Order(m));
            }
        }
        Ok(())
    }

    /// Like [`AdvancedEditing::set`] for a change in the **general** values (`prefs.csv`):
    /// fails if going from `before` to `after` leaves the thresholds of some sensor and
    /// direction in the wrong order (the pairs the change moves). The edit does not change.
    pub fn check_general_prefs_change(
        &self,
        before: &GeneralPrefs,
        after: &GeneralPrefs,
    ) -> Result<(), ProfileError> {
        for n in 1..=SENSORS {
            for d in [Direction::Puff, Direction::Sip] {
                self.check_change(self, before, after, n, d)?;
            }
        }
        Ok(())
    }

    /// All the badly ordered thresholds there are now, with the effective values, as data (the screen writes
    /// them). Empty if everything is well ordered.
    pub fn order_reasons(&self, prefs: &GeneralPrefs) -> Vec<OrderReason> {
        let mut v = Vec::new();
        for n in 1..=SENSORS {
            for d in [Direction::Puff, Direction::Sip] {
                let o = self.command_of(n, d, prefs);
                v.extend(minimum_failure(n, d, &o));
                for i in 0..3 {
                    v.extend(command_failure(n, d, i, &o));
                }
            }
        }
        v
    }

    /// [`AdvancedEditing::order_reasons`], each in one sentence in English: for the log.
    pub fn order_problems(&self, prefs: &GeneralPrefs) -> Vec<String> {
        self.order_reasons(prefs)
            .iter()
            .map(ToString::to_string)
            .collect()
    }

    /// Fails if some threshold is badly ordered ([`AdvancedEditing::order_reasons`]), with the
    /// first one.
    pub fn check_order(&self, prefs: &GeneralPrefs) -> Result<(), ProfileError> {
        match self.order_reasons(prefs).into_iter().next() {
            Some(reason) => Err(ProfileError::Order(reason)),
            None => Ok(()),
        }
    }

    // ------------------------------------------------------------------------- the view

    /// What the screen shows: the groups with their parameters, the own value, the effective one, where it
    /// comes from and, for the thresholds, their kPa equivalent.
    pub fn view(&self, prefs: &GeneralPrefs) -> Vec<GroupView> {
        groups()
            .into_iter()
            .map(|group| GroupView {
                group,
                params: params()
                    .iter()
                    .filter(|d| d.group == group)
                    .map(|d| {
                        let (effective, origin) = self
                            .resolve(d, prefs)
                            .unwrap_or((d.default_value, Origin::Factory));
                        let (on_controller, origin_on_controller) = self
                            .resolve_on_controller(d, prefs)
                            .unwrap_or((d.default_value, Origin::Factory));
                        ParamView {
                            key: d.key.clone(),
                            code: d.code,
                            direction: d.direction,
                            unit: d.unit.clone(),
                            kind: d.kind,
                            min: d.min,
                            max: d.max,
                            step: d.step,
                            default_value: d.default_value,
                            own: self.own.get(&d.key).copied(),
                            saved: self.base_own.get(&d.key).copied(),
                            effective,
                            origin,
                            controller_applies: controller_applies(&d.key),
                            on_controller,
                            origin_on_controller,
                            kpa: self.equivalent_kpa(&d.key, prefs),
                        }
                    })
                    .collect(),
            })
            .collect()
    }
}

/// The effective soft threshold of `o` (`[release, soft, hard, maximum]`) drops below [`MIN_SOFT_THRESHOLD`]:
/// the release is half the soft one and needs a point of margin, so the controller could not satisfy it.
fn minimum_failure(n: u8, d: Direction, o: &[f64; 4]) -> Option<OrderReason> {
    if o[1] + EPS >= f64::from(MIN_SOFT_THRESHOLD) {
        return None;
    }
    Some(OrderReason::AdvancedSoftBelowMinimum {
        sensor: n,
        direction: d,
        value: text_of(o[1]),
        minimum: MIN_SOFT_THRESHOLD,
    })
}

/// Pair `i` of `[release, soft, hard, maximum]` (0: release/soft, 1: soft/hard, 2:
/// hard/maximum) does not leave the gap of [`FIRMWARE_GAP`] points, or the maximum exceeds 100.
fn command_failure(n: u8, d: Direction, i: usize, o: &[f64; 4]) -> Option<OrderReason> {
    let (smaller, larger) = (Threshold::ALL[i], Threshold::ALL[i + 1]);
    if o[i] + FIRMWARE_GAP <= o[i + 1] + EPS {
        return None;
    }
    Some(OrderReason::AdvancedNotBelow {
        sensor: n,
        direction: d,
        lower: smaller,
        lower_value: text_of(o[i]),
        upper: larger,
        upper_value: text_of(o[i + 1]),
    })
}

/// The English sentence of each reason, for the log ([`crate::reasons`]); the screen writes its own.
impl std::fmt::Display for OrderReason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let soft_minimum = |f: &mut std::fmt::Formatter<'_>, who: &str, value: &str| {
            write!(
                f,
                "{who} ({value}) must be {MIN_SOFT_THRESHOLD} % or more: the release is half of the soft one and needs a point of margin below it"
            )
        };
        let percent = |v: &str| format!("{v} %");
        match self {
            Self::SoftBelowMinimum { chain, value, .. } => soft_minimum(
                f,
                &format!("The soft threshold {}", chain.text()),
                &format!("{value} %"),
            ),
            Self::NotBelow {
                chain,
                lower,
                lower_value,
                upper,
                upper_value,
                gap,
            } => {
                let from = match lower {
                    Threshold::Release => "The release",
                    Threshold::Soft => "The soft threshold",
                    Threshold::Hard => "The hard threshold",
                    Threshold::Maximum => "The maximum",
                };
                let against = match upper {
                    Threshold::Release => "the release",
                    Threshold::Soft => "the soft one",
                    Threshold::Hard => "the hard one",
                    Threshold::Maximum => "the maximum",
                };
                write!(
                    f,
                    "{from} {} ({lower_value}) must stay at least {gap} points below {against} ({upper_value})",
                    chain.text()
                )
            }
            Self::AdvancedSoftBelowMinimum {
                sensor,
                direction,
                value,
                ..
            } => soft_minimum(
                f,
                &format!(
                    "The soft threshold for {} on the {}",
                    direction.text(),
                    tube_name(*sensor)
                ),
                &percent(value),
            ),
            Self::AdvancedNotBelow {
                sensor,
                direction,
                lower,
                lower_value,
                upper,
                upper_value,
            } => {
                let cap = {
                    let t = lower.with_article();
                    let mut c = t.chars();
                    c.next().map_or_else(String::new, |p| {
                        p.to_uppercase().collect::<String>() + c.as_str()
                    })
                };
                write!(
                    f,
                    "{cap} for {} on the {} ({}) must stay at least 1 point below {} ({})",
                    direction.text(),
                    tube_name(*sensor),
                    percent(lower_value),
                    upper.with_article(),
                    percent(upper_value),
                )
            }
            Self::Chain { problem } => f.write_str(&problem.text()),
        }
    }
}

impl std::fmt::Display for SettingReason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SensorOutOfRange { n, max } => {
                write!(f, "sensor {n} does not exist: they are 1 to {max}")
            }
            Self::NoThresholdValue { sensor, direction } => write!(
                f,
                "no value was given for the thresholds for {} on the {}",
                direction.text(),
                tube_name(*sensor)
            ),
            Self::ResetAllNeedsTrue => f.write_str(
                "\"all\" is only valid with true: to reset everything it has to be asked for that way",
            ),
            Self::Value { key, reason } => f.write_str(&reason.text(key)),
        }
    }
}

/// The English sentence of [`ProfileError::SettingOutOfRange`], for the log: the setting's full name and the values
/// with its unit, from the parameter table by `key`.
pub(crate) fn out_of_range_text(key: &str, value: &str, min: &str, max: &str) -> String {
    let d = find(key);
    let name = d.map_or_else(|| key.to_owned(), ParamDef::full_name);
    let with = |v: &str| d.map_or_else(|| v.to_owned(), |d| d.with_text_unit(v));
    format!(
        "{} is not valid for \"{name}\": it must be between {} and {}",
        with(value),
        with(min),
        with(max)
    )
}

// ----------------------------------------------------------------------- reading a value

/// Checks that `v` is valid for the parameter: finite, within range and of its kind.
fn check_value(d: &ParamDef, v: f64) -> Result<(), ProfileError> {
    match value_reason(d, v) {
        None => Ok(()),
        Some(AdvancedReason::OutOfRange { .. }) => Err(ProfileError::SettingOutOfRange {
            key: d.key.clone(),
            value: text_of(v),
            min: text_of(d.min),
            max: text_of(d.max),
        }),
        Some(m) => Err(ProfileError::InvalidSetting(SettingReason::Value {
            key: d.key.clone(),
            reason: m,
        })),
    }
}

/// Why `v` is not a valid value for `d` (not finite, out of range, not an integer, or not 0 or 1); `None` if it is.
fn value_reason(d: &ParamDef, v: f64) -> Option<AdvancedReason> {
    if !v.is_finite() {
        return Some(AdvancedReason::NotFinite);
    }
    if v < d.min - EPS || v > d.max + EPS {
        return Some(AdvancedReason::OutOfRange {
            value: text_of(v),
            min: text_of(d.min),
            max: text_of(d.max),
        });
    }
    match d.kind {
        ParamKind::Integer if v.fract() != 0.0 => Some(AdvancedReason::NotInteger),
        ParamKind::Boolean if v != 0.0 && v != 1.0 => Some(AdvancedReason::NotZeroOrOne),
        _ => None,
    }
}

/// Digits in groups of three separated by comma or dot: `1,000`, `10.000`, `1,000,000`.
fn looks_like_thousands(t: &str) -> bool {
    let groups: Vec<&str> = t.split([',', '.']).collect();
    let digits = |g: &str| !g.is_empty() && g.bytes().all(|b| b.is_ascii_digit());
    groups.len() >= 2
        && digits(groups[0])
        && groups[0].len() <= 3
        && groups[1..].iter().all(|g| g.len() == 3 && digits(g))
}

/// The space at a cell edge that `str::trim` (and the `sheetfile` reader) strip and the firmware does **not**:
/// `qs_csv.c` trims from each cell only the space and the tab, so with a non-breaking space
/// (U+00A0), an ideographic one, a form feed... before or after, the value is not a number for the controller (the
/// criterion is that trimming only space and tab does not match Unicode trimming). It gives the character and
/// whether it is at the start of the cell (`true`) or at the end; `None` if the cell has none.
pub(crate) fn space_firmware_does_not_trim(cell: &str) -> Option<(char, bool)> {
    let from_firmware = cell.trim_matches([' ', '\t']);
    if from_firmware.trim().len() == from_firmware.len() {
        return None;
    }
    let first = from_firmware.chars().next()?;
    if first.is_whitespace() {
        Some((first, true))
    } else {
        from_firmware.chars().next_back().map(|c| (c, false))
    }
}

/// How a space is named in a message: the non-breaking one, which is the one that sneaks in most (Excel, the web), by its
/// name; the others, by their code.
pub(crate) fn space_name(c: char) -> String {
    match c {
        '\u{a0}' => "a non-breaking space (U+00A0)".to_owned(),
        _ => format!("a whitespace character (U+{:04X})", u32::from(c)),
    }
}

/// Reads a cell's value: accepts the decimal comma (`0,4`), the `%` after a percentage and, in
/// the yes/no ones, `0`, `1`, `sí`, `no`, `true` and `false`.
///
/// **Strict about the edge space**: it receives the **raw** cell and fails if it carries
/// one the firmware does not trim ([`space_firmware_does_not_trim`]); the space and the tab are
/// accepted, and [`normalize_rows`] removes them.
fn read_value(d: &ParamDef, cell: &str) -> Result<f64, AdvancedReason> {
    if let Some((c, at_start)) = space_firmware_does_not_trim(cell) {
        return Err(AdvancedReason::ValueEdgeSpace {
            code_point: u32::from(c),
            at_start,
        });
    }
    // Without an odd space at the edges, Unicode trimming is the firmware's.
    let text = cell.trim();
    // An integer with a comma or dot and three digits after it ("1,000", "1.300") is ambiguous: a thousand, or one with three
    // decimals? It is not guessed.
    if d.kind == ParamKind::Integer && looks_like_thousands(text) {
        return Err(AdvancedReason::AmbiguousThousands {
            text: text.to_owned(),
            digits: text.replace([',', '.'], ""),
        });
    }
    let mut t = text.to_lowercase();
    if d.unit == "%" {
        t = t.trim_end_matches('%').trim().to_owned();
    }
    if t.contains(',') && !t.contains('.') {
        t = t.replace(',', ".");
    }
    let v = match (d.kind, t.as_str()) {
        (ParamKind::Boolean, "no" | "false") => 0.0,
        (ParamKind::Boolean, "si" | "sí" | "true") => 1.0,
        _ => t.parse::<f64>().map_err(|_| AdvancedReason::NotANumber {
            text: text.to_owned(),
        })?,
    };
    match value_reason(d, v) {
        Some(m) => Err(m),
        None => Ok(v),
    }
}

/// The text of a profile with its advanced-settings rows in canonical form ([`normalize_rows`]), as
/// the app would write it: it serves to know whether two copies of a profile differ only in form.
pub fn canonical_profile(text: &str) -> String {
    let mut profile = ProfileFile::load(text);
    normalize_rows(&mut profile, false);
    profile.to_csv_text()
}

/// Whether a cell's value is already in the contract's canonical form (`PROTOCOL.md` §6.1): a decimal that
/// meets the strict grammar the engine reads, or, for integers and yes/no, only digits.
fn value_already_canonical(d: &ParamDef, cell: &str, v: f64) -> bool {
    match d.kind {
        ParamKind::Decimal => is_strict_decimal(cell),
        ParamKind::Integer | ParamKind::Boolean => cell == text_of(v),
    }
}

/// The contract's grammar for a decimal: optional sign, digits and, at most, a dot with more digits
/// (`[+-]?(\d+(\.\d*)?|\.\d+)`), and nothing else: no spaces, no exponent (`1e-1`), no `0x10`, no `inf`/`nan`.
fn is_strict_decimal(t: &str) -> bool {
    let t = t.strip_prefix(['+', '-']).unwrap_or(t);
    let (whole, fraction) = t.split_once('.').unwrap_or((t, ""));
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    digits(whole) && digits(fraction) && !(whole.is_empty() && fraction.is_empty())
}

/// Puts into **canonical form** (lower-case name, decimals with a dot, no `%`, yes/no as 1/0) the rows of
/// the app's 58 keys in the `Preferences` sheets of `profile`, and collapses repeated ones leaving the last
///. It does so on opening a profile and on importing it, so that what goes to the controller and to disk is already canonical: the
/// contract with the firmware (`PROTOCOL.md` §6.1) does not have to tolerate any of this.
///
/// A row with a value that is not valid is not touched (nor its name): it is an error of that row, and the controller does with it
/// the same as the app, go back to the default. Rows that are not the app's are not touched either.
///
/// `strict` says what it does with a value that carries at an edge a space the firmware does not trim (U+00A0...,
/// [`space_firmware_does_not_trim`]): on **opening** (`true`) the file is read as it is on the controller or on
/// disk, so that row is a bad row and is not touched (the reading reports it as an error); on **importing** (`false`)
/// the file is rewritten to canonical form, and the space is removed like any other excess one, with its note.
///
/// It gives one note per parameter that changed, with the row it gets in the **already normalised text**.
pub(crate) fn normalize_rows(profile: &mut ProfileFile, strict: bool) -> Vec<AdvancedRow> {
    let mut by_key: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for b in profile
        .document
        .sheets
        .iter()
        .filter(|s| s.sheet_type == SheetType::Preferences)
        .flat_map(|s| &s.bindings)
    {
        if let Some(d) = find(&b.output) {
            by_key.entry(d.key.clone()).or_default().push(b.row);
        }
    }
    let mut write: Vec<(usize, usize, String)> = Vec::new();
    let mut remove: Vec<usize> = Vec::new();
    let mut notes: Vec<(String, Vec<AdvancedReason>)> = Vec::new();
    for (key, rows) in &by_key {
        let d = find(key).expect("the key is in the table");
        let (&last, previous) = rows.split_last().expect("at least one row");
        let mut reasons: Vec<AdvancedReason> = Vec::new();
        if !previous.is_empty() {
            remove.extend_from_slice(previous);
            reasons.push(AdvancedReason::RepeatedRows { count: rows.len() });
        }
        let cells = &profile.grid[last - 1];
        let name = cells.first().map_or("", String::as_str);
        let value = cells.get(1).map_or("", String::as_str);
        // Strict: the raw cell, and an odd space at an edge leaves it as it is (bad row). Tolerant: trimmed.
        let read_back = read_value(d, if strict { value } else { value.trim() });
        if !value.trim().is_empty()
            && let Ok(v) = read_back
        {
            if name != d.key {
                write.push((last, 0, d.key.clone()));
                reasons.push(if name.trim() == d.key {
                    AdvancedReason::NameHadSpaces
                } else {
                    AdvancedReason::NameSavedAs {
                        name: name.trim().to_owned(),
                    }
                });
            }
            if !value_already_canonical(d, value, v) {
                let new_value = text_of(v);
                reasons.push(if value.trim() == new_value {
                    AdvancedReason::ValueHadSpaces
                } else {
                    AdvancedReason::ValueSavedAs {
                        value: value.trim().to_owned(),
                        saved: new_value.clone(),
                    }
                });
                write.push((last, 1, new_value));
            }
        }
        // The `Units` and `Description` columns as the app wrote them in Spanish until 2026-11-11 go to English (D-2, D-5,
        // N-2). Neither the app nor the controller reads them, so the value is the same and there is nothing to tell the
        // person: no note. Like the rest of this function, it is done in memory; the disk only changes on saving.
        if let Some(new_one) = cells.get(2).and_then(|u| {
            OLD_UNITS
                .iter()
                .find(|(old, new_one)| *new_one == d.unit && u.trim() == *old)
                .map(|(_, new_one)| *new_one)
        }) {
            write.push((last, 2, new_one.to_owned()));
        }
        if cells
            .get(3)
            .is_some_and(|t| t.trim() == d.code.old_description())
        {
            write.push((last, 3, d.description.clone()));
        }
        if !reasons.is_empty() {
            notes.push((key.clone(), reasons));
        }
    }
    for (row, column, text) in write {
        profile.set_cell(row, column, text);
    }
    if !remove.is_empty() {
        remove.sort_unstable();
        profile.delete_rows(&remove);
    }
    let mut notes: Vec<AdvancedRow> = notes
        .into_iter()
        .map(|(key, reasons)| AdvancedRow {
            row: last_row_of(profile, &key).unwrap_or(0),
            key,
            reasons,
        })
        .collect();
    notes.sort_by_key(|n| n.row);
    notes
}

/// The row (from 1) of the last row of key `key` of the table in the `Preferences` sheets of `profile`:
/// the one that counts.
pub(crate) fn last_row_of(profile: &ProfileFile, key: &str) -> Option<usize> {
    let d = find(key)?;
    rows_of(profile, d).last().map(|&(_, row)| row)
}

// ------------------------------------------------------------- writing to the Preferences sheet

/// The captions of the `Preferences` sheet the app creates, in the third of its rows.
const CAPTIONS: [&str; 4] = ["Preference", "Value", "Units", "Description"];

/// The rows (from 1) of the `Preferences` sheets whose key is `d`'s.
fn rows_of(profile: &ProfileFile, d: &ParamDef) -> Vec<(usize, usize)> {
    profile
        .document
        .sheets
        .iter()
        .enumerate()
        .filter(|(_, s)| s.sheet_type == SheetType::Preferences)
        .flat_map(|(i, s)| s.bindings.iter().map(move |b| (i, b)))
        .filter(|(_, b)| find(&b.output).is_some_and(|x| x.key == d.key))
        .map(|(i, b)| (i, b.row))
        .collect()
}

/// The profile's first `Preferences` sheet, or a new one at the end if it has none (separated from the previous one by a
/// blank line, as the controller requires).
pub(crate) fn preferences_sheet(profile: &mut ProfileFile) -> Result<(usize, bool), ProfileError> {
    if let Some(i) = first_preferences_sheet(profile) {
        return Ok((i, false));
    }
    let already_blank = profile.grid.last().is_some_and(|f| is_blank_line(f));
    let created = if already_blank {
        profile.add_preferences_sheet()
    } else {
        profile.append_sheet_rows(&[
            vec!["Preferences".to_owned()],
            Vec::new(),
            CAPTIONS.map(str::to_owned).to_vec(),
        ])
    };
    created
        .map(|i| (i, true))
        .ok_or(ProfileError::UnreadableProfile(
            UnreadableReason::PreferencesSheetNotAdded,
        ))
}

/// The profile's first `Preferences` sheet: the one the app writes to.
pub(crate) fn first_preferences_sheet(profile: &ProfileFile) -> Option<usize> {
    profile
        .document
        .sheets
        .iter()
        .position(|s| s.sheet_type == SheetType::Preferences)
}

/// The `Preferences` sheet the app writes to has rows and **all** are the app's: it is its own, and it
/// can be removed when it is left without rows. A sheet that is empty from the start, or has some QuadStick row, is not;
/// nor one with a row that has something in it but no key (a note typed in column K, say), or with something of its own in
/// the three rows above them ([`has_the_apps_header`]): it would go with the sheet ([`remove_sheet`] removes it up to the
/// blank line that closes it).
pub(crate) fn app_only_sheet(profile: &ProfileFile) -> bool {
    first_preferences_sheet(profile).is_some_and(|i| {
        let sheet = &profile.document.sheets[i];
        let row = |r: usize| {
            profile
                .grid
                .get(r - 1)
                .map(Vec::as_slice)
                .unwrap_or_default()
        };
        let only_keyed_rows = (sheet.start_row + 3..=last_row(profile, i))
            .take_while(|&r| !is_blank_line(row(r)))
            .all(|r| has_no_text(row(r)) || sheet.bindings.iter().any(|b| b.row == r));
        !sheet.bindings.is_empty()
            && has_the_apps_header(profile, sheet.start_row)
            && only_keyed_rows
            && sheet.bindings.iter().all(|b| {
                find(&b.output).is_some() || crate::prefs::index_of_file_name(&b.output).is_some()
            })
    })
}

/// The first three rows of the `Preferences` sheet that starts at row `start` say nothing but what the app writes in them
/// ([`preferences_sheet`]): the keyword, nothing, and the captions. A note typed there, or a file name, is someone else's.
fn has_the_apps_header(profile: &ProfileFile, start: usize) -> bool {
    let written: [&[&str]; 3] = [&["Preferences"], &[], &CAPTIONS];
    written.iter().enumerate().all(|(i, texts)| {
        let row = profile.grid.get(start - 1 + i);
        row.is_none_or(|cells| {
            cells.iter().enumerate().all(|(col, cell)| {
                let cell = cell.trim();
                cell.is_empty() || texts.get(col).is_some_and(|t| t.eq_ignore_ascii_case(cell))
            })
        })
    })
}

/// The rows of the `Preferences` sheet the app writes to, from its keyword to the row before the next sheet (or the end of
/// the file); `None` if the profile has none. To know whether an edit changed that sheet.
pub(crate) fn preferences_rows(profile: &ProfileFile) -> Option<&[Vec<String>]> {
    first_preferences_sheet(profile).map(|i| {
        let until = last_row(profile, i);
        let from = profile.document.sheets[i]
            .start_row
            .saturating_sub(1)
            .min(until);
        &profile.grid[from..until]
    })
}

/// Sets the value of `d` in the profile: rewrites the last row of that key or adds one at the end of the sheet.
/// It says whether it had to **create** the `Preferences` sheet.
fn set_row(profile: &mut ProfileFile, d: &ParamDef, value: f64) -> Result<bool, ProfileError> {
    let text = text_of(value);
    let without_sheet = || ProfileError::UnreadableProfile(UnreadableReason::NoPreferencesSheet);
    if let Some(&(_, row)) = rows_of(profile, d).last() {
        profile.set_cell(row, 1, text);
        return Ok(false);
    }
    let (sheet, created) = preferences_sheet(profile)?;
    let row = profile.add_binding_row(sheet).ok_or_else(without_sheet)?;
    profile.set_cell(row, 0, d.key.clone());
    profile.set_cell(row, 1, text);
    Ok(created)
}

/// Removes all the rows of the key of `d` and says whether there were any. The `Preferences` sheet the app writes to
/// is removed whole if it is left without rows **and belongs to the app** (`own`): a sheet that is empty from the start, or with
/// QuadStick rows, is left.
fn remove_rows(profile: &mut ProfileFile, d: &ParamDef, own: bool) -> bool {
    let rows = rows_of(profile, d);
    if rows.is_empty() {
        return false;
    }
    let mut sheets: Vec<usize> = rows.iter().map(|&(h, _)| h).collect();
    sheets.sort_unstable();
    sheets.dedup();
    let numbers: Vec<usize> = rows.iter().map(|&(_, f)| f).collect();
    profile.delete_rows(&numbers);
    if own && let Some(first) = first_preferences_sheet(profile) {
        // From last to first: removing a sheet does not change the number of the earlier ones.
        for h in sheets.into_iter().rev() {
            if h == first && profile.document.sheets[h].bindings.is_empty() {
                remove_sheet(profile, h);
            }
        }
    }
    true
}

/// Removes the whole sheet `index`: from its title row to before the next sheet (with the blank
/// line that separated it from the previous one, if it is the last in the file and nothing follows it).
///
/// If rows that belong to no sheet (notes) follow the blank line that closes the sheet (the first one,
/// [`is_blank_line`], from the first data row, `start_row + 3`, as the firmware ends it), only up to that blank line is
/// removed and those rows are kept.
pub(crate) fn remove_sheet(profile: &mut ProfileFile, index: usize) {
    let first = profile.document.sheets[index].start_row;
    let until_next = last_row(profile, index);
    // Rows are numbered from 1: row `r` is `grid[r - 1]`. The title, the file name and the header rows
    // (`start_row` to `start_row + 2`) never close the sheet.
    let row = |r: usize| {
        profile
            .grid
            .get(r - 1)
            .map(Vec::as_slice)
            .unwrap_or_default()
    };
    let closing_blank = (first + 3..=until_next).find(|&r| is_blank_line(row(r)));
    let last = match closing_blank {
        Some(end) if (end + 1..=until_next).any(|r| !has_no_text(row(r))) => end,
        _ => until_next,
    };
    let mut from = first;
    if index + 1 == profile.document.sheets.len()
        && last == profile.grid.len()
        && from >= 2
        && is_blank_line(row(from - 1))
    {
        from -= 1;
    }
    let rows: Vec<usize> = (from..=last).collect();
    profile.delete_rows(&rows);
}

// -------------------------------------------------------------------------- the view

/// A group of parameters for the screen.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct GroupView {
    /// The screen writes the group's title from its catalog by this value (`groups.<kind>`).
    pub group: Group,
    pub params: Vec<ParamView>,
}

/// A parameter with its value, for the screen: what is in [`ParamDef`] plus what value it has and where
/// it comes from.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ParamView {
    pub key: String,
    /// What the parameter is: the screen takes its name and its description from its catalog (`params.<code>`).
    pub code: ParamCode,
    pub direction: Option<Direction>,
    pub unit: String,
    pub kind: ParamKind,
    pub min: f64,
    pub max: f64,
    pub step: f64,
    /// The factory value.
    pub default_value: f64,
    /// The value written in a profile row, or `None` if it is not defined.
    pub own: Option<f64>,
    /// The own value that is saved (the last read from the controller or saved), or `None` if there was none:
    /// it serves to mark what differs from what is saved and to undo a single change.
    pub saved: Option<f64>,
    /// The **profile's** value: the own one, otherwise the general one and, otherwise, the factory one. It is the one a controller that reads
    /// this setting would apply. ⚠️ If `controller_applies` is `false` **it is not what the connected controller uses**: that is `on_controller`.
    pub effective: f64,
    /// Where `effective` comes from.
    pub origin: Origin,
    /// Does the v1 controller read this setting's row? Today `false` for all 58: it is stored in the profile but the
    /// firmware does not apply it. It comes from the list of keys the firmware reads ([`KEYS_READ_BY_CONTROLLER_V1`]).
    pub controller_applies: bool,
    /// What the v1 controller really uses: the same as `effective` if `controller_applies`; otherwise, the general one from `prefs.csv` or the
    /// factory one (never the own one).
    pub on_controller: f64,
    /// Where `on_controller` comes from.
    pub origin_on_controller: Origin,
    /// For thresholds, what they are worth in kPa (read-only).
    pub kpa: Option<f64>,
}
