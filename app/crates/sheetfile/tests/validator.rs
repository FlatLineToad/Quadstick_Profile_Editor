// SPDX-License-Identifier: GPL-3.0-or-later
//! The validator's rules, one by one, and the order its findings come in.

use sheetfile::IssueCode::{self, *};
use sheetfile::{ProfileFile, Severity, parse_and_validate};

fn found(text: &str) -> Vec<(IssueCode, String)> {
    parse_and_validate(text)
        .1
        .into_iter()
        .map(|i| {
            assert_eq!(i.severity, i.code.severity());
            (i.code, i.cell)
        })
        .collect()
}

fn expect(text: &str, expected: &[(IssueCode, &str)]) {
    let expected: Vec<(IssueCode, String)> = expected
        .iter()
        .map(|(c, cell)| (*c, (*cell).to_owned()))
        .collect();
    assert_eq!(found(text), expected, "{text}");
}

/// A mode sheet named `game.csv` with the given rows from row 4 on.
fn mode(rows: &str) -> String {
    format!("Profile Name,,Game\ngame.csv\nXBox Outputs,Function,usb\n{rows}")
}

/// A preferences sheet in `game.csv` with the given rows from row 4 on.
fn prefs(rows: &str) -> String {
    format!("Preferences\ngame.csv\nPreference,Value\n{rows}")
}

fn named(file: &str) -> String {
    format!("Profile Name,,Game\n{file}\nXBox Outputs,Function,usb\nA,normal,lip\n")
}

#[test]
fn a_plain_profile_has_nothing_to_report() {
    expect(
        &mode("A,normal,mp_center_puff\nleft_joy_up,normal,up\nkb_a,toggle,lip,none\n"),
        &[],
    );
}

#[test]
fn an_empty_file_has_no_sheet_and_no_file_name() {
    expect("", &[(NoDeviceSheet, "A1"), (FilenameMissing, "A2")]);
    let (_, issues) = parse_and_validate("");
    assert!(issues.iter().all(|i| i.severity == Severity::Error));
}

#[test]
fn a_missing_file_name_stops_the_other_file_name_rules() {
    expect(&named("  "), &[(FilenameMissing, "A2")]);
    expect(
        &format!("QuadStick Configuration\n{}", named("")),
        &[(FilenameMissing, "A3")],
    );
}

#[test]
fn the_file_name_rules_are_independent() {
    expect(&named("game.txt"), &[(FilenameUnsafe, "A2")]);
    expect(&named(".csv"), &[(FilenameUnsafe, "A2")]);
    expect(&named("a.CSV"), &[]);
    expect(&named("my game.csv"), &[(FilenameUnsafe, "A2")]);
    for bad in [
        "a/b.csv", "a:b.csv", "a*b.csv", "a?b.csv", "a<b.csv", "a>b.csv", "a|b.csv", "a\tb.csv",
    ] {
        assert_eq!(
            found(&named(bad))[0],
            (FilenameUnsafe, "A2".to_owned()),
            "{bad}"
        );
    }
    expect(&named("con.csv"), &[(FilenameReserved, "A2")]);
    expect(&named("LPT9.x.csv"), &[(FilenameReserved, "A2")]);
    expect(&named("com0.csv"), &[]);
    expect(&named("com10.csv"), &[]);
    expect(&named("console.csv"), &[]);
    expect(
        &named("nul"),
        &[(FilenameUnsafe, "A2"), (FilenameReserved, "A2")],
    );
    expect(&named("Prefs.csv"), &[(FilenameIsPrefs, "A2")]);
    expect(&named("DEFAULT.csv"), &[(FilenameIsDefault, "A2")]);
}

#[test]
fn the_file_name_limit_is_31_utf16_units() {
    let name = |n: usize| format!("{}.csv", "a".repeat(n - 4));
    expect(&named(&name(31)), &[]);
    expect(&named(&name(32)), &[(FilenameTooLong, "A2")]);
    // An emoji is two units: 26 + 2 + 4 = 32.
    let wide = format!("{}\u{1F600}.csv", "a".repeat(26));
    assert!(found(&named(&wide)).contains(&(FilenameTooLong, "A2".to_owned())));
    let wide = format!("{}\u{1F600}.csv", "a".repeat(25));
    assert!(!found(&named(&wide)).contains(&(FilenameTooLong, "A2".to_owned())));
}

