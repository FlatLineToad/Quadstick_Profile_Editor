//! Mode settings: the rows `name,,value` of a mode sheet that change a preference while that mode is active
//! (`mouse_speed,,200`). The view shows them apart from the gesture rows, one per preference (the last row, the one the
//! controller keeps), and their thresholds are checked together with the profile's, as `mode_compose` in
//! `firmware/core/qs_run.c` puts them together.

mod common;

use common::{ALL_FITTED, PROFILE};
use profiles::{
    Editing, Finding, FindingCode, ModeReason, ModeSettingView, ModeValue, OrderReason, PrefName,
    PrefOrigin, PrefProblem, PrefScope, PrefValue, PrefView, ProfileError, ProfileView, RowReason,
    Severity,
};
use protocol::Capabilities;

/// One gesture on three rows (4, 5 and 6), the lip on row 7 and a mode setting on row 8.
const WITH_SETTING: &str = "Profile Name,,Two\nt.csv\nXBox Outputs,Function,usb\n\
RT,normal,mp_left_center_puff\nLB,normal,mp_left_center_puff\nincrement_mode,normal,mp_left_center_puff\nA,normal,lip\n\
mouse_speed,,200\n";

/// [`WITH_SETTING`] with one more row at the end of mode 1 (row 9).
fn with_row(row: &str) -> String {
    format!("{WITH_SETTING}{row}\n")
}

fn view(e: &Editing) -> ProfileView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
}

fn pref<'a>(v: &'a ProfileView, name: &str) -> &'a PrefView {
    v.prefs.iter().find(|p| p.name == name).unwrap()
}

/// The lines of a CSV as the app writes it (CRLF).
fn lines(csv: &str) -> Vec<String> {
    csv.split("\r\n").map(str::to_owned).collect()
}

#[test]
fn mode_settings_leave_the_rows_and_go_to_their_block() {
    let v = view(&Editing::new(WITH_SETTING, None).unwrap());
    let profile_value = pref(&v, "mouse_speed").value;
    assert_eq!(
        v.modes[0].settings,
        [ModeSettingView {
            row: 8,
            name: "mouse_speed".into(),
            value: "200".into(),
            min: 0,
            max: 1000,
            reason: None,
            profile_value: Some(profile_value),
        }]
    );
    assert!(
        v.modes[0]
            .rows
            .iter()
            .all(|r| r.output.as_deref() != Some("mouse_speed")),
        "{:?}",
        v.modes[0].rows
    );
    // The gesture rows are still there.
    assert!(
        v.modes[0]
            .rows
            .iter()
            .any(|r| r.row == Some(7) && r.output.as_deref() == Some("A"))
    );
}

#[test]
fn the_setting_name_is_the_controllers_whatever_its_case_in_the_file() {
    let v = view(&Editing::new(&with_row("Joystick_d_pad_INNER,,30"), None).unwrap());
    let names: Vec<(u32, &str)> = v.modes[0]
        .settings
        .iter()
        .map(|s| (s.row, s.name.as_str()))
        .collect();
    assert_eq!(names, [(8, "mouse_speed"), (9, "joystick_D_Pad_inner")]);
    assert_eq!(v.modes[0].settings[1].min, 10);
    assert_eq!(v.modes[0].settings[1].max, 100);
}

#[test]
fn set_mode_setting_changes_the_last_row() {
    let mut e = Editing::new(&with_row("mouse_speed,,300"), None).unwrap();
    let v = view(&e);
    assert_eq!(v.modes[0].settings.len(), 1, "{:?}", v.modes[0].settings);
    assert_eq!(v.modes[0].settings[0].row, 9);
    assert_eq!(v.modes[0].settings[0].value, "300");

    e.set_mode_setting(1, "mouse_speed", 400).unwrap();
    let after = lines(&e.profile_csv());
    assert_eq!(after[7], "mouse_speed,,200");
    assert_eq!(after[8], "mouse_speed,,400");
    assert!(e.profile_dirty());
    let v = view(&e);
    assert_eq!(v.modes[0].settings[0].value, "400");

    // Asking for what is already there changes nothing.
    let mut e = Editing::new(WITH_SETTING, None).unwrap();
    e.set_mode_setting(1, "mouse_speed", 200).unwrap();
    assert!(!e.is_dirty());
}

