//! What makes the controller discard a whole profile and run the factory one because of its **format** (final review of the
//! core): `Editing::format_problems` reports it row by row, as a serious problem, and `check_format` is what
//! blocks saving and sending to the controller.
//!
//! The rules are the firmware's (`firmware/core/qs_csv.c` and `qs_run.c`): a row longer than 1023 bytes counting the
//! `\r`, a mode 1 that the controller does not find where the app sees it (keyword with different capitalisation…), a mode 1 whose
//! channel is neither `usb` nor `both`, and a mode 1 that the controller ends earlier than the app does; in `prefs.csv`, an
//! extra row or no sheet at all. From mode 2 on, only the numbering counts: a mode the controller reads at another position.

use profiles::{Editing, Problem, ProblemCode, ProfileError};

/// A profile with mode 1 opened by `key` and with channel `channel`, one row and whatever is added after it.
fn profile(key: &str, channel: &str, extra: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.5,,Test\r\n{key},,Mode one\r\ntest.csv\r\nXBox Outputs,Function,{channel}\r\nA,normal,mp_center_puff\r\n{extra}"
    )
}

fn problems(profile: &str) -> Vec<Problem> {
    Editing::new(profile, None)
        .unwrap_or_else(|e| panic!("{e}: {profile:?}"))
        .format_problems()
}

/// The row of `text` that contains `chunk`, without its line ending.
fn row_with<'a>(text: &'a str, chunk: &str) -> &'a str {
    text.split("\r\n")
        .find(|f| f.contains(chunk))
        .unwrap_or_else(|| panic!("«{chunk}» is not there"))
}

#[test]
fn a_normal_profile_has_no_format_problem() {
    for channel in ["usb", "both", "USB", "Both", " usb ", "\u{a0}usb"] {
        let p = problems(&profile("Profile Name", channel, ""));
        assert!(p.is_empty(), "{channel:?}: {p:?}");
    }
    let e = Editing::new(&profile("Profile Name", "usb", ""), None).unwrap();
    assert!(e.check_format().is_ok());
}

#[test]
fn a_row_of_more_than_1023_bytes_with_the_carriage_return_is_an_error() {
    // The profile is sent with `\r\n`, and the firmware measures the row with the `\r`: 1022 bytes are read, 1023 are not.
    let prefix = "B,normal,mp_center_sip,,,,,,,,";
    for (len, bad) in [(1021, false), (1022, false), (1023, true), (1024, true)] {
        let note = "n".repeat(len - prefix.len());
        let e = Editing::new(
            &profile("Profile Name", "usb", &format!("{prefix}{note}\r\n")),
            None,
        )
        .unwrap();
        let text = e.profile_csv();
        assert_eq!(
            row_with(&text, &note).len(),
            len,
            "the row is as long as intended"
        );
        let p = e.format_problems();
        assert_eq!(!p.is_empty(), bad, "{len}: {p:?}");
        if bad {
            assert_eq!(p.len(), 1, "{p:?}");
            assert!(p[0].is_error);
            assert_eq!(p[0].row, Some(6));
            assert_eq!(p[0].cell, "A6");
            assert!(
                p[0].text().contains("Row 6 is over 1023 bytes"),
                "{}",
                p[0].text()
            );
            assert!(p[0].text().contains("shorten that row"), "{}", p[0].text());
            assert!(p[0].text().contains("column K"), "{}", p[0].text());
        }
    }
}

#[test]
fn bytes_are_counted_even_if_a_character_straddles_the_limit() {
    let prefix = "B,normal,mp_center_sip,,,,,,,,";
    // `é` is two bytes and `€` three: with the last byte at position 1023 (plus the `\r`) it is no longer read.
    for (queue, bad) in [("é", false), ("€", false), ("é", true), ("€", true)] {
        let queue_bytes = queue.len();
        let total = if bad { 1023 } else { 1022 };
        let note = format!("{}{queue}", "n".repeat(total - prefix.len() - queue_bytes));
        let e = Editing::new(
            &profile("Profile Name", "usb", &format!("{prefix}{note}\r\n")),
            None,
        )
        .unwrap();
        assert_eq!(row_with(&e.profile_csv(), &note).len(), total);
        assert_eq!(
            !e.format_problems().is_empty(),
            bad,
            "{queue} up to {total}"
        );
    }
}