#[test]
fn the_seventeenth_mode_and_the_129th_row_are_pointed_at() {
    let sheet =
        |i: usize| format!("Profile Name,,M{i}\n\nXBox Outputs,Function,usb\nA,normal,lip\n\n");
    let mut text = named("game.csv");
    text.push('\n');
    for i in 2..=16 {
        text.push_str(&sheet(i));
    }
    expect(&text, &[]);
    text.push_str(&sheet(17));
    text.push_str(&sheet(18));
    // Sheet n starts at row 1 + 5 (n - 1).
    expect(&text, &[(TooManyModes, "A81")]);

    // Rows count when their output is known or is a setting; others do not.
    let mut rows = String::from("nonsense,normal,lip\n,normal,lip\n");
    for _ in 0..127 {
        rows.push_str("A,normal,lip\n");
    }
    rows.push_str("mouse_speed,,200\n");
    let ok = [(UnknownOutput, "A4"), (RowWithoutOutput, "A5")];
    expect(&mode(&rows), &ok);
    rows.push_str("B,normal,lip\nX,normal,lip\n");
    expect(&mode(&rows), &[(TooManyRows, "A134"), ok[0], ok[1]]);
}

#[test]
fn the_channel_rules() {
    let with = |channel: &str, row: &str| {
        format!("Profile Name,,Game\ngame.csv\nXBox Outputs,Function,{channel}\n{row}\n")
    };
    for fine in ["usb", "", "none", "bluetooth"] {
        expect(&with(fine, "A,normal,lip"), &[]);
    }
    expect(&with("USB", "A,normal,lip"), &[(ChannelInexact, "C3")]);
    expect(&with("wifi", "A,normal,lip"), &[(ChannelInexact, "C3")]);
    expect(
        &with("both", "A,normal,lip"),
        &[(ChannelBothNeedsNewerFirmware, "C3")],
    );
    expect(
        &with("bluetooth", "kb_a,normal,lip"),
        &[(MouseKeyboardUsbOnly, "C3")],
    );
    expect(
        &with("none", "mouse_left,normal,left"),
        &[(MouseKeyboardUsbOnly, "C3")],
    );
    expect(
        &with("both", "mouse_left,normal,left"),
        &[(ChannelBothNeedsNewerFirmware, "C3")],
    );
    // `mouse_speed` set for the mode is a setting, not a mouse output.
    expect(&with("bluetooth", "mouse_speed,,200"), &[]);
    // With a version header the cell moves down.
    expect(
        &format!("QuadStick Configuration\n{}", with("x", "A,normal,lip")),
        &[(ChannelInexact, "C4")],
    );
}

#[test]
fn outputs_are_known_legacy_or_unknown() {
    expect(&mode("circle,normal,lip\n"), &[]);
    expect(
        &mode("gyroscope_cw,normal,lip\n"),
        &[(LegacyOutputName, "A4")],
    );
    expect(&mode("a,normal,lip\n"), &[(UnknownOutput, "A4")]);
    // `none` is an output that does nothing (tests/parity.rs); names match with their exact case.
    expect(&mode("none,normal,lip\n"), &[]);
    expect(&mode("None,normal,lip\n"), &[(UnknownOutput, "A4")]);
    expect(&mode(",normal,lip\n"), &[(RowWithoutOutput, "A4")]);
    expect(
        &mode("reset_quadstick,normal,lip\n"),
        &[(ResetQuadstickBootloader, "A4")],
    );
}

#[test]
fn inputs_are_checked_at_their_own_column() {
    expect(
        &mode("A,normal,lip,,push,nope,none,,,right_sip_long\n"),
        &[
            (LegacyInputName, "E4"),
            (UnknownInput, "F4"),
            (LegacyInputName, "J4"),
        ],
    );
    expect(&mode("A,normal,Lip\n"), &[(UnknownInput, "C4")]);
    expect(&mode("A,normal,lip_soft\n"), &[(LegacyInputName, "C4")]);
}

