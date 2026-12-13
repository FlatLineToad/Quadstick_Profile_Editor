//! What is unsaved is told by the core: `ProfileView::profile_dirty` and
//! `ProfileView::controller_dirty`. The UI uses them to say **what** would be lost ("the profile", "the controller's
//! default values" or both) without comparing against its own copy of what was saved.
//!
//! - `profile_dirty`: what `save` would write to the **profile** and differs from what was opened or last saved
//!   (its rows, the game's sensitivity, the advanced settings).
//! - `controller_dirty`: what `save` would write to `prefs.csv` (the controller's default values) and differs from what
//!   the controller has (or from what was last saved).
//!
//! Adopting the `prefs.csv` of a controller that arrives later is **not** a change from here (that was the bug: the UI read it
//! as its own change and the dialog named "the controller's default values" when only the profile had been edited).

mod common;

use common::{ALL_FITTED, PROFILE};
use profiles::{Editing, PrefScope, ProfileView};
use protocol::Capabilities;

const HEADER: &str = "Preferences\n\nPreference,Value,Units,Description\n";

/// A `prefs.csv` with these controller preferences changed from the factory ones.
fn prefs_with(changes: &[(&str, i64)]) -> String {
    let mut e = Editing::new(PROFILE, None).unwrap();
    for (name, value) in changes {
        e.set_pref(name, *value, PrefScope::Controller).unwrap();
    }
    e.prefs_csv()
}

fn view(e: &Editing) -> ProfileView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
}

/// `(profile_dirty, controller_dirty)` as the view gives them.
fn is_dirty(e: &Editing) -> (bool, bool) {
    let v = view(e);
    (v.profile_dirty, v.controller_dirty)
}

#[test]
fn opening_leaves_nothing_unsaved_with_or_without_controller_prefs() {
    assert_eq!(
        is_dirty(&Editing::new(PROFILE, None).unwrap()),
        (false, false)
    );
    let prefs = prefs_with(&[("sip_puff_threshold", 50)]);
    assert_eq!(
        is_dirty(&Editing::new(PROFILE, Some(&prefs)).unwrap()),
        (false, false)
    );
}

#[test]
fn an_edited_row_dirties_the_profile_and_not_the_controller() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    assert_eq!(is_dirty(&e), (true, false));
}

#[test]
fn the_games_sensitivity_dirties_the_profile_and_not_the_controller() {
    // The row lives in the profile's `Preferences` sheet: it goes with the profile, not with `prefs.csv`.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Game)
        .unwrap();
    assert_eq!(is_dirty(&e), (true, false));
}

#[test]
fn an_advanced_setting_dirties_the_profile_and_not_the_controller() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.edit_advanced(|a, g| a.set("ps1.puff.soft", Some(7.5), g))
        .unwrap();
    assert_eq!(is_dirty(&e), (true, false));
}

#[test]
fn the_controllers_default_value_dirties_the_controller_and_not_the_profile() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert_eq!(is_dirty(&e), (false, true));
}

#[test]
fn both_things_at_once() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert_eq!(is_dirty(&e), (true, true));
}

#[test]
fn changing_and_putting_it_back_does_not_dirty() {
    // We start from a profile as the app writes it (rows already padded up to the last column): a row
    // written by hand with fewer commas gets padded when touched, and that does count as a change (on the safe side).
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    e.assign(1, "mp_center_sip", "B", None).unwrap();
    let saved = e.profile_csv();
    let mut e = Editing::new(&saved, None).unwrap();
    assert_eq!(is_dirty(&e), (false, false));
    let before = view(&e).modes[0].rows.clone();
    let initial_output = before
        .iter()
        .find(|f| f.inputs == ["mp_center_sip"])
        .and_then(|f| f.output.clone())
        .expect("a starting output");
    assert_eq!(initial_output, "B");
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    assert_eq!(is_dirty(&e), (true, false));
    e.assign(1, "mp_center_sip", &initial_output, None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_threshold", 40, PrefScope::Controller)
        .unwrap();
    assert_eq!(is_dirty(&e), (false, false));
}

#[test]
fn clear_leaves_everything_saved() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.clear();
    assert_eq!(is_dirty(&e), (false, false));
}

