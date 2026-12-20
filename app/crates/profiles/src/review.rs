//! The review of a profile: what the controller will not do as the profile says, as codes ([`Finding`]). The interface
//! writes the sentences; Rust only sends codes.
//!
//! It turns what [`Editing::view`] already computes (the walk of the modes and the view of each one) and what the
//! validator ([`sheetfile`]) says into a list ordered by severity, mode and row. It never blocks saving: what does
//! ([`Editing::format_problems`]) is not repeated here. Each kind of finding has its own small function.
//!
//! Time: the view of the largest profile the controller loads (16 modes x 128 rows, a third of them not runnable)
//! takes ~4 ms in release on the development PC, review included, with 688 findings
//! (`the_largest_profile_is_reviewed_quickly`, 2026-12-03).

use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

use protocol::{Capabilities, MODE_CHANGE_OUTPUTS};
use serde::Serialize;

use crate::editing::{Editing, ModeView};
use crate::format::{CONTROLLER_WHITESPACE, controller_cell};
use crate::importer::validator_problems;
use crate::mode_settings::{mode_chain, setting_rows};
use crate::modes::{ModeState, ModeVerdict, Walk};
use crate::prefs::FIRMWARE_SLACK;
use crate::{OrderReason, Problem, RowReason};
use sheetfile::{ProfileFile, SheetType};

/// How serious a finding is. Ordered: `Serious` first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Severity {
    /// Something of the profile will not happen on the controller.
    Serious,
    /// Something likely to be a mistake.
    Warning,
    /// Worth knowing.
    Note,
}

/// Something the controller will not do as the profile says. In JSON the code and its parameters go beside the other
/// fields: `{"severity":"serious","mode":1,"input":"lip","cell_row":6,"code":"row_not_runnable","reason":{...}}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Finding {
    pub severity: Severity,
    /// The affected mode, from 1.
    pub mode: Option<u32>,
    /// The input of the row, if it is the editable row of a single input.
    pub input: Option<String>,
    /// The file row, from 1.
    pub cell_row: Option<usize>,
    #[serde(flatten)]
    pub code: FindingCode,
}

/// What a [`Finding`] says, as a code (`code` in JSON, `snake_case`) and its parameters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum FindingCode {
    /// The controller does not run the mode (its state is not [`ModeState::Runs`]): none of its rows runs.
    ModeNotRunning { state: ModeState },
    /// The controller does not run this row of a mode it runs.
    RowNotRunnable { reason: RowReason },
    /// A problem the validator finds, as the import report shows it.
    Validator { problem: Problem },
    /// The controller reaches this mode of the cycle but has no row there that changes mode: it stays in it.
    ModeNoExit,
    /// No mode change takes the controller from the first mode of the cycle to this one.
    ModeUnreachable,
    /// The gestures that change mode here and those of the first mode that has any each have one the other lacks
    /// (only modes the controller reaches count).
    ModeChangeDiffers,
    /// A `force_off` row that does nothing: no row of its mode the controller runs latches its output, and no earlier
    /// row of its mode drives it.
    ForceOffNothingLatched { output: String },
    /// Two or more rows of one mode with the same single gesture: it drives all their outputs at once (`force_off` rows,
    /// which drive nothing, are left out).
    GestureTwice { outputs: Vec<String> },
    /// The thresholds (or the D-pad rings) the mode sets cannot be met together with the profile's: while the mode is
    /// active the controller ignores the mode's and keeps every threshold (or both rings) of the profile. `reason` says
    /// which values clash ([`OrderReason::Chain`]). The row is the mode's first setting row.
    ModeThresholdsIgnored { reason: OrderReason },
}

/// The findings of the profile being edited, ordered by `(severity, mode, cell_row)`. `walked` and `modes` are those of
/// [`Editing::view`], computed on the text as it is sent.
pub(crate) fn review(editing: &Editing, walked: &Walk, modes: &[ModeView]) -> Vec<Finding> {
    let profile = editing.profile_file();
    let format = editing.format_problems();
    let mut findings: Vec<Finding> = modes_not_running(walked).collect();
    findings.extend(mode_cycle(profile, walked));
    findings.extend(rows_not_runnable(profile, walked, modes, &format));
    findings.extend(force_off_nothing_latched(profile, walked, modes));
    findings.extend(gesture_twice(profile, walked, modes));
    findings.extend(mode_thresholds_ignored(editing, walked));
    findings.extend(validator(profile, &format));
    findings.sort_by_key(|f| (f.severity, f.mode, f.cell_row));
    findings
}

