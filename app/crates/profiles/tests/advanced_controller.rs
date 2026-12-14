//! "Advanced" and controller v1 (exhaustive review): the app treated 58 settings as **effective**
//! (`ps2.puff.soft`, `joy.dz`, `az.n`, `ps3.fs`…) that firmware v1 does not read. Its `PREFS` table (`firmware/core/qs_run.c`)
//! has 20 names (there were 16 in V1), all of them QuadStick's, and `on_pref` skips any other: with `ps2.puff.soft,30` the screen said
//! "own = 30, effective = 30" and the controller kept running with the factory 8 %.
//!
//! This pins down:
//! - that the list of keys the app believes the controller reads is THE firmware's (read from `qs_run.c`, read-only), so
//!   that if the firmware learns a new key this test says so;
//! - that each setting carries its `controller_applies` flag and its `on_controller` value, which is NOT the own one if the
//!   controller does not read it (it is the general one from `prefs.csv`, which it does read, or the factory one);
//! - that the value "of the profile" (`effective_value`, the one that would apply to a controller that reads the row) has not moved.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use profiles::{
    AdvancedEditing, Editing, GeneralPrefs, KEYS_READ_BY_CONTROLLER_V1, Origin, ProfileError,
    controller_applies, params,
};

fn prefs(values: &[(&str, i64)]) -> GeneralPrefs {
    let mut t = String::from(
        "QuadStick Configuration,Version 1.1\r\nPreferences,,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\n",
    );
    for (n, v) in values {
        t.push_str(&format!("{n},{v},percent,\r\n"));
    }
    GeneralPrefs::from_csv(&t)
}

/// The names in the `PREFS` table of `firmware/core/qs_run.c`, read from the source (read-only). `None`, with a warning,
/// in a copy of `app/` without the repository's firmware (the public one): there is nothing to compare against.
fn firmware_keys() -> Option<BTreeSet<String>> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../firmware/core/qs_run.c");
    if !path.is_file() {
        eprintln!(
            "WARNING: test SKIPPED, {} is not there: this copy of app/ has no firmware",
            path.display()
        );
        return None;
    }
    let source = fs::read_to_string(&path).unwrap_or_else(|e| {
        panic!(
            "cannot read {}: this test compares against the firmware in the repository ({e})",
            path.display()
        )
    });
    let start = source
        .find("static const pref_def_t PREFS[]")
        .expect("qs_run.c no longer has the PREFS table: this test has to be updated");
    let table = &source[start..];
    let end = table
        .find("};")
        .expect("the PREFS table does not close with `};`");
    let mut keys = BTreeSet::new();
    for chunk in table[..end].split("P(\"").skip(1) {
        let name = chunk.split('"').next().expect("a name from the source");
        keys.insert(name.to_owned());
    }
    Some(keys)
}

#[test]
fn the_list_of_keys_the_controller_reads_is_the_firmwares_prefs_table() {
    let Some(from_firmware) = firmware_keys() else {
        return;
    };
    assert_eq!(
        from_firmware.len(),
        28,
        "the firmware's PREFS table: {from_firmware:?}"
    );
    let app_value: BTreeSet<String> = KEYS_READ_BY_CONTROLLER_V1
        .iter()
        .map(|c| (*c).to_owned())
        .collect();
    assert_eq!(
        app_value, from_firmware,
        "the app's keys and the firmware's differ: update KEYS_READ_BY_CONTROLLER_V1"
    );
}

#[test]
fn each_advanced_setting_is_marked_as_applied_if_its_key_is_in_the_firmwares_table() {
    let Some(from_firmware) = firmware_keys() else {
        return;
    };
    let mut applied = Vec::new();
    for d in params() {
        assert_eq!(
            controller_applies(&d.key),
            from_firmware.contains(&d.key),
            "{}",
            d.key
        );
        if controller_applies(&d.key) {
            applied.push(d.key.clone());
        }
    }
    // Today firmware v1 reads none of the 58 (V1 tested it with the real `qs_load`): none is considered applied.
    assert_eq!(params().len(), 58);
    assert!(
        applied.is_empty(),
        "controller v1 does not read the keys {applied:?}"
    );
    // A key that is not a setting, or has another spelling, is not considered applied.
    assert!(!controller_applies("sip_puff_threshold_soft"));
    assert!(!controller_applies("does_not_exist"));
}