#[test]
fn the_word_that_opens_mode_1_has_to_start_with_profile_with_that_capital() {
    // The ones the firmware recognises (edge spaces are removed by the app's writer when sending).
    for key in [
        "Profile Name",
        "Profile",
        "Profile name",
        "ProfileXYZ",
        " Profile Name",
        "\tProfile Name",
        "\u{a0}Profile Name",
    ] {
        let p = problems(&profile(key, "usb", ""));
        assert!(p.is_empty(), "{key:?}: {p:?}");
    }
    // The ones the app reads as mode 1 and the firmware skips: with no other profile sheet, the factory one.
    for key in [
        "profile name",
        "PROFILE NAME",
        "pRofile Name",
        "My Profile",
        "GTA Profile",
    ] {
        let p = problems(&profile(key, "usb", ""));
        assert_eq!(p.len(), 1, "{key:?}: {p:?}");
        assert!(p[0].is_error);
        assert_eq!(p[0].cell, "A2");
        assert_eq!(p[0].row, Some(2));
        assert!(
            p[0].text().contains(&format!("cell A2 says \"{key}\"")),
            "{}",
            p[0].text()
        );
        assert!(p[0].text().contains("\"Profile Name\""), "{}", p[0].text());
        assert!(
            p[0].text().contains("uses the factory one"),
            "{}",
            p[0].text()
        );
    }
}

#[test]
fn if_the_controller_skips_mode_1_and_finds_another_it_is_a_problem_too() {
    // Mode 1 in lower case and a well-written mode 2: the controller does not use the factory one, but it runs mode 2, which is not
    // what is shown.
    let p = problems(&profile(
        "profile name",
        "usb",
        "\r\nProfile Name,,Mode two\r\n\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n",
    ));
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(p[0].cell, "A2");
    assert!(
        p[0].text().contains("runs the sheet at row 7"),
        "{}",
        p[0].text()
    );
}

/// With `Preferences Profile` or `Infrared Profile` in the mode 1 cell, the app reads it as a mode
/// (it contains "Profile") and the controller as a preferences or infrared sheet (it starts that way). The rejection was right, but the
/// text blamed "an earlier row"; the cause is the cell itself.
#[test]
fn if_the_controller_reads_the_mode_1_cell_as_another_sheet_the_text_says_so() {
    for (key, what) in [
        ("Preferences Profile", "a preferences sheet"),
        ("Infrared Profile", "an infrared sheet"),
    ] {
        let p = problems(&profile(key, "usb", ""));
        assert_eq!(p.len(), 1, "{key}: {p:?}");
        assert_eq!((p[0].row, p[0].cell.as_str()), (Some(2), "A2"), "{key}");
        for says in [
            &format!("reads cell A2 (\"{key}\") as the start of {what}"),
            "uses the factory one",
            "starts with \"Profile\"",
        ] {
            assert!(p[0].text().contains(says), "{key}: {says}: {}", p[0].text());
        }
        assert!(!p[0].text().contains("earlier row"), "{}", p[0].text());
    }
}

/// A ` Profile Name` cell with a leading space and a filled B does not open a sheet for the app (`qcm-config`
/// looks at it untrimmed), which sees mode 1 further down; the writer removes the space and the controller runs that sheet. The text
/// has to point at that row, not at "an earlier row" than the mode 1 that is seen.
#[test]
fn if_the_controller_runs_a_sheet_the_app_does_not_see_the_text_points_at_it() {
    let text = "QuadStick Configuration,Version 1.5,,Test\r\n Profile Name,x,Two\r\ntwo.csv\r\nXBox Outputs,Function,usb\r\nA,normal,mp_center_puff\r\n\r\nProfile Name,,Three\r\nthree.csv\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n";
    let p = problems(text);
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!((p[0].row, p[0].cell.as_str()), (Some(2), "A2"));
    for says in [
        "The controller runs the sheet at row 2 (cell A2: \"Profile Name\") as mode 1",
        "here mode 1 is seen at row 7",
        "Change what cell A2 says",
    ] {
        assert!(p[0].text().contains(says), "{says}: {}", p[0].text());
    }
    assert!(!p[0].text().contains("earlier row"), "{}", p[0].text());
}

