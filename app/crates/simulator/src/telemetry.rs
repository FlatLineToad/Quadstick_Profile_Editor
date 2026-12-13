//! Pressure levels, the factory profile and the telemetry sample (PROTOCOL.md §5). The virtual controller is filled in by the
//! profile engine (`engine.rs`).
//!
//! **Approximate and not a reference** (see the crate documentation): no delays, no
//! hysteresis, no proportional output. It serves to develop the interface and for the app
//! tests, not to say how the firmware behaves.

use std::collections::HashMap;

use protocol::{Fitted, JacksSample, PlugState, Telemetry};

/// Factory soft threshold, in % of full scale (`sip_puff_threshold_soft`).
const FACTORY_SOFT: f64 = 8.0;
/// Factory hard threshold, in % of full scale (`sip_puff_threshold`).
const FACTORY_HARD: f64 = 40.0;

// ------------------------------------------------------------------------- thresholds

/// The QuadStick preferences that the simulator reads for the levels: those a profile can carry in its
/// `Preferences` sheet and that override those of `prefs.csv`.
const SENSITIVITY: [&str; 6] = [
    "sip_puff_threshold_soft",
    "sip_puff_threshold",
    "sip_threshold_soft",
    "sip_threshold",
    "puff_threshold_soft",
    "puff_threshold",
];

/// The values of the `name,value,...` tables of the `Preferences` sheet of a controller CSV (`prefs.csv`, or
/// a profile that carries that sheet): skips everything up to the header row that starts with `Preference,` and
/// reads the rows that follow, up to the first blank line, which closes the sheet. Whatever is not a number
/// is ignored; if a name repeats, the last row wins.
fn read_table(bytes: Option<&[u8]>) -> HashMap<String, f64> {
    let mut values = HashMap::new();
    let Some(bytes) = bytes else {
        return values;
    };
    let text = String::from_utf8_lossy(bytes);
    let mut in_table = false;
    for line in text.lines() {
        if line.trim().is_empty() {
            in_table = false;
            continue;
        }
        if !in_table {
            in_table = line.trim_start().starts_with("Preference,");
            continue;
        }
        let mut cells = line.split(',');
        let name = cells.next().unwrap_or("").trim();
        if let Some(value) = cells.next().and_then(|v| v.trim().parse::<f64>().ok()) {
            values.insert(name.to_owned(), value);
        }
    }
    values
}

/// Soft and hard thresholds, in % of full scale, for each sensor and direction: `[sip,
/// puff]`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Thresholds {
    soft: [[f64; 2]; 4],
    hard: [[f64; 2]; 4],
}

impl Thresholds {
    /// Those of `prefs.csv`, with the **profile's** sensitivity on top (sensitivity is per game):
    /// `sip_puff_threshold_soft` and `sip_puff_threshold` for both directions and, if they are not 0,
    /// `sip_threshold_soft` / `sip_threshold` for sip and `puff_threshold_soft` / `puff_threshold` for
    /// puff (firmware 2373). The rows of those six preferences in the `Preferences` sheet of the active profile
    /// override those of `prefs.csv` (like `qs_load`); one that is not a number overrides nothing. On top go those that the
    /// active mode sets in its sheet (`sip_puff_threshold,normal,30`, from `Engine::sensitivity`), as the firmware applies
    /// them when it changes mode (`qs_apply_mode_prefs`). A value that is absent, not a number or not positive takes the
    /// factory value (8 and 40 %). They apply equally to the four sensors.
    pub(crate) fn from_prefs(
        prefs: Option<&[u8]>,
        profile: Option<&[u8]>,
        mode: &[(&str, f64)],
    ) -> Self {
        let mut v = read_table(prefs);
        for (name, value) in read_table(profile) {
            if SENSITIVITY.contains(&name.as_str()) {
                v.insert(name, value);
            }
        }
        for &(name, value) in mode {
            v.insert(name.to_owned(), value);
        }
        let positive = |key: &str| v.get(key).copied().filter(|x| x.is_finite() && *x > 0.0);
        let soft = positive("sip_puff_threshold_soft").unwrap_or(FACTORY_SOFT);
        let hard = positive("sip_puff_threshold").unwrap_or(FACTORY_HARD);
        let soft_values = [
            positive("sip_threshold_soft").unwrap_or(soft),
            positive("puff_threshold_soft").unwrap_or(soft),
        ];
        let hard_values = [
            positive("sip_threshold").unwrap_or(hard),
            positive("puff_threshold").unwrap_or(hard),
        ];
        Self {
            soft: [soft_values; 4],
            hard: [hard_values; 4],
        }
    }

