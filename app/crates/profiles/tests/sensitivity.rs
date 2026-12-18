//! Sensitivity belongs to each game ("do it per game"): the 12 QuadStick preferences that the app
//! models live, if the profile defines them, in its `Preferences` sheet, with the inheritance profile row >
//! `prefs.csv` (the controller's default value) > factory value.

mod common;

use common::{ALL_FITTED, PROFILE};
use profiles::{
    Editing, Format, PrefName, PrefOrigin, PrefProblem, PrefScope, PrefValue, PrefView,
    ProblemCode, ProfileError, export_profile, import_profile,
};
use protocol::Capabilities;
use sheetfile::ProfileFile;
use tempfile::TempDir;

const HEADER: &str = "Preferences\n\nPreference,Value,Units,Description\n";

/// A QuadStick profile with a `Preferences` sheet that carries `rows`.
fn with_sheet(rows: &str) -> String {
    format!("{PROFILE}\n{HEADER}{rows}")
}

/// The text of some controller preferences (`prefs.csv`) with these preferences changed from the factory ones.
fn prefs_with(changes: &[(&str, i64)]) -> String {
    let mut e = Editing::new(PROFILE, None).unwrap();
    for (name, value) in changes {
        e.set_pref(name, *value, PrefScope::Controller).unwrap();
    }
    e.prefs_csv()
}

fn editing(profile: &str) -> Editing {
    Editing::new(profile, None).expect("a test profile")
}

fn with_prefs(profile: &str, prefs: &str) -> Editing {
    Editing::new(profile, Some(prefs)).expect("a test profile")
}

fn pref(e: &Editing, name: &str) -> PrefView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
        .prefs
        .into_iter()
        .find(|p| p.name == name)
        .unwrap_or_else(|| panic!("there is no {name}"))
}

fn lines(text: &str) -> Vec<String> {
    text.lines().map(str::to_owned).collect()
}

/// The lines that are extra (or missing) in `after` compared with `before`.
fn difference(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let (a, d) = (lines(before), lines(after));
    let new_ones = d.iter().filter(|l| !a.contains(l)).cloned().collect();
    let removed = a.iter().filter(|l| !d.contains(l)).cloned().collect();
    (new_ones, removed)
}

// ------------------------------------------------------------------------------------- the view

#[test]
fn the_view_says_where_each_value_comes_from() {
    // The profile defines the hard threshold; the controller, the soft one; nobody states the maximum.
    let prefs = "QuadStick Configuration,Version 1.1\nPreferences\nprefs.csv\nPreference,Value,Units,Description\nsip_puff_threshold_soft,15,percent,\n";
    let e = with_prefs(&with_sheet("sip_puff_threshold,45,percent,\n"), prefs);
    let hard = pref(&e, "sip_puff_threshold");
    assert_eq!(
        (hard.value, hard.origin, hard.controller_value),
        (45, PrefOrigin::Game, 40)
    );
    assert!(
        hard.controller_factory_value,
        "the controller says nothing about the hard one"
    );
    let soft = pref(&e, "sip_puff_threshold_soft");
    assert_eq!(
        (soft.value, soft.origin, soft.controller_value),
        (15, PrefOrigin::Controller, 15)
    );
    assert!(!soft.controller_factory_value);
    let maximum = pref(&e, "sip_puff_maximum");
    assert_eq!(
        (maximum.value, maximum.origin, maximum.default_value),
        (70, PrefOrigin::Factory, 70)
    );
    assert!(maximum.problems.is_empty());
}

#[test]
fn a_controller_without_prefs_csv_gives_everything_factory_until_it_is_edited_or_saved() {
    let mut e = editing(PROFILE);
    let p = pref(&e, "sip_puff_threshold_soft");
    assert_eq!((p.value, p.origin), (8, PrefOrigin::Factory));
    assert!(p.controller_factory_value);
    // A game row does not change the controller's.
    e.set_pref("sip_puff_threshold_soft", 12, PrefScope::Game)
        .unwrap();
    let p = pref(&e, "sip_puff_threshold_soft");
    assert_eq!(
        (p.value, p.origin, p.controller_value),
        (12, PrefOrigin::Game, 8)
    );
    assert!(p.controller_factory_value);
    // Editing the controller's default value makes the controller already have a prefs.csv.
    e.set_pref("sip_puff_threshold", 50, PrefScope::Controller)
        .unwrap();
    let f = pref(&e, "sip_puff_threshold");
    assert_eq!(
        (f.value, f.origin, f.controller_factory_value),
        (50, PrefOrigin::Controller, false)
    );
    // And so does saving (clean): what the controller has is now the controller's.
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold_soft", 12, PrefScope::Game)
        .unwrap();
    e.clear();
    let another = pref(&e, "sip_puff_maximum");
    assert_eq!(
        (another.origin, another.controller_factory_value),
        (PrefOrigin::Controller, false)
    );
}

// ------------------------------------------------------------------- setting in the game's scope

#[test]
fn setting_for_the_game_creates_the_sheet_and_the_row_and_does_not_touch_prefs_or_the_rest() {
    let mut e = editing(PROFILE);
    let (before, prefs_before) = (e.profile_csv(), e.prefs_csv());
    e.set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
        .unwrap();
    let after = e.profile_csv();
    assert!(
        after.starts_with(before.trim_end()),
        "what was there stays whole at the start:\n{after}"
    );
    let (new_ones, removed) = difference(&before, &after);
    assert_eq!(
        new_ones,
        [
            "Preferences",
            "Preference,Value,Units,Description",
            "sip_puff_threshold_soft,15,percent"
        ],
        "{after}"
    );
    assert!(removed.is_empty(), "{removed:?}");
    assert_eq!(e.prefs_csv(), prefs_before, "prefs.csv is left alone");
    assert!(e.is_dirty());
    let p = pref(&e, "sip_puff_threshold_soft");
    assert_eq!((p.value, p.origin), (15, PrefOrigin::Game));
}

#[test]
fn setting_for_the_game_in_a_sheet_with_foreign_rows_touches_only_its_row() {
    let profile =
        with_sheet("anti_dead_zone,30,,\nps1.puff.soft,12\nsip_puff_threshold,45,percent,\n");
    let mut e = editing(&profile);
    let before = e.profile_csv();
    // It changes the row that is already there (the hard threshold's) without touching the others.
    e.set_pref("sip_puff_threshold", 50, PrefScope::Game)
        .unwrap();
    let (new_ones, removed) = difference(&before, &e.profile_csv());
    assert_eq!(new_ones, ["sip_puff_threshold,50,percent,"]);
    assert_eq!(removed, ["sip_puff_threshold,45,percent,"]);
    // A new one is added at the end of the sheet.
    let before = e.profile_csv();
    e.set_pref("sip_puff_delay_soft", 900, PrefScope::Game)
        .unwrap();
    let (new_ones, removed) = difference(&before, &e.profile_csv());
    assert_eq!(new_ones, ["sip_puff_delay_soft,900,milliseconds"]);
    assert!(removed.is_empty());
    // Asking for what is already there does not make it dirty.
    let mut e = editing(&profile);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Game)
        .unwrap();
    assert!(!e.is_dirty());
}

#[test]
fn a_bad_row_is_ignored_and_set_rewrites_it_in_place() {
    // Like the firmware: a bad row does not override the previous good one.
    let profile = with_sheet(
        "sip_puff_threshold,45,percent,\nsip_puff_threshold,abc,percent,\nsip_puff_maximum,5,percent,\n",
    );
    let mut e = editing(&profile);
    let p = pref(&e, "sip_puff_threshold");
    assert_eq!((p.value, p.origin), (45, PrefOrigin::Game));
    assert!(
        matches!(p.problems.as_slice(), [PrefProblem::InvalidRow { text, .. }] if text == "abc"),
        "{p:?}"
    );
    assert!(p.problem_is_row_level, "the bad row is the problem: {p:?}");
    // Out of range (the minimum maximum is 10): also bad, and the factory value is inherited.
    let m = pref(&e, "sip_puff_maximum");
    assert_eq!((m.value, m.origin), (70, PrefOrigin::Factory));
    assert!(!m.problems.is_empty());
    assert!(m.problem_is_row_level);
    // Setting rewrites the last row, which becomes good again, and does not touch the previous one.
    let before = e.profile_csv();
    e.set_pref("sip_puff_threshold", 50, PrefScope::Game)
        .unwrap();
    let (new_ones, removed) = difference(&before, &e.profile_csv());
    assert_eq!(new_ones, ["sip_puff_threshold,50,percent,"]);
    assert_eq!(removed, ["sip_puff_threshold,abc,percent,"]);
    let p = pref(&e, "sip_puff_threshold");
    assert_eq!(p.value, 50);
    assert!(p.problems.is_empty());
    assert!(!p.problem_is_row_level);
}