/// A profile that starts with its `Preferences` sheet: the blank line that closes it is what lets mode 1 open
/// even though its B cell is not empty (inside a sheet, a `Profile…` only opens another with an empty B). A mutation of our own
/// from that round: without closing the sheet at the blank line, the controller would not find mode 1.
#[test]
fn a_preferences_sheet_before_mode_1_closes_at_the_blank_line() {
    let text = "QuadStick Configuration,Version 1.5,,Test\r\nPreferences,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,45,percent,,\r\n\r\nProfile Name,note,Mode one\r\ntest.csv\r\nXBox Outputs,Function,usb\r\nA,normal,mp_center_puff\r\n";
    let e = Editing::new(text, None).unwrap();
    assert!(e.format_problems().is_empty(), "{:?}", e.format_problems());
    // Without the blank line, the controller stays inside `Preferences` and does not open mode 1 (B is not empty); the app
    // does not see it as mode 1 either, so it does not open it.
    let joined = text.replace("percent,,\r\n\r\nProfile Name", "percent,,\r\nProfile Name");
    assert!(Editing::new(&joined, None).is_err());
}

/// Midway through mode 1, a row whose A cell **starts** with `Preferences` or `Infrared` without being
/// exactly that word, with an empty B, opens another sheet for the controller (`qs_csv.c`: prefix and empty B), and the controller ends
/// mode 1 there: that row and the ones below it are not executed. The app (`qcm-config`) does not read it as a keyword and shows it
/// as one more row of mode 1. The controller does not use the factory one, but what is shown is not what it executes.
#[test]
fn a_row_the_controller_reads_as_another_sheet_in_the_middle_of_mode_1_is_an_error() {
    for (a, what) in [
        ("Preferences2", "a preferences sheet"),
        ("Preferencesx", "a preferences sheet"),
        ("Preferences Row", "a preferences sheet"),
        ("\"Preferences2\"", "a preferences sheet"),
        ("Infrared x", "an infrared sheet"),
        ("Infrared2", "an infrared sheet"),
    ] {
        let text = profile(
            "Profile Name",
            "usb",
            &format!("{a},,lip\r\nB,normal,mp_center_sip\r\n"),
        );
        let p = problems(&text);
        assert_eq!(p.len(), 1, "{a}: {p:?}");
        assert!(p[0].is_error);
        assert_eq!((p[0].row, p[0].cell.as_str()), (Some(6), "A6"), "{a}");
        for says in [
            "The controller ends mode 1 at row 6",
            what,
            "it does not run that row or the ones below it",
            "Change what cell A6 says",
        ] {
            assert!(p[0].text().contains(says), "{a}: {says}: {}", p[0].text());
        }
        let e = Editing::new(&text, None).unwrap();
        assert!(matches!(e.check_format(), Err(ProfileError::Format(_))));
    }
}

#[test]
fn the_mode_1_rows_the_controller_does_not_read_as_a_sheet_are_not_a_problem() {
    // With B filled, `Preferences2` is also just a row for the controller; exact `Preferences` and `Infrared` open another
    // sheet for both (and what is below them is read the same), and a `Profile…` with B filled is a row for both.
    for extra in [
        "Preferences2,normal,lip\r\nB,normal,mp_center_sip\r\n",
        "Infrared x,normal,lip\r\nB,normal,mp_center_sip\r\n",
        "Profile switch,normal,lip\r\nB,normal,mp_center_sip\r\n",
        "Preferences,,\r\np.csv\r\nPreference,Value\r\nsip_puff_threshold,45\r\n",
        "Preferences,normal,lip\r\np.csv\r\nPreference,Value\r\nsip_puff_threshold,45\r\n",
        "Infrared,,\r\nir.csv\r\nCode,Value\r\nB,normal,mp_center_sip\r\n",
        "Infrared,normal,lip\r\nir.csv\r\nCode,Value\r\nB,normal,mp_center_sip\r\n",
        // And on the keyword row of a mode 2 that closes mode 1 without a blank line, the controller's.
        "Profile Name,,Two\r\ntwo.csv\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n",
    ] {
        let p = problems(&profile("Profile Name", "usb", extra));
        assert!(p.is_empty(), "{extra:?}: {p:?}");
    }
}

#[test]
fn import_marks_as_an_error_the_row_that_ends_mode_1_for_the_controller() {
    let (_, report) = imports(&profile(
        "Profile Name",
        "usb",
        "Infrared x,,lip\r\nB,normal,mp_center_sip\r\n",
    ));
    assert!(
        report
            .problems
            .iter()
            .any(|p| p.is_error && p.cell == "A6" && p.text().contains("ends mode 1 at row 6")),
        "{:?}",
        report.problems
    );
}

