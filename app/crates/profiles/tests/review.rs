//! The review of a profile ([`profiles::ProfileView::findings`]): what the controller will not do as the profile says,
//! as codes. Every profile here is written for the test.

mod common;

use std::time::Instant;

use common::{ALL_FITTED, PROFILE};
use profiles::{
    Editing, Finding, FindingCode, ModeState, ProblemCode, ProfileView, RowReason, Severity,
};
use protocol::Capabilities;

fn view(e: &Editing) -> ProfileView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
}

fn findings_of(csv: &str) -> Vec<Finding> {
    view(&Editing::new(csv, None).unwrap()).findings
}

/// One mode with three rows the controller runs.
const CLEAN: &str = "QuadStick Configuration,Version 1.5,,Clean\n\
Profile Name,,Mode one\n\
clean.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
B,normal,mp_center_sip\n\
left_trigger,normal,lip\n";

/// Mode 1 with a row whose function the controller does not run.
const NOT_RUNNABLE: &str = "QuadStick Configuration,Version 1.5,,Bad\n\
Profile Name,,Mode one\n\
bad.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_sip\n\
X,increment_value,mp_center_puff\n";

/// Mode 2 is for Bluetooth: the controller keeps it in the cycle but runs none of its rows.
const BLUETOOTH: &str = "QuadStick Configuration,Version 1.5,,Bt\n\
Profile Name,,Mode one\n\
bt.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
\n\
Profile Name,,Mode two\n\
\n\
XBox Outputs,Function,bluetooth\n\
A,normal,mp_left_sip\n\
B,normal,mp_left_puff\n\
X,normal,lip\n";

/// Mode 1 with an output the validator does not know.
const UNKNOWN_OUTPUT: &str = "QuadStick Configuration,Version 1.5,,Unknown\n\
Profile Name,,Mode one\n\
unknown.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
not_a_button,normal,mp_left_sip\n";

/// A profile with one mode per `(channel, rows)`, each closed by a blank line.
fn modes(spec: &[(&str, &[&str])]) -> String {
    let mut text = String::from("QuadStick Configuration,Version 1.5,,Cycle\n");
    for (i, (channel, rows)) in spec.iter().enumerate() {
        text.push_str(&format!("Profile Name,,Mode {}\n", i + 1));
        text.push_str(if i == 0 { "cycle.csv\n" } else { "\n" });
        text.push_str(&format!("XBox Outputs,Function,{channel}\n"));
        for row in *rows {
            text.push_str(row);
            text.push('\n');
        }
        text.push('\n');
    }
    text
}

/// The findings about the cycle of modes, as `(code, mode)`, in order.
fn cycle_findings(findings: &[Finding]) -> Vec<(&'static str, Option<u32>)> {
    findings
        .iter()
        .filter_map(|f| {
            let code = match f.code {
                FindingCode::ModeNoExit => "no_exit",
                FindingCode::ModeUnreachable => "unreachable",
                FindingCode::ModeChangeDiffers => "change_differs",
                _ => return None,
            };
            Some((code, f.mode))
        })
        .collect()
}

const INC: &str = "increment_mode,normal,right_puff";
const DEC: &str = "decrement_mode,normal,right_puff";
const PRESS: &str = "A,normal,mp_center_puff";

#[test]
fn one_mode_has_no_mode_findings() {
    assert_eq!(findings_of(&modes(&[("usb", &[PRESS])])), Vec::new());
    assert_eq!(findings_of(&modes(&[("usb", &[PRESS, INC])])), Vec::new());
}

#[test]
fn two_modes_with_a_change_gesture_in_both_are_clean() {
    let csv = modes(&[("usb", &[PRESS, INC]), ("usb", &[PRESS, INC])]);
    assert_eq!(findings_of(&csv), Vec::new());
}

#[test]
fn a_mode_without_a_change_gesture_has_no_exit() {
    let findings = findings_of(&modes(&[("usb", &[PRESS, INC]), ("usb", &[PRESS])]));
    assert_eq!(cycle_findings(&findings), [("no_exit", Some(2))]);
    let f = &findings[0];
    assert_eq!(f.severity, Severity::Serious);
    assert_eq!(f.input, None);
    assert_eq!(f.cell_row, None);
}