#[test]
fn a_non_integer_or_out_of_range_value_is_not_written() {
    let mut e = editing(PROFILE);
    let before = e.profile_csv();
    let r = e.set_pref("sip_puff_maximum", 5, PrefScope::Game);
    assert!(matches!(r, Err(ProfileError::OutOfRange { .. })), "{r:?}");
    let r = e.set_pref("does_not_exist", 5, PrefScope::Game);
    assert!(
        matches!(r, Err(ProfileError::UnknownPreference(_))),
        "{r:?}"
    );
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
}

// -------------------------------------------------------------- reset in the game's scope

#[test]
fn resetting_for_the_game_removes_all_the_rows_and_inherits_again() {
    let prefs = prefs_with(&[("sip_puff_threshold", 55)]);
    let profile = with_sheet(
        "anti_dead_zone,30,,\nsip_puff_threshold,45,percent,\nsip_puff_threshold,abc,percent,\n",
    );
    let mut e = with_prefs(&profile, &prefs);
    assert_eq!(pref(&e, "sip_puff_threshold").origin, PrefOrigin::Game);
    let before = e.profile_csv();
    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    let (new_ones, removed) = difference(&before, &e.profile_csv());
    assert!(new_ones.is_empty(), "{new_ones:?}");
    assert_eq!(
        removed,
        [
            "sip_puff_threshold,45,percent,",
            "sip_puff_threshold,abc,percent,"
        ]
    );
    assert!(e.profile_csv().contains("anti_dead_zone,30,,"));
    let p = pref(&e, "sip_puff_threshold");
    assert_eq!((p.value, p.origin), (55, PrefOrigin::Controller));
    assert!(p.problems.is_empty());
    // With nothing to reset, it does nothing.
    let mut e = editing(PROFILE);
    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    assert!(!e.is_dirty());
}

#[test]
fn the_sheet_is_removed_on_resetting_the_last_row_only_if_it_is_the_apps() {
    // The app created it in this edit: it goes away, and the profile is left as it was.
    let mut e = editing(PROFILE);
    let original = e.profile_csv();
    e.set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
        .unwrap();
    e.reset_pref("sip_puff_threshold_soft", PrefScope::Game)
        .unwrap();
    assert_eq!(e.profile_csv(), original);
    assert!(!e.is_dirty());
    // When opened it only had app rows (here, sensitivity ones): it is the app's and goes away.
    let mut e = editing(&with_sheet("sip_puff_threshold,45,percent,\n"));
    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    assert!(
        !e.profile_csv().contains("Preferences"),
        "{}",
        e.profile_csv()
    );
    // With a foreign row, never.
    let mut e = editing(&with_sheet(
        "anti_dead_zone,30,,\nsip_puff_threshold,45,percent,\n",
    ));
    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    assert!(
        e.profile_csv().contains("Preferences") && e.profile_csv().contains("anti_dead_zone,30")
    );
    // A sheet that was empty to begin with is kept, even if a row is set and reset.
    let mut e = editing(&with_sheet(""));
    let original = e.profile_csv();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Game)
        .unwrap();
    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    assert_eq!(e.profile_csv(), original);
    // And a sheet with advanced and sensitivity rows, all the app's, goes away when all are removed.
    let mut e = editing(&with_sheet(
        "sip_puff_threshold,45,percent,\nps1.puff.soft,12\n",
    ));
    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    assert!(e.profile_csv().contains("ps1.puff.soft,12"));
    e.edit_advanced(|a, g| a.set("ps1.puff.soft", None, g))
        .unwrap();
    assert!(
        !e.profile_csv().contains("Preferences"),
        "{}",
        e.profile_csv()
    );
}

// ------------------------------------------------------------------- the controller's scope

#[test]
fn setting_on_the_controller_changes_prefs_csv_and_not_the_profile() {
    let profile = with_sheet("sip_puff_threshold,45,percent,\n");
    let mut e = editing(&profile);
    let profile_before = e.profile_csv();
    e.set_pref("sip_puff_threshold_soft", 12, PrefScope::Controller)
        .unwrap();
    assert_eq!(e.profile_csv(), profile_before);
    assert!(e.prefs_csv().contains("sip_puff_threshold_soft,12"));
    // The game without its own row inherits the new value...
    let p = pref(&e, "sip_puff_threshold_soft");
    assert_eq!(
        (p.value, p.origin, p.controller_value),
        (12, PrefOrigin::Controller, 12)
    );
    // ...and the one that has it does not: the controller's value only changes its `controller_value`.
    e.set_pref("sip_puff_threshold", 50, PrefScope::Controller)
        .unwrap();
    let f = pref(&e, "sip_puff_threshold");
    assert_eq!(
        (f.value, f.origin, f.controller_value),
        (45, PrefOrigin::Game, 50)
    );
}

#[test]
fn resetting_on_the_controller_removes_the_row_and_goes_back_to_factory() {
    let prefs = prefs_with(&[("sip_puff_threshold_soft", 12)]);
    let mut e = with_prefs(PROFILE, &prefs);
    e.reset_pref("sip_puff_threshold_soft", PrefScope::Controller)
        .unwrap();
    let p = pref(&e, "sip_puff_threshold_soft");
    // With no row in `prefs.csv`, the controller's default value is the factory one and follows the factory.
    assert_eq!((p.value, p.controller_value), (8, 8));
    assert_eq!(p.origin, PrefOrigin::Factory);
    assert!(p.controller_factory_value);
    assert!(!e.prefs_csv().contains("sip_puff_threshold_soft"));
    assert!(e.is_dirty(), "removing the row is a change to prefs.csv");
    // The other preferences in `prefs.csv` are not touched.
    assert!(e.prefs_csv().contains("sip_puff_threshold,40"));
}

#[test]
fn resetting_on_the_controller_what_prefs_csv_does_not_carry_does_nothing() {
    // A controller `prefs.csv` that carries only one preference.
    let prefs = "QuadStick Configuration,Version 1.1
Preferences
prefs.csv
Preference,Value,Units,Description
sip_puff_threshold,45,percent,
";
    let mut e = with_prefs(PROFILE, prefs);
    let before = e.prefs_csv();
    e.reset_pref("joystick_deflection_minimum", PrefScope::Controller)
        .unwrap();
    assert!(!e.is_dirty(), "there was nothing to reset");
    assert_eq!(e.prefs_csv(), before);
    // Not even with a factory value that is written: the row is removed (it follows the factory).
    e.reset_pref("sip_puff_threshold", PrefScope::Controller)
        .unwrap();
    assert!(!e.prefs_csv().contains("sip_puff_threshold"));
    e.clear();
    e.reset_pref("sip_puff_threshold", PrefScope::Controller)
        .unwrap();
    assert!(!e.is_dirty(), "no row any more: nothing to reset");
}

#[test]
fn resetting_the_controller_without_prefs_csv_does_nothing_and_does_not_claim_it() {
    // The controller has no `prefs.csv`: what there is is the factory value the app makes up, which is not "the controller's".
    let mut e = editing(PROFILE);
    e.reset_pref("sip_puff_threshold_soft", PrefScope::Controller)
        .unwrap();
    assert!(!e.is_dirty());
    let p = pref(&e, "sip_puff_threshold_soft");
    assert_eq!(p.origin, PrefOrigin::Factory);
    assert!(p.controller_factory_value);
}

#[test]
fn editing_and_restoring_the_controllers_value_does_not_claim_it() {
    // With no `prefs.csv` on the controller: touching a value and putting it back as it was leaves everything as before, also the
    // "where it comes from" of the twelve (nothing has been saved).
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 50, PrefScope::Controller)
        .unwrap();
    assert_eq!(
        pref(&e, "sip_puff_maximum").origin,
        PrefOrigin::Controller,
        "while there is a change, prefs.csv is already the controller's"
    );
    e.set_pref("sip_puff_threshold", 40, PrefScope::Controller)
        .unwrap();
    assert!(!e.is_dirty());
    let p = pref(&e, "sip_puff_maximum");
    assert_eq!(
        (p.origin, p.controller_factory_value),
        (PrefOrigin::Factory, true)
    );
}

// ------------------------------------------------------------------- the ordering, with the effective values

