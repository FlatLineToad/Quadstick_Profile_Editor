//! The controller preferences that v1 edits, with their ranges and their order.
//!
//! The names are QuadStick's. The ranges, the unit and the default value come from
//! `settings.json` (the catalogue of `sheetfile`); if that file gives no range, the one set
//! by the design is used: `percent` from 0 to 100, `milliseconds` from 0 to 10000 and the joystick from 0 to 100.
//! The label belongs to the app, in English (it is only used in the log).
//!
//! **Sensitivity is per game**: each profile can carry its own in its `Preferences` sheet
//! (see [`crate::sensitivity`]) and the controller's `prefs.csv` is the **default value** for the
//! games that do not define their own. Precedence: the profile's row, `prefs.csv`, the factory value.

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use sheetfile::{Grid, ProfileFile, write_csv};

use crate::ProfileError;
use crate::sensitivity;

/// Where a sensitivity change is written. In JSON, `"game"` or `"controller"`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum PrefScope {
    /// **This game's** sensitivity: a row of the `Preferences` sheet of its profile. It is the default
    /// scope.
    #[default]
    Game,
    /// The **controller's default value**: `prefs.csv`, for the games that do not define their own.
    Controller,
}

/// Where the value of a preference in a profile comes from. In JSON, `"game"`, `"controller"` or `"factory"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum PrefOrigin {
    /// A row of the profile's `Preferences` sheet ("from this game").
    Game,
    /// The controller's `prefs.csv` ("from the controller").
    Controller,
    /// Neither the profile nor the controller say anything: the factory value.
    Factory,
}

/// How many points there must be, at minimum, between the soft and the hard threshold, and between the
/// hard one and the maximum **of the preferences** (`prefs.csv`): **2**. It comes from the validator
/// ([`sheetfile`], `ThresholdsTooClose`), which keeps the rule of QuadStick's own tool; the firmware is less demanding
/// (its gap, [`FIRMWARE_GAP`](crate::advanced), is 1 point), but a `prefs.csv` that QMP
/// would not accept is not written from here either. It is not the same rule as the gap between the thresholds
/// of the advanced settings.
pub(crate) const PREFS_GAP: i64 = 2;

/// The least the **effective** soft threshold of sip and of puff can be, in %, (its own, or the
/// general one if its own is 0), both in the preferences and in the advanced settings.
///
/// It is a firmware rule, and this is the **only** copy of its number: `firmware/core/qs_run.c`
/// (`dir_cfg` -> `sp_cfg_valid`) puts the release at half of the soft one (`soft / 200` as a fraction) and
/// requires a minimum gap between the release and the soft one, so with a soft of 1 % the chain cannot be
/// satisfied and the controller goes back to the factory thresholds. If the firmware changes the gap or the half,
/// change it here.
pub(crate) const MIN_SOFT_THRESHOLD: i32 = 2;

/// Name, label and fallback default value (that of `qsflash.py`) of each preference, in
/// the order the view shows them.
const V1: [(&str, &str, i64); 28] = [
    (
        "sip_puff_threshold_soft",
        "Soft threshold (sip and puff)",
        8,
    ),
    ("sip_puff_threshold", "Hard threshold (sip and puff)", 40),
    ("sip_puff_maximum", "Maximum (sip and puff)", 70),
    ("sip_puff_delay_soft", "Soft gesture delay", 1300),
    ("sip_threshold_soft", "Soft sip threshold", 0),
    ("sip_threshold", "Hard sip threshold", 0),
    ("sip_maximum", "Sip maximum", 0),
    ("puff_threshold_soft", "Soft puff threshold", 0),
    ("puff_threshold", "Hard puff threshold", 0),
    ("puff_maximum", "Puff maximum", 0),
    ("joystick_deflection_minimum", "Joystick dead zone", 8),
    ("joystick_deflection_maximum", "Joystick travel", 25),
    ("deflection_multiplier_up", "Joystick up gain", 140),
    ("deflection_multiplier_down", "Joystick down gain", 130),
    ("deflection_multiplier_left", "Joystick left gain", 100),
    ("deflection_multiplier_right", "Joystick right gain", 100),
    ("joystick_D_Pad_inner", "D-pad inner ring", 25),
    ("joystick_D_Pad_outer", "D-pad outer ring", 80),
    ("mouse_speed", "Mouse speed", 100),
    ("mouse_response_curve", "Mouse response curve", 1),
    ("joystick_dead_zone_shape", "Round joystick dead zone", 1),
    ("brightness", "LED brightness", 75),
    ("volume", "Buzzer volume", 40),
    ("digital_out_1", "Digital output 1", 0),
    ("digital_out_2", "Digital output 2", 0),
    ("lip_position_minimum", "Lip sensor minimum", 8),
    ("lip_position_maximum", "Lip sensor maximum", 35),
    (
        "enable_swap_inputs",
        "Swap the lip for another input with the side tube",
        0,
    ),
];

