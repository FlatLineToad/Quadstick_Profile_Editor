//! Advanced settings are `name,value` rows in the `Preferences` sheet of the profile CSV (design change of
//! 2026-10-26, `PROTOCOL.md` §6.1): this tests that they are read from there, that they are written there without
//! touching anything else in the file (not even QuadStick's own rows) and that they survive the round trip through
//! CSV and through Excel.

mod common;

use common::{ALL_FITTED, PROFILE};
use profiles::{
    AdvancedEditing, Editing, Format, GeneralPrefs, Group, Origin, PrefScope, ResetScope,
    export_profile, import_profile,
};
use protocol::Capabilities;
use qcm_config::ProfileFile;
use tempfile::TempDir;

/// A QuadStick profile that already has a `Preferences` sheet with two preferences of its own, separated by a
/// blank line as the controller saves it.
fn profile_with_sheet() -> String {
    format!(
        "{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nsip_puff_threshold,45,,\nanti_dead_zone,30,,\n"
    )
}

fn editing(profile: &str) -> Editing {
    Editing::new(profile, None).expect("a test profile")
}

fn set(e: &mut Editing, key: &str, value: f64) {
    e.edit_advanced(|a, g| a.set(key, Some(value), g))
        .unwrap_or_else(|err| panic!("set {key}: {err}"));
}

fn reset(e: &mut Editing, key: &str) {
    e.edit_advanced(|a, g| a.set(key, None, g))
        .unwrap_or_else(|err| panic!("reset {key}: {err}"));
}

fn lines(text: &str) -> Vec<String> {
    text.lines().map(str::to_owned).collect()
}

/// What the profile has more (or less) of than `before`: the lines that appear or disappear.
fn difference(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let (a, d) = (lines(before), lines(after));
    let new_ones = d.iter().filter(|l| !a.contains(l)).cloned().collect();
    let removed = a.iter().filter(|l| !d.contains(l)).cloned().collect();
    (new_ones, removed)
}

#[test]
fn a_profile_without_own_rows_has_everything_factory_and_opening_it_does_not_dirty() {
    let e = editing(PROFILE);
    assert!(!e.is_dirty());
    let a = e.advanced();
    assert_eq!(a.defined(), 0);
    let g = e.general_prefs();
    // The controller has no prefs.csv: what applies is the factory value (8), not "general".
    assert_eq!(a.origin("ps1.puff.soft", &g), Some(Origin::Factory));
    assert_eq!(a.effective_value("ps1.puff.soft", &g), Some(8.0));
    // The full scale does not come from the preferences: that one is the factory value.
    assert_eq!(a.origin("ps1.fs", &g), Some(Origin::Factory));
}