#[test]
fn the_order_is_checked_on_the_effective_values_of_this_profile() {
    let mut e = editing(PROFILE);
    // This game's soft threshold above the hard one (which inherits 40): not allowed, and nothing changes.
    let before = e.profile_csv();
    let r = e.set_pref("sip_puff_threshold_soft", 39, PrefScope::Game);
    assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
    assert_eq!(e.profile_csv(), before);
    // With the own hard threshold above it, it is allowed.
    e.set_pref("sip_puff_threshold", 60, PrefScope::Game)
        .unwrap();
    e.set_pref("sip_puff_threshold_soft", 39, PrefScope::Game)
        .unwrap();
    // Lowering the controller's hard threshold below the controller's soft one (8) is not allowed, even if this game's own
    // hard threshold covers this game: prefs.csv has to be valid on its own.
    let r = e.set_pref("sip_puff_threshold", 5, PrefScope::Controller);
    assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
    // A controller change that moves this profile's effective value and leaves it badly ordered is not allowed either.
    let mut e = editing(&with_sheet("sip_puff_threshold_soft,30,percent,\n"));
    let r = e.set_pref("sip_puff_threshold", 31, PrefScope::Controller);
    assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
    e.set_pref("sip_puff_threshold", 32, PrefScope::Controller)
        .unwrap();
    // Resetting what is inherited can leave the effective value badly ordered: that is not allowed either.
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 60, PrefScope::Game)
        .unwrap();
    e.set_pref("sip_puff_threshold_soft", 30, PrefScope::Game)
        .unwrap();
    e.set_pref("sip_puff_threshold", 20, PrefScope::Controller)
        .unwrap();
    let before = e.profile_csv();
    let r = e.reset_pref("sip_puff_threshold", PrefScope::Game);
    assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
    assert_eq!(e.profile_csv(), before);
}

#[test]
fn the_controllers_default_value_has_to_be_valid_on_its_own_even_if_this_game_overrides_it() {
    // This game defines its own soft (6) and its own hard (60): they cover the controller's...
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold_soft", 6, PrefScope::Game)
        .unwrap();
    e.set_pref("sip_puff_threshold", 60, PrefScope::Game)
        .unwrap();
    e.set_pref("sip_puff_threshold_soft", 9, PrefScope::Controller)
        .unwrap();
    // ...so this profile's effective value does not change when the controller's hard threshold is lowered to 10, but it would leave every
    // other game that inherits it less than 2 points from the controller's soft (9), and the controller is what is being
    // edited: it is rejected without changing anything.
    let before = e.prefs_csv();
    let r = e.set_pref("sip_puff_threshold", 10, PrefScope::Controller);
    assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
    assert_eq!(e.prefs_csv(), before);
    // With the gap that is needed it is allowed.
    e.set_pref("sip_puff_threshold", 11, PrefScope::Controller)
        .unwrap();
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 11);
    assert_eq!(pref(&e, "sip_puff_threshold").value, 60);
}

#[test]
fn the_effective_soft_does_not_go_below_2_by_the_game_or_by_the_controller() {
    let mut e = editing(PROFILE);
    let r = e.set_pref("sip_threshold_soft", 1, PrefScope::Game);
    assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
    let mut e = editing(&with_sheet("sip_threshold_soft,0,percent,\n"));
    // With the sip's soft at 0 the general one rules (8): the controller cannot lower it below 5 (its minimum)...
    let r = e.set_pref("sip_puff_threshold_soft", 4, PrefScope::Controller);
    assert!(matches!(r, Err(ProfileError::OutOfRange { .. })), "{r:?}");
}

#[test]
fn the_general_values_of_the_advanced_settings_are_the_effective_ones_of_this_profile() {
    use profiles::Origin;
    let prefs = prefs_with(&[("sip_puff_threshold_soft", 15)]);
    // Without its own row it inherits the controller's.
    let e = with_prefs(PROFILE, &prefs);
    let g = e.general_prefs();
    let a = e.advanced();
    assert_eq!(a.effective_value("ps1.puff.soft", &g), Some(15.0));
    assert_eq!(a.origin("ps1.puff.soft", &g), Some(Origin::General));
    // With its own row the profile's rules.
    let e = with_prefs(&with_sheet("sip_puff_threshold_soft,20,percent,\n"), &prefs);
    let g = e.general_prefs();
    assert_eq!(
        e.advanced().effective_value("ps1.puff.soft", &g),
        Some(20.0)
    );
    // And a game sensitivity change that leaves one of its own advanced settings badly ordered is rejected.
    let mut e = editing(&with_sheet("ps1.puff.hard,25\n"));
    let r = e.set_pref("sip_puff_threshold_soft", 30, PrefScope::Game);
    assert!(matches!(r, Err(ProfileError::Order(_))), "{r:?}");
}

// ----------------------------------------------------------------- import and export

#[test]
fn importing_a_profile_with_sensitivity_loads_it_as_this_games_with_an_informative_line() {
    let t = TempDir::new().unwrap();
    let path = t.path().join("in.csv");
    let read = |rows: &str| {
        std::fs::write(&path, with_sheet(rows)).unwrap();
        import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap()
    };
    let (text, report) = read(
        "sip_puff_threshold,45,percent,\nsip_puff_delay_soft,900,milliseconds,\nanti_dead_zone,30,,\n",
    );
    let e = editing(&text);
    assert_eq!(pref(&e, "sip_puff_threshold").origin, PrefOrigin::Game);
    assert_eq!(pref(&e, "sip_puff_delay_soft").value, 900);
    let lines: Vec<_> = report
        .problems
        .iter()
        .filter(|p| matches!(p.code, ProblemCode::OwnSensitivity { .. }))
        .collect();
    assert_eq!(lines.len(), 1, "{:?}", report.problems);
    // The sentence («… (2 preferences): used for this game…») is the screen's: the code says how many it brings.
    assert!(!lines[0].is_error);
    assert_eq!(lines[0].code, ProblemCode::OwnSensitivity { count: 2 });
    assert_eq!((lines[0].row, lines[0].cell.as_str()), (None, ""));
    // With no sensitivity of its own there is no line; the ones that are not valid do not count.
    let (_, report) = read("anti_dead_zone,30,,\nsip_puff_maximum,5,percent,\n");
    assert!(
        report
            .problems
            .iter()
            .all(|p| !matches!(p.code, ProblemCode::OwnSensitivity { .. })),
        "{:?}",
        report.problems
    );
}

#[test]
fn export_keeps_the_sensitivity_rows_in_csv_and_in_excel() {
    let t = TempDir::new().unwrap();
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold_soft", 15, PrefScope::Game)
        .unwrap();
    e.set_pref("joystick_deflection_maximum", 30, PrefScope::Game)
        .unwrap();
    e.edit_advanced(|a, g| a.set("ps1.puff.soft", Some(12.0), g))
        .unwrap();
    let csv = e.profile_csv();
    for format in [Format::Csv, Format::Xlsx] {
        let outside = t.path().join(match format {
            Format::Csv => "out.csv",
            Format::Xlsx => "out.xlsx",
        });
        export_profile(&csv, &outside, format).unwrap();
        let (round_trip, _) = import_profile(&outside, &Capabilities::v1(), &ALL_FITTED).unwrap();
        let b = editing(&round_trip);
        assert_eq!(pref(&b, "sip_puff_threshold_soft").value, 15, "{format:?}");
        assert_eq!(pref(&b, "joystick_deflection_maximum").value, 30);
        assert_eq!(b.advanced().own_value("ps1.puff.soft"), Some(12.0));
        // And what is foreign (the modes) stays the same.
        assert_eq!(
            ProfileFile::load(&round_trip).document.sheets.len(),
            ProfileFile::load(&csv).document.sheets.len()
        );
    }
}

// ------------------------------------------------------- the cell as the firmware reads it

#[test]
fn a_cell_is_read_as_the_firmware_reads_what_it_is_sent() {
    // `qs_csv.c` trims ' ' and '\t' (and `strtol` skips leading whitespace); nothing more. But what it reads is
    // the text that is **sent** to it, and the app's writer (`to_csv_text` from `sheetfile`) removes from columns A to J
    // all the Unicode whitespace at the edges: a U+00A0 in the file never reaches the controller.
    let value = |cell: &str| {
        let e = editing(&with_sheet(&format!(
            "sip_puff_delay_soft,\"{cell}\",milliseconds,\n"
        )));
        let p = pref(&e, "sip_puff_delay_soft");
        (p.value, p.origin, !p.problems.is_empty())
    };
    let good = (900, PrefOrigin::Game, false);
    // What the firmware would not trim, but does not reach it: it is read as it is sent.
    assert_eq!(value("900\u{a0}"), good, "no-break space");
    assert_eq!(value("\u{a0}900"), good);
    assert_eq!(value("900\u{c}"), good, "trailing form feed");
    assert_eq!(value("900\u{b}"), good, "trailing vertical tab");
    assert_eq!(value("900\u{3000}"), good, "ideographic space");
    // What the firmware reads: spaces and tabs at the ends, and the leading C whitespace (`strtol`).
    assert_eq!(value(" 900 "), good);
    assert_eq!(value("\t900\t"), good);
    assert_eq!(value("\u{c}900"), good, "strtol skips the leading spaces");
    assert_eq!(value("+900"), good);
    assert_eq!(value("0900"), good);
    // What is not valid when sent either (an inner space, a decimal): a bad row, and the previous value stays.
    let bad = (1300, PrefOrigin::Factory, true);
    assert_eq!(value("9\u{a0}00"), bad);
    assert_eq!(value("900.0"), bad);
}