    /// The thresholds in the `Preferences` sheet of the **active profile** take precedence, sensor by sensor and direction by
    /// direction, over the general ones: `psN.puff.soft` / `psN.puff.hard` and `psN.sip.soft` /
    /// `psN.sip.hard`, in % of full scale (N from 1 to 4). A key that is absent, empty, not a number
    /// or not positive leaves the general value. **The other rows of the sheet (the other advanced settings
    /// and the QuadStick preferences) are accepted and stored, but do not change the simulation.**
    #[must_use]
    pub(crate) fn with_profile(mut self, profile: Option<&[u8]>) -> Self {
        let v = read_table(profile);
        for sensor in 0..4 {
            for (direction, name) in ["sip", "puff"].into_iter().enumerate() {
                let own = |level: &str| {
                    v.get(&format!("ps{}.{name}.{level}", sensor + 1))
                        .copied()
                        .filter(|x| x.is_finite() && *x > 0.0)
                };
                if let Some(x) = own("soft") {
                    self.soft[sensor][direction] = x;
                }
                if let Some(x) = own("hard") {
                    self.hard[sensor][direction] = x;
                }
            }
        }
        self
    }

    /// Level of a pressure of sensor `sensor` (0 to 3) in % of signed full scale (+
    /// puff, − sip): ±1 on reaching the soft threshold, ±2 on reaching the hard one, 0 below.
    pub(crate) fn level(&self, sensor: usize, pct: f64) -> i8 {
        let direction = usize::from(pct > 0.0); // 0 sip, 1 puff
        let m = pct.abs();
        let n = if m >= self.hard[sensor][direction] {
            2
        } else if m >= self.soft[sensor][direction] {
            1
        } else {
            0
        };
        if pct < 0.0 { -n } else { n }
    }
}

// --------------------------------------------------------------------- factory profile

/// The factory profile the controller runs when it has none (`PROTOCOL.md` §6): the same
/// the firmware carries in `qs_run.c`. The triggers go to the centre and left-side tubes,
/// `A`/`B`/`X`/`Y` to the soft and hard gestures of the centre tube, and the joystick to the four
/// directions of the left stick.
pub(crate) const FACTORY_PROFILE: &str = "QuadStick Configuration,Version 1.5,,factory.csv\n\
    Profile Name,,Factory,,,,,,,,Comments\n\
    factory.csv,,,,,,,,,,\n\
    Xbox Outputs,Function,usb,,,,,,,,\n\
    left_trigger,normal,mp_left_sip,,,,,,,,\n\
    right_trigger,normal,mp_left_puff,,,,,,,,\n\
    A,normal,mp_center_puff_soft,,,,,,,,\n\
    B,normal,mp_center_puff,,,,,,,,\n\
    X,normal,mp_center_sip_soft,,,,,,,,\n\
    Y,normal,mp_center_sip,,,,,,,,\n\
    left_joy_left,normal,left,,,,,,,,\n\
    left_joy_right,normal,right,,,,,,,,\n\
    left_joy_up,normal,up,,,,,,,,\n\
    left_joy_down,normal,down,,,,,,,,\n";

// ---------------------------------------------------------------------------- sample

/// Rounds to `decimals` digits so that the lines come out clean (`0.62`, not
/// `0.6200000047683716`).
fn round(x: f64, decimals: i32) -> f32 {
    let k = 10f64.powi(decimals);
    ((x * k).round() / k) as f32
}

