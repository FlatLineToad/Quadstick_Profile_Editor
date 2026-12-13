//! Editing any mode of a profile, and adding, duplicating, renaming and removing modes (`Editing`).
//!
//! The texts are compared by lines: the CSV writer ends its lines with CRLF.

mod common;

use common::{ALL_FITTED, PROFILE};
use profiles::{
    ActionReason, Editing, Format, ModeReason, ModeState, ProfileError, ProfileView, RowReason,
    export_profile, import_profile,
};
use protocol::Capabilities;
use tempfile::TempDir;

fn lines(t: &str) -> Vec<String> {
    t.lines().map(str::to_owned).collect()
}

fn view(e: &Editing) -> ProfileView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
}

/// A profile of `n` USB modes named `M1`, `M2`... each with a row `A,normal,mp_center_puff`.
fn numbered(n: usize) -> String {
    let mut text = String::from("QuadStick Configuration,Version 1.5,,Test\n");
    for i in 1..=n {
        text.push_str(&format!(
            "Profile Name,,M{i}\ntest.csv\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\n\n"
        ));
    }
    text
}

fn editing(text: &str) -> Editing {
    Editing::new(text, None).unwrap()
}

fn text_lines(e: &Editing) -> Vec<String> {
    lines(&e.profile_csv())
}

/// The error is `Mode(reason)`.
fn mode_error(result: Result<impl std::fmt::Debug, ProfileError>) -> ModeReason {
    match result {
        Err(ProfileError::Mode(reason)) => reason,
        other => panic!("expected a mode error, got {other:?}"),
    }
}

#[test]
fn every_mode_has_one_row_per_input_then_the_rest() {
    let v = view(&editing(PROFILE));
    assert_eq!(v.modes.len(), 2);
    let inputs = Capabilities::v1().inputs;
    for (i, mode) in v.modes.iter().enumerate() {
        assert_eq!(mode.n as usize, i + 1);
        let first: Vec<&str> = mode.rows[..inputs.len()]
            .iter()
            .map(|r| r.inputs[0].as_str())
            .collect();
        let expected: Vec<&str> = inputs.iter().map(String::as_str).collect();
        assert_eq!(first, expected, "mode {}", mode.n);
        assert!(mode.rows[..inputs.len()].iter().all(|r| r.editable));
    }
    assert_eq!(v.modes[0].name.as_deref(), Some("Mode one"));
    let y = v.modes[1]
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_left_sip"])
        .unwrap();
    assert_eq!(y.output.as_deref(), Some("Y"));
}

#[test]
fn a_repeated_input_in_mode_2_is_editable_on_each_row() {
    let text = "QuadStick Configuration,Version 1.5,,Test
Profile Name,,M1
test.csv
XBox Outputs,Function,usb
A,normal,mp_center_puff

Profile Name,,M2
test.csv
XBox Outputs,Function,usb
B,normal,mp_left_sip
X,normal,mp_left_sip
";
    let v = view(&editing(text));
    // The inputs and the 16 tube combinations come first.
    let inputs = Capabilities::v1().inputs.len() + Capabilities::v1().combination_inputs().count();
    let rows = &v.modes[1].rows;
    // The gesture shows once per row, both editable, one after the other and with their CSV row numbers; nothing is left
    // over after the inputs and combinations.
    assert_eq!(rows.len(), inputs + 1);
    let left_sip: Vec<(Option<u32>, Option<&str>, bool)> = rows
        .iter()
        .filter(|r| r.inputs == ["mp_left_sip"])
        .map(|r| (r.row, r.output.as_deref(), r.editable))
        .collect();
    assert_eq!(
        left_sip,
        [(Some(10), Some("B"), true), (Some(11), Some("X"), true)]
    );
    assert!(rows.iter().all(|r| r.editable));
}

#[test]
fn assigning_in_mode_2_changes_only_mode_2() {
    let mut e = editing(PROFILE);
    let before = text_lines(&e);
    let rows_before = view(&e).modes[0].rows.clone();
    e.assign(2, "mp_center_puff", "X", None).unwrap();

    let mut expected = before.clone();
    let at = expected
        .iter()
        .position(|l| l == "Y,normal,mp_left_sip")
        .unwrap();
    // A row the app adds is written out to the action column, as in mode 1.
    expected.insert(at + 1, "X,normal,mp_center_puff,,,,,,,,,".to_owned());
    assert_eq!(text_lines(&e), expected);

    let v = view(&e);
    assert_eq!(v.modes[0].rows, rows_before);
    let added = v.modes[1]
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_center_puff"])
        .expect("mode 2 has the new row");
    assert_eq!(added.output.as_deref(), Some("X"));
    assert!(e.profile_dirty());
}