#[test]
fn the_function_name_must_be_exact() {
    expect(&mode("A,,lip\n"), &[(EmptyFunction, "B4")]);
    expect(&mode("A,Normal,lip\n"), &[(InexactFunction, "B4")]);
    // After an inexact name nothing else about the function is said.
    expect(&mode("A,Repeat x -1 9 9,lip\n"), &[(InexactFunction, "B4")]);
    // Only ASCII spaces split the cell.
    expect(
        &mode("A,repeat\t5,lip\n"),
        &[(UnsupportedCharacter, "B4"), (InexactFunction, "B4")],
    );
    expect(&mode("A,  repeat   5   10 ,lip\n"), &[]);
}

#[test]
fn function_numbers_are_counted_and_checked_one_by_one() {
    expect(&mode("A,normal 5,lip\n"), &[(ExtraFunctionNumbers, "B4")]);
    expect(&mode("A,duty 50 60,lip\n"), &[(ExtraFunctionNumbers, "B4")]);
    expect(
        &mode("A,delay_off 0 x -3,lip\n"),
        &[
            (ExtraFunctionNumbers, "B4"),
            (FunctionNumberOutOfRange, "B4"),
            (FunctionNumberNotInteger, "B4"),
            (FunctionNumberNegative, "B4"),
        ],
    );
    expect(
        &mode("A,pulse 1.5,lip\n"),
        &[(FunctionNumberNotInteger, "B4")],
    );
    // A plus sign reads as a number; the character itself is not one the controller takes.
    expect(
        &mode(
            "A,pulse +5 16383,lip
",
        ),
        &[(UnsupportedCharacter, "B4")],
    );
    expect(
        &mode(
            "A,pulse 5 16383,lip
",
        ),
        &[],
    );
    expect(&mode("A,pulse -5,lip\n"), &[(FunctionNumberNegative, "B4")]);
}

#[test]
fn the_first_function_number_is_bounded_to_14_bits() {
    expect(&mode("A,pulse 16383,lip\n"), &[]);
    expect(
        &mode("A,pulse 16384,lip\n"),
        &[(FunctionNumberTooLarge, "B4")],
    );
    // The second one is only out of range.
    expect(
        &mode("A,pulse 100 16384,lip\n"),
        &[(FunctionNumberOutOfRange, "B4")],
    );
    // Too large comes before the function's own range.
    expect(
        &mode("A,repeat 20000,lip\n"),
        &[(FunctionNumberTooLarge, "B4")],
    );
}

#[test]
fn each_function_has_its_own_ranges() {
    let bad = |function: &str| {
        let got = found(&mode(&format!("A,{function},lip\n")));
        assert_eq!(
            got,
            [(FunctionNumberOutOfRange, "B4".to_owned())],
            "{function}"
        );
    };
    let fine = |function: &str| expect(&mode(&format!("A,{function},lip\n")), &[]);
    fine("repeat 1 0");
    fine("repeat 1000 16383");
    bad("repeat 0");
    bad("repeat 1001");
    bad("repeat 5 16384");
    bad("pulse 0");
    bad("pulse 5 0");
    bad("duty 0");
    fine("greater_than 100 1");
    bad("greater_than 101");
    bad("greater_than 50 0");
    bad("greater_than 50 101");
    fine("less_than 1");
    bad("less_than 101");
    bad("force_off 0");
    bad("delayed_latch 0");
    fine("delay_on 1 16383");
    bad("delay_on 5 0");
    bad("tap 0");
    fine("increment_value 100 16383");
    bad("increment_value 101");
    bad("decrement_value 5 0");
    fine("toggle");
}