#[test]
fn the_first_own_value_creates_the_preferences_sheet_at_the_end_and_does_not_touch_the_rest() {
    let mut e = editing(PROFILE);
    let before = e.profile_csv();
    set(&mut e, "ps1.puff.soft", 12.0);
    let after = e.profile_csv();

    // Everything that was there stays the same and in place; the new rows go after it, in their sheet.
    assert!(
        after.starts_with(before.trim_end()),
        "the original profile has to stay whole at the start:\n{after}"
    );
    let queue = after[before.trim_end().len()..].trim_start_matches(['\r', '\n']);
    let queue: Vec<&str> = queue.lines().collect();
    assert_eq!(queue[0], "Preferences", "{queue:?}");
    assert!(queue[2].starts_with("Preference,Value"), "{queue:?}");
    assert_eq!(&queue[3..], ["ps1.puff.soft,12"], "{queue:?}");

    assert!(e.is_dirty());
    let g = e.general_prefs();
    let a = e.advanced();
    assert_eq!(a.origin("ps1.puff.soft", &g), Some(Origin::Own));
    assert_eq!(a.own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(a.defined(), 1);
    // The profile is still a profile: the first mode is read as before.
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    assert_eq!(
        common::mode_names(&v.modes[1..]),
        [(2, Some("Mode two".to_owned()))]
    );
}

#[test]
fn the_quadstick_rows_of_an_existing_preferences_sheet_are_left_alone() {
    let original = profile_with_sheet();
    let mut e = editing(&original);
    let before = e.profile_csv();
    set(&mut e, "ps2.sip.hard", 33.0);
    set(&mut e, "joy.dz", 0.4);
    let after = e.profile_csv();
    let (new_ones, removed) = difference(&before, &after);
    assert_eq!(new_ones, ["ps2.sip.hard,33", "joy.dz,0.4"], "{after}");
    assert!(removed.is_empty(), "{removed:?}");
    // QuadStick's two stay, in place and before ours.
    let rows: Vec<&str> = after
        .lines()
        .skip_while(|l| !l.starts_with("Preference,"))
        .collect();
    assert_eq!(
        rows[..5],
        [
            "Preference,Value,Units,Description",
            "sip_puff_threshold,45,,",
            "anti_dead_zone,30,,",
            "ps2.sip.hard,33",
            "joy.dz,0.4"
        ],
        "{after}"
    );
}

#[test]
fn resetting_the_last_value_removes_the_sheet_if_we_created_it_and_leaves_the_text_as_it_was() {
    let mut e = editing(PROFILE);
    let original = e.profile_csv();
    set(&mut e, "ps1.puff.soft", 12.0);
    set(&mut e, "ps1.sip.soft", 14.0);
    reset(&mut e, "ps1.puff.soft");
    assert!(e.profile_csv().contains("ps1.sip.soft,14"));
    assert!(e.profile_csv().contains("Preferences"));
    reset(&mut e, "ps1.sip.soft");
    assert_eq!(e.profile_csv(), original);
    assert_eq!(e.advanced().defined(), 0);
    assert!(!e.is_dirty(), "putting it back as it was is not a change");
}

#[test]
fn resetting_everything_leaves_the_quadstick_sheet_with_its_rows() {
    let original = profile_with_sheet();
    let mut e = editing(&original);
    let base = e.profile_csv();
    set(&mut e, "ps1.puff.soft", 12.0);
    set(&mut e, "az.n", 9.0);
    e.edit_advanced(|a, g| a.reset(&ResetScope::All(true), g))
        .unwrap();
    assert_eq!(e.profile_csv(), base);
}

#[test]
fn a_round_trip_through_csv_keeps_the_values_and_the_rest_of_the_file() {
    let mut e = editing(&profile_with_sheet());
    set(&mut e, "ps1.puff.soft", 12.0);
    set(&mut e, "ps3.puff.delay", 900.0);
    set(&mut e, "joy.invx", 1.0);
    let csv = e.profile_csv();

    let b = editing(&csv);
    assert!(!b.is_dirty(), "what is read is what was saved");
    assert_eq!(
        b.profile_csv(),
        csv,
        "the text does not change on reading it back"
    );
    let g = b.general_prefs();
    let a = b.advanced();
    assert_eq!(a.own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(a.own_value("ps3.puff.delay"), Some(900.0));
    assert_eq!(a.own_value("joy.invx"), Some(1.0));
    assert_eq!(a.defined(), 3);
    assert_eq!(a.origin("ps2.puff.soft", &g), Some(Origin::Factory));
    // There is nothing to save: the base is what was read.
    assert!(!a.is_dirty());
}

#[test]
fn the_view_marks_what_differs_from_what_is_saved_and_clear_takes_it_as_saved() {
    let mut e = editing(PROFILE);
    set(&mut e, "ps1.puff.soft", 12.0);
    let view = e.advanced_view();
    let p = view[0]
        .params
        .iter()
        .find(|p| p.key == "ps1.puff.soft")
        .unwrap();
    assert_eq!((p.own, p.saved), (Some(12.0), None));
    assert!(e.advanced().is_dirty());
    e.clear();
    assert!(!e.is_dirty());
    let view = e.advanced_view();
    let p = view[0]
        .params
        .iter()
        .find(|p| p.key == "ps1.puff.soft")
        .unwrap();
    assert_eq!((p.own, p.saved), (Some(12.0), Some(12.0)));
}

#[test]
fn asking_for_what_is_already_there_or_resetting_what_is_not_does_not_dirty() {
    let mut e = editing(PROFILE);
    reset(&mut e, "ps1.puff.soft");
    assert!(!e.is_dirty());
    set(&mut e, "ps1.puff.soft", 12.0);
    e.clear();
    set(&mut e, "ps1.puff.soft", 12.0);
    assert!(!e.is_dirty());
}

#[test]
fn an_operation_that_fails_does_not_change_the_profile() {
    let mut e = editing(&profile_with_sheet());
    set(&mut e, "ps1.puff.soft", 12.0);
    let before = e.profile_csv();
    // Out of range, from another key that does not exist, and an impossible order: none of them leaves a trace.
    assert!(
        e.edit_advanced(|a, g| a.set("ps1.puff.soft", Some(500.0), g))
            .is_err()
    );
    assert!(
        e.edit_advanced(|a, g| a.set("ps9.puff.soft", Some(5.0), g))
            .is_err()
    );
    assert!(
        e.edit_advanced(|a, g| {
            a.set("ps1.puff.hard", Some(11.0), g)?; // below the soft one (12)
            Ok(())
        })
        .is_err()
    );
    assert_eq!(e.profile_csv(), before);
}

#[test]
fn a_bad_value_in_the_file_is_not_an_own_value_and_setting_it_rewrites_that_same_row() {
    let with_garbage = format!(
        "{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nps1.puff.soft,abc\nanti_dead_zone,30,,\n"
    );
    let mut e = editing(&with_garbage);
    let g = e.general_prefs();
    assert_eq!(
        e.advanced().origin("ps1.puff.soft", &g),
        Some(Origin::Factory)
    );
    let report = e.advanced_report();
    assert_eq!(report.errors.len(), 1, "{report:?}");
    assert_eq!(report.errors[0].key, "ps1.puff.soft");

    set(&mut e, "ps1.puff.soft", 15.0);
    let csv = e.profile_csv();
    assert!(csv.contains("ps1.puff.soft,15\n") || csv.contains("ps1.puff.soft,15\r\n"));
    assert_eq!(
        csv.matches("ps1.puff.soft").count(),
        1,
        "it is not duplicated:\n{csv}"
    );
    assert!(e.advanced_report().errors.is_empty());
}

#[test]
fn a_repeated_key_takes_the_last_row_and_reset_removes_them_all() {
    let repeated = format!(
        "{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nps1.puff.soft,10\nanti_dead_zone,30,,\nps1.puff.soft,20\n"
    );
    let mut e = editing(&repeated);
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(20.0));
    // On opening it is collapsed: only the last row remains, and that is reported.
    assert_eq!(e.normalizations().len(), 1, "{:?}", e.normalizations());
    assert!(e.normalizations()[0].reason().contains("2 times"));
    assert!(e.advanced_report().warnings.is_empty());

    set(&mut e, "ps1.puff.soft", 25.0);
    let csv = e.profile_csv();
    assert!(csv.contains("ps1.puff.soft,25"));
    assert_eq!(csv.matches("ps1.puff.soft").count(), 1, "{csv}");

    reset(&mut e, "ps1.puff.soft");
    let csv = e.profile_csv();
    assert!(
        !csv.contains("ps1.puff.soft"),
        "they are all removed:\n{csv}"
    );
    assert!(csv.contains("anti_dead_zone,30"));
}

#[test]
fn changing_the_sensitivity_is_checked_against_the_profiles_own_thresholds() {
    let mut e = editing(PROFILE);
    // Sensor 1 puff: own soft 20; the general hard (40) leaves room.
    set(&mut e, "ps1.puff.soft", 20.0);
    // Lowering the general hard to 15 leaves the own soft (20) above it: it is rejected and nothing changes.
    let before = e.prefs_csv();
    let r = e.set_pref("sip_puff_threshold", 15, PrefScope::Controller);
    assert!(r.is_err(), "{r:?}");
    assert_eq!(e.prefs_csv(), before);
    // One that leaves room is accepted.
    e.set_pref("sip_puff_threshold", 30, PrefScope::Controller)
        .unwrap();
    assert_eq!(e.general_prefs(), GeneralPrefs::from_csv(&e.prefs_csv()));
}

#[test]
fn importing_a_csv_with_advanced_rows_loads_them_as_own_values_and_export_includes_them() {
    let t = TempDir::new().unwrap();
    let origin = t.path().join("in.csv");
    let text = format!(
        "{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nsip_puff_threshold,45,,\nps1.puff.soft,12\nps4.sip.hard,60\n"
    );
    std::fs::write(&origin, &text).unwrap();
    let (saved, report) = import_profile(&origin, &Capabilities::v1(), &ALL_FITTED).unwrap();
    // Neither QuadStick's validator (it knows neither these names nor the decimals) nor we flag our own
    // rows. The only thing that comes out is the informational line that the profile brings its own sensitivity.
    let only_sensitivity = |problems: &[profiles::Problem]| {
        problems.len() == 1
            && !problems[0].is_error
            && problems[0].code == profiles::ProblemCode::OwnSensitivity { count: 1 }
    };
    assert!(
        only_sensitivity(&report.problems),
        "our rows are not a problem: {:?}",
        report.problems
    );
    let e = editing(&saved);
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(e.advanced().own_value("ps4.sip.hard"), Some(60.0));

    // Exporting to CSV gives exactly the same text, and to Excel and back, the same rows.
    let csv = t.path().join("out.csv");
    export_profile(&saved, &csv, Format::Csv).unwrap();
    assert_eq!(std::fs::read_to_string(&csv).unwrap(), saved);
    let xlsx = t.path().join("out.xlsx");
    export_profile(&saved, &xlsx, Format::Xlsx).unwrap();
    let (from_excel, report) = import_profile(&xlsx, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(only_sensitivity(&report.problems), "{:?}", report.problems);
    let e = editing(&from_excel);
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(e.advanced().own_value("ps4.sip.hard"), Some(60.0));
    // And QuadStick's preference is still there.
    assert!(from_excel.contains("sip_puff_threshold,45"));
}

#[test]
fn the_quadstick_validator_still_warns_about_its_own_bad_rows() {
    let t = TempDir::new().unwrap();
    let origin = t.path().join("odd.csv");
    // A QuadStick preference with a value that is not an integer: that one is a problem.
    let text = format!(
        "{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nsip_puff_threshold,abc,,\nps1.puff.soft,12\n"
    );
    std::fs::write(&origin, &text).unwrap();
    let (_, report) = import_profile(&origin, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(
        report.problems.iter().any(|p| p.is_error),
        "the bad QuadStick row has to keep showing up: {:?}",
        report.problems
    );
    assert!(
        report
            .problems
            .iter()
            .all(|p| !p.text().contains("ps1.puff.soft")),
        "{:?}",
        report.problems
    );
}

#[test]
fn an_editing_without_a_quadstick_profile_cannot_be_opened_just_as_before() {
    assert!(Editing::new("this is just some text", None).is_err());
}

/// `Group` and `ProfileFile` are used in the tests below; this one keeps the import in view.
#[test]
fn the_reset_group_removes_only_its_rows() {
    let mut e = editing(&profile_with_sheet());
    set(&mut e, "ps1.puff.soft", 12.0);
    set(&mut e, "ps2.puff.soft", 14.0);
    e.edit_advanced(|a, _| {
        a.reset_group(Group::Sensor { n: 1 });
        Ok(())
    })
    .unwrap();
    let csv = e.profile_csv();
    assert!(!csv.contains("ps1.puff.soft"));
    assert!(csv.contains("ps2.puff.soft,14"));
    let p = ProfileFile::load(&csv);
    assert!(
        p.document
            .sheets
            .iter()
            .any(|s| s.bindings.iter().any(|b| b.output == "anti_dead_zone"))
    );
    let _: AdvancedEditing = e.advanced();
}

#[test]
fn a_preferences_sheet_in_the_middle_of_the_file_is_used_and_removed_without_breaking_the_others() {
    // The QuadStick sheet between two modes, with one row of ours: neither writing nor removing touches the modes.
    let with_middle = "QuadStick Configuration,Version 1.5,,Test\n\
Profile Name,,Mode one,,,,,,,,Notes\n\
test.csv\n\
XBox Outputs,Function,usb,,,,,,,,,Action\n\
A,normal,mp_center_puff,,,,,,,,\"jump, fast\",Jump\n\
\n\
Preferences\n\
\n\
Preference,Value,Units,Description\n\
anti_dead_zone,30,,\n\
ps1.puff.soft,12\n\
\n\
Profile Name,,Mode two\n\
\n\
XBox Outputs,Function,usb\n\
Y,normal,mp_left_sip\n";
    let mut e = editing(with_middle);
    assert_eq!(e.advanced().own_value("ps1.puff.soft"), Some(12.0));
    let v = e.view(&Capabilities::v1(), &ALL_FITTED);
    assert_eq!(
        common::mode_names(&v.modes[1..]),
        [(2, Some("Mode two".to_owned()))]
    );

    // Writing another one: it goes at the end of ITS sheet (after ours), not at the end of the file.
    set(&mut e, "ps2.sip.soft", 14.0);
    let csv = e.profile_csv();
    let marks = [
        "anti_dead_zone",
        "ps1.puff.soft",
        "ps2.sip.soft",
        "Profile Name,,Mode two",
    ];
    let in_order: Vec<&str> = csv
        .lines()
        .filter(|l| marks.iter().any(|p| l.starts_with(p)))
        .collect();
    assert_eq!(
        in_order,
        [
            "anti_dead_zone,30,,",
            "ps1.puff.soft,12",
            "ps2.sip.soft,14",
            "Profile Name,,Mode two"
        ],
        "{csv}"
    );

    // Removing both of ours leaves the QuadStick sheet with its preference, and the modes as they were.
    reset(&mut e, "ps1.puff.soft");
    reset(&mut e, "ps2.sip.soft");
    let without_ours = with_middle.replace("ps1.puff.soft,12\n", "");
    assert_eq!(e.profile_csv(), editing(&without_ours).profile_csv());

    // If QuadStick had no preferences of its own, the whole sheet goes away.
    let only_ours = with_middle.replace("anti_dead_zone,30,,\n", "");
    let mut e = editing(&only_ours);
    reset(&mut e, "ps1.puff.soft");
    let csv = e.profile_csv();
    assert!(!csv.contains("Preferences"), "{csv}");
    assert!(csv.contains("Y,normal,mp_left_sip"));
    assert_eq!(
        common::mode_names(&e.view(&Capabilities::v1(), &ALL_FITTED).modes[1..]),
        [(2, Some("Mode two".to_owned()))]
    );
    // And what remains is exactly the file without that sheet: the two modes separated by a single blank line.
    let without_sheet = only_ours.replace(
        "Preferences\n\nPreference,Value,Units,Description\nps1.puff.soft,12\n\n",
        "",
    );
    assert_ne!(
        without_sheet, only_ours,
        "the test really removes the sheet"
    );
    assert_eq!(csv, editing(&without_sheet).profile_csv());
}

#[test]
fn a_profile_with_a_bom_and_crlf_is_edited_and_keeps_everything_else() {
    let mut bytes = b"\xEF\xBB\xBF".to_vec();
    bytes.extend_from_slice(profile_with_sheet().replace('\n', "\r\n").as_bytes());
    let normal = profiles::normalize(&bytes).unwrap();
    let mut e = editing(&normal);
    let before = e.profile_csv();
    set(&mut e, "ps1.puff.soft", 12.0);
    let (new_ones, removed) = difference(&before, &e.profile_csv());
    assert_eq!(new_ones, ["ps1.puff.soft,12"]);
    assert!(removed.is_empty(), "{removed:?}");
}

#[test]
fn a_real_profile_with_several_modes_notes_and_odd_columns_loses_nothing() {
    // `WITH_PLAYSTATION`: two modes, notes with a comma, action names and an M column. No preferences
    // sheet at the start.
    let mut e = editing(common::WITH_PLAYSTATION);
    let original = e.profile_csv();
    set(&mut e, "joy.expo", 1.5);
    set(&mut e, "ps4.puff.soft", 20.0);
    let (new_ones, removed) = difference(&original, &e.profile_csv());
    // "Preferences", the header and the two rows.
    assert_eq!(new_ones.len(), 4, "{new_ones:?}");
    assert!(removed.is_empty(), "{removed:?}");
    let csv = e.profile_csv();
    assert!(
        csv.starts_with(original.trim_end()),
        "the start does not change"
    );
    // And exported to Excel and back (three tabs) it keeps the two rows.
    let t = TempDir::new().unwrap();
    let xlsx = t.path().join("p.xlsx");
    export_profile(&csv, &xlsx, Format::Xlsx).unwrap();
    let (from_excel, _) = import_profile(&xlsx, &Capabilities::v1(), &ALL_FITTED).unwrap();
    let b = editing(&from_excel);
    assert_eq!(b.advanced().own_value("joy.expo"), Some(1.5));
    assert_eq!(b.advanced().own_value("ps4.puff.soft"), Some(20.0));
    assert_eq!(
        common::mode_names(&b.view(&Capabilities::v1(), &ALL_FITTED).modes[1..]),
        [(2, Some("Mode two".to_owned()))]
    );
}

#[test]
fn reset_also_removes_the_invalid_rows_of_that_key() {
    let with_garbage = format!(
        "{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nps1.puff.hard,abc\nanti_dead_zone,30,,\nps2.fs,1\nps2.puff.soft,\"1,000\"\n"
    );
    // A single value: the bad row for that key goes away; the others stay.
    let mut e = editing(&with_garbage);
    assert!(!e.is_dirty());
    reset(&mut e, "ps1.puff.hard");
    let csv = e.profile_csv();
    assert!(!csv.contains("ps1.puff.hard"), "{csv}");
    assert!(csv.contains("anti_dead_zone,30") && csv.contains("ps2.fs,1"));
    assert!(e.is_dirty());
    // A group.
    let mut e = editing(&with_garbage);
    e.edit_advanced(|a, _| {
        a.reset_group(Group::Sensor { n: 1 });
        Ok(())
    })
    .unwrap();
    assert!(!e.profile_csv().contains("ps1.puff.hard"));
    assert!(e.profile_csv().contains("ps2.fs,1"));
    // Everything: the rows of our keys, the bad ones too; QuadStick's are left alone.
    let mut e = editing(&with_garbage);
    e.edit_advanced(|a, g| a.reset(&ResetScope::All(true), g))
        .unwrap();
    let csv = e.profile_csv();
    for row in ["ps1.puff.hard", "ps2.fs", "ps2.puff.soft"] {
        assert!(!csv.contains(row), "{row} in {csv}");
    }
    assert!(csv.contains("anti_dead_zone,30"), "{csv}");
    // Resetting something that has no row either changes nothing and makes no mess.
    let mut e = editing(&with_garbage);
    reset(&mut e, "joy.dz");
    assert!(!e.is_dirty());
    assert_eq!(e.profile_csv(), editing(&with_garbage).profile_csv());
}