#[test]
fn set_function_at_and_remove_row_in_mode_2() {
    let mut e = editing(PROFILE);
    let before = text_lines(&e);
    let mode_1 = view(&e).modes[0].rows.clone();
    let row = view(&e).modes[1]
        .rows
        .iter()
        .find_map(|f| f.row.filter(|_| f.inputs == ["mp_left_sip"]))
        .expect("mode 2 has a row for mp_left_sip");

    e.set_function_at(2, row, "mp_left_sip", "toggle").unwrap();
    let mut expected = before.clone();
    for line in &mut expected {
        if line == "Y,normal,mp_left_sip" {
            *line = "Y,toggle,mp_left_sip".to_owned();
        }
    }
    assert_eq!(text_lines(&e), expected);

    e.remove_row(2, row, "mp_left_sip").unwrap();
    expected.retain(|l| l != "Y,toggle,mp_left_sip");
    assert_eq!(text_lines(&e), expected);
    assert_eq!(view(&e).modes[0].rows, mode_1);
}

#[test]
fn editing_mode_3_of_an_imported_profile() {
    let mut e = editing(&numbered(3));
    let before = text_lines(&e);
    e.assign(3, "mp_left_sip", "B", Some("brake")).unwrap();
    let after = text_lines(&e);
    assert_eq!(after.len(), before.len() + 1);
    // Only the block of mode 3 changed: everything up to its `Profile Name` row is the same.
    let start = before.iter().position(|l| l == "Profile Name,,M3").unwrap();
    assert_eq!(after[..=start], before[..=start]);
    assert!(after[start..].contains(&"B,normal,mp_left_sip,,,,,,,,,brake".to_owned()));
}

#[test]
fn a_mode_that_does_not_exist_is_refused() {
    let mut e = editing(PROFILE);
    let before = e.profile_csv();
    let not_found = |mode| ModeReason::NotFound { mode };
    assert_eq!(
        mode_error(e.assign(3, "mp_left_sip", "A", None)),
        not_found(3)
    );
    assert_eq!(
        mode_error(e.assign(0, "mp_left_sip", "A", None)),
        not_found(0)
    );
    assert_eq!(
        mode_error(e.set_function_at(3, 1, "mp_left_sip", "toggle")),
        not_found(3)
    );
    assert_eq!(mode_error(e.remove_row(3, 1, "mp_left_sip")), not_found(3));
    assert_eq!(mode_error(e.rename_mode(3, "x")), not_found(3));
    assert_eq!(mode_error(e.duplicate_mode(3, "x")), not_found(3));
    assert_eq!(mode_error(e.remove_mode(3)), not_found(3));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
}

#[test]
fn the_mode_change_outputs_can_be_assigned_and_other_extra_outputs_cannot() {
    let mut e = editing(PROFILE);
    e.assign(1, "right_sip", "increment_mode", None).unwrap();
    e.assign(2, "right_puff", "decrement_mode", None).unwrap();
    let v = view(&e);
    let in_mode_1 = v.modes[0]
        .rows
        .iter()
        .find(|r| r.inputs == ["right_sip"])
        .unwrap();
    assert_eq!(in_mode_1.output.as_deref(), Some("increment_mode"));
    assert!(in_mode_1.supported);
    let in_mode_2 = v.modes[1]
        .rows
        .iter()
        .find(|r| r.inputs == ["right_puff"])
        .unwrap();
    assert_eq!(in_mode_2.output.as_deref(), Some("decrement_mode"));
    assert!(in_mode_2.supported);

    assert!(matches!(
        e.assign(1, "right_sip", "mouse_left", None),
        Err(ProfileError::InvalidOutput(o)) if o == "mouse_left"
    ));
}

#[test]
fn an_action_name_is_shared_across_modes() {
    let mut e = editing(PROFILE);
    let name_taken = ProfileError::InvalidAction(ActionReason::NameTaken {
        name: "Jump".to_owned(),
    });
    let err = e.assign(2, "mp_left_puff", "B", Some("Jump")).unwrap_err();
    assert_eq!(format!("{err:?}"), format!("{name_taken:?}"));
    e.assign(2, "mp_left_puff", "A", Some("Jump")).unwrap();
}