#[test]
fn modes_behind_a_dead_end_are_unreachable() {
    let findings = findings_of(&modes(&[
        ("usb", &[PRESS, INC]),
        ("usb", &[PRESS]),
        ("usb", &[PRESS]),
    ]));
    assert_eq!(
        cycle_findings(&findings),
        [("no_exit", Some(2)), ("unreachable", Some(3))]
    );
    assert!(findings.iter().all(|f| f.severity == Severity::Serious));
}

#[test]
fn decrement_alone_reaches_the_last_mode_first() {
    let csv = modes(&[("usb", &[DEC]), ("usb", &[DEC]), ("usb", &[DEC])]);
    assert_eq!(findings_of(&csv), Vec::new());
}

#[test]
fn a_bluetooth_mode_in_the_cycle_is_a_dead_end() {
    let findings = findings_of(&modes(&[
        ("usb", &[PRESS, INC]),
        ("bluetooth", &[PRESS, INC]),
        ("usb", &[PRESS, INC]),
    ]));
    assert_eq!(
        cycle_findings(&findings),
        [("no_exit", Some(2)), ("unreachable", Some(3))]
    );
    assert!(
        findings
            .iter()
            .any(|f| f.mode == Some(2) && matches!(f.code, FindingCode::ModeNotRunning { .. }))
    );
}

#[test]
fn a_different_change_gesture_is_a_warning() {
    let findings = findings_of(&modes(&[
        ("usb", &[PRESS, "increment_mode,normal,right_puff"]),
        ("usb", &[PRESS, "increment_mode,normal,mp_center_sip"]),
    ]));
    assert_eq!(cycle_findings(&findings), [("change_differs", Some(2))]);
    assert_eq!(findings.len(), 1, "{findings:?}");
    assert_eq!(findings[0].severity, Severity::Warning);
    assert!(!findings.iter().any(|f| f.severity == Severity::Serious));
}

#[test]
fn fewer_change_gestures_than_the_first_mode_is_not_a_difference() {
    // Mode 1 changes mode both ways; mode 2 only goes on, with the same gesture: nothing in it contradicts mode 1.
    let both: &[&str] = &[PRESS, INC, "decrement_mode,normal,right_sip"];
    let findings = findings_of(&modes(&[("usb", both), ("usb", &[PRESS, INC])]));
    assert_eq!(findings, Vec::new());
    // And the other way round: the mode with more gestures is not the first.
    let findings = findings_of(&modes(&[("usb", &[PRESS, INC]), ("usb", both)]));
    assert_eq!(findings, Vec::new());
}

#[test]
fn change_gestures_that_only_overlap_are_a_warning() {
    let findings = findings_of(&modes(&[
        ("usb", &[PRESS, INC, "decrement_mode,normal,right_sip"]),
        ("usb", &[PRESS, INC, "decrement_mode,normal,mp_center_sip"]),
    ]));
    assert_eq!(cycle_findings(&findings), [("change_differs", Some(2))]);
}

#[test]
fn an_unreachable_mode_does_not_count_for_a_different_gesture() {
    // Mode 3 cannot be reached (mode 2 is a dead end): its gesture is not compared with mode 1's.
    let findings = findings_of(&modes(&[
        ("usb", &[PRESS, INC]),
        ("usb", &[PRESS]),
        ("usb", &[PRESS, "increment_mode,normal,mp_center_sip"]),
    ]));
    assert_eq!(
        cycle_findings(&findings),
        [("no_exit", Some(2)), ("unreachable", Some(3))]
    );
}

#[test]
fn with_mode_1_not_usb_there_is_no_cycle_to_review() {
    // The controller discards the profile and runs its factory one (`firmware/core/qs_run.c:217-220`): nothing the
    // profile says about its modes happens.
    let findings = findings_of(&modes(&[
        ("bluetooth", &[PRESS, INC]),
        ("usb", &[PRESS, INC]),
        ("usb", &[PRESS]),
    ]));
    assert_eq!(findings.len(), 1, "{findings:?}");
    assert_eq!(findings[0].mode, Some(1));
    assert!(matches!(
        findings[0].code,
        FindingCode::ModeNotRunning {
            state: ModeState::NotUsb { .. }
        }
    ));
}