#[test]
fn a_setting_in_a_mode_takes_its_value_from_column_c() {
    expect(&mode("mouse_speed,,200\n"), &[]);
    expect(&mode("mouse_speed,normal,200\n"), &[]);
    expect(
        &mode("mouse_speed,200\n"),
        &[(ModeSettingInWrongColumn, "B4")],
    );
    expect(&mode("mouse_speed\n"), &[(ModeSettingWithoutValue, "C4")]);
    expect(
        &mode("mouse_speed,,,200\n"),
        &[(ModeSettingWithoutValue, "C4")],
    );
    expect(
        &mode("mouse_speed,,fast\n"),
        &[(ModeSettingNotInteger, "C4")],
    );
    expect(
        &mode("mouse_speed,,3000000000\n"),
        &[(SettingTooLarge, "C4"), (SettingOutOfRange, "C4")],
    );
    expect(&mode("mouse_speed,,1001\n"), &[(SettingOutOfRange, "C4")]);
    expect(
        &mode("enable_swap_inputs,,2\n"),
        &[(ToggleNotZeroOrOne, "C4")],
    );
    // A value that was not a number is not also a bad toggle or a bad choice.
    expect(
        &mode("enable_swap_inputs,,yes\n"),
        &[(ModeSettingNotInteger, "C4")],
    );
    expect(
        &mode("mouse_response_curve,,x\n"),
        &[(ModeSettingNotInteger, "C4")],
    );
    expect(&mode("mouse_response_curve,,3\n"), &[(UnknownChoice, "C4")]);
    // The name is exact: another case is just an unknown output.
    expect(&mode("Mouse_Speed,normal,lip\n"), &[(UnknownOutput, "A4")]);
    // A relay is an output in a mode, not a setting.
    expect(&mode("digital_out_1,normal,lip\n"), &[]);
}

#[test]
fn a_preferences_row_is_name_and_value() {
    expect(&prefs("volume,40\nbrightness,75\n"), &[]);
    expect(&prefs("loudness,40\n"), &[(UnknownSetting, "A4")]);
    expect(
        &prefs("loudness\n"),
        &[(UnknownSetting, "A4"), (SettingWithoutValue, "B4")],
    );
    expect(&prefs("volume\n"), &[(SettingWithoutValue, "B4")]);
    expect(&prefs("volume,,40\n"), &[(SettingInWrongColumn, "B4")]);
    expect(&prefs("volume,,,40\n"), &[(SettingWithoutValue, "B4")]);
    expect(&prefs("volume,loud\n"), &[(SettingNotInteger, "B4")]);
    expect(
        &prefs("volume,3000000000\n"),
        &[(SettingTooLarge, "B4"), (SettingOutOfRange, "B4")],
    );
    expect(&prefs("volume,101\n"), &[(SettingOutOfRange, "B4")]);
    expect(
        &prefs("sip_puff_threshold_soft,4\n"),
        &[(SettingOutOfRange, "B4")],
    );
    expect(&prefs("digital_out_1,2\n"), &[(ToggleNotZeroOrOne, "B4")]);
    expect(&prefs("digital_out_1,on\n"), &[(SettingNotInteger, "B4")]);
    // A row without a name is not a setting.
    expect(&prefs(",40\n"), &[]);
    let (_, issues) = parse_and_validate(&prefs("volume,loud\n"));
    assert_eq!(issues[0].severity, Severity::Error);
}

#[test]
fn choices_and_word_valued_settings() {
    expect(&prefs("bluetooth_device_mode,combo\n"), &[]);
    expect(
        &prefs("bluetooth_device_mode,Combo\n"),
        &[(UnknownChoice, "B4")],
    );
    expect(&prefs("bluetooth_connection_mode,pair\n"), &[]);
    expect(&prefs("bluetooth_remote_address,00A1B2C3D4E5\n"), &[]);
    expect(
        &prefs("bluetooth_authentication_mode,3\n"),
        &[(UnknownChoice, "B4")],
    );
    expect(
        &prefs("bluetooth_authentication_mode,x\n"),
        &[(SettingNotInteger, "B4")],
    );
    expect(&prefs("mouse_response_curve,2\n"), &[]);
    // The firmware may know more USB identities than the catalogue.
    expect(&prefs("enable_DS3_emulation,9\n"), &[(NewerChoice, "B4")]);
    expect(&prefs("enable_DS3_emulation,2\n"), &[]);
    let (_, issues) = parse_and_validate(&prefs("bluetooth_device_mode,Combo\n"));
    assert_eq!(issues[0].severity, Severity::Error);
}