#[test]
fn a_cell_of_more_than_63_characters_is_read_cut_like_the_firmware() {
    // `QS_CELL_MAX` = 63: the extra zeros are not read.
    let with = |zeros: usize| {
        let e = editing(&with_sheet(&format!(
            "sip_puff_delay_soft,{}900,milliseconds,\n",
            "0".repeat(zeros)
        )));
        pref(&e, "sip_puff_delay_soft").value
    };
    assert_eq!(with(60), 900, "63 characters in total");
    assert_eq!(
        with(61),
        1300,
        "the 64th is no longer read: 000…09 is left, out of range"
    );
}

#[test]
fn preference_name_ignores_ascii_case_like_the_firmware() {
    // The firmware compares preference names ignoring ASCII case (`pref_name_cmp` in `qs_run.c`): a row with
    // other capitalisation is the preference's and its value is applied.
    let e = editing(&with_sheet("Sip_puff_delay_soft,900,milliseconds,\n"));
    let p = pref(&e, "sip_puff_delay_soft");
    assert_eq!((p.value, p.origin), (900, PrefOrigin::Game));
    assert!(p.problems.is_empty(), "{:?}", p.problems);
    // A non-breaking space at the edge of the name does not reach the controller: the row is the preference's.
    let e = editing(&with_sheet("sip_puff_delay_soft\u{a0},900,milliseconds,\n"));
    let p = pref(&e, "sip_puff_delay_soft");
    assert_eq!((p.value, p.origin), (900, PrefOrigin::Game));
}

/// The three cases found by comparing against `qs_load`. A U+00A0 at the edge of one of
/// the 12 preferences of the profile sheet: the app showed the row as bad (0, or 25 on the joystick) and the file it
/// writes, without the space, the firmware reads as 40. Now it is read as it is sent from the moment it is opened, with a note.
#[test]
fn a_unicode_space_at_the_edge_of_one_of_the_12_is_read_as_it_is_sent() {
    for (name, cell) in [
        ("sip_threshold", "40\u{a0}"),
        ("puff_threshold", "\u{a0}40"),
        ("joystick_deflection_maximum", "40\u{a0}"),
    ] {
        let text = with_sheet(&format!("{name},\"{cell}\",percent,\n"));
        let e = editing(&text);
        let p = pref(&e, name);
        assert_eq!((p.value, p.origin), (40, PrefOrigin::Game), "{name}");
        assert_eq!(p.problems, vec![], "{name}");
        // What is shown is what the firmware reads from the text that is sent (the same one that is saved).
        let sent = editing(&e.profile_csv());
        assert_eq!(pref(&sent, name).value, 40, "{name}");
        assert!(!e.profile_csv().contains('\u{a0}'), "{name}");
        // Opening does not make it dirty, and what is written does not change by reading it this way.
        assert!(!e.is_dirty(), "{name}");
        assert!(!e.view(&Capabilities::v1(), &ALL_FITTED).profile_dirty);
        // And a note says so, with the row and the character.
        let notes = e.sensitivity_normalizations();
        assert_eq!(notes.len(), 1, "{name}: {notes:?}");
        assert_eq!(notes[0].key, name);
        assert!(notes[0].reason().contains("U+00A0"), "{:?}", notes[0]);
        assert_eq!(
            ProfileFile::load(&e.profile_csv()).grid[notes[0].row - 1][0],
            name
        );
    }
    // With nothing to remove, no note.
    let e = editing(&with_sheet("sip_threshold, 40 ,percent,\n"));
    assert!(e.sensitivity_normalizations().is_empty());
}

/// The other side: what is written is the same as before reading it this way (the writer already removed the space).
#[test]
fn reading_it_as_it_is_sent_does_not_change_what_is_written() {
    let text =
        with_sheet("sip_threshold,\"40\u{a0}\",percent,\npuff_threshold,\"\u{a0}35\",percent,\n");
    let raw = ProfileFile::load(&text).to_csv_text();
    assert_eq!(editing(&text).profile_csv(), raw);
}

#[test]
fn in_the_controllers_prefs_csv_a_unicode_space_at_the_edge_is_read_as_it_is_sent() {
    // `qs_csv.c` trims only ' ' and '\t', so
    // the controller today ignores a `prefs.csv` row with a U+00A0 (or any other Unicode space) at the edge of the value.
    // But the app always sends its `prefs.csv` along with the profile (when live-testing and when saving), and its writer removes that
    // space: from the first test on, the controller applies 50. As in the profile sheet, it is read
    // as it is sent, with a note, and does not make anything dirty. (An earlier version showed the factory value.)
    for cell in [
        "\u{a0}50",
        "50\u{a0}",
        "\u{3000}50",
        "50\u{c}",
        "\u{2003}50\u{2003}",
    ] {
        let e = with_prefs(
            PROFILE,
            &prefs_by_hand(&format!("sip_puff_threshold,\"{cell}\",percent,\n")),
        );
        let p = pref(&e, "sip_puff_threshold");
        assert_eq!(
            (p.value, p.origin),
            (50, PrefOrigin::Controller),
            "{cell:?}"
        );
        assert!(p.problems.is_empty(), "{cell:?}");
        assert!(
            !e.controller_dirty(),
            "{cell:?}: reading it like this is not a change"
        );
        assert!(
            e.prefs_csv().contains("sip_puff_threshold,50,"),
            "{cell:?}: {}",
            e.prefs_csv()
        );
        let notes = e.prefs_normalizations();
        assert_eq!(notes.len(), 1, "{cell:?}");
        assert_eq!(notes[0].key, "sip_puff_threshold");
    }
    // What the firmware does trim is read.
    for cell in [" 50 ", "\t50\t", "50"] {
        let e = with_prefs(
            PROFILE,
            &prefs_by_hand(&format!("sip_puff_threshold,\"{cell}\",percent,\n")),
        );
        let p = pref(&e, "sip_puff_threshold");
        assert_eq!(
            (p.value, p.origin),
            (50, PrefOrigin::Controller),
            "{cell:?}"
        );
        assert!(p.problems.is_empty(), "{cell:?}");
    }
}

// ------------------------------------------- the impossible threshold chain

/// The text of some controller preferences with these rows (without going through `set_pref`, which does not let a
/// badly ordered chain be created: what is tested is what arrives by inheritance or from another program).
fn prefs_by_hand(rows: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\nPreference,Value,Units,Description,\n{rows}"
    )
}

fn problem_of(e: &Editing, name: &str) -> Vec<PrefProblem> {
    pref(e, name).problems
}

/// A value taking part in a [`PrefProblem`].
fn pref_value(name: PrefName, value: i64, origin: PrefOrigin) -> PrefValue {
    PrefValue {
        name,
        value,
        origin,
    }
}

#[test]
fn the_controllers_soft_above_the_games_hard_is_an_impossible_chain() {
    // Reviewer case 1: prefs.csv with soft 20 and a profile with its own hard 12. The firmware discards it and uses 8/40/70.
    let e = with_prefs(
        &with_sheet("sip_puff_threshold,12,percent,\n"),
        &prefs_by_hand("sip_puff_threshold_soft,20,percent,\n"),
    );
    let problems = e.chain_problems();
    assert_eq!(
        problems.len(),
        1,
        "sip and puff clash the same way: only once: {problems:?}"
    );
    let text = &problems[0];
    assert!(
        text.contains("Soft threshold (sip and puff)") && text.contains("20 %"),
        "{text}"
    );
    assert!(
        text.contains("from the controller"),
        "it says where the soft one comes from: {text}"
    );
    assert!(
        text.contains("Hard threshold (sip and puff)") && text.contains("12 %"),
        "{text}"
    );
    assert!(
        text.contains("from this game"),
        "it says where the hard one comes from: {text}"
    );
    assert!(
        text.contains("factory"),
        "it says what the controller does: {text}"
    );
    assert!(!text.contains(":\\"), "no path: {text}");
    // The preferences involved carry it in their view (and the others do not).
    let expected = vec![PrefProblem::NotBelow {
        lower: pref_value(PrefName::SipPuffThresholdSoft, 20, PrefOrigin::Controller),
        upper: pref_value(PrefName::SipPuffThreshold, 12, PrefOrigin::Game),
        gap: 1,
    }];
    assert_eq!(problem_of(&e, "sip_puff_threshold_soft"), expected);
    assert_eq!(problem_of(&e, "sip_puff_threshold"), expected);
    assert_eq!(
        &expected[0].text(),
        text,
        "the log says the same as the data"
    );
    assert!(problem_of(&e, "sip_puff_maximum").is_empty());
    assert!(problem_of(&e, "sip_threshold_soft").is_empty());
    // It is a chain that does not fit, not a row that is not valid: neither has a bad row to remove.
    assert!(!pref(&e, "sip_puff_threshold_soft").problem_is_row_level);
    assert!(!pref(&e, "sip_puff_threshold").problem_is_row_level);
    // And it cannot be saved like that.
    let r = e.check_chain();
    assert!(
        matches!(r, Err(ProfileError::Order(ref t)) if t.to_string() == *text),
        "{r:?}"
    );
}