/// One finding per mode the controller does not run.
fn modes_not_running(walked: &Walk) -> impl Iterator<Item = Finding> + '_ {
    walked
        .modes
        .iter()
        .filter(|m| m.state != ModeState::Runs)
        .map(|m| Finding {
            severity: Severity::Serious,
            mode: Some(m.n),
            input: None,
            cell_row: None,
            code: FindingCode::ModeNotRunning {
                state: m.state.clone(),
            },
        })
}

/// One finding per mode the controller runs whose settings leave its thresholds or D-pad rings impossible together with
/// the profile's, with the firmware's gap ([`mode_chain`]).
fn mode_thresholds_ignored<'a>(
    editing: &'a Editing,
    walked: &'a Walk,
) -> impl Iterator<Item = Finding> + 'a {
    walked
        .modes
        .iter()
        .filter(|m| m.state == ModeState::Runs)
        .filter_map(move |m| {
            let reason = mode_chain(editing, m.n, FIRMWARE_SLACK).err()?;
            Some(Finding {
                severity: Severity::Serious,
                mode: Some(m.n),
                input: None,
                cell_row: setting_rows(editing.profile_file(), m.sheet, Capabilities::v1_ref())
                    .first()
                    .map(|r| r.binding.row),
                code: FindingCode::ModeThresholdsIgnored { reason },
            })
        })
}

/// Where a mode change takes the controller in the cycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Step {
    Next,
    Previous,
}

/// The findings about the cycle of modes: modes the controller cannot leave, modes it cannot reach from the first,
/// and a mode whose mode-change gestures differ from the others'. None when the controller does not run this profile's
/// modes as the app counts them (it runs its factory profile, or a mode is [`ModeState::Misread`]).
///
/// What it models, read in the firmware (2026-12-03):
/// - the cycle is every profile sheet the firmware loads, `usb` or not: `on_sheet` counts it in `n_modes` before
///   looking at the channel (`firmware/core/qs_run.c:216-228`), but `on_binding` loads no row of a mode that is not
///   `usb`/`both` (`qs_run.c:271`). So [`ModeState::Runs`] and [`ModeState::NotUsb`] are in it, and the `NotUsb` ones
///   have no way out; [`ModeState::Ignored`] (past `QS_MAX_MODES`, `qs_run.c:223`) and [`ModeState::Misread`] are not;
/// - `increment_mode` / `decrement_mode` are loaded as rows (`qs_run.c:273-274`) only if the row runs like any other
///   (`qs_run.c:288`), so only a supported row counts;
/// - on the edge of its input, `increment_mode` goes to `(mode + 1) % n_modes` and `decrement_mode` to
///   `(mode + n_modes - 1) % n_modes` (`qs_run.c:666`; the simulator does the same, `crates/simulator/src/engine.rs:842`):
///   the last wraps to the first and the first to the last;
/// - the controller starts in mode index 0, the first profile sheet (`qs_step` puts it back there if it is out of range,
///   `qs_run.c:624`).
fn mode_cycle(profile: &ProfileFile, walked: &Walk) -> Vec<Finding> {
    // With mode 1 not for USB the controller discards the profile and runs its factory one (`qs_run.c:217-220`); with
    // a misread mode its `n_modes` is not the app's count. Either way the cycle below is not the controller's.
    if walked.uses_factory_profile || walked.modes.iter().any(|m| m.state == ModeState::Misread) {
        return Vec::new();
    }
    let cycle: Vec<&ModeVerdict> = walked
        .modes
        .iter()
        .filter(|m| matches!(m.state, ModeState::Runs | ModeState::NotUsb { .. }))
        .collect();
    let len = cycle.len();
    if len < 2 {
        return Vec::new();
    }
    let gestures: Vec<BTreeSet<(Step, String)>> =
        cycle.iter().map(|m| change_gestures(profile, m)).collect();

    // Breadth-first from the first mode; at most 16 nodes.
    let mut reached = vec![false; len];
    reached[0] = true;
    let mut queue = VecDeque::from([0]);
    while let Some(i) = queue.pop_front() {
        for (step, _) in &gestures[i] {
            let j = match step {
                Step::Next => (i + 1) % len,
                Step::Previous => (i + len - 1) % len,
            };
            if !reached[j] {
                reached[j] = true;
                queue.push_back(j);
            }
        }
    }

    let finding = |severity, i: usize, code| Finding {
        severity,
        mode: Some(cycle[i].n),
        input: None,
        cell_row: None,
        code,
    };
    let mut findings: Vec<Finding> = (0..len)
        .filter_map(|i| {
            if !reached[i] {
                Some(finding(Severity::Serious, i, FindingCode::ModeUnreachable))
            } else if gestures[i].is_empty() {
                Some(finding(Severity::Serious, i, FindingCode::ModeNoExit))
            } else {
                None
            }
        })
        .collect();

    // Compared: the modes the controller reaches and can leave. One set inside the other is not a difference (a mode
    // that only goes on, with the gesture the first mode also uses to go back): only two sets with gestures of their own.
    let with_exit: Vec<usize> = (0..len)
        .filter(|&i| reached[i] && !gestures[i].is_empty())
        .collect();
    if let Some((&first, rest)) = with_exit.split_first()
        && let Some(&i) = rest.iter().find(|&&i| {
            !gestures[i].is_subset(&gestures[first]) && !gestures[first].is_subset(&gestures[i])
        })
    {
        findings.push(finding(
            Severity::Warning,
            i,
            FindingCode::ModeChangeDiffers,
        ));
    }
    findings
}