/// Positions in [`V1`] of the three soft < hard < maximum chains: the general one (sip and puff),
/// the sip one and the puff one. A value of its own that is 0 means "use the general one".
pub(crate) const GENERAL: [usize; 3] = [0, 1, 2];
pub(crate) const SIP: [usize; 3] = [4, 5, 6];
pub(crate) const PUFF: [usize; 3] = [7, 8, 9];

/// Positions in [`V1`] of the D-pad rings: the inner one has to stay below the outer one.
pub(crate) const DPAD_INNER: usize = 16;
pub(crate) const DPAD_OUTER: usize = 17;

/// The two pairs that must be kept apart in each chain: positions, and how they are named in
/// the message.
const PAIRS: [(usize, usize, crate::Threshold, crate::Threshold); 2] = [
    (0, 1, crate::Threshold::Soft, crate::Threshold::Hard),
    (1, 2, crate::Threshold::Hard, crate::Threshold::Maximum),
];

/// An editable preference with everything needed to show and check it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Def {
    pub name: &'static str,
    pub label: &'static str,
    pub default_value: i64,
    pub min: i64,
    pub max: i64,
    /// `percent`, `milliseconds` or empty (the unit from `preferences.json`).
    pub unit: String,
}

/// The twelve v1 preferences, in the order of [`V1`].
pub(crate) fn defs() -> &'static [Def] {
    static DEFS: OnceLock<Vec<Def>> = OnceLock::new();
    DEFS.get_or_init(|| {
        let catalog = sheetfile::load_preferences().unwrap_or_default();
        V1.iter()
            .map(|&(name, label, fallback)| {
                let json = catalog.iter().find(|p| p.name == name);
                let unit = json.map(|p| p.unit.clone()).unwrap_or_default();
                let (fallback_min, fallback_max) = fallback_range(name, &unit);
                Def {
                    name,
                    label,
                    default_value: json
                        .and_then(|p| p.default.as_deref())
                        .and_then(|d| d.trim().parse().ok())
                        .unwrap_or(fallback),
                    min: json.and_then(|p| p.minimum).map_or(fallback_min, i64::from),
                    max: json.and_then(|p| p.maximum).map_or(fallback_max, i64::from),
                    unit,
                }
            })
            .collect()
    })
}

/// Range when the catalogue does not bring one: `milliseconds` from 0 to 10000; `percent` and the
/// joystick (which has no unit), from 0 to 100.
fn fallback_range(name: &str, unit: &str) -> (i64, i64) {
    // The joystick gains go past 100 (range of `PREFS` in `firmware/core/qs_run.c`) and the mouse curve is 0, 1 or 2.
    if name.starts_with("deflection_multiplier_") {
        (1, 1000)
    } else if name == "mouse_response_curve" {
        (0, 2)
    } else if name == "joystick_dead_zone_shape"
        || name == "enable_swap_inputs"
        || name.starts_with("digital_out_")
    {
        (0, 1)
    } else if unit == "milliseconds" {
        (0, 10_000)
    } else {
        (0, 100)
    }
}

/// The position of a preference in [`defs`].
pub(crate) fn index_of(name: &str) -> Option<usize> {
    V1.iter().position(|&(n, _, _)| n == name)
}

/// The position in [`defs`] of the preference a **file cell** names: ignoring ASCII case, as the firmware
/// compares preference names (`pref_name_cmp` in `qs_run.c`).
pub(crate) fn index_of_file_name(name: &str) -> Option<usize> {
    V1.iter()
        .position(|&(n, _, _)| n.eq_ignore_ascii_case(name))
}

/// The `prefs.csv` with the twelve preferences at their default value. Exact QMP header
/// (`qsflash.py`) and, after it, a `name,value,unit,` row per preference.
pub(crate) fn default_text() -> String {
    let row = |cells: &[&str]| cells.iter().map(|c| (*c).to_owned()).collect::<Vec<_>>();
    let mut rows: Grid = vec![
        row(&["QuadStick Configuration", "Version 1.1"]),
        row(&["Preferences", "", "", "", ""]),
        row(&["prefs.csv", "", "", "", ""]),
        row(&["Preference", "Value", "Units", "Description", ""]),
    ];
    for d in defs() {
        rows.push(vec![
            d.name.to_owned(),
            d.default_value.to_string(),
            d.unit.clone(),
            String::new(),
        ]);
    }
    write_csv(&rows)
}

/// The preference `name` in [`defs`].
fn def_for(name: PrefName) -> &'static Def {
    &defs()[PrefName::ALL.iter().position(|&n| n == name).unwrap_or(0)]
}

