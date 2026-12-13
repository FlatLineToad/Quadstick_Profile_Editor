//! Mode settings: the rows of a mode sheet whose output is a preference (`mouse_speed,,200`), which change that
//! preference **while the mode is active**.
//!
//! They are read the way the firmware reads them (`mode_setting` and `on_binding` in `firmware/core/qs_run.c`): the
//! output names one of the preferences a mode can set ([`Capabilities::mode_setting`], ignoring ASCII case, like
//! `pref_name_cmp`) and is not a controller output; the value is the row's only input (column C when it is written
//! there, but the reader skips empty cells: `mouse_speed,,,200` is worth 200), a whole number within the preference's
//! range ([`Capabilities::mode_setting_value_ok`]); column B is ignored; a bad row is skipped and keeps the value before
//! it; and the **last valid row** of each preference wins.
//!
//! While the mode is active the controller runs the profile's values with the mode's on top (`mode_compose`). If the
//! D-pad rings of the result cannot be met, the mode keeps the profile's rings; if its thresholds cannot be met
//! together, it keeps every threshold of the profile ([`mode_chain`]).

use std::collections::BTreeMap;

use protocol::Capabilities;
use qcm_config::{Binding, ProfileFile};
use serde::Serialize;

use crate::editing::{Editing, mode_sheet};
use crate::format::controller_cell;
use crate::prefs::{self, Effective, PrefOrigin, PrefProblem, PrefValue};
use crate::{OrderReason, RowReason};

/// The column of a mode setting's value when the row has none or several: C.
pub(crate) const VALUE_COLUMN: usize = 2;

/// The last input column a row can have: J.
pub(crate) const LAST_INPUT_COLUMN: usize = 9;

/// A preference that a mode changes while it is active, as the editor shows it: the **last** row of the mode with that
/// preference, which is the one the controller keeps when it is valid (the earlier ones are only seen in the sheet).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ModeSettingView {
    /// The row's number in the CSV (from 1).
    pub row: u32,
    /// The preference, named as the controller capabilities name it (`joystick_D_Pad_inner`) whatever its case in the
    /// file. The interface looks up its label by this name.
    pub name: String,
    /// The value as it is written: the row's only input, wherever it is (`mouse_speed,,,200` is `"200"`); empty with
    /// no input, and the inputs separated by a space with more than one (the row is not valid then).
    pub value: String,
    /// The range of the value, both ends included.
    pub min: i32,
    pub max: i32,
    /// Why the controller does not apply the value ([`RowReason::InvalidSettingValue`]: missing, not a whole number, out
    /// of range, or more than one input), or `None` if it applies it.
    pub reason: Option<RowReason>,
    /// The effective value of the preference in the profile ([`crate::PrefView::value`]), the one the other modes run;
    /// `None` if it is not one of the preferences the sensitivity shows.
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub profile_value: Option<i64>,
}

/// A mode that sets a preference with a valid value, and that value ([`crate::PrefView::modes`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ModeValue {
    /// The mode, from 1.
    pub mode: u32,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub value: i64,
}

/// A mode setting row of a mode sheet.
pub(crate) struct SettingRow<'a> {
    pub binding: &'a Binding,
    /// The preference, named as the capabilities name it.
    pub name: &'a str,
    pub range: (i32, i32),
    /// The value the controller applies, or `None` if the row is not valid.
    pub value: Option<i64>,
}

/// The preference a mode can set that the output cell `output` names (as the controller reads the cell), with its name as
/// the capabilities write it and its range. `None` if it is a controller output or not such a preference.
pub(crate) fn setting_named<'c>(
    caps: &'c Capabilities,
    output: &str,
) -> Option<(&'c str, (i32, i32))> {
    if caps.runs_output(output) {
        return None;
    }
    caps.mode_settings
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(output))
        .map(|(name, range)| (name.as_str(), *range))
}

/// The mode setting rows of the sheet `sheet` of `profile`, in file order, valid or not.
pub(crate) fn setting_rows<'a>(
    profile: &'a ProfileFile,
    sheet: usize,
    caps: &'a Capabilities,
) -> Vec<SettingRow<'a>> {
    profile
        .document
        .sheets
        .get(sheet)
        .map_or(&[][..], |s| s.bindings.as_slice())
        .iter()
        .filter_map(|b| {
            let (name, range) = setting_named(caps, &controller_cell(&b.output))?;
            let inputs: Vec<_> = b.inputs.iter().map(|i| controller_cell(i)).collect();
            let value = if Capabilities::mode_setting_value_ok(range, &inputs) {
                inputs[0].parse::<i64>().ok()
            } else {
                None
            };
            Some(SettingRow {
                binding: b,
                name,
                range,
                value,
            })
        })
        .collect()
}