/// ADC counts with the sensor at rest: 2.5 V of an MPXV7002 powered at 5 V, which
/// is also the reference (`AVDD`), and the joystick centre.
const COUNTS_AT_REST: u16 = 2048;
/// Counts per kPa of an MPXV7002 at 5 V: 4096 counts / 5 V · 1.0 V/kPa (`COUNTS_PER_KPA` of
/// `firmware/core/board.h`).
const COUNTS_PER_KPA: f64 = 819.2;
/// What the ADC reads of the +3V3 reference (`REF_3V3`): ~0.649 of full scale.
const REF_3V3_COUNTS: u16 = 2658;

/// The ADC counts of a pressure sensor measuring `kpa`, without leaving the 12 bits.
fn pressure_counts(kpa: f64) -> u16 {
    let counts = (f64::from(COUNTS_AT_REST) + kpa * COUNTS_PER_KPA).round();
    // Clamped to 0..=4095: fits in a u16.
    counts.clamp(0.0, 4095.0) as u16
}

/// The pressure of sensor `i` (0 to 3) in kPa: what is not mounted measures 0.
fn kpa_of(fitted: &Fitted, pressure: &[f32; 4], i: usize) -> f64 {
    if fitted.ps[i] {
        f64::from(pressure[i])
    } else {
        0.0
    }
}

/// The pressure of sensor `i` (0 to 3) in % of its full scale, signed.
fn pct_of(fitted: &Fitted, fs_kpa: &[f32; 4], pressure: &[f32; 4], i: usize) -> f64 {
    if fs_kpa[i] > 0.0 {
        kpa_of(fitted, pressure, i) / f64::from(fs_kpa[i]) * 100.0
    } else {
        0.0
    }
}

/// The level of each sensor with these thresholds (those of the active mode).
pub(crate) fn levels(
    thresholds: &Thresholds,
    fitted: &Fitted,
    fs_kpa: &[f32; 4],
    pressure: &[f32; 4],
) -> [i8; 4] {
    std::array::from_fn(|i| thresholds.level(i, pct_of(fitted, fs_kpa, pressure, i)))
}

/// A telemetry sample with `t` at 0, the levels at 0 and the pad at rest (all three set by whoever emits it, with the
/// thresholds of the mode that is active at each sample). `mode` 1, which whoever emits it sets to the active mode.
pub(crate) fn sample(fitted: &Fitted, fs_kpa: &[f32; 4], pressure: &[f32; 4]) -> Telemetry {
    let mut m = Telemetry {
        mode: 1,
        ..Telemetry::default()
    };
    for i in 0..4 {
        m.kpa[i] = round(kpa_of(fitted, pressure, i), 3);
        m.pct[i] = round(pct_of(fitted, fs_kpa, pressure, i), 2);
    }
    let kpa_of = |i: usize| kpa_of(fitted, pressure, i);
    // The raw readings, in the order of the rev04b: `[JOY_X, JOY_Y, PS1, PS2, REF]`. The
    // joystick is not simulated (always centred); PS1 and PS2 come from the pressure each one sees, and
    // a sensor that is not mounted stays at zero.
    m.raw = vec![
        COUNTS_AT_REST,
        COUNTS_AT_REST,
        pressure_counts(kpa_of(0)),
        pressure_counts(kpa_of(1)),
        REF_3V3_COUNTS,
    ];
    // The jacks, as the firmware sends them on the boards that have one (from the rev04d): the lip at rest reads as a
    // plug (the rev05b reads it from the lip channel, at 0), and nothing in the IN jack, with its buttons released.
    if fitted.lip || fitted.in_jack {
        m.jacks = Some(JacksSample {
            lip: if fitted.lip {
                PlugState::Plugged
            } else {
                PlugState::Unknown
            },
            in_jack: if fitted.in_jack {
                PlugState::Empty
            } else {
                PlugState::Unknown
            },
            din: 0,
            mono: false,
        });
    }
    // `pad` is left at rest: the profile engine (`engine::Engine`) fills it in for each sample.
    m
}