/// The controller's `prefs.csv` as the app reads it ([`crate::Editing::new`]): read as it is sent
/// ([`sensitivity::as_sent`]), and only if the app can use it ([`crate::usable_prefs`]). `Ok(None)` if there is none, or it is
/// empty, which on the controller is the same.
fn controller_prefs(prefs: Option<&str>) -> Result<Option<ProfileFile>, ProfileError> {
    let Some(text) = prefs.filter(|t| !t.trim().is_empty()) else {
        return Ok(None);
    };
    crate::usable_prefs(text)?;
    let mut file = ProfileFile::load(text);
    sensitivity::as_sent(&mut file);
    Ok(Some(file))
}

/// The value of `name` in the controller's `prefs.csv` (`prefs`), as the firmware reads it: the **last valid row** wins
/// and a row out of range, or that is not an integer, is skipped (`PROTOCOL.md` §6.1). The factory value if it has no
/// valid row, if there is no `prefs.csv` (`None`, or an empty one) or if the app cannot use it ([`crate::usable_prefs`]: it
/// starts from the factory values too).
pub fn pref_value(prefs: Option<&str>, name: PrefName) -> i64 {
    let def = def_for(name);
    controller_prefs(prefs)
        .ok()
        .flatten()
        .and_then(|file| sensitivity::value_in(&file, def))
        .unwrap_or(def.default_value)
}

/// The controller's `prefs.csv` (`prefs`) with `name` set to `value`: the row that wins (the last one of that preference)
/// takes the value, or, if there is none, a `name,value` row (with the unit, if it has one) is added at the end of its
/// `Preferences` sheet. **The other lines stay byte for byte as they were**: the controller's other preferences belong
/// to every game. The text comes out as the app sends it (CRLF, cells A to J without edge spaces), which is how the app
/// writes every `prefs.csv`. Without `prefs.csv` (`None`, or an empty one) it starts from the factory one: QMP's header
/// and every preference at its factory value.
///
/// Fails, as [`crate::Editing::set_pref`] with the controller scope does, if `value` is out of the preference's range
/// ([`ProfileError::OutOfRange`]) or if it leaves the soft threshold, the hard one and the maximum in the wrong order
/// ([`ProfileError::Order`]); also if the app cannot use that `prefs.csv` ([`crate::usable_prefs`]): replacing it is the
/// caller's decision.
pub fn with_pref_value(
    prefs: Option<&str>,
    name: PrefName,
    value: i64,
) -> Result<String, ProfileError> {
    let def = def_for(name);
    if value < def.min || value > def.max {
        return Err(ProfileError::OutOfRange {
            name: def.name.to_owned(),
            value,
            min: def.min,
            max: def.max,
        });
    }
    let before = match controller_prefs(prefs)? {
        Some(file) => file,
        None => ProfileFile::load(&default_text()),
    };
    let (after, _) = sensitivity::set(&before, def, value)?;
    check_order(
        &crate::editing::controller_values(&before),
        &crate::editing::controller_values(&after),
    )?;
    Ok(after.to_csv_text())
}

/// The value of `name` that the profile `profile` carries itself: the last valid row of its `Preferences` sheet, which
/// overrides the controller's `prefs.csv` for this game ([`crate::PrefOrigin::Game`]). `None` if it has no valid row of it.
pub fn own_pref_value(profile: &str, name: PrefName) -> Option<i64> {
    let mut file = ProfileFile::load(profile);
    sensitivity::as_sent(&mut file);
    sensitivity::value_in(&file, def_for(name))
}

/// The values the controller actually uses in each soft < hard < maximum chain: the sip or puff
/// one of its own if it is not 0 and, if it is 0, the general one.
fn chains(v: &[i64]) -> [(crate::PrefsChain, [i64; 3]); 3] {
    let effective = |own: [usize; 3]| {
        let mut e = [0; 3];
        for (i, value) in e.iter_mut().enumerate() {
            let own = v[own[i]];
            *value = if own == 0 { v[GENERAL[i]] } else { own };
        }
        e
    };
    [
        (crate::PrefsChain::General, GENERAL.map(|i| v[i])),
        (crate::PrefsChain::Sip, effective(SIP)),
        (crate::PrefsChain::Puff, effective(PUFF)),
    ]
}