#[test]
fn the_mode_1_channel_has_to_be_usb_or_both() {
    for (channel, is_said) in [
        ("bluetooth", "is \"bluetooth\""),
        ("none", "is \"none\""),
        ("usb2", "is \"usb2\""),
        ("", "is empty"),
    ] {
        let p = problems(&profile("Profile Name", channel, ""));
        assert_eq!(p.len(), 1, "{channel:?}: {p:?}");
        assert!(p[0].is_error);
        assert_eq!(p[0].cell, "C4");
        assert_eq!(p[0].row, Some(4));
        assert!(
            p[0].text().contains(&format!("(cell C4) {is_said}")),
            "{}",
            p[0].text()
        );
        assert!(p[0].text().contains("Put \"usb\""), "{}", p[0].text());
    }
}

#[test]
fn a_mode_2_over_bluetooth_or_without_channel_is_not_a_file_problem() {
    // The controller reads the mode 2 sheet at the same row as the app: its channel does not change the numbering.
    for mode2 in [
        "\r\nProfile Name,,Two\r\n\r\nXBox Outputs,Function,bluetooth\r\nB,normal,lip\r\n",
        "\r\nProfile Name,,Two\r\n\r\nXBox Outputs,Function,\r\n",
    ] {
        let p = problems(&profile("Profile Name", "usb", mode2));
        assert!(p.is_empty(), "{mode2:?}: {p:?}");
    }
}

#[test]
fn a_mode_2_the_controller_does_not_read_is_an_error() {
    // `profile name` in lower case: the app reads it as mode 2, the controller does not open a sheet there.
    let text = profile(
        "Profile Name",
        "usb",
        "\r\nprofile name,,Two\r\n\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n",
    );
    let p = problems(&text);
    assert_eq!(p.len(), 1, "{p:?}");
    let row = p[0].row.expect("it has a row");
    assert!(p[0].is_error);
    assert_eq!(p[0].cell, format!("A{row}"));
    assert_eq!(
        p[0].code,
        ProblemCode::ModeNumbering {
            row,
            app_mode: Some(2),
            controller_mode: None
        }
    );
    assert!(p[0].text().contains("mode 2"), "{}", p[0].text());
}

#[test]
fn a_mode_2_the_controller_does_not_read_before_a_mode_3_it_reads_is_on_the_apps_side_only() {
    // The controller opens no sheet on the row of mode 2 and reads mode 3 as its 2nd: the error is about the row of
    // mode 2 and does not say that the controller reads a mode there.
    let text = profile(
        "Profile Name",
        "usb",
        "\r\nprofile name,,Two\r\n\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n\r\nProfile Name,,Three\r\nthree.csv\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n",
    );
    let p = problems(&text);
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(row_with(&text, "profile name,,Two"), "profile name,,Two");
    let row = 7;
    assert!(p[0].is_error);
    assert_eq!((p[0].row, p[0].cell.as_str()), (Some(row), "A7"));
    assert_eq!(
        p[0].code,
        ProblemCode::ModeNumbering {
            row,
            app_mode: Some(2),
            controller_mode: None
        }
    );
    let said = p[0].text();
    assert!(
        said.contains("does not read row 7 as the start of mode 2"),
        "{said}"
    );
    assert!(
        said.contains("cell A7 must start exactly with \"Profile\", with that capital letter"),
        "{said}"
    );
    assert!(!said.contains("for the controller"), "{said}");
}

/// The firmware loads 16 modes: a 17th it does not read is not a numbering error, and saving is not blocked.
#[test]
fn a_17th_mode_the_controller_does_not_read_is_not_a_file_problem() {
    let mut extra = String::new();
    for n in 2..=17 {
        let key = if n == 17 {
            "profile name"
        } else {
            "Profile Name"
        };
        extra.push_str(&format!(
            "\r\n{key},,M{n}\r\nm{n}.csv\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n"
        ));
    }
    let text = profile("Profile Name", "usb", &extra);
    let p = problems(&text);
    assert!(p.is_empty(), "{p:?}");
    assert!(Editing::new(&text, None).unwrap().check_format().is_ok());
}