#[test]
fn settings_with_a_special_meaning() {
    for name in [
        "enable_auto_zero",
        "usb_2_dead_zone",
        "joystick_warning",
        "joystick_alarm",
        "watchdog_disable",
    ] {
        expect(
            &prefs(&format!("{name},1\n")),
            &[(SettingHasNoEffect, "B4")],
        );
        expect(&prefs(&format!("{name},0\n")), &[]);
    }
    expect(
        &mode("joystick_warning,,400\n"),
        &[(SettingHasNoEffect, "C4")],
    );
    expect(
        &prefs("joystick_deflection_minimum,0\n"),
        &[(ValueMeaningChanged, "B4")],
    );
    expect(
        &mode("joystick_deflection_minimum,,0\n"),
        &[(ValueMeaningChanged, "C4")],
    );
    expect(
        &prefs("enable_DS3_emulation,5\n"),
        &[(ValueMeaningChanged, "B4"), (ModeUsbHidesDrive, "B4")],
    );
    for value in [1, 6, 7] {
        expect(
            &prefs(&format!("enable_DS3_emulation,{value}\n")),
            &[(ModeUsbHidesDrive, "B4")],
        );
        expect(
            &mode(&format!("enable_DS3_emulation,,{value}\n")),
            &[(ModeUsbHidesDrive, "C4")],
        );
    }
    for value in [0, 2, 3, 4] {
        expect(&prefs(&format!("enable_DS3_emulation,{value}\n")), &[]);
    }
}

#[test]
fn a_usb_identity_without_the_drive_is_an_error_in_a_file_read_at_power_on() {
    for file in ["default.csv", "PREFS.CSV"] {
        let text = format!("Preferences\n{file}\nPreference,Value\nenable_DS3_emulation,6\n");
        let got = found(&text);
        assert_eq!(
            got.last(),
            Some(&(BootUsbHidesDrive, "B4".to_owned())),
            "{file}"
        );
        let (_, issues) = parse_and_validate(&text);
        assert_eq!(issues.last().unwrap().severity, Severity::Error);
    }
    let text = "Profile Name\ndefault.csv\nXBox Outputs,Function,usb\nenable_DS3_emulation,,5\n";
    expect(
        text,
        &[
            (FilenameIsDefault, "A2"),
            (ValueMeaningChanged, "C4"),
            (BootUsbHidesDrive, "C4"),
        ],
    );
}

#[test]
fn paired_settings_must_keep_their_distance() {
    // One bad shared pair is said once as a pair and once per direction.
    expect(
        &prefs("sip_puff_threshold_soft,39\nsip_puff_threshold,40\n"),
        &[
            (PairedSettingsTooClose, "B5"),
            (ThresholdsTooClose, "B5"),
            (ThresholdsTooClose, "B5"),
        ],
    );
    expect(
        &prefs("sip_puff_threshold_soft,38\nsip_puff_threshold,40\nsip_puff_maximum,42\n"),
        &[],
    );
    expect(
        &prefs("sip_puff_maximum,41\nsip_puff_threshold,40\n"),
        &[
            (PairedSettingsTooClose, "B4"),
            (ThresholdsTooClose, "B4"),
            (ThresholdsTooClose, "B4"),
        ],
    );
    expect(
        &prefs("lip_position_minimum,31\nlip_position_maximum,35\n"),
        &[(PairedSettingsTooClose, "B5")],
    );
    expect(
        &prefs("lip_position_minimum,30\nlip_position_maximum,35\n"),
        &[],
    );
    expect(
        &prefs("joystick_D_Pad_inner,79\njoystick_D_Pad_outer,80\n"),
        &[(PairedSettingsTooClose, "B5")],
    );
    // One value alone is compared with nothing.
    expect(&prefs("sip_puff_threshold,6\n"), &[]);
    // In a mode the cell is in column C, and the last row of a name wins.
    expect(
        &mode("lip_position_maximum,,35\nlip_position_minimum,,34\nlip_position_maximum,,50\n"),
        &[],
    );
    expect(
        &mode("lip_position_minimum,,34\nlip_position_maximum,,35\n"),
        &[(PairedSettingsTooClose, "C5")],
    );
}

