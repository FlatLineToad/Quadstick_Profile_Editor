//! PlayStation outputs. The profiles the app creates come out with Xbox names, and imported ones are converted to them
//! (owner's decision of 2026-11-13: the controller only reads the Xbox names). A profile that reaches the profiles folder
//! without being imported keeps them: the view points out the equivalent and they can be converted.

mod common;

use std::fs;

use common::{ALL_FITTED, PS_XBOX_PAIRS, WITH_PLAYSTATION};
use games::Game;
use profiles::{Editing, ProfileStore, RowReason, RowView, import_profile};
use protocol::Capabilities;
use qcm_config::ProfileFile;

fn playstation_reason(xbox: &str) -> RowReason {
    RowReason::PlaystationOutput {
        xbox: xbox.to_owned(),
    }
}

fn store() -> (tempfile::TempDir, ProfileStore) {
    let t = tempfile::tempdir().unwrap();
    let a = ProfileStore::open(&t.path().join("Profiles"), &t.path().join("backups")).unwrap();
    (t, a)
}

/// The `WITH_PLAYSTATION` profile opened as it is, without importing it (as when it reaches the profiles folder
/// some other way): it keeps the PlayStation names.
fn not_imported() -> Editing {
    Editing::new(WITH_PLAYSTATION, None).unwrap()
}

/// The `WITH_PLAYSTATION` profile as the app saves it when importing it.
fn imported() -> (tempfile::TempDir, String, profiles::ImportReport) {
    let t = tempfile::tempdir().unwrap();
    let path = t.path().join("ps.csv");
    fs::write(&path, WITH_PLAYSTATION).unwrap();
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    (t, text, report)
}

fn row_with_output<'a>(rows: &'a [RowView], output: &str) -> &'a RowView {
    rows.iter()
        .find(|f| f.output.as_deref() == Some(output))
        .unwrap_or_else(|| panic!("no row with the output {output}"))
}

#[test]
fn the_new_profile_comes_with_xbox_names_and_caption() {
    let (_t, mut a) = store();
    let free = a.create_standalone("New", None).unwrap();
    let game = Game {
        appid: 7,
        name: "Celeste".to_owned(),
        folder: std::path::PathBuf::new(),
        cover: None,
    };
    let for_game = a.create_for_game(&game).unwrap();
    for p in [&free, &for_game] {
        let pf = ProfileFile::load(&p.text);
        assert_eq!(pf.document.sheets[0].header_label, "XBox Outputs");
        // None of the twelve PlayStation outputs that change name remains in the file.
        for b in &pf.document.sheets[0].bindings {
            for (ps, xbox) in PS_XBOX_PAIRS {
                assert!(ps == xbox || b.output != ps, "{} was left as {ps}", p.file);
            }
        }
        // The template's notes are still where they were (column K).
        assert!(p.text.contains("Share or Create"));
    }
}

#[test]
fn of_the_new_profile_the_controller_runs_all_19_rows_with_an_output() {
    let (_t, mut a) = store();
    let p = a.create_standalone("New", None).unwrap();
    let e = Editing::new(&p.text, None).unwrap();
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    assert_eq!(
        v.modes[0].rows.len(),
        39,
        "23 inputs and 16 tube combinations, 3 of them from the template"
    );

    let with_output: Vec<&RowView> = v.modes[0]
        .rows
        .iter()
        .filter(|f| f.output.is_some())
        .collect();
    assert_eq!(with_output.len(), 19);
    // All editable and all run: the template's `touch` row (the PlayStation touchpad), which the controller does not do,
    // is not carried over, and its gesture is free. The mode change (`increment_mode`, `decrement_mode`) it does run,
    // though the editor does not assign it.
    assert!(with_output.iter().all(|f| f.editable && f.supported));
    assert!(!p.text.contains("touch,"), "{}", p.text);
    let left_soft_puff = v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_puff_soft"])
        .unwrap();
    assert_eq!(left_soft_puff.output, None);
    assert!(v.findings.is_empty(), "{:?}", v.findings);

    // The three two-tube combinations were also carried over: the controller runs them and they are editable.
    let combinations: Vec<(&str, &str)> = v.modes[0]
        .rows
        .iter()
        .filter(|f| f.output.is_some() && protocol::combination_sensors(&f.inputs[0]).is_some())
        .map(|f| (f.inputs[0].as_str(), f.output.as_deref().unwrap()))
        .collect();
    assert_eq!(
        combinations,
        [
            ("mp_left_center_sip", "left_stick"),
            ("mp_right_center_sip", "right_stick"),
            ("mp_right_center_puff", "Y"),
        ]
    );
    assert!(
        v.modes[0]
            .rows
            .iter()
            .filter(|f| combinations.iter().any(|c| f.inputs == [c.0]))
            .all(|f| f.editable && f.supported && f.reason.is_none())
    );
    assert!(v.modes[0].rows.iter().all(|f| f.editable));

    // And the template's assignments are the ones the table says.
    assert_eq!(
        row_with_output(&v.modes[0].rows, "left_bumper").inputs,
        ["mp_left_sip"]
    );
    assert_eq!(
        row_with_output(&v.modes[0].rows, "B").inputs,
        ["mp_center_puff"]
    );
    assert_eq!(row_with_output(&v.modes[0].rows, "A").inputs, ["lip"]);
    assert_eq!(
        row_with_output(&v.modes[0].rows, "back").inputs,
        ["mp_left_sip_soft"]
    );
    assert_eq!(
        row_with_output(&v.modes[0].rows, "guide").inputs,
        ["mp_center_sip_soft"]
    );
}