#[test]
fn an_imported_profile_with_its_own_soft_30_and_hard_25_is_impossible() {
    // Case 2: both rows belong to the game; the firmware cannot satisfy them either.
    let e = editing(&with_sheet(
        "sip_puff_threshold_soft,30,percent,\nsip_puff_threshold,25,percent,\n",
    ));
    let problems = e.chain_problems();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert!(
        problems[0].contains("30 %") && problems[0].contains("25 %"),
        "{problems:?}"
    );
    assert!(
        !problems[0].contains("from the controller"),
        "both are this game's: {problems:?}"
    );
    assert!(e.check_chain().is_err());
}

#[test]
fn a_soft_of_1_percent_is_in_range_but_the_firmware_throws_it_all_away() {
    // Case 3: `sip_threshold_soft` goes from 0 to 100, so 1 fits, but the release (half) does not.
    let e = editing(&with_sheet("sip_threshold_soft,1,percent,\n"));
    let problems = e.chain_problems();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert!(
        problems[0].contains("Soft sip threshold") && problems[0].contains("2 % or more"),
        "{problems:?}"
    );
    assert!(!problem_of(&e, "sip_threshold_soft").is_empty());
    assert!(
        problem_of(&e, "puff_threshold_soft").is_empty(),
        "the puff is fine"
    );
    assert!(e.check_chain().is_err());
}

#[test]
fn the_gap_is_the_firmwares_one_point_and_not_the_two_of_the_quadstick_tool() {
    // What the firmware does satisfy is not denied: soft 10 / hard 11 / maximum 12 (a gap of 1) and a soft of 2 %.
    let e = editing(&with_sheet(
        "sip_puff_threshold_soft,10,percent,\nsip_puff_threshold,11,percent,\nsip_puff_maximum,12,percent,\n",
    ));
    assert!(e.chain_problems().is_empty());
    assert!(e.check_chain().is_ok());
    assert!(
        editing(&with_sheet("sip_threshold_soft,2,percent,\n"))
            .check_chain()
            .is_ok()
    );
    // And the extremes that do not fit: hard 100 with maximum 100, and hard equal to soft.
    let e = editing(&with_sheet(
        "sip_puff_threshold,100,percent,\nsip_puff_maximum,100,percent,\n",
    ));
    let problems = e.chain_problems();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert!(
        problems[0].contains("Hard threshold (sip and puff)") && problems[0].contains("Maximum")
    );
    let e = editing(&with_sheet("sip_puff_threshold_soft,40,percent,\n"));
    assert!(e.check_chain().is_err(), "soft 40 with the factory hard 40");
}

#[test]
fn a_bad_general_chain_that_both_directions_override_is_not_a_problem() {
    // The firmware only validates the sip chain and the puff chain: if each carries its three values, the general one
    // (20/12) is not used for anything.
    let e = with_prefs(
        &with_sheet(
            "sip_threshold_soft,10,percent,\nsip_threshold,40,percent,\nsip_maximum,70,percent,\npuff_threshold_soft,10,percent,\npuff_threshold,40,percent,\npuff_maximum,70,percent,\n",
        ),
        &prefs_by_hand("sip_puff_threshold_soft,20,percent,\nsip_puff_threshold,12,percent,\n"),
    );
    assert!(e.chain_problems().is_empty(), "{:?}", e.chain_problems());
    assert!(e.check_chain().is_ok());
}

#[test]
fn only_the_puff_being_wrong_is_reported_for_the_puff() {
    let e = editing(&with_sheet("puff_threshold_soft,50,percent,\n"));
    let problems = e.chain_problems();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert!(problems[0].contains("Soft puff threshold"), "{problems:?}");
    assert!(!problem_of(&e, "puff_threshold_soft").is_empty());
    assert!(
        !problem_of(&e, "sip_puff_threshold").is_empty(),
        "the general hard one is the one that clashes"
    );
}

#[test]
fn editing_the_controllers_value_while_another_profile_inherits_it_shows_on_opening_that_other_one()
{
    // Case 4: with A open the controller's soft is raised to 35; B (which is not open) has its own hard of 30.
    let b = with_sheet("sip_puff_threshold,30,percent,\n");
    let mut a = editing(PROFILE);
    a.set_pref("sip_puff_threshold_soft", 35, PrefScope::Controller)
        .unwrap();
    assert!(
        a.chain_problems().is_empty(),
        "A inherits a hard one of 40: it is fine"
    );
    // On saving A, the controller has that prefs.csv; opening B with it reports it and does not allow saving.
    let mut open_b = with_prefs(&b, &a.prefs_csv());
    let problems = open_b.chain_problems();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert!(
        problems[0].contains("35 %") && problems[0].contains("from the controller"),
        "{problems:?}"
    );
    assert!(
        problems[0].contains("30 %") && problems[0].contains("from this game"),
        "{problems:?}"
    );
    assert!(open_b.check_chain().is_err());
    // And it is fixed step by step: raising B's hard threshold no longer has the problem.
    open_b
        .set_pref("sip_puff_threshold", 50, PrefScope::Game)
        .unwrap();
    assert!(open_b.chain_problems().is_empty());
}

#[test]
fn with_the_impossible_chain_other_things_can_be_changed_and_it_can_be_fixed() {
    // The bad chain does not prevent editing another preference (only saving).
    let mut e = with_prefs(
        &with_sheet("sip_puff_threshold,12,percent,\n"),
        &prefs_by_hand("sip_puff_threshold_soft,20,percent,\n"),
    );
    e.set_pref("joystick_deflection_minimum", 5, PrefScope::Game)
        .unwrap();
    assert!(e.check_chain().is_err());
    // Lowering the controller's soft fixes it.
    e.set_pref("sip_puff_threshold_soft", 8, PrefScope::Controller)
        .unwrap();
    assert!(e.check_chain().is_ok());
}

// ----------------------------------- the controller's prefs.csv that arrives later

#[test]
fn without_having_touched_the_controllers_value_the_arriving_controllers_prefs_csv_is_adopted() {
    // A profile is edited with no controller (only the game) and then one with its own `prefs.csv` is connected.
    let controller =
        prefs_by_hand("sip_puff_threshold,50,percent,\nsip_puff_maximum,90,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold_soft", 12, PrefScope::Game)
        .unwrap();
    e.assign(1, "mp_left_sip", "Y", None).unwrap();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert!(
        adoption.kept.is_empty() && adoption.conflicts.is_empty(),
        "{adoption:?}"
    );
    // What is the controller's is the controller's; what is the game's is still the game's.
    let hard = pref(&e, "sip_puff_threshold");
    assert_eq!(
        (
            hard.value,
            hard.origin,
            hard.controller_value,
            hard.controller_factory_value
        ),
        (50, PrefOrigin::Controller, 50, false)
    );
    assert_eq!(pref(&e, "sip_puff_maximum").value, 90);
    let soft = pref(&e, "sip_puff_threshold_soft");
    assert_eq!((soft.value, soft.origin), (12, PrefOrigin::Game));
    // `prefs.csv` is exactly the controller's (saving does not change it) and what was edited in the profile is still unsaved.
    assert_eq!(e.prefs_csv(), ProfileFile::load(&controller).to_csv_text());
    assert!(e.is_dirty());
    assert!(e.conflicts_with_controller().is_empty());
}