/// Checks that the change from `before` to `after` leaves the soft threshold, the hard one
/// and the maximum properly ordered, **with the effective values** (the general ones and those of sip and puff), at
/// [`PREFS_GAP`] points from each other, and that the effective soft one does not drop below [`MIN_SOFT_THRESHOLD`].
/// It only looks at what the change has moved: a profile that already came bad from the factory does not prevent touching the
/// joystick, and it can be fixed step by step.
///
/// It differs from [`chain_clashes_with`], which looks at values already made, in two things: that one tells **every** link
/// that fails, moved or not, and it does not look at the general chain on its own (the firmware does not use a general value
/// that both directions replace), and this one does.
pub(crate) fn check_order(before: &[i64], after: &[i64]) -> Result<(), ProfileError> {
    let (a, d) = (chains(before), chains(after));
    for ((random_string, prev), (_, des)) in a.iter().zip(&d) {
        // The effective soft one, at least the firmware's minimum (with an own 0 the general one rules).
        if prev[0] != des[0] && des[0] < i64::from(MIN_SOFT_THRESHOLD) {
            return Err(ProfileError::Order(crate::OrderReason::SoftBelowMinimum {
                chain: *random_string,
                value: des[0],
                minimum: MIN_SOFT_THRESHOLD,
            }));
        }
        for &(smaller, larger, from, against) in &PAIRS {
            if prev[smaller] == des[smaller] && prev[larger] == des[larger] {
                continue;
            }
            if des[smaller] + PREFS_GAP > des[larger] {
                return Err(ProfileError::Order(crate::OrderReason::NotBelow {
                    chain: *random_string,
                    lower: from,
                    lower_value: des[smaller],
                    upper: against,
                    upper_value: des[larger],
                    gap: PREFS_GAP,
                }));
            }
        }
    }
    Ok(())
}

/// The minimum gap, in points, that the **firmware** requires between the release, the soft one, the hard one and the maximum
/// (`SP_MIN_GAP` in `sippuff.c`): **1**. It is the rule that decides whether the controller loads the sensitivity or throws it
/// away entirely ([`chain_clashes`]); that of [`PREFS_GAP`] (2) is stricter and only applies when writing.
pub(crate) const FIRMWARE_SLACK: i64 = 1;

/// An effective value of a preference and where it comes from.
pub(crate) type Effective = (i64, PrefOrigin);

/// The QuadStick name of each of the preferences of [`defs`], in the same order: what the interface receives in
/// [`PrefValue::name`] and uses to look up its label in the catalog (`sensitivity.prefs`). It is an identifier of the
/// CSV format and is never translated. In JSON, the name as is (`"sip_puff_threshold_soft"`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum PrefName {
    #[serde(rename = "sip_puff_threshold_soft")]
    SipPuffThresholdSoft,
    #[serde(rename = "sip_puff_threshold")]
    SipPuffThreshold,
    #[serde(rename = "sip_puff_maximum")]
    SipPuffMaximum,
    #[serde(rename = "sip_puff_delay_soft")]
    SipPuffDelaySoft,
    #[serde(rename = "sip_threshold_soft")]
    SipThresholdSoft,
    #[serde(rename = "sip_threshold")]
    SipThreshold,
    #[serde(rename = "sip_maximum")]
    SipMaximum,
    #[serde(rename = "puff_threshold_soft")]
    PuffThresholdSoft,
    #[serde(rename = "puff_threshold")]
    PuffThreshold,
    #[serde(rename = "puff_maximum")]
    PuffMaximum,
    #[serde(rename = "joystick_deflection_minimum")]
    JoystickDeflectionMinimum,
    #[serde(rename = "joystick_deflection_maximum")]
    JoystickDeflectionMaximum,
    #[serde(rename = "deflection_multiplier_up")]
    DeflectionMultiplierUp,
    #[serde(rename = "deflection_multiplier_down")]
    DeflectionMultiplierDown,
    #[serde(rename = "deflection_multiplier_left")]
    DeflectionMultiplierLeft,
    #[serde(rename = "deflection_multiplier_right")]
    DeflectionMultiplierRight,
    #[serde(rename = "joystick_D_Pad_inner")]
    JoystickDPadInner,
    #[serde(rename = "joystick_D_Pad_outer")]
    JoystickDPadOuter,
    #[serde(rename = "mouse_speed")]
    MouseSpeed,
    #[serde(rename = "mouse_response_curve")]
    MouseResponseCurve,
    #[serde(rename = "joystick_dead_zone_shape")]
    JoystickDeadZoneShape,
    #[serde(rename = "brightness")]
    Brightness,
    #[serde(rename = "volume")]
    Volume,
    #[serde(rename = "digital_out_1")]
    DigitalOut1,
    #[serde(rename = "digital_out_2")]
    DigitalOut2,
    #[serde(rename = "lip_position_minimum")]
    LipPositionMinimum,
    #[serde(rename = "lip_position_maximum")]
    LipPositionMaximum,
    #[serde(rename = "enable_swap_inputs")]
    EnableSwapInputs,
}