#[test]
fn the_value_is_the_rows_single_input_wherever_it_is() {
    // The parser skips empty cells, like the firmware (`qs_csv.c`): `mouse_speed,,,300` runs at 300.
    let mut e = Editing::new(&with_row("mouse_speed,,,300"), None).unwrap();
    let v = view(&e);
    assert_eq!(v.modes[0].settings[0].row, 9);
    assert_eq!(v.modes[0].settings[0].value, "300");
    assert_eq!(v.modes[0].settings[0].reason, None);
    assert_eq!(pref(&v, "mouse_speed").modes[0].value, 300);

    // Setting it writes that cell: the row keeps a single value and stays valid.
    e.set_mode_setting(1, "mouse_speed", 350).unwrap();
    assert_eq!(lines(&e.profile_csv())[8], "mouse_speed,,,350");
    let v = view(&e);
    assert_eq!(v.modes[0].settings[0].value, "350");
    assert_eq!(v.modes[0].settings[0].reason, None);
    assert_eq!(pref(&v, "mouse_speed").modes[0].value, 350);
}

#[test]
fn a_row_with_several_values_is_left_with_one_when_set() {
    // Two values: the controller skips the row and keeps the earlier one (200).
    let mut e = Editing::new(&with_row("mouse_speed,,200,300"), None).unwrap();
    let v = view(&e);
    assert_eq!(v.modes[0].settings[0].row, 9);
    assert_eq!(v.modes[0].settings[0].value, "200 300");
    assert_eq!(
        v.modes[0].settings[0].reason,
        Some(RowReason::InvalidSettingValue { min: 0, max: 1000 })
    );
    assert_eq!(pref(&v, "mouse_speed").modes[0].value, 200);

    // Setting it leaves column C with the new value and nothing after it: the row runs.
    e.set_mode_setting(1, "mouse_speed", 400).unwrap();
    let after = lines(&e.profile_csv());
    assert!(after[8].starts_with("mouse_speed,,400"), "{after:?}");
    assert!(!after[8].contains("300"), "{after:?}");
    let v = view(&e);
    assert_eq!(v.modes[0].settings[0].row, 9);
    assert_eq!(v.modes[0].settings[0].value, "400");
    assert_eq!(v.modes[0].settings[0].reason, None);
    assert_eq!(pref(&v, "mouse_speed").modes[0].value, 400);
}

#[test]
fn a_bad_value_from_the_file_is_shown_with_its_reason() {
    let v = view(&Editing::new(&with_row("mouse_speed,,5000"), None).unwrap());
    let settings = &v.modes[0].settings;
    assert_eq!(settings.len(), 1);
    assert_eq!(settings[0].row, 9);
    assert_eq!(settings[0].value, "5000");
    assert_eq!(
        settings[0].reason,
        Some(RowReason::InvalidSettingValue { min: 0, max: 1000 })
    );
}

#[test]
fn set_mode_setting_appends_when_missing() {
    let mut e = Editing::new(WITH_SETTING, None).unwrap();
    e.set_mode_setting(1, "joystick_d_pad_inner", 30).unwrap();
    let after = lines(&e.profile_csv());
    assert_eq!(after[7], "mouse_speed,,200");
    assert_eq!(after[8], "joystick_d_pad_inner,,30");
    let v = view(&e);
    assert_eq!(
        v.modes[0]
            .settings
            .iter()
            .map(|s| (s.row, s.name.as_str(), s.value.as_str()))
            .collect::<Vec<_>>(),
        [(8, "mouse_speed", "200"), (9, "joystick_D_Pad_inner", "30")]
    );

    // At the end of its mode, not of the file: mode 2 keeps its rows.
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = lines(&e.profile_csv());
    e.set_mode_setting(1, "mouse_speed", 150).unwrap();
    let after = lines(&e.profile_csv());
    assert_eq!(after.len(), before.len() + 1);
    assert_eq!(after[..7], before[..7]);
    assert_eq!(after[7], "mouse_speed,,150");
    assert_eq!(after[8..], before[7..]);
    let v = view(&e);
    assert_eq!(v.modes[0].settings.len(), 1);
    assert!(v.modes[1].settings.is_empty());
}