/// The error is `InvalidAction(reason)`.
fn action_error(result: Result<(), ProfileError>) -> ActionReason {
    match result {
        Err(ProfileError::InvalidAction(reason)) => reason,
        other => panic!("expected an action error, got {other:?}"),
    }
}

#[test]
fn set_action_names_every_row_of_the_mode_with_that_output_and_only_its_name_changes() {
    let mut e = editing(PROFILE);
    // A second gesture for B in mode one: both rows get the name.
    e.assign(1, "mp_left_puff", "B", None).unwrap();
    e.set_action(1, "B", Some("  Attack ")).unwrap();
    let v = view(&e);
    for input in ["mp_center_sip", "mp_left_puff"] {
        let row = v.modes[0]
            .rows
            .iter()
            .find(|r| r.inputs == [input])
            .unwrap();
        assert_eq!(row.output.as_deref(), Some("B"), "{input}");
        assert_eq!(row.action.as_deref(), Some("Attack"), "{input}");
    }
    let text = e.profile_csv();
    assert!(
        text.lines()
            .any(|l| l == "B,normal,mp_center_sip,,,,,,,,,Attack"),
        "{text}"
    );
    // The row of A (its notes and its name) stays as it was.
    let a_row = PROFILE.lines().find(|l| l.starts_with("A,")).unwrap();
    assert!(text.lines().any(|l| l == a_row), "{text}");
}

#[test]
fn set_action_with_nothing_removes_the_name_and_asking_for_what_is_there_does_not_dirty() {
    let mut e = editing(PROFILE);
    e.set_action(1, "A", Some("Jump")).unwrap();
    assert!(!e.is_dirty());
    e.set_action(1, "A", None).unwrap();
    assert!(e.is_dirty());
    let row = view(&e).modes[0]
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_center_puff"])
        .cloned()
        .unwrap();
    assert_eq!(row.action, None);
    assert_eq!(row.output.as_deref(), Some("A"));
    e.set_action(1, "A", Some("")).unwrap();
}

#[test]
fn set_action_refuses_a_button_without_gesture_a_bad_name_and_a_name_of_another_output() {
    let mut e = editing(PROFILE);
    let before = e.profile_csv();
    assert_eq!(
        action_error(e.set_action(1, "Y", Some("Jump"))),
        ActionReason::NoGesture {
            name: "Jump".to_owned()
        }
    );
    assert_eq!(
        action_error(e.set_action(1, "B", Some(&"x".repeat(41)))),
        ActionReason::InvalidName {
            name: "x".repeat(41)
        }
    );
    // «Jump» is the name of A: B cannot have it, in this mode or in another.
    assert_eq!(
        action_error(e.set_action(1, "B", Some("jump"))),
        ActionReason::NameTaken {
            name: "jump".to_owned()
        }
    );
    assert_eq!(
        action_error(e.set_action(2, "Y", Some("Jump"))),
        ActionReason::NameTaken {
            name: "Jump".to_owned()
        }
    );
    assert!(matches!(
        e.set_action(3, "A", Some("Jump")),
        Err(ProfileError::Mode(ModeReason::NotFound { mode: 3 }))
    ));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
}

#[test]
fn adding_a_mode_appends_it_after_the_last_mode() {
    let mut e = editing(PROFILE);
    let before = text_lines(&e);
    assert_eq!(e.add_mode("Menus").unwrap(), 3);

    let mut expected = before;
    expected
        .extend(["", "Profile Name,,Menus", "", "XBox Outputs,Function,usb"].map(str::to_owned));
    assert_eq!(text_lines(&e), expected);

    let v = view(&e);
    assert_eq!(v.modes.len(), 3);
    let added = &v.modes[2];
    assert_eq!(added.n, 3);
    assert_eq!(added.name.as_deref(), Some("Menus"));
    assert_eq!(added.state, ModeState::Runs);
    assert!(added.rows.iter().all(|r| r.output.is_none()));
    assert!(e.format_problems().is_empty());
    // Reopened, the same view (except that it is no longer unsaved).
    let reopened = view(&Editing::new(&e.profile_csv(), None).unwrap());
    assert!(v.profile_dirty && !reopened.profile_dirty);
    assert_eq!(
        ProfileView {
            profile_dirty: false,
            ..v
        },
        reopened
    );
}