#[test]
fn import_converts_the_playstation_outputs_and_says_how_many() {
    let (_t, text, report) = imported();
    // The 12 outputs that change name in mode 1 and the one of mode 2; `start` has the same name and is not counted.
    assert_eq!(report.converted_to_xbox, 13);
    // In the saved text no PlayStation name with an equivalent is left, in any mode, and the labels are Xbox ones.
    let doc = ProfileFile::load(&text).document;
    let modes: Vec<_> = doc
        .sheets
        .iter()
        .filter(|s| s.sheet_type == qcm_config::SheetType::ProfileName)
        .collect();
    assert_eq!(modes.len(), 2);
    for sheet in &modes {
        assert_eq!(sheet.header_label, "XBox Outputs");
        for b in &sheet.bindings {
            assert!(
                !PS_XBOX_PAIRS
                    .iter()
                    .any(|&(ps, xbox)| ps != xbox && b.output == ps),
                "{} was left with its PlayStation name",
                b.output
            );
        }
    }
    let outputs: Vec<&str> = modes[0]
        .bindings
        .iter()
        .map(|b| b.output.as_str())
        .collect();
    assert_eq!(
        outputs,
        [
            "A",
            "B",
            "X",
            "Y",
            "left_bumper",
            "left_trigger",
            "left_stick",
            "right_bumper",
            "right_trigger",
            "right_stick",
            "back",
            "guide",
            "start",
            "touch",
            "A",
        ]
    );
    assert_eq!(modes[1].bindings[0].output, "A");
    // Only column A changed: the notes, the action name and the M column of the `x` row remain.
    assert!(ProfileFile::load(&text).grid.iter().any(|f| f[0] == "A"
        && f.get(10).is_some_and(|c| c == "note, with a comma")
        && f.get(11).is_some_and(|c| c == "Jump")
        && f.get(12).is_some_and(|c| c == "column M")));

    // The report already speaks of the Xbox names: everything runs except `touch`, which has no equivalent.
    assert!(
        report.modes[0]
            .supported
            .iter()
            .chain(&report.modes[0].unsupported)
            .all(|f| !matches!(f.reason, Some(RowReason::PlaystationOutput { .. })))
    );
    let unsupported: Vec<(&str, Option<RowReason>)> = report.modes[0]
        .unsupported
        .iter()
        .map(|f| (f.output.as_str(), f.reason.clone()))
        .collect();
    assert_eq!(unsupported, [("touch", Some(RowReason::UnsupportedOutput))]);
    assert_eq!(report.modes[0].supported.len(), 14);
}