impl PrefName {
    /// All of them, in the order of [`V1`] (a test checks that each one serialises to its name there).
    pub(crate) const ALL: [PrefName; 28] = [
        PrefName::SipPuffThresholdSoft,
        PrefName::SipPuffThreshold,
        PrefName::SipPuffMaximum,
        PrefName::SipPuffDelaySoft,
        PrefName::SipThresholdSoft,
        PrefName::SipThreshold,
        PrefName::SipMaximum,
        PrefName::PuffThresholdSoft,
        PrefName::PuffThreshold,
        PrefName::PuffMaximum,
        PrefName::JoystickDeflectionMinimum,
        PrefName::JoystickDeflectionMaximum,
        PrefName::DeflectionMultiplierUp,
        PrefName::DeflectionMultiplierDown,
        PrefName::DeflectionMultiplierLeft,
        PrefName::DeflectionMultiplierRight,
        PrefName::JoystickDPadInner,
        PrefName::JoystickDPadOuter,
        PrefName::MouseSpeed,
        PrefName::MouseResponseCurve,
        PrefName::JoystickDeadZoneShape,
        PrefName::Brightness,
        PrefName::Volume,
        PrefName::DigitalOut1,
        PrefName::DigitalOut2,
        PrefName::LipPositionMinimum,
        PrefName::LipPositionMaximum,
        PrefName::EnableSwapInputs,
    ];

    /// The preference at position `i` of [`defs`].
    pub(crate) fn from_index(i: usize) -> PrefName {
        Self::ALL[i]
    }
}

/// A value that takes part in a [`PrefProblem`]: which preference, what it is worth (in %) and where it comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct PrefValue {
    pub name: PrefName,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub value: i64,
    pub origin: PrefOrigin,
}

/// What is wrong with a sensitivity preference ([`crate::PrefView::problems`]), as data: the interface composes the
/// sentence in its language. In JSON the code goes in `code` and its parameters beside it
/// (`{"code":"over_100","pref":{"name":"sip_maximum","value":120,"origin":"game"}}`).
///
/// The last three are a threshold chain that the firmware **cannot satisfy**: with it, it loads the factory thresholds in
/// both directions (`qs_load`, `QS_E_PREFS`) and the sensitivity that is shown is not the one that runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum PrefProblem {
    /// The last row of this preference in the profile is not valid (not an integer, or out of `min..=max`): the
    /// controller ignores it. `text` is what the row says.
    InvalidRow {
        text: String,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        min: i64,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        max: i64,
    },
    /// The effective soft threshold is below `minimum` % (the release is half of it and needs a point of margin).
    SoftBelowMinimum {
        pref: PrefValue,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        minimum: i64,
    },
    /// `lower` has to stay at least `gap` points below `upper`.
    NotBelow {
        lower: PrefValue,
        upper: PrefValue,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        gap: i64,
    },
    /// The maximum goes past 100 %.
    #[serde(rename = "over_100")]
    Over100 { pref: PrefValue },
}

impl PrefProblem {
    /// The sentence in English, for the log and for the error that blocks saving (it does not go to the screen: the
    /// interface composes its own).
    pub fn text(&self) -> String {
        let detail = self.detail();
        if matches!(self, PrefProblem::InvalidRow { .. }) {
            return detail;
        }
        format!(
            "{detail}; because of that the controller discards the thresholds of this sensitivity and uses the factory ones"
        )
    }

    /// Which values clash, in English, without what the controller does about it ([`PrefProblem::text`] adds that the
    /// profile falls back to the factory thresholds; a mode falls back to the profile's, [`crate::ProfileError::ModeOrder`]).
    pub(crate) fn detail(&self) -> String {
        let defs = defs();
        let name = |v: &PrefValue| {
            let label = index_of(name_of(v.name)).map_or("", |i| defs[i].label);
            format!("\"{label}\" ({} %, {})", v.value, from_where(v.origin))
        };
        match self {
            PrefProblem::InvalidRow { text, min, max } => format!(
                "this profile's row says \"{text}\", which is not valid (it must be a whole number from {min} to {max}): the controller ignores it"
            ),
            PrefProblem::SoftBelowMinimum { pref, minimum } => format!(
                "{} must be {minimum} % or more (the release is half of the soft one and needs a point of margin)",
                name(pref)
            ),
            PrefProblem::NotBelow { lower, upper, gap } => format!(
                "{} must stay below {} (at least {gap} point of difference)",
                name(lower),
                name(upper)
            ),
            PrefProblem::Over100 { pref } => format!("{} cannot go over 100 %", name(pref)),
        }
    }
}

/// The QuadStick name of `n`, as [`V1`] writes it.
fn name_of(n: PrefName) -> &'static str {
    V1[PrefName::ALL.iter().position(|&x| x == n).unwrap_or(0)].0
}

/// A threshold chain that the firmware **cannot satisfy**: with it, it loads the factory thresholds in both
/// directions (`qs_load`, `QS_E_PREFS`) and the sensitivity that is shown is not the one that runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Clash {
    /// The preferences whose values clash (position in [`defs`]).
    pub(crate) involved: Vec<usize>,
    /// What clashes with what and where each value comes from, as data.
    pub(crate) problem: PrefProblem,
}

impl Clash {
    /// The sentence in English and without paths ([`PrefProblem::text`]).
    pub(crate) fn text(&self) -> String {
        self.problem.text()
    }
}