/// The mode changes of mode `m` the controller runs: where each takes it and on which input.
fn change_gestures(profile: &ProfileFile, m: &ModeVerdict) -> BTreeSet<(Step, String)> {
    let bindings = &profile.document.sheets[m.sheet].bindings;
    m.rows
        .iter()
        .filter(|r| r.verdict.supported && !r.verdict.mode_setting)
        .filter_map(|r| {
            let b = bindings.iter().find(|b| b.row == r.row)?;
            let step = match &*controller_cell(&b.output) {
                o if o == MODE_CHANGE_OUTPUTS[0] => Step::Next,
                o if o == MODE_CHANGE_OUTPUTS[1] => Step::Previous,
                _ => return None,
            };
            let [input] = b.inputs.as_slice() else {
                return None;
            };
            Some((step, controller_cell(input).into_owned()))
        })
        .collect()
}

/// The rows the controller does not run, in the modes it runs (in the others the mode's finding says it). A row that a
/// format problem already names (a row too long) is left out.
fn rows_not_runnable<'a>(
    profile: &'a ProfileFile,
    walked: &'a Walk,
    modes: &'a [ModeView],
    format: &'a [Problem],
) -> impl Iterator<Item = Finding> + 'a {
    walked
        .modes
        .iter()
        .zip(modes)
        .filter(|(m, _)| m.state == ModeState::Runs)
        .flat_map(move |(m, view)| {
            m.rows
                .iter()
                .filter(|r| !r.verdict.supported)
                .filter(|r| !format.iter().any(|p| p.row == Some(r.row)))
                .filter_map(move |r| {
                    let reason = r.verdict.reason.clone()?;
                    Some(Finding {
                        severity: Severity::Serious,
                        mode: Some(m.n),
                        input: editable_input(profile, m, view, r.row),
                        cell_row: Some(r.row),
                        code: FindingCode::RowNotRunnable { reason },
                    })
                })
        })
}

/// A row the controller runs: its mode, the view of that mode and its binding. Only the modes it runs and their
/// supported rows; mode settings are not rows of a gesture.
type Executable<'a> = (&'a ModeVerdict, &'a ModeView, &'a sheetfile::Binding);