#[test]
fn with_a_misread_mode_there_is_no_cycle_to_review() {
    // The firmware does not open the sheet of mode 3 (`profile Name` in lowercase): it counts its modes differently, and
    // reads the mode change of mode 3 as a row of mode 2. Saying that mode 2 has no exit would be false.
    let csv = modes(&[
        ("usb", &[PRESS, INC]),
        ("usb", &[PRESS]),
        ("usb", &[PRESS, INC]),
    ])
    .replacen("Profile Name,,Mode 3", "profile Name,,Mode 3", 1);
    let findings = findings_of(&csv);
    assert!(
        findings.iter().any(|f| matches!(
            f.code,
            FindingCode::ModeNotRunning {
                state: ModeState::Misread
            }
        )),
        "{findings:?}"
    );
    assert_eq!(cycle_findings(&findings), []);
}

#[test]
fn a_change_row_the_controller_cannot_run_does_not_count() {
    let findings = findings_of(&modes(&[
        ("usb", &[PRESS, "increment_mode,increment_value,right_puff"]),
        ("usb", &[PRESS, INC]),
    ]));
    assert_eq!(
        cycle_findings(&findings),
        [("no_exit", Some(1)), ("unreachable", Some(2))]
    );
}

#[test]
fn modes_the_controller_does_not_load_are_not_in_the_cycle() {
    // 17 modes, the 17th ignored and without a mode change. The 16 the controller loads all have the gesture, so the
    // cycle is clean; were the 17th in it, mode 16 would lead to it and it would have no exit.
    let with_change: &[&str] = &[PRESS, INC];
    let without: &[&str] = &[PRESS];
    let mut spec: Vec<(&str, &[&str])> = (0..16).map(|_| ("usb", with_change)).collect();
    spec.push(("usb", without));
    let findings = findings_of(&modes(&spec));
    assert!(
        findings.iter().any(|f| f.mode == Some(17)
            && matches!(
                f.code,
                FindingCode::ModeNotRunning {
                    state: ModeState::Ignored { .. }
                }
            )),
        "{findings:?}"
    );
    assert_eq!(cycle_findings(&findings), []);
}

/// The findings about rows (`force_off` with nothing latched, a gesture on two rows).
fn row_findings(findings: &[Finding]) -> Vec<&Finding> {
    findings
        .iter()
        .filter(|f| {
            matches!(
                f.code,
                FindingCode::ForceOffNothingLatched { .. } | FindingCode::GestureTwice { .. }
            )
        })
        .collect()
}

const FORCE_OFF_A: &str = "A,force_off,mp_left_sip";

#[test]
fn force_off_with_a_toggle_only_in_another_mode_is_a_warning() {
    // On a mode change the latch is cleared unless the new mode itself has a latching row on that output
    // (`firmware/core/qs_run.c:676-684`): mode 2 enters with A released, so its `force_off` has nothing to release.
    let csv = modes(&[
        ("usb", &["A,toggle,mp_center_puff", INC]),
        ("usb", &[FORCE_OFF_A, INC]),
    ]);
    let findings = findings_of(&csv);
    let rows = row_findings(&findings);
    assert_eq!(rows.len(), 1, "{findings:?}");
    assert_eq!(rows[0].mode, Some(2));
}

#[test]
fn force_off_in_a_mode_with_its_own_toggle_is_fine() {
    // The toggle of mode 2 is after the `force_off`, so it is the latch, not an earlier row, that makes it clean.
    let csv = modes(&[
        ("usb", &["A,toggle,mp_center_puff", INC]),
        ("usb", &[FORCE_OFF_A, "A,toggle,mp_center_puff", INC]),
    ]);
    let findings = findings_of(&csv);
    assert_eq!(row_findings(&findings), Vec::<&Finding>::new());
}

// The latching rows come after the `force_off` in these tests: a row before it is cancelled by it, which is reason
// enough for the row (`force_off_that_cancels_an_earlier_row_is_fine`).