#[test]
fn a_directions_own_threshold_replaces_the_shared_one_unless_it_is_zero() {
    // Sip's own threshold is too close to the shared soft one; puff is fine.
    expect(
        &prefs("sip_puff_threshold_soft,20\nsip_puff_threshold,40\nsip_threshold,21\n"),
        &[(ThresholdsTooClose, "B6")],
    );
    // Zero means "use the shared one".
    expect(
        &prefs("sip_puff_threshold_soft,20\nsip_puff_threshold,40\nsip_threshold,0\n"),
        &[],
    );
    // Puff's own maximum against the shared threshold.
    expect(
        &prefs("sip_puff_threshold,40\nsip_puff_maximum,70\npuff_maximum,41\n"),
        &[(ThresholdsTooClose, "B6")],
    );
    // Own values alone are compared with each other.
    expect(
        &prefs("puff_threshold_soft,30\npuff_threshold,31\n"),
        &[(ThresholdsTooClose, "B5")],
    );
    // A value that was not a number is not compared.
    expect(
        &prefs("sip_puff_threshold_soft,x\nsip_puff_threshold,6\n"),
        &[(SettingNotInteger, "B4")],
    );
}

#[test]
fn each_sheet_is_checked_on_its_own_and_infrared_is_not_checked() {
    let text = format!(
        "{}\nPreferences\n\nPreference,Value\nlip_position_maximum,10\n\nInfrared\n\nCommand Name,Code\nnonsense,zzz,nope\n\nProfile Name,,Two\n\nXBox Outputs,Function,usb\nzzz,normal,lip\n",
        mode("lip_position_minimum,,34\n")
    );
    expect(&text, &[(UnknownOutput, "A19")]);
}

#[test]
fn the_readers_findings_come_before_the_validators() {
    let text = "junk\nprofile,,Game\nbad name.csv\nXBox Outputs,Function,usb\nzzz,normal,lip\n\nA,normal,é\n";
    expect(
        text,
        &[
            (RowsBeforeFirstSheet, "A1"),
            (RowAfterModeEnd, "A7"),
            (InexactSheetKeyword, "A2"),
            (UnsupportedCharacter, "C7"),
            (FilenameUnsafe, "A3"),
            (UnknownOutput, "A5"),
        ],
    );
}

#[test]
fn the_template_has_no_errors_and_only_its_placeholder_name_to_change() {
    let profile = ProfileFile::load(sheetfile::vocab::default_template());
    let got: Vec<_> = profile
        .issues
        .iter()
        .map(|i| (i.code, i.cell.as_str()))
        .collect();
    assert_eq!(got, [(FilenameIsDefault, "A2")]);
    // With a name of its own, as the app gives it, there is nothing left.
    let mut profile = profile;
    profile.set_cell(2, 0, "okami_hd.csv".to_owned());
    profile.normalize_for_device_csv();
    profile.set_cell(1, 3, "Okami HD".to_owned());
    assert!(profile.issues.is_empty(), "{:?}", profile.issues);
    assert!(
        profile
            .to_csv_text()
            .starts_with("QuadStick Configuration,Version 1.5,,Okami HD\r\n")
    );
    assert_eq!(profile.document.title(), "Okami HD");
}

#[test]
fn every_code_has_one_severity() {
    let errors = IssueCode::ALL
        .iter()
        .filter(|c| c.severity() == Severity::Error)
        .count();
    assert_eq!(IssueCode::ALL.len(), 50);
    assert_eq!(errors, 12);
    let unique: std::collections::HashSet<_> = IssueCode::ALL.iter().collect();
    assert_eq!(unique.len(), 50);
}