#[test]
fn a_divergence_at_mode_1_keeps_the_mode_1_error_only() {
    for key in ["profile name", "Profile Name"] {
        // Mode 1 misread (lower case, a sheet before it, ...): only the existing mode 1 errors.
        let text = profile(key, "usb", "");
        for p in problems(&text) {
            assert!(
                !matches!(p.code, ProblemCode::ModeNumbering { .. }),
                "{key}: {p:?}"
            );
        }
    }
    let p = problems(&profile("profile name", "usb", ""));
    assert!(
        p.iter()
            .any(|q| matches!(q.code, ProblemCode::Mode1Unrecognized { .. })),
        "{p:?}"
    );
}

/// A preferences sheet after mode 1, opened by `key`, with the hard threshold at 45.
fn with_sheet(key: &str) -> String {
    profile(
        "Profile Name",
        "usb",
        &format!(
            "\r\n{key},,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,45,percent,,\r\n"
        ),
    )
}

/// The profile's preferences sheets must be read the same by the app (`SheetType::Preferences` from
/// `qcm-config`: the whole word, case-insensitive) and by the controller (`type_of` in `qs_csv.c`: it must **start** with
/// `Preferences`, with that capital). Otherwise the sensitivity shown is not the one the controller applies.
#[test]
fn a_preferences_sheet_the_app_reads_and_the_controller_does_not_is_an_error() {
    for key in ["preferences", "PREFERENCES", "preferenceS"] {
        let text = with_sheet(key);
        // What was seen: 45, from this game (the controller applies the factory 40).
        let e = Editing::new(&text, None).unwrap();
        let p = e.format_problems();
        assert_eq!(p.len(), 1, "{key}: {p:?}");
        assert!(p[0].is_error);
        assert_eq!((p[0].row, p[0].cell.as_str()), (Some(7), "A7"), "{key}");
        for says in [
            "The controller does not read the sheet at row 7",
            &format!("\"{key}\""),
            "exactly \"Preferences\"",
        ] {
            assert!(p[0].text().contains(says), "{key}: {says}: {}", p[0].text());
        }
        assert!(matches!(e.check_format(), Err(ProfileError::Format(_))));
    }
}

#[test]
fn a_sheet_the_controller_reads_as_preferences_and_the_app_does_not_is_an_error() {
    for (key, seen) in [
        ("Preferences2", "which is not a sheet here"),
        ("Preferencesx", "which is not a sheet here"),
        ("Preferences Profile", "which is seen here as a mode"),
    ] {
        let p = problems(&with_sheet(key));
        assert_eq!(p.len(), 1, "{key}: {p:?}");
        assert!(p[0].is_error);
        assert_eq!((p[0].row, p[0].cell.as_str()), (Some(7), "A7"), "{key}");
        for says in [
            "The controller reads the sheet at row 7",
            &format!("\"{key}\""),
            seen,
            "put \"Preferences\" in cell A7",
        ] {
            assert!(p[0].text().contains(says), "{key}: {says}: {}", p[0].text());
        }
    }
}

/// What counts is what the controller applies: a sheet that only one of the two reads as preferences, with none of the 12
/// sensitivity preferences, changes nothing of what is shown (the firmware applies nothing else today). It is not a problem.
#[test]
fn a_sheet_only_one_reads_as_preferences_without_any_of_the_12_is_not_a_problem() {
    for extra in [
        // (A `Preferences Profile` row is a mode for the app and preferences for the controller: a numbering error.)
        // Sheets with an advanced setting, which the firmware does not apply.
        "\r\nPreferences2,,,,\r\n\r\nPreference,Value\r\nanti_dead_zone,30\r\n",
        "\r\npreferences,,,,\r\n\r\nPreference,Value\r\nanti_dead_zone,30\r\n",
        // And one of the 12 that is not valid (both ignore it).
        "\r\nPreferences2,,,,\r\n\r\nPreference,Value\r\nsip_threshold,abc\r\n",
    ] {
        let p = problems(&profile("Profile Name", "usb", extra));
        assert!(p.is_empty(), "{extra:?}: {p:?}");
    }
}