#[test]
fn adding_a_mode_goes_before_a_preferences_sheet() {
    let text =
        format!("{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nmouse_speed,30\n");
    let mut e = editing(&text);
    let before = text_lines(&e);
    let i = before.iter().position(|l| l == "Preferences").unwrap();
    assert_eq!(e.add_mode("Menus").unwrap(), 3);

    let mut expected = before[..i].to_vec();
    expected
        .extend(["Profile Name,,Menus", "", "XBox Outputs,Function,usb", ""].map(str::to_owned));
    expected.extend_from_slice(&before[i..]);
    assert_eq!(text_lines(&e), expected);
    assert!(!e.profile_csv().ends_with("\r\n\r\n") && !e.profile_csv().ends_with("\n\n"));
}

#[test]
fn adding_a_mode_when_preferences_sits_between_modes() {
    let text = "QuadStick Configuration,Version 1.5,,Test\n\
Profile Name,,Mode one\ntest.csv\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\n\n\
Preferences\n\nPreference,Value,Units,Description\nmouse_speed,30\n\n\
Profile Name,,Mode two\n\nXBox Outputs,Function,usb\nY,normal,mp_left_sip\n";
    let mut e = editing(text);
    let before = text_lines(&e);
    assert_eq!(e.add_mode("Menus").unwrap(), 3);
    let mut expected = before;
    expected
        .extend(["", "Profile Name,,Menus", "", "XBox Outputs,Function,usb"].map(str::to_owned));
    assert_eq!(text_lines(&e), expected);
    let v = view(&e);
    assert_eq!(v.modes[2].name.as_deref(), Some("Menus"));
}

#[test]
fn a_new_mode_takes_the_label_and_channel_of_mode_1() {
    let text = PROFILE.replace(
        "XBox Outputs,Function,usb,,,,,,,,,Action",
        "PlayStation Outputs,Function,both,,,,,,,,,Action",
    );
    let mut e = editing(&text);
    e.add_mode("Menus").unwrap();
    assert!(text_lines(&e).ends_with(&["PlayStation Outputs,Function,both".to_owned()]));

    let text = PROFILE.replace(
        "XBox Outputs,Function,usb,,,,,,,,,Action",
        ",Function,usb,,,,,,,,,Action",
    );
    let mut e = editing(&text);
    e.add_mode("Menus").unwrap();
    assert!(text_lines(&e).ends_with(&["XBox Outputs,Function,usb".to_owned()]));
}

#[test]
fn a_new_mode_is_for_usb_even_if_mode_1_is_not() {
    let text = PROFILE.replace(
        "XBox Outputs,Function,usb,,,,,,,,,Action",
        "XBox Outputs,Function,bluetooth,,,,,,,,,Action",
    );
    let mut e = editing(&text);
    let n = e.add_mode("Menus").unwrap();
    assert!(text_lines(&e).ends_with(&["XBox Outputs,Function,usb".to_owned()]));
    assert_eq!(view(&e).modes[n as usize - 1].state, ModeState::Runs);
}

#[test]
fn sixteen_modes_at_most() {
    let too_many = ModeReason::TooMany { max: 16 };
    let mut e = editing(&numbered(16));
    let before = e.profile_csv();
    assert_eq!(mode_error(e.add_mode("x")), too_many);
    assert_eq!(mode_error(e.duplicate_mode(1, "x")), too_many);
    assert_eq!(e.profile_csv(), before);

    assert_eq!(editing(&numbered(15)).add_mode("x").unwrap(), 16);

    let mut e = editing(&numbered(18));
    e.remove_mode(18).unwrap();
    assert_eq!(mode_error(e.add_mode("x")), too_many);
}