#[test]
fn force_off_with_nothing_latched_is_a_warning() {
    // Nothing else drives A in the profile.
    let findings = findings_of(&modes(&[(
        "usb",
        &["B,normal,mp_center_puff", FORCE_OFF_A],
    )]));
    assert_eq!(findings.len(), 1, "{findings:?}");
    let f = &findings[0];
    assert_eq!(f.severity, Severity::Warning);
    assert_eq!(f.mode, Some(1));
    assert_eq!(f.cell_row, Some(6));
    assert_eq!(f.input.as_deref(), Some("mp_left_sip"));
    assert_eq!(
        f.code,
        FindingCode::ForceOffNothingLatched {
            output: "A".to_owned()
        }
    );
}

#[test]
fn a_finding_on_a_tube_combination_carries_its_input() {
    // A tube combination has its editable rows, like a single tube: «Go» opens them and the fix removes that row. Every
    // row of the gesture is editable, so the finding of the second one carries the input too.
    let findings = findings_of(&modes(&[(
        "usb",
        &[
            "B,normal,mp_center_puff",
            "A,force_off,mp_left_center_sip",
            "X,force_off,mp_left_center_sip",
        ],
    )]));
    let rows: Vec<(Option<usize>, Option<&str>)> = findings
        .iter()
        .filter(|f| matches!(f.code, FindingCode::ForceOffNothingLatched { .. }))
        .map(|f| (f.cell_row, f.input.as_deref()))
        .collect();
    assert_eq!(
        rows,
        [
            (Some(6), Some("mp_left_center_sip")),
            (Some(7), Some("mp_left_center_sip"))
        ]
    );
}

#[test]
fn force_off_that_cancels_an_earlier_row_is_fine() {
    // While its gesture is held, `force_off` cancels what the earlier rows of its mode put on A
    // (`firmware/core/qs_run.c:725`).
    let csv = modes(&[("usb", &[PRESS, FORCE_OFF_A])]);
    assert_eq!(findings_of(&csv), Vec::new());
}

#[test]
fn force_off_before_the_only_row_of_its_output_is_a_warning() {
    // The rows after it add their value again (`qs_run.c:788-790`): it cancels nothing.
    let findings = findings_of(&modes(&[("usb", &[FORCE_OFF_A, PRESS])]));
    assert_eq!(findings.len(), 1, "{findings:?}");
    assert_eq!(findings[0].cell_row, Some(5));
    assert_eq!(
        findings[0].code,
        FindingCode::ForceOffNothingLatched {
            output: "A".to_owned()
        }
    );
}

#[test]
fn force_off_cancels_nothing_in_another_mode() {
    let csv = modes(&[("usb", &[PRESS, INC]), ("usb", &[FORCE_OFF_A, INC])]);
    let findings = findings_of(&csv);
    let rows = row_findings(&findings);
    assert_eq!(rows.len(), 1, "{findings:?}");
    assert_eq!(rows[0].mode, Some(2));
}

#[test]
fn force_off_after_delayed_latch_is_fine() {
    let csv = modes(&[("usb", &[FORCE_OFF_A, "A,delayed_latch,mp_center_puff"])]);
    assert_eq!(findings_of(&csv), Vec::new());
}

#[test]
fn force_off_after_delay_on_toggle_is_fine() {
    let csv = modes(&[("usb", &[FORCE_OFF_A, "A,delay_on 1000 1,mp_center_puff"])]);
    assert_eq!(findings_of(&csv), Vec::new());
    // With any other second parameter `delay_on` is a pulse or lasts while the input does: nothing stays latched.
    let csv = modes(&[("usb", &[FORCE_OFF_A, "A,delay_on 1000 2,mp_center_puff"])]);
    assert_eq!(row_findings(&findings_of(&csv)).len(), 1);
}

#[test]
fn force_off_after_tap_toggle_is_fine() {
    // `tap` with a second parameter of 1 toggles its output (`firmware/core/qs_run.c:745`).
    let csv = modes(&[("usb", &[FORCE_OFF_A, "A,tap 500 1,mp_center_puff"])]);
    assert_eq!(findings_of(&csv), Vec::new());
    let csv = modes(&[("usb", &[FORCE_OFF_A, "A,tap 500 100,mp_center_puff"])]);
    assert_eq!(row_findings(&findings_of(&csv)).len(), 1);
}

#[test]
fn a_toggle_of_another_output_does_not_count() {
    let csv = modes(&[("usb", &["B,toggle,mp_center_puff", FORCE_OFF_A])]);
    assert_eq!(row_findings(&findings_of(&csv)).len(), 1);
}