/// A `Preferences Profile` row is a mode for the app and a preferences sheet for the controller: with no preference of the 12
/// in it, the only problem is the numbering one, at that row.
#[test]
fn a_preferences_profile_row_is_a_numbering_error_not_a_preferences_one() {
    // (extra text, row of the `Preferences Profile` row, mode the app gives it)
    for (extra, row, app_mode) in [
        // Where mode 2 would be.
        (
            "\r\nPreferences Profile,,Two\r\n\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n",
            7,
            2,
        ),
        // Midway through mode 1: still a mode 2 for the app.
        (
            "Preferences Profile,,lip\r\nB,normal,mp_center_sip\r\n",
            6,
            2,
        ),
    ] {
        let p = problems(&profile("Profile Name", "usb", extra));
        assert_eq!(p.len(), 1, "{extra:?}: {p:?}");
        assert!(p[0].is_error, "{p:?}");
        assert_eq!(p[0].row, Some(row), "{p:?}");
        assert_eq!(p[0].cell, format!("A{row}"));
        assert_eq!(
            p[0].code,
            ProblemCode::ModeNumbering {
                row,
                app_mode: Some(app_mode),
                controller_mode: None
            },
            "{extra:?}"
        );
    }
}

#[test]
fn a_preferences_sheet_the_controller_ends_before_the_app_is_an_error() {
    // Midway through the sheet, a row that for the controller opens another (infrared, or preferences, which skips its next two
    // rows); the app reads it as one more row of the same sheet.
    for (row, what) in [
        ("Infrared x,,", "an infrared sheet"),
        ("Preferences2,,", "a preferences sheet"),
    ] {
        let text = profile(
            "Profile Name",
            "usb",
            &format!(
                "\r\nPreferences,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,45,percent,,\r\n{row}\r\nsip_threshold,30,percent,,\r\npuff_threshold,30,percent,,\r\n"
            ),
        );
        let p = problems(&text);
        assert_eq!(p.len(), 1, "{row}: {p:?}");
        assert_eq!((p[0].row, p[0].cell.as_str()), (Some(11), "A11"), "{row}");
        for says in [
            "The controller ends the preferences sheet from row 7 at row 11",
            what,
            "Change what cell A11 says",
        ] {
            assert!(p[0].text().contains(says), "{row}: {says}: {}", p[0].text());
        }
    }
}

/// Two well-written `Preferences` sheets are read the same by the app and the controller, and both are read as they are sent (mutation
/// from the re-review: a U+00A0 in the second one is also read without it).
#[test]
fn two_preferences_sheets_are_read_the_same_by_the_app_and_the_controller() {
    let text = profile(
        "Profile Name",
        "usb",
        "\r\nPreferences,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,45,percent,,\r\n\r\nPreferences,,,,\r\n\r\nPreference,Value,Units,Description,\r\nsip_threshold,\"40\u{a0}\",percent,,\r\n",
    );
    let e = Editing::new(&text, None).unwrap();
    assert!(e.format_problems().is_empty(), "{:?}", e.format_problems());
    let v = e.view(
        &protocol::Capabilities::v1(),
        &protocol::Fitted {
            ps: [true; 4],
            lip: true,
            joy: true,
            in_jack: false,
        },
    );
    let pref = |name: &str| {
        let p = v.prefs.iter().find(|p| p.name == name).unwrap();
        (p.value, p.problems.clone())
    };
    assert_eq!(pref("sip_puff_threshold"), (45, vec![]));
    assert_eq!(pref("sip_threshold"), (40, vec![]));
    assert_eq!(e.sensitivity_normalizations().len(), 1);
    assert_eq!(e.sensitivity_normalizations()[0].row, 15);
}

/// A `prefs.csv` with the sheet opened by `key` and `sip_puff_threshold` at 40 with that description.
fn prefs_with(key: &str, description: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.1\r\n{key},,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\nsip_puff_threshold,40,percent,{description},\r\n"
    )
}