#[test]
fn duplicating_a_mode_copies_its_rows_and_channel() {
    let mut e = editing(PROFILE);
    let before = text_lines(&e);
    let v_before = view(&e);
    assert_eq!(e.duplicate_mode(1, "Copy").unwrap(), 3);

    // Mode 1's block: from its `Profile Name` row to its last row that is not blank.
    let first = before
        .iter()
        .position(|l| l.starts_with("Profile Name,,Mode one"))
        .unwrap();
    let last = before
        .iter()
        .position(|l| l == "left_trigger,normal,lip")
        .unwrap();
    let mut block = before[first..=last].to_vec();
    block[0] = block[0].replacen("Mode one", "Copy", 1);
    block[1] = String::new();
    let mut expected = before;
    expected.push(String::new());
    expected.extend(block);
    assert_eq!(text_lines(&e), expected);

    let v = view(&e);
    let copy = &v.modes[2];
    assert_eq!(copy.n, 3);
    assert_eq!(copy.name.as_deref(), Some("Copy"));
    let with_output: Vec<_> = v_before.modes[0]
        .rows
        .iter()
        .filter(|r| r.output.is_some())
        .map(|r| (r.inputs.clone(), r.output.clone(), r.action.clone()))
        .collect();
    let copied: Vec<_> = copy
        .rows
        .iter()
        .filter(|r| r.output.is_some())
        .map(|r| (r.inputs.clone(), r.output.clone(), r.action.clone()))
        .collect();
    // The view lists the inputs in the controller's order and the copy in file order.
    let sorted = |mut v: Vec<(Vec<String>, Option<String>, Option<String>)>| {
        v.sort();
        v
    };
    assert_eq!(sorted(copied), sorted(with_output));

    // A copy of a mode that is not for USB is not for USB either.
    let text = PROFILE.replace(
        "XBox Outputs,Function,usb\nY,",
        "XBox Outputs,Function,bluetooth\nY,",
    );
    let mut e = editing(&text);
    assert_eq!(e.duplicate_mode(2, "Copy").unwrap(), 3);
    assert_eq!(
        view(&e).modes[2].state,
        ModeState::NotUsb {
            channel: "bluetooth".to_owned()
        }
    );
}

#[test]
fn duplicating_with_an_empty_name_leaves_the_copy_without_a_name() {
    let mut e = editing(PROFILE);
    e.duplicate_mode(2, "").unwrap();
    let copy_first = text_lines(&e)
        .iter()
        .rposition(|l| l.starts_with("Profile Name"))
        .unwrap();
    assert_eq!(text_lines(&e)[copy_first], "Profile Name,,");
    assert_eq!(view(&e).modes[2].name, None);
}

#[test]
fn renaming_a_mode() {
    let mut e = editing(PROFILE);
    e.rename_mode(2, "  Driving  ").unwrap();
    assert!(text_lines(&e).contains(&"Profile Name,,Driving".to_owned()));
    assert!(e.profile_dirty());
    let after_first = e.profile_csv();

    // The same name again: nothing changes.
    e.rename_mode(2, "Driving").unwrap();
    assert_eq!(e.profile_csv(), after_first);
    assert!(e.profile_dirty());

    e.rename_mode(2, "").unwrap();
    assert!(text_lines(&e).contains(&"Profile Name,,".to_owned()));
    assert_eq!(view(&e).modes[1].name, None);

    let too_long = "a".repeat(41);
    for bad in [too_long.as_str(), "a\nb", "a\tb"] {
        assert_eq!(
            mode_error(e.rename_mode(2, bad)),
            ModeReason::InvalidName {
                name: bad.to_owned()
            }
        );
    }
    assert_eq!(
        mode_error(e.rename_mode(2, "  a\nb  ")),
        ModeReason::InvalidName {
            name: "a\nb".to_owned()
        }
    );
}

#[test]
fn removing_a_mode() {
    let mut e = editing(PROFILE);
    let before = text_lines(&e);
    e.remove_mode(2).unwrap();
    let blank = before.iter().position(|l| l.is_empty()).unwrap();
    assert_eq!(text_lines(&e), before[..blank].to_vec());
    assert_eq!(mode_error(e.remove_mode(1)), ModeReason::OnlyOne);
}

#[test]
fn removing_mode_1_moves_the_file_name() {
    let mut e = editing(PROFILE);
    e.remove_mode(1).unwrap();
    let v = view(&e);
    assert!(v.modes.len() == 1);
    let l = text_lines(&e);
    let first = l
        .iter()
        .position(|x| x.starts_with("Profile Name"))
        .unwrap();
    assert_eq!(l[first], "Profile Name,,Mode two");
    assert_eq!(l[first + 1], "test.csv");
    assert!(e.format_problems().is_empty());
}

