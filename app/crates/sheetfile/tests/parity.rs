// SPDX-License-Identifier: GPL-3.0-or-later
//! What the comparison with the previous profile-format code found on the factory profiles, one test
//! per difference that was fixed here (the report is in the original repository, not included here).

use sheetfile::vocab::output_platform;
use sheetfile::{Platform, ProfileFile, load_preferences, parse_and_validate};

/// A mode sheet named `game.csv` with the given rows from row 4 on.
fn mode(rows: &str) -> String {
    format!("Profile Name,,Game\ngame.csv\nXBox Outputs,Function,usb\n{rows}")
}

#[test]
fn none_is_an_output_that_does_nothing() {
    // 48 rows of the factory profiles have `none` in column A, with or without an input.
    let (_, issues) = parse_and_validate(&mode(
        "none,normal\nnone,normal,mp_center_puff_soft\nnone,normal,right_sip_soft\n",
    ));
    assert!(issues.is_empty(), "{issues:?}");
    assert_eq!(output_platform("none"), Some(Platform::Both));
    // As every output name, it is not a name an action may take.
    assert!(!ProfileFile::is_legal_action_name("none"));
    assert!(!ProfileFile::is_legal_action_name(" NONE "));
}

#[test]
fn settings_seen_only_in_preferences_sheets_are_not_outputs() {
    // The factory profiles set these only in a `Preferences` sheet; no profile uses them as an output.
    let names = [
        "titan_two",
        "enable_usb_a_host",
        "enable_left_side_tube",
        "sip_puff_delay_hard",
    ];
    let prefs = load_preferences().unwrap();
    for name in names {
        assert_eq!(output_platform(name), None, "{name}");
        assert!(prefs.iter().any(|p| p.name == name), "{name}");
        assert!(ProfileFile::is_legal_action_name(name), "{name}");
        assert!(
            ProfileFile::is_legal_action_name(&name.replace('_', " ")),
            "{name}"
        );
    }
    let (_, issues) = parse_and_validate(
        "Preferences\ngame.csv\nPreference,Value\ntitan_two,1\nenable_usb_a_host,1\n\
         enable_left_side_tube,0\nsip_puff_delay_hard,1000\n",
    );
    assert!(issues.is_empty(), "{issues:?}");
}