/// Every row the controller runs, mode by mode and in file order.
fn executable_rows<'a>(
    profile: &'a ProfileFile,
    walked: &'a Walk,
    modes: &'a [ModeView],
) -> impl Iterator<Item = Executable<'a>> + 'a {
    walked
        .modes
        .iter()
        .zip(modes)
        .filter(|(m, _)| m.state == ModeState::Runs)
        .flat_map(move |(m, view)| {
            let bindings = &profile.document.sheets[m.sheet].bindings;
            m.rows
                .iter()
                .filter(|r| r.verdict.supported && !r.verdict.mode_setting)
                .filter_map(move |r| Some((m, view, bindings.iter().find(|b| b.row == r.row)?)))
        })
}

/// The output functions that leave their output on after the gesture is released, as the firmware runs them
/// (`firmware/core/qs_run.c`, read on 2026-12-03): `toggle` (`:699-702`), `delayed_latch` (`QS_F_LATCH`, `:757-763`),
/// and `delay_on` and `tap` with a second parameter of 1, which flip the output's toggle (`:733` and `:745`);
/// `force_off` clears that latch (`:725`). On a mode change the latch of an output is cleared unless the new mode has a
/// `toggle` row on it, or a `delay_on`/`tap` one with 1 (`:676-684`); a `delayed_latch` is never kept.
const LATCHING: [&str; 2] = ["toggle", "delayed_latch"];
/// The functions that latch only when their second parameter is 1 (`delay_on 1000 1`, `tap 500 1`).
const LATCHING_WITH_1: [&str; 2] = ["delay_on", "tap"];

/// Whether function cell `function` leaves its output latched. The cell is split as the firmware does, on spaces and
/// tabs (`qs_run.c:122-147`).
fn latches(function: &str) -> bool {
    let cell = controller_cell(function);
    let mut words = cell.split(CONTROLLER_WHITESPACE).filter(|w| !w.is_empty());
    let Some(name) = words.next() else {
        return false;
    };
    LATCHING.contains(&name)
        || (LATCHING_WITH_1.contains(&name)
            && words.nth(1).and_then(|p| p.parse::<u32>().ok()) == Some(1))
}

/// Whether function cell `function` is `force_off`, with or without its parameter.
fn is_force_off(function: &str) -> bool {
    controller_cell(function)
        .split(CONTROLLER_WHITESPACE)
        .find(|w| !w.is_empty())
        == Some("force_off")
}

/// Whether output cell `output` is a mode change: the controller changes mode on the edge of its input whatever the
/// function (`qs_run.c:661-666`).
fn is_mode_change(output: &str) -> bool {
    MODE_CHANGE_OUTPUTS.contains(&&*controller_cell(output))
}

/// The `force_off` rows that do nothing on the controller (a mode change with `force_off` changes mode all the same). `force_off` does two things while its gesture is held past
/// its delay (`firmware/core/qs_run.c:723-726`): it clears the output's latch (`st->toggled[o] = 0`) and it cancels what
/// the rows **before it** in its mode put on the output (`acc[o] = 0`; the rows after it add theirs again,
/// `qs_run.c:788-790`). So the rule is narrow on purpose: it warns only when no row of its own mode latches the
/// output **and** no earlier row of its own mode drives it. Other modes do not count: on a mode change the latch is
/// cleared unless the new mode itself has a latching row on that output (`qs_run.c:676-684`), so a mode without one
/// is always entered with the output released. A `force_off` that only cancels an earlier `normal` row is a real use
/// (holding a gesture blocks another), not a mistake.
fn force_off_nothing_latched(
    profile: &ProfileFile,
    walked: &Walk,
    modes: &[ModeView],
) -> Vec<Finding> {
    let rows: Vec<Executable<'_>> = executable_rows(profile, walked, modes).collect();
    let latched: BTreeSet<(u32, String)> = rows
        .iter()
        .filter(|(_, _, b)| latches(&b.function))
        .map(|(m, _, b)| (m.n, controller_cell(&b.output).into_owned()))
        .collect();
    rows.iter()
        .enumerate()
        .filter(|(_, (_, _, b))| is_force_off(&b.function) && !is_mode_change(&b.output))
        .filter_map(|(i, &(m, view, b))| {
            let output = controller_cell(&b.output).into_owned();
            // `executable_rows` goes mode by mode in file order: the earlier rows of this mode are just before it.
            let cancels = rows[..i].iter().any(|(em, _, e)| {
                em.n == m.n && !is_force_off(&e.function) && controller_cell(&e.output) == output
            });
            (!latched.contains(&(m.n, output.clone())) && !cancels).then(|| Finding {
                severity: Severity::Warning,
                mode: Some(m.n),
                input: editable_input(profile, m, view, b.row),
                cell_row: Some(b.row),
                code: FindingCode::ForceOffNothingLatched { output },
            })
        })
        .collect()
}