/// The values the controller applies from the mode setting rows of the sheet `sheet`, by position in
/// [`prefs::defs`]: the last valid row of each preference.
pub(crate) fn mode_values(
    profile: &ProfileFile,
    sheet: usize,
    caps: &Capabilities,
) -> BTreeMap<usize, i64> {
    setting_rows(profile, sheet, caps)
        .into_iter()
        .filter_map(|r| Some((prefs::index_of_file_name(r.name)?, r.value?)))
        .collect()
}

/// The mode settings of the sheet `sheet` as the editor shows them: one per preference, its last row, in the order of
/// those rows. `effective` are the profile's effective values, in the order of [`prefs::defs`].
pub(crate) fn settings_view(
    profile: &ProfileFile,
    sheet: usize,
    caps: &Capabilities,
    effective: &[Effective],
) -> Vec<ModeSettingView> {
    let rows = setting_rows(profile, sheet, caps);
    let mut last: Vec<&SettingRow> = Vec::new();
    for r in &rows {
        last.retain(|l| l.name != r.name);
        last.push(r);
    }
    last.into_iter()
        .map(|r| ModeSettingView {
            row: u32::try_from(r.binding.row).unwrap_or(u32::MAX),
            name: r.name.to_owned(),
            value: value_text(profile, r.binding),
            min: r.range.0,
            max: r.range.1,
            reason: r.value.is_none().then_some(RowReason::InvalidSettingValue {
                min: r.range.0,
                max: r.range.1,
            }),
            profile_value: prefs::index_of_file_name(r.name)
                .and_then(|i| effective.get(i))
                .map(|e| e.0),
        })
        .collect()
}

/// The value of a setting row as it is written ([`ModeSettingView::value`]).
fn value_text(profile: &ProfileFile, b: &Binding) -> String {
    match b.input_cols.as_slice() {
        [col] => profile.get_cell(b.row, *col).to_owned(),
        _ => b.inputs.join(" "),
    }
}

/// The column where the value of the setting row `b` is written: its only input's, or C if it has none or several (the
/// others then have to be cleared for the row to run).
pub(crate) fn value_column(b: &Binding) -> usize {
    match b.input_cols.as_slice() {
        [col] => *col,
        _ => VALUE_COLUMN,
    }
}

/// `p` with every value's origin set to the factory: two problems with the same values are the same clash, whatever
/// each value comes from (a value that comes from the controller's `prefs.csv` instead of the factory, with the same
/// number, does not make a mode's problem new).
pub(crate) fn by_values(p: &PrefProblem) -> PrefProblem {
    let strip = |v: &PrefValue| PrefValue {
        origin: PrefOrigin::Factory,
        ..*v
    };
    match p {
        PrefProblem::InvalidRow { .. } => p.clone(),
        PrefProblem::SoftBelowMinimum { pref, minimum } => PrefProblem::SoftBelowMinimum {
            pref: strip(pref),
            minimum: *minimum,
        },
        PrefProblem::NotBelow { lower, upper, gap } => PrefProblem::NotBelow {
            lower: strip(lower),
            upper: strip(upper),
            gap: *gap,
        },
        PrefProblem::Over100 { pref } => PrefProblem::Over100 { pref: strip(pref) },
    }
}

/// Checks the thresholds and the D-pad rings of mode `mode` of the profile being edited, put together as `mode_compose`
/// of the firmware puts them (the profile's effective values and, on top, the values the mode sets: the last valid row
/// of each), with `gap` points between the soft threshold, the hard one and the maximum and between the rings: the 2 of
/// [`prefs::PREFS_GAP`] when writing and the firmware's 1 ([`crate::advanced::FIRMWARE_GAP`]) to review what the
/// controller will do. Only what the mode changes counts: a chain of the profile alone is the profile's business
/// ([`Editing::chain_reasons`]). The first problem, as an [`OrderReason::Chain`].
pub(crate) fn mode_chain(editing: &Editing, mode: u32, gap: f64) -> Result<(), OrderReason> {
    let profile = editing.profile_file();
    let effective = editing.effective_prefs_in(profile);
    match mode_problems(profile, &effective, mode, gap)
        .into_iter()
        .next()
    {
        Some(problem) => Err(OrderReason::Chain { problem }),
        None => Ok(()),
    }
}