#[test]
fn a_controller_value_changed_here_is_kept_and_the_rest_is_the_controllers() {
    // With no controller the controller's maximum is raised; the controller that arrives changed something else (the hard threshold): they are merged.
    let controller = prefs_by_hand("sip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert_eq!(adoption.kept, ["sip_puff_maximum"], "{adoption:?}");
    assert!(adoption.conflicts.is_empty(), "{adoption:?}");
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 50);
    assert_eq!(pref(&e, "sip_puff_maximum").controller_value, 90);
    assert!(
        e.is_dirty(),
        "the controller's maximum is an unsaved change"
    );
    assert!(e.prefs_csv().contains("sip_puff_threshold,50"));
    assert!(e.conflicts_with_controller().is_empty());
    // And undoing what was changed here leaves `prefs.csv` exactly as the controller brought it: nothing to save (the basis of
    // "unsaved" is the controller's, not the one from before connecting).
    e.reset_pref("sip_puff_maximum", PrefScope::Controller)
        .unwrap();
    assert_eq!(e.prefs_csv(), ProfileFile::load(&controller).to_csv_text());
    assert!(!e.is_dirty());
    // If what was changed here is exactly what the controller already has, there is nothing left to save.
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 50, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert!(adoption.conflicts.is_empty() && adoption.kept.is_empty());
    assert!(!e.is_dirty());
}

#[test]
fn the_same_value_changed_here_and_different_on_the_controller_is_a_conflict() {
    let controller = prefs_by_hand("sip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert!(adoption.kept.is_empty(), "{adoption:?}");
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    let c = &adoption.conflicts[0];
    assert_eq!(
        (c.name.as_str(), c.app_value, c.controller_value),
        ("sip_puff_threshold", 45, 50)
    );
    // What was changed here wins (it has to be confirmed to overwrite the controller) and is recorded.
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 45);
    assert_eq!(e.conflicts_with_controller(), adoption.conflicts.as_slice());
    // Changing that value again by hand (now with the controller in view) counts it as seen.
    e.set_pref("sip_puff_threshold", 46, PrefScope::Controller)
        .unwrap();
    assert!(e.conflicts_with_controller().is_empty());
    // And so does saving (clean).
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&controller).unwrap();
    e.clear();
    assert!(e.conflicts_with_controller().is_empty());
}

#[test]
fn controller_preferences_that_cannot_be_read_change_nothing() {
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let before = e.prefs_csv();
    let r = e.adopt_prefs("this is not a prefs.csv");
    assert!(r.is_err(), "{r:?}");
    assert_eq!(e.prefs_csv(), before);
    assert!(e.is_dirty());
}

// -------------------------------------------- mutations that used to survive

#[test]
fn an_empty_prefs_csv_from_the_controller_is_not_the_controllers() {
    // An empty `prefs.csv` is legal on the controller: what there is is the factory value the app makes up.
    for empty in ["", "   ", "\n\n", " \t\r\n"] {
        let e = with_prefs(PROFILE, empty);
        for name in [
            "sip_puff_threshold_soft",
            "sip_puff_delay_soft",
            "joystick_deflection_minimum",
        ] {
            let p = pref(&e, name);
            assert_eq!(
                (p.origin, p.controller_factory_value),
                (PrefOrigin::Factory, true),
                "{empty:?} {name}"
            );
        }
        assert!(!e.is_dirty(), "{empty:?}");
    }
}

#[test]
fn the_problem_of_a_preference_is_that_of_its_last_row_not_of_any_row() {
    // The one that rules is the last row: a bad one before a good one is not a problem, and the reverse is.
    let e = editing(&with_sheet(
        "sip_puff_delay_soft,abc,milliseconds,\nsip_puff_delay_soft,900,milliseconds,\n",
    ));
    let p = pref(&e, "sip_puff_delay_soft");
    assert_eq!((p.value, p.origin), (900, PrefOrigin::Game));
    assert!(p.problems.is_empty(), "{:?}", p.problems);
    let e = editing(&with_sheet(
        "sip_puff_delay_soft,900,milliseconds,\nsip_puff_delay_soft,abc,milliseconds,\n",
    ));
    let p = pref(&e, "sip_puff_delay_soft");
    assert_eq!(
        (p.value, p.origin),
        (900, PrefOrigin::Game),
        "the previous good one is still there"
    );
    assert!(
        matches!(p.problems.as_slice(), [PrefProblem::InvalidRow { text, .. }] if text == "abc"),
        "{:?}",
        p.problems
    );
}

// ------------------------------- the re-review

#[test]
fn adopting_the_same_controller_text_again_does_not_delete_a_pending_conflict() {
    // The controller is unplugged and comes back (or two controllers alternate) with the same `prefs.csv`: the change made here, which
    // nobody confirmed, is still a conflict with the controller's value.
    let controller = prefs_by_hand("sip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let first = e.adopt_prefs(&controller).unwrap();
    assert_eq!(first.conflicts.len(), 1, "{first:?}");
    let second = e.adopt_prefs(&controller).unwrap();
    assert_eq!(second.conflicts, first.conflicts, "{second:?}");
    assert!(second.kept.is_empty(), "{second:?}");
    assert_eq!(e.conflicts_with_controller(), first.conflicts.as_slice());
    // A third text with another controller value updates the conflict.
    let third = e
        .adopt_prefs(&prefs_by_hand("sip_puff_threshold,60,percent,\n"))
        .unwrap();
    assert_eq!(third.conflicts.len(), 1, "{third:?}");
    assert_eq!(
        (
            third.conflicts[0].app_value,
            third.conflicts[0].controller_value
        ),
        (45, 60)
    );
    // And one that already has what is here leaves nothing to confirm.
    let fourth = e
        .adopt_prefs(&prefs_by_hand("sip_puff_threshold,45,percent,\n"))
        .unwrap();
    assert!(fourth.conflicts.is_empty() && fourth.kept.is_empty());
    assert!(e.conflicts_with_controller().is_empty());
}

#[test]
fn an_unreadable_text_between_two_adoptions_does_not_lose_the_conflict() {
    // The reviewer's real path: the controller comes back with an unreadable `prefs.csv` and then with the good one.
    let controller = prefs_by_hand("sip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&controller).unwrap();
    assert!(e.adopt_prefs("this is not a prefs.csv").is_err());
    assert_eq!(e.conflicts_with_controller().len(), 1);
    let again = e.adopt_prefs(&controller).unwrap();
    assert_eq!(again.conflicts.len(), 1, "{again:?}");
    assert!(again.kept.is_empty());
}

#[test]
fn a_controller_without_prefs_csv_leaves_no_conflicts_with_another_ones() {
    // The conflicts were with another controller's values: one without `prefs.csv` has nothing to overwrite.
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&prefs_by_hand("sip_puff_threshold,50,percent,\n"))
        .unwrap();
    assert_eq!(e.conflicts_with_controller().len(), 1);
    e.forget_conflicts();
    assert!(e.conflicts_with_controller().is_empty());
    assert_eq!(
        pref(&e, "sip_puff_threshold").controller_value,
        45,
        "what is here is still there"
    );
}

#[test]
fn what_the_controller_just_saved_is_the_new_base_even_if_edited_afterwards() {
    // An interrupted save that did reach the controller, and more edits in the meantime. What
    // the controller saved (55) is what the editor saw (58), so it is not a conflict with it.
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 55, PrefScope::Controller)
        .unwrap();
    let saved = e.prefs_csv();
    e.set_pref("sip_puff_threshold", 58, PrefScope::Controller)
        .unwrap();
    e.mark_prefs_saved(&saved);
    assert!(e.is_dirty(), "the 58 is unsaved");
    let adoption = e.adopt_prefs(&saved).unwrap();
    assert!(
        adoption.conflicts.is_empty(),
        "it is not a conflict with what was saved: {adoption:?}"
    );
    assert_eq!(adoption.kept, ["sip_puff_threshold"]);
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 58);
    // With no changes after the save, what was saved leaves `prefs.csv` clean even if the baseline was different.
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 55, PrefScope::Controller)
        .unwrap();
    e.assign(1, "mp_left_sip", "Y", None).unwrap();
    let saved = e.prefs_csv();
    e.mark_prefs_saved(&saved);
    assert!(e.is_dirty(), "the button is still unsaved");
    e.reset_pref("sip_puff_threshold", PrefScope::Controller)
        .unwrap();
    assert!(e.is_dirty());
    // And a text that is not a `prefs.csv` changes nothing.
    let before = e.prefs_csv();
    e.mark_prefs_saved("this is not a prefs.csv");
    assert_eq!(e.prefs_csv(), before);
}