#[test]
fn a_toggle_the_controller_does_not_run_does_not_count() {
    // Mode 2 is for Bluetooth: its toggle never latches anything.
    let csv = modes(&[
        ("usb", &[FORCE_OFF_A, INC]),
        ("bluetooth", &["A,toggle,mp_center_puff", INC]),
    ]);
    let findings = findings_of(&csv);
    let rows = row_findings(&findings);
    assert_eq!(rows.len(), 1, "{findings:?}");
    assert_eq!(rows[0].mode, Some(1));
}

#[test]
fn force_off_on_a_mode_change_is_a_mode_change() {
    // The controller changes mode on the edge of the input whatever the function (`firmware/core/qs_run.c:663-666`):
    // removing the row would remove the mode's way out.
    let change = "increment_mode,force_off,right_puff";
    let csv = modes(&[("usb", &[PRESS, change]), ("usb", &[PRESS, change])]);
    assert_eq!(findings_of(&csv), Vec::new());
}

#[test]
fn a_force_off_on_a_gesture_is_not_a_second_press() {
    // The usual idiom: the sip releases RT and presses LT. `force_off` puts nothing on its output
    // (`firmware/core/qs_run.c:723-726`, `:788`).
    let csv = modes(&[(
        "usb",
        &[
            "right_trigger,toggle,mp_right_puff",
            "right_trigger,force_off,mp_right_sip",
            "left_trigger,normal,mp_right_sip",
        ],
    )]);
    assert_eq!(findings_of(&csv), Vec::new());
}

#[test]
fn a_mode_change_on_a_pressed_gesture_is_still_two_things() {
    // A mode change with `force_off` changes mode all the same: with a button on its gesture, both happen at once.
    let csv = modes(&[
        ("usb", &[PRESS, "increment_mode,force_off,mp_center_puff"]),
        ("usb", &[PRESS, "increment_mode,force_off,mp_center_puff"]),
    ]);
    let findings = findings_of(&csv);
    let rows = row_findings(&findings);
    assert_eq!(rows.len(), 2, "{findings:?}");
    assert_eq!(
        rows[0].code,
        FindingCode::GestureTwice {
            outputs: vec!["A".to_owned(), "increment_mode".to_owned()]
        }
    );
}

#[test]
fn a_gesture_on_two_rows_is_one_note() {
    let findings = findings_of(&modes(&[(
        "usb",
        &[PRESS, "kb_left_shift,normal,mp_center_puff"],
    )]));
    assert_eq!(findings.len(), 1, "{findings:?}");
    let f = &findings[0];
    assert_eq!(f.severity, Severity::Note);
    assert_eq!(f.mode, Some(1));
    assert_eq!(f.cell_row, Some(5));
    assert_eq!(f.input.as_deref(), Some("mp_center_puff"));
    assert_eq!(
        f.code,
        FindingCode::GestureTwice {
            outputs: vec!["A".to_owned(), "kb_left_shift".to_owned()]
        }
    );
}

#[test]
fn a_gesture_on_three_rows_is_still_one_note() {
    let findings = findings_of(&modes(&[(
        "usb",
        &[
            PRESS,
            "B,normal,mp_center_sip",
            "kb_left_shift,normal,mp_center_puff",
            "X,normal,mp_center_puff",
        ],
    )]));
    assert_eq!(findings.len(), 1, "{findings:?}");
    assert_eq!(
        findings[0].code,
        FindingCode::GestureTwice {
            outputs: vec!["A".to_owned(), "kb_left_shift".to_owned(), "X".to_owned()]
        }
    );
}

#[test]
fn a_gesture_in_a_combination_does_not_count() {
    // A tube combination is its own gesture: puffing the left and centre tubes together is not puffing the centre one.
    let findings = findings_of(&modes(&[(
        "usb",
        &[PRESS, "kb_left_shift,normal,mp_left_center_puff"],
    )]));
    assert_eq!(findings, Vec::new());
    // A sequence (several input cells) is not run by the controller (`firmware/core/qs_run.c:287`): it says so, and
    // its first input does not count as a second row of that gesture.
    let findings = findings_of(&modes(&[(
        "usb",
        &[PRESS, "kb_left_shift,normal,mp_center_puff,mp_left_sip"],
    )]));
    assert_eq!(row_findings(&findings), Vec::<&Finding>::new());
    assert!(
        findings
            .iter()
            .all(|f| matches!(f.code, FindingCode::RowNotRunnable { .. })),
        "{findings:?}"
    );
}