#[test]
fn set_mode_setting_refuses_out_of_range_and_unknown() {
    let mut e = Editing::new(WITH_SETTING, None).unwrap();
    let before = e.profile_csv();
    assert!(matches!(
        e.set_mode_setting(1, "mouse_speed", 1001),
        Err(ProfileError::OutOfRange { ref name, value: 1001, min: 0, max: 1000 }) if name == "mouse_speed"
    ));
    assert!(matches!(
        e.set_mode_setting(1, "mouse_speed", -1),
        Err(ProfileError::OutOfRange { .. })
    ));
    // A preference of `prefs.csv` that a mode cannot set.
    assert!(matches!(
        e.set_mode_setting(1, "digital_out_1", 1),
        Err(ProfileError::UnknownPreference(ref n)) if n == "digital_out_1"
    ));
    assert!(matches!(
        e.set_mode_setting(2, "mouse_speed", 300),
        Err(ProfileError::Mode(ModeReason::NotFound { mode: 2 }))
    ));
    assert!(matches!(
        e.remove_mode_setting(1, "digital_out_1"),
        Err(ProfileError::UnknownPreference(_))
    ));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
}

#[test]
fn remove_mode_setting_removes_every_row_of_that_name() {
    let text = with_row("Mouse_Speed,,300");
    let mut e = Editing::new(&text, None).unwrap();
    e.remove_mode_setting(1, "mouse_speed").unwrap();
    let after = lines(&e.profile_csv());
    assert!(
        !after
            .iter()
            .any(|l| l.to_ascii_lowercase().starts_with("mouse_speed")),
        "{after:?}"
    );
    assert_eq!(after[6], "A,normal,lip");
    assert!(view(&e).modes[0].settings.is_empty());

    // With none, nothing changes.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.remove_mode_setting(1, "mouse_speed").unwrap();
    assert!(!e.is_dirty());
}

#[test]
fn removing_a_mode_setting_that_breaks_the_chain_is_refused() {
    // The mode's soft puff threshold (50) holds because its hard one (60) is there: without it, the profile's (the factory
    // 40) would be below the soft one.
    let mut e = Editing::new(
        &with_row("puff_threshold_soft,,50\npuff_threshold,,60"),
        None,
    )
    .unwrap();
    let before = e.profile_csv();
    let err = e.remove_mode_setting(1, "puff_threshold").unwrap_err();
    match err {
        ProfileError::ModeOrder {
            mode: 1,
            reason: OrderReason::Chain { problem },
        } => assert_eq!(
            problem,
            PrefProblem::NotBelow {
                lower: PrefValue {
                    name: PrefName::PuffThresholdSoft,
                    value: 50,
                    origin: PrefOrigin::Game,
                },
                upper: PrefValue {
                    name: PrefName::SipPuffThreshold,
                    value: 40,
                    origin: PrefOrigin::Factory,
                },
                gap: 2,
            }
        ),
        other => panic!("{other:?}"),
    }
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
    // The other way round, both can go.
    e.remove_mode_setting(1, "puff_threshold_soft").unwrap();
    e.remove_mode_setting(1, "puff_threshold").unwrap();
    let v = view(&e);
    let left: Vec<&str> = v.modes[0]
        .settings
        .iter()
        .map(|s| s.name.as_str())
        .collect();
    assert_eq!(left, ["mouse_speed"]);
}