#[test]
fn after_saving_the_controller_already_has_prefs_csv_even_if_a_value_is_edited_and_put_back() {
    // With no `prefs.csv` on the controller, everything is factory until it is saved; afterwards the controller already has it and its
    // values are "the controller's" even if a value is touched and put back as it was.
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold_soft", 12, PrefScope::Game)
        .unwrap();
    e.clear();
    e.set_pref("sip_puff_threshold", 50, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_threshold", 40, PrefScope::Controller)
        .unwrap();
    assert!(!e.is_dirty());
    let p = pref(&e, "sip_puff_maximum");
    assert_eq!(
        (p.origin, p.controller_factory_value),
        (PrefOrigin::Controller, false)
    );
}

#[test]
fn a_negative_value_is_not_read_as_positive() {
    // `strtol` respects the sign: -5 is outside the 0-100 range of the dead zone, it is not a 5.
    let e = editing(&with_sheet("joystick_deflection_minimum,-5,,\n"));
    let p = pref(&e, "joystick_deflection_minimum");
    assert_eq!((p.value, p.origin), (8, PrefOrigin::Factory));
    assert!(!p.problems.is_empty(), "{:?}", p.problems);
    // -0 is 0 and +5 is 5: both are valid.
    let e = editing(&with_sheet("joystick_deflection_minimum,-0,,\n"));
    assert_eq!(pref(&e, "joystick_deflection_minimum").value, 0);
    let e = editing(&with_sheet("joystick_deflection_minimum,+5,,\n"));
    assert_eq!(pref(&e, "joystick_deflection_minimum").value, 5);
}

#[test]
fn resetting_on_the_controller_a_value_in_conflict_marks_it_as_seen() {
    // After resetting the controller's value, saving cannot keep asking for confirmation with the earlier "45 here".
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&prefs_by_hand("sip_puff_threshold,50,percent,\n"))
        .unwrap();
    assert_eq!(e.conflicts_with_controller().len(), 1);
    e.reset_pref("sip_puff_threshold", PrefScope::Controller)
        .unwrap();
    assert!(e.conflicts_with_controller().is_empty());
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 40);
}

#[test]
fn the_problem_says_whether_it_is_of_a_row_even_next_to_an_impossible_chain() {
    // API: `problem` mixes "the row is not valid" and "the chain does not fit"; `problem_is_row_level` tells them apart without the
    // UI having to read the text. Here the hard threshold has a bad row at the same time (the last one says "abc") and clashes with
    // the controller's soft (20 with a hard of 12 that comes from the earlier good row).
    let e = with_prefs(
        &with_sheet("sip_puff_threshold,12,percent,\nsip_puff_threshold,abc,percent,\n"),
        &prefs_by_hand("sip_puff_threshold_soft,20,percent,\n"),
    );
    let hard = pref(&e, "sip_puff_threshold");
    assert!(
        matches!(
            hard.problems.as_slice(),
            [
                PrefProblem::InvalidRow { text, .. },
                PrefProblem::NotBelow { lower: PrefValue { name: PrefName::SipPuffThresholdSoft, .. }, .. },
            ] if text == "abc"
        ),
        "both warnings, the row first: {:?}",
        hard.problems
    );
    assert!(hard.problem_is_row_level);
    // The soft threshold is only in the chain: its problem is not a row's.
    let soft = pref(&e, "sip_puff_threshold_soft");
    assert!(!soft.problems.is_empty());
    assert!(!soft.problem_is_row_level);
    // With no problem, it is not a row's either.
    let healthy = pref(&e, "sip_puff_maximum");
    assert!(healthy.problems.is_empty() && !healthy.problem_is_row_level);
}

// ------------------------------------------- "Keep the controller's" (API)

/// A controller with `sip_puff_threshold` (the sip's hard threshold) at 50 and an edit that changed it to 45 before knowing it:
/// the value here and the controller's clash.
fn with_conflict_on_hard() -> (Editing, String) {
    let controller = prefs_by_hand("sip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&controller).unwrap();
    assert_eq!(e.conflicts_with_controller().len(), 1);
    (e, controller)
}

#[test]
fn keep_controller_values_returns_its_value_and_leaves_nothing_to_save() {
    let (mut e, controller) = with_conflict_on_hard();
    assert!(
        e.controller_dirty(),
        "before resolving, what is here would be saved"
    );
    let resolved = e.keep_controller_values();
    assert_eq!(resolved.len(), 1, "{resolved:?}");
    let c = &resolved[0];
    assert_eq!(
        (c.name.as_str(), c.app_value, c.controller_value),
        ("sip_puff_threshold", 45, 50)
    );
    // The value is the controller's and `prefs.csv` is exactly its own: saving would change nothing.
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 50);
    assert_eq!(e.prefs_csv(), ProfileFile::load(&controller).to_csv_text());
    assert!(e.conflicts_with_controller().is_empty());
    assert!(!e.controller_dirty() && !e.profile_dirty() && !e.is_dirty());
}

#[test]
fn keep_controller_values_touches_only_what_clashes_and_leaves_the_rest_changed_here() {
    // The hard threshold clashes (45 here, 50 on the controller). The maximum was changed only by this edit and the controller does not state it: it is kept.
    let controller = prefs_by_hand("sip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    e.set_pref("joystick_deflection_minimum", 5, PrefScope::Game)
        .unwrap();
    let profile_before = e.profile_csv();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert_eq!(adoption.kept, ["sip_puff_maximum"], "{adoption:?}");
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    e.keep_controller_values();
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 50);
    assert_eq!(pref(&e, "sip_puff_maximum").controller_value, 90);
    assert!(e.prefs_csv().contains("sip_puff_maximum,90"));
    // What is left to save is the controller's maximum and the game's row, not the hard threshold.
    assert!(e.controller_dirty() && e.profile_dirty());
    assert_eq!(e.profile_csv(), profile_before, "the profile is left alone");
    assert!(e.conflicts_with_controller().is_empty());
}

#[test]
fn keep_controller_values_resolves_all_the_conflicts_at_once() {
    let controller =
        prefs_by_hand("sip_puff_threshold,50,percent,\nsip_puff_maximum,80,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&controller).unwrap();
    assert_eq!(e.conflicts_with_controller().len(), 2);
    let resolved = e.keep_controller_values();
    let names: Vec<&str> = resolved.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["sip_puff_threshold", "sip_puff_maximum"]);
    assert_eq!(e.prefs_csv(), ProfileFile::load(&controller).to_csv_text());
    assert!(e.conflicts_with_controller().is_empty() && !e.is_dirty());
}

#[test]
fn if_the_controller_does_not_carry_the_row_keeping_its_values_means_removing_the_one_here() {
    // The controller had the hard threshold at 55 and it was returned to factory: its `prefs.csv` no longer says anything about it (it is 40).
    let before = prefs_by_hand("sip_puff_threshold,55,percent,\n");
    let now = prefs_by_hand("sip_puff_maximum,90,percent,\n");
    let mut e = with_prefs(PROFILE, &before);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&now).unwrap();
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    assert_eq!(adoption.conflicts[0].controller_value, 40);
    e.keep_controller_values();
    let p = pref(&e, "sip_puff_threshold");
    assert_eq!((p.controller_value, p.controller_factory_value), (40, true));
    // Exactly the controller's text: the row the edit had added is no longer there.
    assert_eq!(e.prefs_csv(), ProfileFile::load(&now).to_csv_text());
    assert!(!e.is_dirty());
}

#[test]
fn keep_controller_values_returns_the_row_as_the_controller_wrote_it() {
    // The firmware reads `050` as 50 (`strtol`): the value is the same, but the controller's text is not rewritten.
    let controller = prefs_by_hand("sip_puff_threshold,050,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    e.keep_controller_values();
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 50);
    assert_eq!(e.prefs_csv(), ProfileFile::load(&controller).to_csv_text());
    assert!(!e.controller_dirty());
}

#[test]
fn keep_controller_values_without_conflicts_does_nothing() {
    let controller = prefs_by_hand("sip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&controller).unwrap();
    let (prefs, profile, is_dirty) = (e.prefs_csv(), e.profile_csv(), e.is_dirty());
    assert!(e.keep_controller_values().is_empty());
    assert_eq!(
        (e.prefs_csv(), e.profile_csv(), e.is_dirty()),
        (prefs, profile, is_dirty)
    );
    // Not without any edit either.
    let mut clean = with_prefs(PROFILE, &controller);
    assert!(clean.keep_controller_values().is_empty());
    assert!(!clean.is_dirty());
}

#[test]
fn a_pending_conflict_after_adopting_again_is_also_resolved_and_does_not_come_back() {
    // The controller comes back with the same `prefs.csv` and the conflict is still pending; keeping the controller's resolves it.
    let (mut e, controller) = with_conflict_on_hard();
    e.adopt_prefs(&controller).unwrap();
    assert_eq!(e.conflicts_with_controller().len(), 1);
    e.keep_controller_values();
    assert!(e.conflicts_with_controller().is_empty());
    // There is no longer a difference with the controller: connecting it again with the same thing brings nothing, neither a conflict nor a change.
    let again = e.adopt_prefs(&controller).unwrap();
    assert!(
        again.conflicts.is_empty() && again.kept.is_empty(),
        "{again:?}"
    );
    assert!(!e.is_dirty());
    // And if the controller changes that value again, the controller rules: what is here had not been touched.
    let other = prefs_by_hand("sip_puff_threshold,60,percent,\n");
    let third = e.adopt_prefs(&other).unwrap();
    assert!(
        third.conflicts.is_empty() && third.kept.is_empty(),
        "{third:?}"
    );
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 60);
    assert!(!e.is_dirty());
}