/// One finding per mode and single gesture that two or more rows of that mode run, on the first of them. Combinations
/// of tubes are gestures of their own, and sequences (several input cells) are not run. A `force_off` row puts nothing on
/// its output (`firmware/core/qs_run.c:723-726` and `:788`), so it does not count, unless its output is a mode change,
/// which changes mode whatever the function.
fn gesture_twice(profile: &ProfileFile, walked: &Walk, modes: &[ModeView]) -> Vec<Finding> {
    // Per (mode, gesture), in file order: its first row and the outputs of all its rows.
    let mut groups: Vec<(Executable<'_>, Vec<String>)> = Vec::new();
    let mut index: BTreeMap<(u32, String), usize> = BTreeMap::new();
    for row in executable_rows(profile, walked, modes) {
        let (m, _, b) = row;
        if is_force_off(&b.function) && !is_mode_change(&b.output) {
            continue;
        }
        let [input] = b.inputs.as_slice() else {
            continue;
        };
        let output = controller_cell(&b.output).into_owned();
        match index.entry((m.n, controller_cell(input).into_owned())) {
            Entry::Occupied(i) => groups[*i.get()].1.push(output),
            Entry::Vacant(v) => {
                v.insert(groups.len());
                groups.push((row, vec![output]));
            }
        }
    }
    groups
        .into_iter()
        .filter(|(_, outputs)| outputs.len() > 1)
        .map(|((m, view, b), outputs)| Finding {
            severity: Severity::Note,
            mode: Some(m.n),
            input: editable_input(profile, m, view, b.row),
            cell_row: Some(b.row),
            code: FindingCode::GestureTwice { outputs },
        })
        .collect()
}

/// The input of file row `row` of mode `m`, if the editor shows that row (any row that carries one input alone and
/// has an output, in an input of the view).
fn editable_input(
    profile: &ProfileFile,
    m: &ModeVerdict,
    view: &ModeView,
    row: usize,
) -> Option<String> {
    let b = profile.document.sheets[m.sheet]
        .bindings
        .iter()
        .find(|b| b.row == row)?;
    let [input] = b.inputs.as_slice() else {
        return None;
    };
    let shown = view
        .rows
        .iter()
        .any(|v| v.editable && v.row.is_some_and(|r| r as usize == row));
    shown.then(|| input.clone())
}

/// The validator problems the import report shows: errors are serious, the rest warnings.
fn validator(profile: &ProfileFile, format: &[Problem]) -> Vec<Finding> {
    let sheets = &profile.document.sheets;
    validator_problems(profile, format)
        .into_iter()
        .map(|problem| Finding {
            severity: if problem.is_error {
                Severity::Serious
            } else {
                Severity::Warning
            },
            mode: problem.row.and_then(|row| mode_of_row(sheets, row)),
            input: None,
            cell_row: problem.row,
            code: FindingCode::Validator { problem },
        })
        .collect()
}

/// The mode (from 1) whose sheet holds file row `row`, if that sheet is a mode.
fn mode_of_row(sheets: &[sheetfile::ModeSheet], row: usize) -> Option<u32> {
    let index = sheets.iter().rposition(|s| s.start_row <= row)?;
    if sheets[index].sheet_type != SheetType::ProfileName {
        return None;
    }
    let n = sheets[..index]
        .iter()
        .filter(|s| s.sheet_type == SheetType::ProfileName)
        .count();
    u32::try_from(n + 1).ok()
}