#[test]
fn importing_a_profile_with_xbox_names_converts_nothing() {
    let t = tempfile::tempdir().unwrap();
    let path = t.path().join("xbox.csv");
    fs::write(&path, common::PROFILE).unwrap();
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert_eq!(report.converted_to_xbox, 0);
    let (_t2, again, report_again) = {
        let t2 = tempfile::tempdir().unwrap();
        let path = t2.path().join("again.csv");
        fs::write(&path, &text).unwrap();
        let (again, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
        (t2, again, report)
    };
    assert_eq!(report_again.converted_to_xbox, 0);
    assert_eq!(again, text, "importing what was saved changes nothing");
}

#[test]
fn the_view_says_the_same_as_the_report() {
    let (_t, text, report) = imported();
    let e = Editing::new(&text, None).unwrap();
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    for f in report.modes[0]
        .supported
        .iter()
        .chain(&report.modes[0].unsupported)
    {
        let in_view = v.modes[0]
            .rows
            .iter()
            .find(|r| r.inputs == f.inputs && r.output.as_deref() == Some(f.output.as_str()))
            .unwrap_or_else(|| panic!("{} is not in the view", f.output));
        assert_eq!(in_view.reason, f.reason, "{}", f.output);
    }
}

#[test]
fn a_profile_that_was_not_imported_keeps_the_playstation_names_and_says_their_equivalent() {
    let e = not_imported();
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    for (ps, xbox) in PS_XBOX_PAIRS.iter().filter(|(ps, xbox)| ps != xbox) {
        let row = row_with_output(&v.modes[0].rows, ps);
        assert!(!row.supported, "{ps}");
        assert_eq!(row.reason.clone(), Some(playstation_reason(xbox)), "{ps}");
    }
    let circle = row_with_output(&v.modes[0].rows, "circle");
    assert!(circle.editable, "it can be reassigned by hand");
}

#[test]
fn assign_still_does_not_accept_playstation_names() {
    let (_t, text, _) = imported();
    let mut e = Editing::new(&text, None).unwrap();
    for (ps, xbox) in PS_XBOX_PAIRS.iter().filter(|(ps, xbox)| ps != xbox) {
        assert!(
            matches!(
                e.assign(1, "mp_left_sip", ps, None),
                Err(profiles::ProfileError::InvalidOutput(_))
            ),
            "{ps}"
        );
        // The Xbox name is an output of this controller; if another gesture already triggers it, the only rejection is that one.
        assert!(
            !matches!(
                e.assign(1, "mp_left_sip", xbox, None),
                Err(profiles::ProfileError::InvalidOutput(_))
            ),
            "{xbox}"
        );
    }
}

#[test]
fn convert_to_xbox_changes_only_the_outputs_and_the_captions() {
    let mut e = not_imported();
    assert!(!e.is_dirty());
    let before = ProfileFile::load(&e.profile_csv()).grid;

    // 12 outputs of mode 1, 1 of mode 2 and the 2 labels.
    assert_eq!(e.convert_to_xbox(), 15);
    assert!(e.is_dirty());

    // What was expected of the grid: column A of each row, and nothing else.
    let expected: Vec<Vec<String>> = before
        .iter()
        .map(|row| {
            let mut row = row.clone();
            if let Some(a) = row.first_mut() {
                if a.as_str() == "PlayStation Outputs" {
                    *a = "XBox Outputs".to_owned();
                } else if let Some(&(_, xbox)) = PS_XBOX_PAIRS
                    .iter()
                    .find(|&&(ps, xbox)| ps == a.as_str() && ps != xbox)
                {
                    *a = xbox.to_owned();
                }
            }
            row
        })
        .collect();
    let after = ProfileFile::load(&e.profile_csv()).grid;
    assert_eq!(after, expected);
    // Just in case the comparison were empty: the notes, the action name and the M column remain.
    assert!(
        after
            .iter()
            .any(|f| f.get(10).is_some_and(|c| c == "note, with a comma")
                && f.get(11).is_some_and(|c| c == "Jump")
                && f.get(12).is_some_and(|c| c == "column M")
                && f[0] == "A")
    );

    // Now the controller executes those rows, and the only thing left undone is `touch`.
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    for (ps, xbox) in PS_XBOX_PAIRS {
        let row = row_with_output(&v.modes[0].rows, xbox);
        assert!(row.supported && row.reason.is_none(), "{ps} -> {xbox}");
        assert!(
            ps == xbox
                || !v.modes[0]
                    .rows
                    .iter()
                    .any(|f| f.output.as_deref() == Some(ps)),
            "{ps} is still there"
        );
    }
    let not_done: Vec<&str> = v.modes[0]
        .rows
        .iter()
        .filter(|f| f.output.is_some() && !f.supported)
        .map(|f| f.output.as_deref().unwrap())
        .collect();
    assert_eq!(not_done, ["touch"]);
    assert_eq!(
        common::mode_names(&v.modes[1..]),
        [(2, Some("Mode two".to_owned()))]
    );

    // Converting again does nothing.
    e.clear();
    assert_eq!(e.convert_to_xbox(), 0);
    assert!(!e.is_dirty());
}

#[test]
fn convert_to_xbox_with_nothing_to_convert_does_not_dirty() {
    let mut e = Editing::new(common::PROFILE, None).unwrap();
    assert_eq!(e.convert_to_xbox(), 0);
    assert!(!e.is_dirty());
}

#[test]
fn convert_to_xbox_does_not_confuse_the_playstation_x_with_the_xbox_one() {
    // `x` is the cross (becomes `A`); `X` is already Xbox's X button and stays.
    let csv = "Profile Name,,M\nf.csv\nPlayStation Outputs,Function,usb\nx,normal,lip\nX,normal,up\nsquare,normal,down\n";
    let mut e = Editing::new(csv, None).unwrap();
    assert_eq!(e.convert_to_xbox(), 3, "x, square and the caption");
    let pf = ProfileFile::load(&e.profile_csv());
    let outputs: Vec<&str> = pf.document.sheets[0]
        .bindings
        .iter()
        .map(|b| b.output.as_str())
        .collect();
    assert_eq!(outputs, ["A", "X", "X"]);
}