#[test]
fn dirty_is_profile_dirty_or_controller_dirty() {
    // The usual question ("is anything unsaved?") is still the sum of the two.
    let mut e = Editing::new(PROFILE, None).unwrap();
    assert!(!e.is_dirty());
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    assert!(e.profile_dirty() && !e.controller_dirty() && e.is_dirty());
    e.clear();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert!(!e.profile_dirty() && e.controller_dirty() && e.is_dirty());
}

// --------------------------------------------------------- the controller that arrives later (the bug)

#[test]
fn the_prefs_csv_of_a_controller_that_arrives_later_is_not_a_change_made_here() {
    // The profile is edited with no controller, a controller arrives with a `prefs.csv` that is not the factory one and it is adopted: the profile
    // stays dirty, the controller does NOT. Before, the UI compared it against its own copy and believed the controller's
    // values had been touched.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    assert_eq!(is_dirty(&e), (true, false));
    e.adopt_prefs(&prefs_with(&[("sip_puff_threshold", 50)]))
        .unwrap();
    assert_eq!(is_dirty(&e), (true, false));
}

#[test]
fn adopting_the_prefs_csv_of_a_controller_without_own_changes_leaves_nothing_dirty() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.adopt_prefs(&prefs_with(&[("sip_puff_threshold", 50)]))
        .unwrap();
    assert_eq!(is_dirty(&e), (false, false));
}

#[test]
fn a_controller_value_changed_here_and_kept_leaves_the_controller_dirty() {
    // The controller has the hard threshold at 50 and has not touched the maximum: what was changed here is kept and will be saved.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    let r = e
        .adopt_prefs(&prefs_with(&[("sip_puff_threshold", 50)]))
        .unwrap();
    assert_eq!(r.kept, ["sip_puff_maximum"]);
    assert_eq!(is_dirty(&e), (false, true));
}

#[test]
fn a_conflict_with_the_controller_leaves_the_controller_dirty() {
    // The same value, changed here and different on the controller: what is here is kept (and saving would overwrite it).
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    let r = e
        .adopt_prefs(&prefs_with(&[("sip_puff_threshold", 50)]))
        .unwrap();
    assert_eq!(r.conflicts.len(), 1);
    assert_eq!(is_dirty(&e), (false, true));
    // And adopting the same thing again does not clean it.
    e.adopt_prefs(&prefs_with(&[("sip_puff_threshold", 50)]))
        .unwrap();
    assert_eq!(is_dirty(&e), (false, true));
}

#[test]
fn with_the_profile_and_a_controller_value_changed_and_a_controller_arriving_both_get_dirty() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    e.set_pref("sip_puff_maximum", 90, PrefScope::Controller)
        .unwrap();
    e.adopt_prefs(&prefs_with(&[("sip_puff_threshold", 50)]))
        .unwrap();
    assert_eq!(is_dirty(&e), (true, true));
}

// ------------------------------------------------------------------------- after saving, and an interrupted save

#[test]
fn after_saving_they_are_cleared() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "Y", None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert_eq!(is_dirty(&e), (true, true));
    e.clear();
    assert_eq!(is_dirty(&e), (false, false));
}

#[test]
fn after_a_cut_off_save_that_did_arrive_what_changed_afterwards_is_a_change_over_what_was_saved() {
    // The `commit` reached the controller (it saved 55), the cable was cut and here it was changed to 58: the controller has 55 and
    // the controller becomes dirty; if 55 is set again, it is the same as what was saved.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.set_pref("sip_puff_threshold", 55, PrefScope::Controller)
        .unwrap();
    let saved = e.prefs_csv();
    e.set_pref("sip_puff_threshold", 58, PrefScope::Controller)
        .unwrap();
    e.mark_prefs_saved(&saved);
    assert_eq!(is_dirty(&e), (false, true));
    e.set_pref("sip_puff_threshold", 55, PrefScope::Controller)
        .unwrap();
    assert_eq!(is_dirty(&e), (false, false));
}

#[test]
fn a_preferences_sheet_in_the_profile_does_not_count_as_the_controllers_values() {
    // The profile's rows belong to the profile even if the `Preferences` sheet is named like the `prefs.csv` one.
    let with_sheet = format!("{PROFILE}\n{HEADER}sip_puff_threshold,45,percent,\n");
    let e = Editing::new(
        &with_sheet,
        Some(&prefs_with(&[("sip_puff_threshold", 50)])),
    )
    .unwrap();
    assert_eq!(is_dirty(&e), (false, false));
}