/// What [`mode_chain`] checks, for `profile` with the effective values `effective` (in the order of [`prefs::defs`]):
/// every problem of mode `mode`'s thresholds and rings that the profile's values alone do not have. Empty if the mode
/// does not exist or sets nothing that breaks.
pub(crate) fn mode_problems(
    profile: &ProfileFile,
    effective: &[Effective],
    mode: u32,
    gap: f64,
) -> Vec<PrefProblem> {
    let Ok(sheet) = mode_sheet(profile, mode) else {
        return Vec::new();
    };
    let set = mode_values(profile, sheet, Capabilities::v1_ref());
    if set.is_empty() {
        return Vec::new();
    }
    // The gaps are whole points.
    let gap = gap.round() as i64;
    let base = as_the_firmware_loads(effective);
    let mut composed = base.clone();
    for (&i, &value) in &set {
        if let Some(slot) = composed.get_mut(i) {
            *slot = (value, PrefOrigin::Game);
        }
    }
    let before: Vec<PrefProblem> = problems(&base, gap).iter().map(by_values).collect();
    problems(&composed, gap)
        .into_iter()
        .filter(|p| !before.contains(&by_values(p)))
        .collect()
}

/// The problems of the rings and of the threshold chains of the effective values `v`, with `gap` points between them.
fn problems(v: &[Effective], gap: i64) -> Vec<PrefProblem> {
    let (inner, outer) = (prefs::DPAD_INNER, prefs::DPAD_OUTER);
    let mut found = Vec::new();
    if v[inner].0 + gap > v[outer].0 {
        found.push(PrefProblem::NotBelow {
            lower: prefs::pref_value_at(v, inner),
            upper: prefs::pref_value_at(v, outer),
            gap,
        });
    }
    found.extend(
        prefs::chain_clashes_with(v, gap)
            .into_iter()
            .map(|c| c.problem),
    );
    found
}

/// The profile's values as `qs_load` leaves them for the modes to build on: impossible D-pad rings become the factory
/// ones, and thresholds that cannot be met become the factory general ones with the sip and puff ones at 0 (the soft
/// gesture delay stays).
fn as_the_firmware_loads(effective: &[Effective]) -> Vec<Effective> {
    let defs = prefs::defs();
    let factory = |i: usize| (defs[i].default_value, PrefOrigin::Factory);
    let mut v = effective.to_vec();
    let (inner, outer) = (prefs::DPAD_INNER, prefs::DPAD_OUTER);
    if v[inner].0 >= v[outer].0 {
        v[inner] = factory(inner);
        v[outer] = factory(outer);
    }
    if !prefs::chain_clashes(&v).is_empty() {
        for i in prefs::GENERAL {
            v[i] = factory(i);
        }
        for i in prefs::SIP.into_iter().chain(prefs::PUFF) {
            v[i] = (0, PrefOrigin::Factory);
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn factory() -> Vec<Effective> {
        prefs::defs()
            .iter()
            .map(|d| (d.default_value, PrefOrigin::Factory))
            .collect()
    }

    #[test]
    fn a_profile_the_firmware_cannot_load_builds_on_the_factory_values() {
        let mut v = factory();
        v[1] = (70, PrefOrigin::Game); // hard = maximum
        v[prefs::PUFF[0]] = (20, PrefOrigin::Game);
        v[prefs::DPAD_INNER] = (90, PrefOrigin::Game);
        let loaded = as_the_firmware_loads(&v);
        assert_eq!(loaded[1], (40, PrefOrigin::Factory));
        assert_eq!(loaded[prefs::PUFF[0]], (0, PrefOrigin::Factory));
        assert_eq!(loaded[prefs::DPAD_INNER], (25, PrefOrigin::Factory));
        assert_eq!(loaded[prefs::DPAD_OUTER], (80, PrefOrigin::Factory));
        // The soft gesture delay stays.
        assert_eq!(loaded[3], v[3]);
        // What the firmware can load is left as it is.
        assert_eq!(as_the_firmware_loads(&factory()), factory());
    }

    #[test]
    fn problems_use_the_gap_they_are_given() {
        // Soft 39 and hard 40: the firmware runs them, the 2 points of `prefs.csv` do not hold.
        let mut v = factory();
        v[0] = (39, PrefOrigin::Game);
        assert!(!problems(&v, 2).is_empty());
        assert!(problems(&v, 1).is_empty());
    }
}