/// A `prefs.csv` from the controller that the controller does not read (no sheet it recognises, an extra row) or does not read
/// the way the app does is not used: `Editing::new` and `adopt_prefs` reject it and whoever opens starts from the factory values (the core
/// replaces it on save, after confirming). Before, it was opened and its problem blocked any "Save", and the text asked
/// for something to be fixed that the app does not know how to fix.
#[test]
fn a_prefs_csv_the_controller_does_not_read_like_the_app_is_not_used() {
    let ok = profile("Profile Name", "usb", "");
    let e = Editing::new(&ok, Some(&prefs_with("Preferences", "hard"))).unwrap();
    assert!(e.format_problems().is_empty());
    assert!(profiles::usable_prefs(&prefs_with("Preferences", "hard")).is_ok());
    assert!(
        profiles::usable_prefs("").is_ok(),
        "empty means «it has none»"
    );

    // A lower-case preferences sheet before the good one, with a value the good one does not state: the app reads it and the controller does not.
    let mix = prefs_with("preferences", "hard").replace(
        "hard,\r\n",
        "hard,\r\n\r\nPreferences,,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\nsip_threshold,30,percent,,\r\n",
    );
    for (prefs, says) in [
        (
            prefs_with("preferences", "hard"),
            "it has no sheet the controller recognises",
        ),
        (
            prefs_with("Preferences", &"d".repeat(1000)),
            "its row 5 is over 1023 bytes",
        ),
        (
            mix,
            "the app reads its sheet at row 2 (\"preferences\") as preferences, and the controller does not",
        ),
    ] {
        match Editing::new(&ok, Some(&prefs)) {
            Err(ProfileError::UnreadableProfile(m)) => {
                let t = m.to_string();
                assert!(t.contains(says), "{says}: {t}");
                // It says it as it is, without asking for a manual fix: the app replaces it.
                for no in ["has to", "shorten", "must", "fix it", "Change"] {
                    assert!(!t.contains(no), "{no}: {t}");
                }
            }
            other => panic!("{says}: {other:?}"),
        }
        assert!(profiles::usable_prefs(&prefs).is_err(), "{says}");
        let mut e = Editing::new(&ok, None).unwrap();
        assert!(e.adopt_prefs(&prefs).is_err(), "{says}");
        assert!(e.format_problems().is_empty(), "{says}");
    }

    // A lower-case sheet with none of the 12 next to the good one changes nothing of what the controller applies: it is used.
    let with_nothing = prefs_with("Preferences", "hard").replace(
        "hard,\r\n",
        "hard,\r\n\r\npreferences,,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\nanti_dead_zone,30,,,\r\n",
    );
    assert!(Editing::new(&ok, Some(&with_nothing)).is_ok());
}