#[test]
fn after_keep_controller_values_a_new_change_is_a_normal_change() {
    let (mut e, controller) = with_conflict_on_hard();
    e.keep_controller_values();
    e.set_pref("sip_puff_threshold", 46, PrefScope::Controller)
        .unwrap();
    assert!(e.controller_dirty() && e.conflicts_with_controller().is_empty());
    // A controller that stays with the same thing does not clash with it: it is kept (it is a change made here on the controller's value).
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert_eq!(adoption.kept, ["sip_puff_threshold"], "{adoption:?}");
    assert!(adoption.conflicts.is_empty());
}

#[test]
fn keep_controller_values_does_not_check_the_order_but_save_still_refuses() {
    // The controller has the hard threshold at 42 and this game brings its own soft of 45: with the controller's values the chain does not
    // fit. Going back to what the controller already has is not a change this command can deny: the preference's warning
    // and `check_chain` say so, which is what stops the save.
    let before = prefs_by_hand("sip_puff_threshold,55,percent,\n");
    let mut e = with_prefs(
        &with_sheet("sip_puff_threshold_soft,45,percent,\n"),
        &before,
    );
    e.set_pref("sip_puff_threshold", 60, PrefScope::Controller)
        .unwrap();
    let now = prefs_by_hand("sip_puff_threshold,42,percent,\n");
    let adoption = e.adopt_prefs(&now).unwrap();
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    assert!(
        e.check_chain().is_ok(),
        "with what is here (60) the chain fits"
    );
    e.keep_controller_values();
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 42);
    assert!(e.check_chain().is_err());
    assert!(!pref(&e, "sip_puff_threshold").problems.is_empty());
    assert!(e.conflicts_with_controller().is_empty());
}

#[test]
fn keep_controller_values_after_forgetting_the_conflicts_changes_nothing() {
    // `forget_conflicts` (a controller without `prefs.csv`) counts the conflicts as seen: nothing is left to resolve.
    let (mut e, _) = with_conflict_on_hard();
    e.forget_conflicts();
    let before = e.prefs_csv();
    assert!(e.keep_controller_values().is_empty());
    assert_eq!(e.prefs_csv(), before);
}

#[test]
fn keep_controller_values_with_the_preference_repeated_returns_the_row_that_wins() {
    // The controller repeats the preference: the last valid row rules. Here that row was rewritten, so it is the one that comes back.
    let controller =
        prefs_by_hand("sip_puff_threshold,48,percent,\nsip_puff_threshold,50,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    e.keep_controller_values();
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 50);
    assert_eq!(e.prefs_csv(), ProfileFile::load(&controller).to_csv_text());
    assert!(!e.controller_dirty());
}

#[test]
fn keep_controller_values_with_a_bad_last_row_returns_that_cell_too() {
    // The controller's last row is not valid ("abc"): the firmware ignores it and the earlier one (50) rules. The controller's text is not
    // fixed or rewritten: it comes back as it was.
    let controller =
        prefs_by_hand("sip_puff_threshold,50,percent,\nsip_puff_threshold,abc,percent,\n");
    let mut e = editing(PROFILE);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&controller).unwrap();
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    e.keep_controller_values();
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 50);
    assert_eq!(e.prefs_csv(), ProfileFile::load(&controller).to_csv_text());
    assert!(!e.controller_dirty());
}

#[test]
fn keep_controller_values_does_not_delete_the_empty_preferences_sheet_the_controller_had() {
    // The controller removed the row and kept its empty `Preferences` sheet. By keeping its version, the row this
    // edit added is removed, but the sheet is the controller's (not the app's): it stays, and `prefs.csv` is exactly the one it had.
    let base = prefs_by_hand(
        "sip_puff_threshold,50,percent,
",
    );
    let controller_value = prefs_by_hand("");
    let mut e = with_prefs(PROFILE, &base);
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let adoption = e.adopt_prefs(&controller_value).unwrap();
    assert_eq!(adoption.conflicts.len(), 1, "{adoption:?}");
    e.keep_controller_values();
    let expected = ProfileFile::load(&controller_value).to_csv_text();
    assert!(
        expected.contains("Preferences"),
        "the controller's empty sheet exists: {expected}"
    );
    assert_eq!(e.prefs_csv(), expected);
    assert!(
        !e.controller_dirty(),
        "nothing is left to save on the controller"
    );
    // The controller says nothing about the hard threshold: the factory one (40) rules.
    assert_eq!(pref(&e, "sip_puff_threshold").controller_value, 40);
}

/// An upper-case row is shown with its value, and editing or resetting the preference acts on **that** row: no
/// second row is added (on the controller the last row would win, and the user's edit could do nothing).
#[test]
fn an_upper_case_preference_row_is_shown_edited_and_reset_in_place() {
    let text = with_sheet("SIP_PUFF_THRESHOLD,30,percent,\n");
    let mut e = editing(&text);
    let p = pref(&e, "sip_puff_threshold");
    assert_eq!((p.value, p.origin), (30, PrefOrigin::Game));
    assert!(e.format_problems().is_empty(), "{:?}", e.format_problems());

    e.set_pref("sip_puff_threshold", 45, PrefScope::Game)
        .unwrap();
    let csv = e.profile_csv();
    let rows: Vec<&str> = csv
        .lines()
        .filter(|l| l.to_ascii_lowercase().starts_with("sip_puff_threshold,"))
        .collect();
    assert_eq!(rows.len(), 1, "{csv}");
    assert!(rows[0].starts_with("SIP_PUFF_THRESHOLD,45"), "{csv}");
    assert_eq!(pref(&e, "sip_puff_threshold").value, 45);

    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    let csv = e.profile_csv();
    assert!(
        !csv.to_ascii_lowercase().contains("sip_puff_threshold,"),
        "{csv}"
    );
    let p = pref(&e, "sip_puff_threshold");
    assert_eq!((p.value, p.origin), (40, PrefOrigin::Factory));
}

/// The controller's `prefs.csv` with an upper-case row: the controller applies it, and the app shows it.
#[test]
fn an_upper_case_row_in_the_controller_prefs_is_applied() {
    let prefs = "QuadStick Configuration,Version 1.1\nPreferences\nprefs.csv\nPreference,Value,Units,Description\nSIP_PUFF_THRESHOLD_SOFT,15,percent,\n";
    let e = with_prefs(PROFILE, prefs);
    let p = pref(&e, "sip_puff_threshold_soft");
    assert_eq!(
        (p.value, p.origin, p.controller_value),
        (15, PrefOrigin::Controller, 15)
    );
}

/// A sheet only the app reads as preferences (`PREFERENCES`, which the firmware does not open) counts as a problem
/// only if the values differ. An upper-case row in the real sheet is read by both, so there is nothing to report.
#[test]
fn an_upper_case_row_does_not_make_a_sheet_difference_count() {
    let text = format!(
        "{}\nPREFERENCES\n\nPreference,Value,Units,Description\nnote,1,,\n",
        with_sheet("SIP_PUFF_THRESHOLD,30,percent,\n")
    );
    let e = editing(&text);
    assert_eq!(pref(&e, "sip_puff_threshold").value, 30);
    assert!(e.format_problems().is_empty(), "{:?}", e.format_problems());
}

/// The same as with the advanced settings: resetting the last sensitivity value of the app's sheet removes the sheet
/// up to its closing blank line, not the rows that belong to no sheet after it.
#[test]
fn resetting_the_last_preference_keeps_the_rows_after_the_sheet() {
    let text = format!(
        "{PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nsip_puff_threshold,45,percent,\n\nMy important note,,,\nAnother note,,,\n"
    );
    let mut e = editing(&text);
    e.reset_pref("sip_puff_threshold", PrefScope::Game).unwrap();
    let csv = e.profile_csv();
    assert!(!csv.contains("Preferences"), "{csv}");
    assert!(!csv.contains("sip_puff_threshold"), "{csv}");
    assert!(csv.contains("My important note"), "{csv}");
    assert!(csv.contains("Another note"), "{csv}");
}