#[test]
fn the_same_gesture_in_two_modes_does_not_count() {
    let csv = modes(&[("usb", &[PRESS, INC]), ("usb", &[PRESS, INC])]);
    assert_eq!(findings_of(&csv), Vec::new());
}

#[test]
fn a_gesture_on_a_row_the_controller_cannot_run_does_not_count() {
    let findings = findings_of(&modes(&[(
        "usb",
        &[PRESS, "X,increment_value,mp_center_puff"],
    )]));
    assert_eq!(row_findings(&findings), Vec::<&Finding>::new());
}

#[test]
fn a_clean_profile_has_no_findings() {
    assert_eq!(findings_of(CLEAN), Vec::new());
}

#[test]
fn the_common_profile_only_lacks_a_mode_change() {
    // Its two modes have no mode change: the controller stays in mode 1.
    let findings = findings_of(PROFILE);
    assert_eq!(
        cycle_findings(&findings),
        [("no_exit", Some(1)), ("unreachable", Some(2))]
    );
    assert_eq!(findings.len(), 2, "{findings:?}");
}

#[test]
fn a_row_the_controller_cannot_run_is_serious() {
    let findings = findings_of(NOT_RUNNABLE);
    let rows: Vec<&Finding> = findings
        .iter()
        .filter(|f| matches!(f.code, FindingCode::RowNotRunnable { .. }))
        .collect();
    assert_eq!(rows.len(), 1, "{findings:?}");
    let f = rows[0];
    assert_eq!(f.severity, Severity::Serious);
    assert_eq!(f.mode, Some(1));
    assert_eq!(f.input.as_deref(), Some("mp_center_puff"));
    assert_eq!(f.cell_row, Some(6));
    assert!(matches!(
        &f.code,
        FindingCode::RowNotRunnable {
            reason: RowReason::UnsupportedFunction
        }
    ));
}

#[test]
fn a_non_editable_row_carries_no_input() {
    // A sequence (several input cells) is not a row the editor shows for an input: its finding carries none.
    let csv = "QuadStick Configuration,Version 1.5,,Twice
Profile Name,,Mode one
twice.csv
XBox Outputs,Function,usb
A,normal,mp_center_puff
X,normal,mp_center_puff,mp_left_sip
";
    let findings = findings_of(csv);
    let f = findings
        .iter()
        .find(|f| matches!(f.code, FindingCode::RowNotRunnable { .. }))
        .unwrap_or_else(|| panic!("no row finding in {findings:?}"));
    assert_eq!(f.cell_row, Some(6));
    assert_eq!(f.input, None);
}

#[test]
fn a_row_the_editor_does_not_show_for_a_gesture_carries_no_input() {
    // One input alone, but not one the editor assigns: there is no gesture on the screen to take the finding to.
    let findings = findings_of(&modes(&[("usb", &[PRESS, "X,normal,not_a_tube"])]));
    let f = findings
        .iter()
        .find(|f| matches!(f.code, FindingCode::RowNotRunnable { .. }))
        .unwrap_or_else(|| panic!("no row finding in {findings:?}"));
    assert_eq!(f.cell_row, Some(6));
    assert_eq!(f.input, None);
}

#[test]
fn a_finding_on_the_second_row_of_a_gesture_carries_its_input() {
    // Every row of a gesture is editable: a finding on the second one links to the same input.
    let findings = findings_of(&modes(&[(
        "usb",
        &[PRESS, "X,increment_value,mp_center_puff"],
    )]));
    let f = findings
        .iter()
        .find(|f| matches!(f.code, FindingCode::RowNotRunnable { .. }))
        .unwrap_or_else(|| panic!("no row finding in {findings:?}"));
    assert_eq!(f.cell_row, Some(6));
    assert_eq!(f.input.as_deref(), Some("mp_center_puff"));
}