#[test]
fn check_format_gives_the_error_with_all_the_problems() {
    let note = "n".repeat(1010);
    let e = Editing::new(
        &profile(
            "Profile Name",
            "bluetooth",
            &format!("B,normal,lip,,,,,,,,{note}\r\n"),
        ),
        None,
    )
    .unwrap();
    let p = e.format_problems();
    assert_eq!(p.len(), 2, "{p:?}");
    match e.check_format() {
        Err(ProfileError::Format(problems)) => {
            // The problems as data (the screen writes them), and the log's text with all of them.
            assert_eq!(problems, p);
            let text = ProfileError::Format(problems).to_string();
            assert!(text.contains("Row 6"), "{text}");
            assert!(text.contains("cell C4"), "{text}");
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn the_apps_template_has_no_problem() {
    let dir = tempfile::tempdir().unwrap();
    let mut store =
        profiles::ProfileStore::open(&dir.path().join("profiles"), &dir.path().join("backups"))
            .unwrap();
    let new_value = store.create_standalone("Template", None).unwrap();
    let e = Editing::new(&new_value.text, None).unwrap();
    assert!(e.format_problems().is_empty(), "{:?}", e.format_problems());
}

// ------------------------------------------------------------------------------ import

fn imports(text: &str) -> (String, profiles::ImportReport) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("from_outside.csv");
    std::fs::write(&path, text).unwrap();
    profiles::import_profile(
        &path,
        &protocol::Capabilities::v1(),
        &protocol::Fitted {
            ps: [true; 4],
            lip: true,
            joy: true,
            in_jack: false,
        },
    )
    .unwrap()
}

#[test]
fn import_marks_as_an_error_what_the_controller_would_replace_with_the_factory_one() {
    // The channel: `qcm-config` does not flag it (bluetooth is valid on a QuadStick), but this controller does not execute mode 1 that way.
    let (text, report) = imports(&profile("Profile Name", "bluetooth", ""));
    let errors: Vec<&Problem> = report.problems.iter().filter(|p| p.is_error).collect();
    assert_eq!(errors.len(), 1, "{:?}", report.problems);
    assert_eq!(errors[0].cell, "C4");
    // The same as the editing of the text that would be saved says.
    let e = Editing::new(&text, None).unwrap();
    assert_eq!(e.format_problems(), [errors[0].clone()]);
}

#[test]
fn import_does_not_repeat_what_the_validator_already_said_about_the_long_row_or_the_keyword() {
    // An extra row: a single serious line (the firmware's, which measures with the `\r`), not also the `qcm-config` one.
    let note = "n".repeat(1010);
    let (_, report) = imports(&profile(
        "Profile Name",
        "usb",
        &format!("B,normal,lip,,,,,,,,{note}\r\n"),
    ));
    let of_row: Vec<&Problem> = report
        .problems
        .iter()
        .filter(|p| p.row == Some(6))
        .collect();
    assert_eq!(of_row.len(), 1, "{:?}", report.problems);
    assert!(of_row[0].is_error);
    assert!(
        of_row[0].text().contains("is over 1023 bytes"),
        "{}",
        of_row[0].text()
    );

    // The mode 1 keyword: the firmware's, which says what happens, instead of the generic one.
    let (_, report) = imports(&profile("profile name", "usb", ""));
    let at_a2: Vec<&Problem> = report.problems.iter().filter(|p| p.cell == "A2").collect();
    assert_eq!(at_a2.len(), 1, "{:?}", report.problems);
    assert!(
        at_a2[0].text().contains("uses the factory one"),
        "{}",
        at_a2[0].text()
    );
}

#[test]
fn import_reports_the_keyword_of_another_mode_the_controller_does_not_read_as_a_numbering_error() {
    // Mode 2 in lower case: the controller does not open a sheet there, so the modes after it would be numbered otherwise.
    // The firmware-side error replaces the validator's warning about the same cell, which says less.
    let (_, report) = imports(&profile(
        "Profile Name",
        "usb",
        "\r\nprofile name,,Two\r\n\r\nXBox Outputs,Function,usb\r\nB,normal,lip\r\n",
    ));
    assert!(
        report.problems.iter().any(|p| p.is_error
            && matches!(
                p.code,
                profiles::ProblemCode::ModeNumbering {
                    app_mode: Some(2),
                    controller_mode: None,
                    ..
                }
            )),
        "{:?}",
        report.problems
    );
    assert!(
        !report
            .problems
            .iter()
            .any(|p| p.text().contains("uses the factory one")),
        "{:?}",
        report.problems
    );
}

#[test]
fn a_row_of_1022_bytes_is_not_marked_on_import() {
    // `qcm-config` measures the row with the `\r\n` (1022 + 2 > 1023) and counted it as long; the firmware reads it (1022 + the `\r`).
    let prefix = "B,normal,mp_center_sip,,,,,,,,";
    let note = "n".repeat(1022 - prefix.len());
    let (text, report) = imports(&profile(
        "Profile Name",
        "usb",
        &format!("{prefix}{note}\r\n"),
    ));
    assert_eq!(row_with(&text, &note).len(), 1022);
    assert!(
        !report.problems.iter().any(|p| p.text().contains("bytes")),
        "{:?}",
        report.problems
    );
}

#[test]
fn a_long_infrared_code_is_not_a_cell_to_shorten() {
    // The infrared codes of the factory profiles (Pronto hex) are longer than 63 characters on purpose: the controller does
    // not run the Infrared sheet, and shortening them would break them on a QuadStick. A long cell of a mode still warns.
    let code = "0000 0073 0000 000B 0020 0020 0040 0040 0020 0020 0020 0020 0040 0040 0020 0CA8";
    let output = format!("kb_{}", "a".repeat(64));
    let (text, report) = imports(&profile(
        "Profile Name",
        "usb",
        &format!(
            "{output},normal,mp_center_sip\r\n\r\nInfrared,Samsung,Comments,1 UP/ON,{code}\r\nCommand Name,Hex Code\r\nir_tv_on_off,{code},,2 UP/ON,{code}\r\n"
        ),
    ));
    let long: Vec<&Problem> = report
        .problems
        .iter()
        .filter(|p| matches!(p.code, ProblemCode::CellTooLong))
        .collect();
    let mode_row = text
        .split("\r\n")
        .position(|f| f.starts_with(&output))
        .unwrap()
        + 1;
    assert_eq!(
        long.iter().map(|p| p.cell.as_str()).collect::<Vec<_>>(),
        [format!("A{mode_row}")],
        "{:?}",
        report.problems
    );
}