/// Where a value comes from, to say it in a sentence.
fn from_where(origin: PrefOrigin) -> &'static str {
    match origin {
        PrefOrigin::Game => "from this game",
        PrefOrigin::Controller => "from the controller",
        PrefOrigin::Factory => "factory",
    }
}

/// What the firmware cannot satisfy in the **effective** values `v` (the twelve, in the order of [`defs`], each
/// with its origin). It looks at exactly what `qs_apply_prefs` looks at: the sip chain and the puff one, each
/// with its own value if it is not 0 and, if it is 0, the general one. In each, the release (half of the soft one) one point
/// below the soft one, the soft one one point below the hard one, the hard one one point below the maximum and the maximum
/// up to 100. A bad general chain that both cover with their own values does not count: the firmware does not use it.
///
/// Unlike [`check_order`], which only looks at what a change moves (and with the 2 points of the
/// QuadStick tool), this is **absolute** and with the firmware rule: it is for what arrives already made
/// (an import, the controller's default value that changed while another profile inherited it).
pub(crate) fn chain_clashes(v: &[Effective]) -> Vec<Clash> {
    chain_clashes_with(v, FIRMWARE_SLACK)
}

/// [`chain_clashes`] with `gap` points between the soft threshold, the hard one and the maximum instead of the firmware's
/// one. The mode settings ([`crate::mode_settings`]) check the thresholds of a mode with the 2 points of [`PREFS_GAP`]
/// when they are written and with the firmware's when the profile is reviewed.
///
/// It is not [`check_order`] with another gap: it takes the values as they are, so whoever only wants what an edit breaks
/// compares the clashes before and after it (as the modes do), and it looks at the chains of sip and of puff that run, not at
/// the general one by itself: a mode that sets the general thresholds over a profile with its own for both directions
/// changes nothing that runs, and is not refused for it.
pub(crate) fn chain_clashes_with(v: &[Effective], gap: i64) -> Vec<Clash> {
    let value = |i: usize| pref_value_at(v, i);
    let mut clashes: Vec<Clash> = Vec::new();
    let mut record = |involved: Vec<usize>, problem: PrefProblem| {
        if !clashes.iter().any(|c| c.involved == involved) {
            clashes.push(Clash { involved, problem });
        }
    };
    for own in [SIP, PUFF] {
        // Where each link of the chain comes from: the direction's own if it is not 0 and, if it is 0, the general one.
        let source = |i: usize| {
            if v[own[i]].0 == 0 { GENERAL[i] } else { own[i] }
        };
        let (soft, hard, maximum) = (source(0), source(1), source(2));
        if v[soft].0 < i64::from(MIN_SOFT_THRESHOLD) {
            record(
                vec![soft],
                PrefProblem::SoftBelowMinimum {
                    pref: value(soft),
                    minimum: i64::from(MIN_SOFT_THRESHOLD),
                },
            );
        }
        for (smaller, larger) in [(soft, hard), (hard, maximum)] {
            if v[smaller].0 + gap > v[larger].0 {
                record(
                    vec![smaller, larger],
                    PrefProblem::NotBelow {
                        lower: value(smaller),
                        upper: value(larger),
                        gap,
                    },
                );
            }
        }
        if v[maximum].0 > 100 {
            record(
                vec![maximum],
                PrefProblem::Over100 {
                    pref: value(maximum),
                },
            );
        }
    }
    clashes
}