#[test]
fn a_bluetooth_mode_is_one_finding_not_one_per_row() {
    let findings = findings_of(BLUETOOTH);
    // Leaving aside what the cycle of modes says about it (here, that it cannot be reached).
    let of_mode_2: Vec<&Finding> = findings
        .iter()
        .filter(|f| f.mode == Some(2) && cycle_findings(std::slice::from_ref(f)).is_empty())
        .collect();
    assert_eq!(of_mode_2.len(), 1, "{findings:?}");
    let f = of_mode_2[0];
    assert_eq!(f.severity, Severity::Serious);
    assert!(matches!(
        &f.code,
        FindingCode::ModeNotRunning {
            state: ModeState::NotUsb { .. }
        }
    ));
    assert!(
        !findings
            .iter()
            .any(|f| matches!(f.code, FindingCode::RowNotRunnable { .. })),
        "{findings:?}"
    );
}

#[test]
fn validator_warnings_come_through() {
    let findings = findings_of(UNKNOWN_OUTPUT);
    let f = findings
        .iter()
        .find(|f| {
            matches!(
                &f.code,
                FindingCode::Validator { problem } if problem.code == ProblemCode::UnknownOutput
            )
        })
        .unwrap_or_else(|| panic!("no unknown output in {findings:?}"));
    assert_eq!(f.severity, Severity::Warning);
    assert_eq!(f.cell_row, Some(6));
    assert_eq!(f.mode, Some(1));
}

#[test]
fn a_validator_finding_in_mode_3_names_mode_3() {
    let csv = modes(&[
        ("usb", &[PRESS, INC]),
        ("usb", &[PRESS, INC]),
        ("usb", &[PRESS, INC, "not_a_button,normal,mp_left_sip"]),
    ]);
    let findings = findings_of(&csv);
    let f = findings
        .iter()
        .find(|f| {
            matches!(
                &f.code,
                FindingCode::Validator { problem } if problem.code == ProblemCode::UnknownOutput
            )
        })
        .unwrap_or_else(|| panic!("no unknown output in {findings:?}"));
    assert_eq!(f.mode, Some(3));
    // Line 1 is the file header; modes 1 and 2 take six lines each (three of header, two rows, a blank), and in mode 3
    // the unknown output is the third row, after its three lines of header.
    assert_eq!(f.cell_row, Some(19));
}

#[test]
fn findings_are_ordered_by_severity_then_mode_then_row() {
    // Mode 1: an unknown output (a warning and a row that does not run); mode 2: a row that does not run;
    // mode 3: Bluetooth.
    let csv = "QuadStick Configuration,Version 1.5,,Order\n\
Profile Name,,Mode one\n\
order.csv\n\
XBox Outputs,Function,usb\n\
A,normal,mp_center_puff\n\
not_a_button,normal,mp_left_sip\n\
X,increment_value,mp_center_sip\n\
\n\
Profile Name,,Mode two\n\
\n\
XBox Outputs,Function,usb\n\
Y,increment_value,lip\n\
\n\
Profile Name,,Mode three\n\
\n\
XBox Outputs,Function,bluetooth\n\
A,normal,mp_left_puff\n";
    let findings = findings_of(csv);
    assert!(findings.len() >= 4, "{findings:?}");
    let keys: Vec<(Severity, Option<u32>, Option<usize>)> = findings
        .iter()
        .map(|f| (f.severity, f.mode, f.cell_row))
        .collect();
    let mut sorted = keys.clone();
    sorted.sort();
    assert_eq!(keys, sorted);
    assert!(keys.iter().any(|k| k.0 == Severity::Warning));
    assert_eq!(
        keys.iter()
            .filter(|k| k.0 == Severity::Serious)
            .map(|k| k.1)
            .collect::<Vec<_>>(),
        // Mode 1: no mode change, and two rows that do not run (the unknown output and `increment_value`); mode 2:
        // unreachable and a row that does not run; mode 3: not USB and unreachable.
        vec![
            Some(1),
            Some(1),
            Some(1),
            Some(2),
            Some(2),
            Some(3),
            Some(3)
        ],
        "{findings:?}"
    );
}