#[test]
fn a_mode_threshold_that_breaks_the_chain_is_refused() {
    let mut e = Editing::new(WITH_SETTING, None).unwrap();
    let before = e.profile_csv();
    // The profile's hard threshold is the factory one, 40: a soft puff threshold of 45 in the mode goes over it.
    let hard = pref(&view(&e), "sip_puff_threshold").value;
    assert_eq!(hard, 40);
    let err = e
        .set_mode_setting(1, "puff_threshold_soft", 45)
        .unwrap_err();
    match err {
        ProfileError::ModeOrder {
            mode: 1,
            reason: OrderReason::Chain { problem },
        } => assert_eq!(
            problem,
            PrefProblem::NotBelow {
                lower: PrefValue {
                    name: PrefName::PuffThresholdSoft,
                    value: 45,
                    origin: PrefOrigin::Game,
                },
                upper: PrefValue {
                    name: PrefName::SipPuffThreshold,
                    value: 40,
                    origin: PrefOrigin::Factory,
                },
                gap: 2,
            }
        ),
        other => panic!("{other:?}"),
    }
    // One point below is not enough when writing (the gap is 2, as in `prefs.csv`).
    assert!(matches!(
        e.set_mode_setting(1, "puff_threshold_soft", 39),
        Err(ProfileError::ModeOrder { mode: 1, .. })
    ));
    assert_eq!(e.profile_csv(), before);
    // Two points below is.
    e.set_mode_setting(1, "puff_threshold_soft", 38).unwrap();
    // The D-pad rings, too.
    assert!(matches!(
        e.set_mode_setting(1, "joystick_D_Pad_inner", 80),
        Err(ProfileError::ModeOrder { mode: 1, .. })
    ));
}

#[test]
fn a_sensitivity_change_that_breaks_a_mode_is_refused() {
    let mut e = Editing::new(&with_row("puff_threshold_soft,,30"), None).unwrap();
    let before = e.profile_csv();
    assert!(matches!(
        e.set_pref("sip_puff_threshold", 31, PrefScope::Game),
        Err(ProfileError::ModeOrder { mode: 1, .. })
    ));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
    e.set_pref("sip_puff_threshold", 32, PrefScope::Game)
        .unwrap();
    // A change that leaves the mode's chain as it was is not refused even if the mode is already broken.
    let mut e = Editing::new(&with_row("puff_threshold_soft,,45"), None).unwrap();
    e.set_pref("mouse_speed", 200, PrefScope::Game).unwrap();
}

/// A controller `prefs.csv` whose hard threshold (sip and puff) is 60.
const PREFS_HARD_60: &str = "Preferences,,,,
prefs.csv
Preference,Value
sip_puff_threshold,60
";

#[test]
fn resetting_the_games_sensitivity_is_checked_against_the_modes() {
    let mut e = Editing::new(WITH_SETTING, None).unwrap();
    e.set_pref("sip_puff_threshold", 60, PrefScope::Game)
        .unwrap();
    e.set_mode_setting(1, "puff_threshold_soft", 45).unwrap();
    let before = e.profile_csv();
    // Without its own row the game inherits the factory 40: the mode's 45 would go over it.
    assert!(matches!(
        e.reset_pref("sip_puff_threshold", PrefScope::Game),
        Err(ProfileError::ModeOrder { mode: 1, .. })
    ));
    assert_eq!(e.profile_csv(), before);
    assert_eq!(pref(&view(&e), "sip_puff_threshold").value, 60);
}

#[test]
fn the_controllers_sensitivity_is_checked_against_the_open_profiles_modes() {
    let mut e = Editing::new(&with_row("puff_threshold_soft,,45"), Some(PREFS_HARD_60)).unwrap();
    let (profile, prefs) = (e.profile_csv(), e.prefs_csv());
    // The game inherits the controller's hard threshold: 46 leaves the mode's 45 without its 2 points.
    assert!(matches!(
        e.set_pref("sip_puff_threshold", 46, PrefScope::Controller),
        Err(ProfileError::ModeOrder { mode: 1, .. })
    ));
    assert_eq!(
        (e.profile_csv(), e.prefs_csv()),
        (profile.clone(), prefs.clone())
    );
    assert!(!e.is_dirty());
    // Back to the factory 40, the same.
    assert!(matches!(
        e.reset_pref("sip_puff_threshold", PrefScope::Controller),
        Err(ProfileError::ModeOrder { mode: 1, .. })
    ));
    assert_eq!((e.profile_csv(), e.prefs_csv()), (profile, prefs));
    assert!(!e.is_dirty());
    // 47 leaves room.
    e.set_pref("sip_puff_threshold", 47, PrefScope::Controller)
        .unwrap();
}