/// The value at position `i` of the effective values `v`, as a [`PrefProblem`] names it.
pub(crate) fn pref_value_at(v: &[Effective], i: usize) -> PrefValue {
    PrefValue {
        name: PrefName::from_index(i),
        value: v[i].0,
        origin: v[i].1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_positions_name_their_preferences() {
        assert_eq!(V1[DPAD_INNER].0, "joystick_D_Pad_inner");
        assert_eq!(V1[DPAD_OUTER].0, "joystick_D_Pad_outer");
        let names = |positions: [usize; 3]| positions.map(|i| V1[i].0);
        assert_eq!(
            names(GENERAL),
            [
                "sip_puff_threshold_soft",
                "sip_puff_threshold",
                "sip_puff_maximum"
            ]
        );
        assert_eq!(
            names(SIP),
            ["sip_threshold_soft", "sip_threshold", "sip_maximum"]
        );
        assert_eq!(
            names(PUFF),
            ["puff_threshold_soft", "puff_threshold", "puff_maximum"]
        );
    }

    #[test]
    fn the_catalog_matches_the_fallback_table() {
        // If `preferences.json` changes a default value, this test warns that the fallback
        // table has fallen behind.
        let catalog = sheetfile::load_preferences().unwrap();
        for &(name, _, fallback) in &V1 {
            let p = catalog.iter().find(|p| p.name == name).expect(name);
            assert_eq!(
                p.default.as_deref().unwrap().parse::<i64>().unwrap(),
                fallback
            );
            // The joystick gains and the mouse curve bring no range in the catalogue: `fallback_range` gives it.
            let without_range = name.starts_with("deflection_multiplier_")
                || name == "mouse_response_curve"
                || name == "joystick_dead_zone_shape"
                || name == "enable_swap_inputs"
                || name.starts_with("digital_out_");
            assert!(
                without_range || (p.minimum.is_some() && p.maximum.is_some()),
                "{name}"
            );
        }
        assert_eq!(defs().len(), V1.len());
    }

    /// The ranges the firmware accepts (`PREFS` in `qs_run.c`, collected in `PREF_RANGES`) are those of the
    /// catalogue the app uses to validate: otherwise, a row of the profile sheet that the app considers good
    /// would be ignored by the controller (or the other way round).
    #[test]
    fn the_firmware_ranges_are_those_of_the_apps_table() {
        for &(name, min, max) in &crate::advanced::PREF_RANGES {
            let d = &defs()[index_of(name).expect(name)];
            assert_eq!((d.min, d.max), (min, max), "{name}");
        }
        assert_eq!(crate::advanced::PREF_RANGES.len(), V1.len());
    }

    #[test]
    fn the_firmware_slack_is_the_gap_of_the_advanced_settings() {
        // A single firmware rule (`SP_MIN_GAP`), written in two modules: they must not drift apart.
        assert!((FIRMWARE_SLACK as f64 - crate::advanced::FIRMWARE_GAP).abs() < 1e-9);
    }

    #[test]
    fn each_pref_name_is_spelled_like_its_table_row() {
        // The interface looks up the label by this name: it must be exactly the CSV's, in the same order.
        assert_eq!(PrefName::ALL.len(), V1.len());
        for (n, &(name, _, _)) in PrefName::ALL.iter().zip(&V1) {
            assert_eq!(serde_json::to_value(n).unwrap(), name);
            assert_eq!(name_of(*n), name);
        }
    }

    #[test]
    fn the_fallback_follows_rule_r18() {
        assert_eq!(fallback_range("x", "percent"), (0, 100));
        assert_eq!(fallback_range("x", "milliseconds"), (0, 10_000));
        assert_eq!(fallback_range("x", ""), (0, 100));
    }

    #[test]
    fn the_three_chains_use_the_general_value_when_their_own_is_zero() {
        let mut v = vec![0; 12];
        v[..3].copy_from_slice(&[8, 40, 70]);
        let c = chains(&v);
        assert_eq!(c[0].1, [8, 40, 70]);
        assert_eq!(c[1].1, [8, 40, 70]);
        assert_eq!(c[2].1, [8, 40, 70]);
        v[SIP[1]] = 55;
        assert_eq!(chains(&v)[1].1, [8, 55, 70]);
        assert_eq!(chains(&v)[2].1, [8, 40, 70]);
    }

    /// A `prefs.csv` as the app writes it (QMP header, CRLF) with these rows after the header.
    fn prefs_with(rows: &[&str]) -> String {
        let mut text = String::from(
            "QuadStick Configuration,Version 1.1\r\nPreferences,,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\n",
        );
        for row in rows {
            text.push_str(row);
            text.push_str("\r\n");
        }
        text
    }

    /// A one-mode profile with a `Preferences` sheet that carries `rows` (none: without the sheet).
    fn profile_with(rows: &[&str]) -> String {
        let mut text = String::from(
            "QuadStick Configuration,Version 1.5,,Test\nProfile Name,,Mode one\ntest.csv\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\n",
        );
        if !rows.is_empty() {
            text.push_str("\nPreferences\n\nPreference,Value,Units,Description\n");
            for row in rows {
                text.push_str(row);
                text.push('\n');
            }
        }
        text
    }

    #[test]
    fn pref_value_reads_the_row_or_the_default() {
        let value = |rows: &[&str]| pref_value(Some(&prefs_with(rows)), PrefName::Brightness);
        assert_eq!(pref_value(None, PrefName::Brightness), 75);
        assert_eq!(value(&["brightness,60,percent"]), 60);
        assert_eq!(value(&["brightness,150,percent"]), 75, "out of range");
        assert_eq!(value(&[]), 75, "without the row");
        assert_eq!(pref_value(Some(""), PrefName::Brightness), 75, "empty");
        // Like the firmware: the last valid row wins, and a bad one is skipped.
        assert_eq!(value(&["brightness,60", "brightness,30"]), 30);
        assert_eq!(value(&["brightness,60", "brightness,150"]), 60);
        assert_eq!(value(&["BRIGHTNESS,20,percent"]), 20, "ASCII case");
    }

    #[test]
    fn with_pref_value_changes_only_that_row() {
        let before = prefs_with(&[
            "sip_puff_threshold,45,percent",
            "brightness,60",
            "volume,30,percent,,,,,,,,a note",
        ]);
        let after = with_pref_value(Some(&before), PrefName::Brightness, 40).unwrap();
        let (b, a): (Vec<&str>, Vec<&str>) = (
            before.split_inclusive('\n').collect(),
            after.split_inclusive('\n').collect(),
        );
        assert_eq!(a.len(), b.len(), "{after}");
        for (line_before, line_after) in b.iter().zip(&a) {
            if line_before.starts_with("brightness,") {
                assert_eq!(*line_after, "brightness,40\r\n");
            } else {
                assert_eq!(line_after, line_before, "byte for byte");
            }
        }
        // Without the row, it is added at the end and the rest stays as it was.
        let without = prefs_with(&["sip_puff_threshold,45,percent"]);
        let added = with_pref_value(Some(&without), PrefName::Brightness, 40).unwrap();
        let unit = &def_for(PrefName::Brightness).unit;
        let row = if unit.is_empty() {
            "brightness,40".to_owned()
        } else {
            format!("brightness,40,{unit}")
        };
        assert_eq!(added, prefs_with(&["sip_puff_threshold,45,percent", &row]));
        // With repeated rows, the one that wins is the one changed.
        let repeated = prefs_with(&["brightness,60", "brightness,150"]);
        let changed = with_pref_value(Some(&repeated), PrefName::Brightness, 40).unwrap();
        assert_eq!(changed, prefs_with(&["brightness,60", "brightness,40"]));
        assert_eq!(pref_value(Some(&changed), PrefName::Brightness), 40);
    }

    #[test]
    fn with_pref_value_without_file_starts_from_the_factory_one() {
        let factory = default_text();
        let expected = factory.replace("\r\nbrightness,75,", "\r\nbrightness,40,");
        assert_ne!(
            expected, factory,
            "the factory one carries brightness at 75"
        );
        assert_eq!(
            with_pref_value(None, PrefName::Brightness, 40).unwrap(),
            expected
        );
        assert_eq!(
            with_pref_value(Some(" \r\n"), PrefName::Brightness, 40).unwrap(),
            expected,
            "an empty prefs.csv is the same as none"
        );
    }

    #[test]
    fn with_pref_value_rejects_out_of_range() {
        let text = prefs_with(&["brightness,60"]);
        for value in [101, -1] {
            for prefs in [None, Some(text.as_str())] {
                let r = with_pref_value(prefs, PrefName::Brightness, value);
                assert!(
                    matches!(
                        r,
                        Err(ProfileError::OutOfRange { ref name, value: v, min: 0, max: 100 })
                            if name == "brightness" && v == value
                    ),
                    "{value}: {r:?}"
                );
            }
        }
        for value in [0, 100] {
            assert!(
                with_pref_value(None, PrefName::Brightness, value).is_ok(),
                "{value}"
            );
        }
    }

    #[test]
    fn with_pref_value_keeps_the_thresholds_in_order() {
        // The same rule as `Editing::set_pref` with the controller scope: the soft threshold over the hard one is refused.
        let r = with_pref_value(None, PrefName::SipPuffThresholdSoft, 45);
        assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
    }

    #[test]
    fn a_prefs_csv_the_controller_does_not_read_is_neither_read_nor_rewritten() {
        // Like `Editing::new`: the app does not use it, so it counts as the factory one and is not edited. The app would
        // read its `brightness` row, but the controller does not take a row longer than `LINE_MAX` (it sets the factory
        // profile).
        let too_long = format!(
            "volume,30,percent,,,,,,,,{}",
            "x".repeat(crate::format::LINE_MAX)
        );
        let foreign = prefs_with(&["brightness,60", &too_long]);
        assert!(crate::usable_prefs(&foreign).is_err());
        assert_eq!(pref_value(Some(&foreign), PrefName::Brightness), 75);
        assert!(matches!(
            with_pref_value(Some(&foreign), PrefName::Brightness, 40),
            Err(ProfileError::UnreadableProfile(_))
        ));
        // Neither is one without a `Preferences` sheet.
        let not_prefs = "hello,world\r\nbrightness,60\r\n";
        assert_eq!(pref_value(Some(not_prefs), PrefName::Brightness), 75);
        assert!(with_pref_value(Some(not_prefs), PrefName::Brightness, 40).is_err());
    }

    #[test]
    fn own_pref_value_reads_the_preferences_sheet() {
        let own = |rows: &[&str]| own_pref_value(&profile_with(rows), PrefName::Brightness);
        assert_eq!(own(&["brightness,30,percent"]), Some(30));
        assert_eq!(own(&["volume,20,percent"]), None, "without that row");
        assert_eq!(own(&[]), None, "without the sheet");
        assert_eq!(own(&["brightness,150,percent"]), None, "out of range");
        assert_eq!(own(&["brightness,30", "brightness,150"]), Some(30));
    }
}