#[test]
fn review_follows_edits() {
    let mut e = Editing::new(NOT_RUNNABLE, None).unwrap();
    assert!(!view(&e).findings.is_empty());
    e.assign(1, "mp_center_puff", "X", None).unwrap();
    assert_eq!(view(&e).findings, Vec::new());

    let mut e = Editing::new(UNKNOWN_OUTPUT, None).unwrap();
    assert!(
        view(&e)
            .findings
            .iter()
            .any(|f| matches!(f.code, FindingCode::Validator { .. }))
    );
    e.assign(1, "mp_left_sip", "B", None).unwrap();
    assert_eq!(view(&e).findings, Vec::new());
}

#[test]
fn findings_serialize_with_their_code_beside_them() {
    let findings = findings_of(NOT_RUNNABLE);
    let json = serde_json::to_value(&findings[0]).unwrap();
    assert_eq!(json["severity"], "serious");
    assert_eq!(json["code"], "row_not_runnable");
    assert_eq!(json["mode"], 1);
    assert_eq!(json["reason"]["code"], "unsupported_function");
}

/// The largest profile the controller loads: 16 modes of 128 rows. Run by hand with
/// `cargo test -p profiles --release --test review -- --ignored --nocapture`.
#[test]
#[ignore = "timing, run by hand"]
fn the_largest_profile_is_reviewed_quickly() {
    let inputs = [
        "mp_left_sip",
        "mp_left_puff",
        "mp_center_sip",
        "mp_center_puff",
        "mp_right_sip",
        "mp_right_puff",
        "lip",
        "up",
    ];
    let mut csv = String::from("QuadStick Configuration,Version 1.5,,Large\n");
    for m in 0..16 {
        csv.push_str(&format!("Profile Name,,Mode {m}\n"));
        csv.push_str(if m == 0 { "large.csv\n" } else { "\n" });
        csv.push_str("XBox Outputs,Function,usb\n");
        for r in 0..128 {
            let function = if r % 3 == 0 {
                "increment_value"
            } else {
                "normal"
            };
            csv.push_str(&format!("A,{function},{}\n", inputs[r % inputs.len()]));
        }
        csv.push('\n');
    }
    let e = Editing::new(&csv, None).unwrap();
    let start = Instant::now();
    let v = view(&e);
    let elapsed = start.elapsed();
    println!(
        "view of 16 x 128 rows: {elapsed:?}, {} findings",
        v.findings.len()
    );
    assert_eq!(v.modes.len(), 16);
}

/// The cases of `review_cases.json`, shared with the mock-up's review (`ui/src/api/demo-review-cases.test.ts`): each one is
/// written as a CSV and reviewed by the core, and its findings are compared without the file row.
#[test]
fn shared_review_cases() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/review_cases.json");
    let text = std::fs::read_to_string(&path).expect("review_cases.json");
    let fixture: serde_json::Value =
        serde_json::from_str(&text).expect("review_cases.json is not JSON");
    let cases = fixture["cases"].as_array().expect("cases");
    assert!(cases.len() >= 12, "the fixture has its cases");
    for case in cases {
        let name = case["name"].as_str().expect("name");
        let mut csv = String::from("QuadStick Configuration,Version 1.5,,Shared\n");
        for (i, mode) in case["modes"].as_array().expect("modes").iter().enumerate() {
            csv.push_str(&format!("Profile Name,,Mode {}\n", i + 1));
            csv.push_str(if i == 0 { "shared.csv\n" } else { "\n" });
            csv.push_str(&format!(
                "XBox Outputs,Function,{}\n",
                mode["channel"].as_str().expect("channel")
            ));
            for row in mode["rows"].as_array().expect("rows") {
                let inputs: Vec<&str> = row["inputs"]
                    .as_array()
                    .expect("inputs")
                    .iter()
                    .map(|x| x.as_str().expect("input"))
                    .collect();
                csv.push_str(&format!(
                    "{},{},{}\n",
                    row["output"].as_str().expect("output"),
                    row["function"].as_str().expect("function"),
                    inputs.join(",")
                ));
            }
            csv.push('\n');
        }
        let found: Vec<serde_json::Value> = findings_of(&csv)
            .iter()
            .map(|f| {
                let mut v = serde_json::to_value(f).expect("a finding serializes");
                v.as_object_mut().expect("an object").remove("cell_row");
                v
            })
            .collect();
        assert_eq!(
            found,
            case["findings"].as_array().expect("findings").clone(),
            "case «{name}»\n{csv}"
        );
    }
}