#[test]
fn a_mode_already_broken_does_not_block_other_controller_changes() {
    // Broken from the file (45 over the factory 40): a change that does not move it is not refused, even if the hard
    // threshold now comes from the controller's `prefs.csv` the app makes up instead of the factory.
    let mut e = Editing::new(&with_row("puff_threshold_soft,,45"), None).unwrap();
    assert_eq!(
        pref(&view(&e), "sip_puff_threshold").origin,
        PrefOrigin::Factory
    );
    e.set_pref("mouse_speed", 200, PrefScope::Controller)
        .unwrap();
    // The same 40, now from the controller.
    let v = view(&e);
    let hard = pref(&v, "sip_puff_threshold");
    assert_eq!((hard.value, hard.origin), (40, PrefOrigin::Controller));
    e.reset_pref("mouse_speed", PrefScope::Controller).unwrap();
}

#[test]
fn a_file_with_impossible_mode_thresholds_has_a_finding() {
    let e = Editing::new(&with_row("puff_threshold_soft,,45"), None).unwrap();
    let v = view(&e);
    let found: Vec<&Finding> = v
        .findings
        .iter()
        .filter(|f| matches!(f.code, FindingCode::ModeThresholdsIgnored { .. }))
        .collect();
    assert_eq!(found.len(), 1, "{:?}", v.findings);
    let f = found[0];
    assert_eq!(f.severity, Severity::Serious);
    assert_eq!(f.mode, Some(1));
    assert_eq!(f.input, None);
    // The first setting row of the mode.
    assert_eq!(f.cell_row, Some(8));
    assert!(
        matches!(
            &f.code,
            FindingCode::ModeThresholdsIgnored {
                reason: OrderReason::Chain {
                    problem: PrefProblem::NotBelow { gap: 1, .. }
                }
            }
        ),
        "{f:?}"
    );

    // The controller only needs one point between them: 39 under 40 runs.
    let v = view(&Editing::new(&with_row("puff_threshold_soft,,39"), None).unwrap());
    assert!(
        !v.findings
            .iter()
            .any(|f| matches!(f.code, FindingCode::ModeThresholdsIgnored { .. })),
        "{:?}",
        v.findings
    );
}

#[test]
fn prefs_say_which_modes_change_them() {
    let v = view(&Editing::new(WITH_SETTING, None).unwrap());
    assert_eq!(
        pref(&v, "mouse_speed").modes,
        [ModeValue {
            mode: 1,
            value: 200
        }]
    );
    assert!(pref(&v, "sip_puff_threshold").modes.is_empty());
    // A bad last row: the controller keeps the earlier valid one.
    let v = view(&Editing::new(&with_row("mouse_speed,,5000"), None).unwrap());
    assert_eq!(
        pref(&v, "mouse_speed").modes,
        [ModeValue {
            mode: 1,
            value: 200
        }]
    );
}

#[test]
fn a_mode_the_controller_does_not_run_changes_no_preference() {
    // Mode 2 is for Bluetooth: the controller never applies its settings. The mode still shows them.
    let text = format!(
        "{WITH_SETTING}\nProfile Name,,Phone\n\nXBox Outputs,Function,bluetooth\nB,normal,lip\nmouse_speed,,300\n\n\
Profile Name,,Last\n\nXBox Outputs,Function,usb\nB,normal,lip\nmouse_speed,,400\n"
    );
    let v = view(&Editing::new(&text, None).unwrap());
    assert_eq!(v.modes.len(), 3);
    assert_eq!(v.modes[1].settings[0].value, "300");
    assert_eq!(
        pref(&v, "mouse_speed").modes,
        [
            ModeValue {
                mode: 1,
                value: 200
            },
            ModeValue {
                mode: 3,
                value: 400
            }
        ]
    );
}