#[test]
fn an_own_value_the_controller_does_not_read_is_not_presented_as_the_one_the_controller_uses() {
    let general = prefs(&[("puff_threshold_soft", 15)]);
    let mut e = AdvancedEditing::new();
    e.set("ps2.puff.soft", Some(30.0), &general).unwrap();
    e.set("ps3.fs", Some(1.0), &general).unwrap();
    // The profile's value has not moved: it is what would apply to a controller that reads the row.
    assert_eq!(e.effective_value("ps2.puff.soft", &general), Some(30.0));
    assert_eq!(e.origin("ps2.puff.soft", &general), Some(Origin::Own));
    // What the controller uses: the general one, which it does read (`puff_threshold_soft`), not the 30.
    assert_eq!(e.value_on_controller("ps2.puff.soft", &general), Some(15.0));
    assert_eq!(
        e.origin_on_controller("ps2.puff.soft", &general),
        Some(Origin::General)
    );
    // With no general one, the factory one.
    assert_eq!(e.value_on_controller("ps3.fs", &general), Some(2.0));
    assert_eq!(
        e.origin_on_controller("ps3.fs", &general),
        Some(Origin::Factory)
    );
    // A setting with no own value is worth the same in the profile and in the controller.
    assert_eq!(e.value_on_controller("ps1.puff.soft", &general), Some(15.0));
    assert_eq!(e.effective_value("ps1.puff.soft", &general), Some(15.0));
    // A key that is not a setting has no value.
    assert_eq!(e.value_on_controller("nothing", &general), None);
    assert_eq!(e.origin_on_controller("nothing", &general), None);
}

#[test]
fn the_view_says_whether_the_controller_applies_each_setting_and_which_value_it_keeps() {
    let general = prefs(&[("puff_threshold_soft", 15)]);
    let mut e = AdvancedEditing::new();
    e.set("ps2.puff.soft", Some(30.0), &general).unwrap();
    let view = e.view(&general);
    let all: Vec<_> = view.iter().flat_map(|g| g.params.iter()).collect();
    assert_eq!(all.len(), 58);
    assert!(
        all.iter().all(|p| !p.controller_applies),
        "controller v1 applies none of the 58"
    );
    let p = all.iter().find(|p| p.key == "ps2.puff.soft").unwrap();
    // The screen keeps showing what the user typed...
    assert_eq!(
        (p.own, p.effective, p.origin),
        (Some(30.0), 30.0, Origin::Own)
    );
    // ...and, separately, what the controller really uses.
    assert_eq!(
        (p.on_controller, p.origin_on_controller),
        (15.0, Origin::General)
    );
    let q = all.iter().find(|p| p.key == "ps1.puff.soft").unwrap();
    assert_eq!((q.effective, q.on_controller), (15.0, 15.0));
    assert_eq!(q.origin_on_controller, Origin::General);
}

#[test]
fn the_threshold_order_is_still_checked_with_the_profiles_values() {
    // This changes what is SHOWN as effective, not what is checked on write: a soft threshold above
    // the hard one is rejected all the same (the file is read by a future controller that does apply them). That `save` does not refuse because of
    // a row order the controller does not read is noted as pending in the report, and is not touched here.
    let stem = GeneralPrefs::default();
    let mut e = AdvancedEditing::new();
    e.set("ps1.puff.hard", Some(60.0), &stem).unwrap();
    assert!(matches!(
        e.set("ps1.puff.soft", Some(70.0), &stem),
        Err(ProfileError::Order(_))
    ));
}

#[test]
fn the_view_of_a_full_editing_carries_the_same_fields() {
    // Through the real path: a profile open in the `Editing` (not just the loose `AdvancedEditing`).
    let text = "QuadStick Configuration,Version 1.5,,P\nProfile Name,,Mode one\np.csv\nXBox Outputs,Function,usb\nA,normal,mp_left_puff\n";
    let e = Editing::new(text, None).unwrap();
    let view = e.advanced().view(&GeneralPrefs::default());
    let n = view.iter().map(|g| g.params.len()).sum::<usize>();
    assert_eq!(n, 58);
    assert!(
        view.iter()
            .flat_map(|g| &g.params)
            .all(|p| !p.controller_applies)
    );
}