#[test]
fn editing_a_misread_mode_changes_the_sheet_the_app_shows() {
    let text = numbered(3).replace("Profile Name,,M2", "profile Name,,M2");
    let mut e = editing(&text);
    assert_eq!(view(&e).modes[1].state, ModeState::Misread);
    let before = text_lines(&e);
    e.assign(2, "mp_left_sip", "B", None).unwrap();
    let after = text_lines(&e);
    assert_eq!(after.len(), before.len() + 1);
    let start = before.iter().position(|l| l == "profile Name,,M2").unwrap();
    assert_eq!(after[..=start], before[..=start]);
    let end = before.iter().position(|l| l == "Profile Name,,M3").unwrap();
    // The new row is inside the block of `profile Name,,M2`, and mode 3 is as it was.
    assert!(
        after[start..end]
            .iter()
            .any(|l| l.starts_with("B,normal,mp_left_sip"))
    );
    assert_eq!(after[end + 1..], before[end..]);
    assert_eq!(view(&e).modes[1].state, ModeState::Misread);
}

#[test]
fn the_mode_limits_still_show_after_editing() {
    let text = "QuadStick Configuration,Version 1.5,,Test\n\
Profile Name,,One\ntest.csv\nXBox Outputs,Function,usb\nA,normal,mp_center_puff\n\n\
Profile Name,,Two\n\nXBox Outputs,Function,usb\nB,normal,mp_center_sip\nPreferences2,,lip\n\n";
    let mut e = editing(text);
    e.assign(2, "mp_left_sip", "Y", None).unwrap();
    let row = view(&e).modes[1]
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_left_sip"])
        .cloned()
        .unwrap();
    assert!(matches!(row.reason, Some(RowReason::ModeEndsEarly { .. })));

    let text = PROFILE.replace(
        "XBox Outputs,Function,usb\nY,",
        "XBox Outputs,Function,bluetooth\nY,",
    );
    let mut e = editing(&text);
    e.assign(2, "mp_left_puff", "B", None).unwrap();
    let row = view(&e).modes[1]
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_left_puff"])
        .cloned()
        .unwrap();
    assert_eq!(row.reason, Some(RowReason::ModeNotUsb));
}

#[test]
fn a_mode_name_with_a_comma_and_quotes_round_trips() {
    let name = "Menú, \"pausa\"";
    let mut e = editing(PROFILE);
    e.add_mode(name).unwrap();
    let csv = e.profile_csv();
    assert!(lines(&csv).contains(&"Profile Name,,\"Menú, \"\"pausa\"\"\"".to_owned()));
    assert_eq!(
        view(&Editing::new(&csv, None).unwrap()).modes[2]
            .name
            .as_deref(),
        Some(name)
    );

    // Through Excel and back. The quotes are left out of this check: the workbook reader of `qcm-config` drops the
    // XML entities of a cell (`&quot;`), whatever the cell, so a `"` does not survive an `.xlsx` (see the task report).
    let name = "Menú, pausa";
    let mut e = editing(PROFILE);
    e.add_mode(name).unwrap();
    let dir = TempDir::new().unwrap();
    let xlsx = dir.path().join("p.xlsx");
    export_profile(&e.profile_csv(), &xlsx, Format::Xlsx).unwrap();
    let (back, _) = import_profile(&xlsx, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert_eq!(
        view(&Editing::new(&back, None).unwrap()).modes[2]
            .name
            .as_deref(),
        Some(name)
    );
}

#[test]
fn removing_a_mode_before_a_preferences_sheet() {
    let prefs = "
Preferences

Preference,Value,Units,Description
mouse_speed,30
";
    let mut e = editing(&format!("{PROFILE}{prefs}"));
    let before = text_lines(&e);
    // Mode 1's block, a blank line, then Preferences as it was.
    let mode_1_end = before.iter().position(|l| l.is_empty()).unwrap();
    let preferences = before.iter().position(|l| l == "Preferences").unwrap();
    let mut expected = before[..mode_1_end].to_vec();
    expected.push(String::new());
    expected.extend_from_slice(&before[preferences..]);
    e.remove_mode(2).unwrap();
    assert_eq!(text_lines(&e), expected);
}

#[test]
fn removing_the_last_mode_of_a_file_that_ends_in_a_blank_line() {
    let mut e = editing(&numbered(2));
    let csv = e.profile_csv();
    assert!(csv.ends_with("\r\n\r\n"), "{csv:?}");
    e.remove_mode(2).unwrap();
    let csv = e.profile_csv();
    assert!(!csv.ends_with("\r\n\r\n"), "{csv:?}");
    assert!(!text_lines(&e).last().unwrap().is_empty());
}
