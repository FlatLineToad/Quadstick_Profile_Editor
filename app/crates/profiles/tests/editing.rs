mod common;

use common::{ALL_FITTED, PROFILE, pref_en};
use profiles::{
    Editing, GridReason, NoteReason, PrefScope, ProfileError, ProfileView, RowReason, RowView,
};
use protocol::{Capabilities, Fitted};
use sheetfile::ProfileFile;

fn view(e: &Editing) -> ProfileView {
    e.view(&Capabilities::v1(), &ALL_FITTED)
}

fn row<'a>(v: &'a ProfileView, input: &str) -> &'a RowView {
    v.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == [input])
        .unwrap_or_else(|| panic!("the view has no {input}"))
}

/// The CSV row (from 1) of the first row of mode `mode` that carries `input` alone with an output, as the view numbers
/// it: the row the row commands address.
fn row_of(e: &Editing, mode: u32, input: &str) -> u32 {
    view(e).modes[mode as usize - 1]
        .rows
        .iter()
        .find_map(|f| f.row.filter(|_| f.inputs == [input]))
        .unwrap_or_else(|| panic!("mode {mode} has no row for {input}"))
}

/// The raw row (columns A..L) of mode 1 that carries only that input.
fn raw_row(csv: &str, input: &str) -> Vec<String> {
    let pf = ProfileFile::load(csv);
    let b = pf.document.sheets[0]
        .bindings
        .iter()
        .find(|b| b.inputs == [input])
        .unwrap_or_else(|| panic!("mode 1 has no {input}"));
    pf.grid[b.row - 1].clone()
}

#[test]
fn opening_does_not_dirty() {
    let e = Editing::new(PROFILE, None).unwrap();
    assert!(!e.is_dirty());
    let prefs = e.prefs_csv();
    let e = Editing::new(PROFILE, Some(&prefs)).unwrap();
    assert!(!e.is_dirty());
    // Neither a profile without a header nor one with things to fix gets touched on its own.
    let odd = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\nA,normal,lip\n";
    assert!(!Editing::new(odd, None).unwrap().is_dirty());
}

#[test]
fn editing_action_column_l() {
    // The input was already assigned to another output and had no name.
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "dpad_N", Some("dodge"))
        .unwrap();
    assert!(e.is_dirty());
    let raw = raw_row(&e.profile_csv(), "mp_center_sip");
    assert_eq!(raw[0], "dpad_N", "output in column A");
    assert_eq!(raw[11], "dodge", "name in column L");
    let v = view(&e);
    let f = row(&v, "mp_center_sip");
    assert_eq!(f.output.as_deref(), Some("dpad_N"));
    assert_eq!(f.action.as_deref(), Some("dodge"));

    // The sheet row that labels column L already said "Action"; if not, it is set.
    let without_caption = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\nB,normal,lip\n";
    let mut e = Editing::new(without_caption, None).unwrap();
    e.assign(1, "lip", "A", Some("jump")).unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    assert_eq!(pf.grid[2][11], "Action");
    assert_eq!(pf.grid[3][11], "jump");
}

#[test]
fn assigning_to_an_input_without_a_row_creates_it_at_the_end_of_mode_1() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_left_puff", "right_bumper", None).unwrap();
    let csv = e.profile_csv();
    let pf = ProfileFile::load(&csv);
    // The new row goes after the last one of mode 1, before mode 2's line break.
    let mode1 = &pf.document.sheets[0];
    let last = mode1.bindings.last().unwrap();
    assert_eq!(last.inputs, ["mp_left_puff"]);
    assert_eq!(last.output, "right_bumper");
    assert_eq!(last.function, "normal");
    assert_eq!(last.action_name, "");
    assert_eq!(pf.document.sheets.len(), 2);
    assert_eq!(pf.document.sheets[1].bindings[0].output, "Y");
    let v = view(&e);
    assert_eq!(
        row(&v, "mp_left_puff").output.as_deref(),
        Some("right_bumper")
    );
}

#[test]
fn assign_changes_only_the_output_and_the_name_of_the_row() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_puff", "X", None).unwrap();
    let raw = raw_row(&e.profile_csv(), "mp_center_puff");
    assert_eq!(raw[0], "X");
    assert_eq!(raw[1], "normal");
    assert_eq!(
        raw[10], "saltar, rápido",
        "the note in column K is still there"
    );
    assert_eq!(raw[11], "", "without a name, the name is removed");
}

#[test]
fn assigning_the_same_does_not_dirty() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_puff", "A", Some("Jump")).unwrap();
    assert!(!e.is_dirty());
    e.assign(1, "mp_center_sip", "B", None).unwrap();
    assert!(!e.is_dirty());
    // A row that is not that gesture's (it has none) is refused, and nothing changes.
    let sip = row_of(&e, 1, "mp_center_sip");
    assert!(e.remove_row(1, sip, "mp_left_puff").is_err());
    assert!(!e.is_dirty());
}

#[test]
fn remove_row_deletes_the_row_and_nothing_else() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let sip = row_of(&e, 1, "mp_center_sip");
    e.remove_row(1, sip, "mp_center_sip").unwrap();
    assert!(e.is_dirty());
    let pf = ProfileFile::load(&e.profile_csv());
    let outputs: Vec<&str> = pf.document.sheets[0]
        .bindings
        .iter()
        .map(|b| b.output.as_str())
        .collect();
    assert_eq!(outputs, ["A", "left_trigger"]);
    assert_eq!(pf.document.sheets.len(), 2);
    let v = view(&e);
    let f = row(&v, "mp_center_sip");
    assert_eq!(f.output, None);
    assert!(f.editable);
}

#[test]
fn assign_rejects_what_the_controller_cannot_do() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    assert!(matches!(
        e.assign(1, "mp_right_mode_sip", "A", None),
        Err(ProfileError::InvalidInput(_))
    ));
    assert!(matches!(
        e.assign(1, "", "A", None),
        Err(ProfileError::InvalidInput(_))
    ));
    assert!(matches!(
        e.assign(1, "lip", "circle", None),
        Err(ProfileError::InvalidOutput(_))
    ));
    assert!(matches!(
        e.assign(1, "lip", "", None),
        Err(ProfileError::InvalidOutput(_))
    ));
    // An action name that is confused with an output, truly empty or too long.
    assert!(matches!(
        e.assign(1, "lip", "A", Some("A")),
        Err(ProfileError::InvalidAction(_))
    ));
    assert!(matches!(
        e.assign(1, "lip", "A", Some(&"x".repeat(41))),
        Err(ProfileError::InvalidAction(_))
    ));
    // The same name for two different outputs.
    assert!(matches!(
        e.assign(1, "lip", "B", Some("jump")),
        Err(ProfileError::InvalidAction(_))
    ));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
    // On the other hand, the same name for the same output is fine.
    e.assign(1, "mp_center_puff", "A", Some("jump")).unwrap();
}

#[test]
fn the_view_has_one_row_per_controller_input() {
    let e = Editing::new(PROFILE, None).unwrap();
    let v = view(&e);
    let caps = Capabilities::v1();
    // One input per row: the editable rows are a single controller input each.
    assert!(
        v.modes[0].rows.iter().all(|f| f.inputs.len() == 1),
        "{:?}",
        v.modes[0].rows
    );
    let inputs: Vec<&str> = v.modes[0]
        .rows
        .iter()
        .map(|f| f.inputs[0].as_str())
        .collect();
    // The controller inputs, then the tube combinations.
    assert_eq!(
        inputs,
        caps.inputs
            .iter()
            .map(String::as_str)
            .chain(caps.combination_inputs())
            .collect::<Vec<_>>()
    );
    assert!(v.modes[0].rows.iter().all(|f| f.editable));
    assert_eq!(
        common::mode_names(&v.modes[1..]),
        [(2, Some("Mode two".to_owned()))]
    );

    let f = row(&v, "mp_center_puff");
    assert_eq!(f.output.as_deref(), Some("A"));
    assert_eq!(f.action.as_deref(), Some("Jump"));
    assert!(f.available && f.supported);
    assert_eq!(f.reason, None);
    let f = row(&v, "mp_right_sip");
    assert_eq!((f.output.as_deref(), f.action.as_deref()), (None, None));
    assert!(
        f.supported,
        "without a row there is nothing the controller does not run"
    );
}

#[test]
fn the_view_explains_what_is_not_fitted() {
    let e = Editing::new(PROFILE, None).unwrap();
    let fitted = Fitted {
        ps: [true, true, false, false],
        lip: false,
        joy: false,
        in_jack: false,
    };
    let v = e.view(&Capabilities::v1(), &fitted);
    for (input, reason) in [
        ("mp_right_sip", RowReason::SensorNotFitted { sensor: 3 }),
        (
            "mp_right_puff_soft",
            RowReason::SensorNotFitted { sensor: 3 },
        ),
        ("right_sip", RowReason::SensorNotFitted { sensor: 4 }),
        ("lip", RowReason::LipNotFitted),
        ("up", RowReason::JoystickNotFitted),
    ] {
        let f = row(&v, input);
        assert!(!f.available, "{input}");
        assert_eq!(f.reason.clone(), Some(reason), "{input}");
        assert!(f.editable, "it can be edited even if it is not fitted");
    }
    // The `lip` row has a valid output: it is still accepted, but not available.
    let f = row(&v, "lip");
    assert_eq!(f.output.as_deref(), Some("left_trigger"));
    assert!(f.supported);
    // What is mounted says nothing.
    let f = row(&v, "mp_left_sip");
    assert!(f.available);
    assert_eq!(f.reason, None);
}

const WITH_ODD_THINGS: &str = "QuadStick Configuration,Version 1.5,,Odd\n\
Profile Name,,Mode one\n\
odd.csv\n\
XBox Outputs,Function,usb,,,,,,,,,Action\n\
B,macro_a,mp_left_sip\n\
circle,normal,mp_left_puff,,,,,,,,,Round\n\
A,normal,mp_center_sip\n\
X,normal,mp_center_sip\n\
Y,normal,mp_left_center_sip\n\
start,normal,mp_center_puff_soft,mp_center_sip_soft\n\
,normal,lip\n\
dpad_N,normal\n\
sip_puff_threshold,,45\n";

#[test]
fn rows_the_controller_does_not_run_are_kept_and_listed() {
    let mut e = Editing::new(WITH_ODD_THINGS, None).unwrap();
    let v = view(&e);

    // Unsupported function: the row is the input's, editable, but not accepted.
    let f = row(&v, "mp_left_sip");
    assert_eq!(f.output.as_deref(), Some("B"));
    assert!(!f.supported);
    assert_eq!(f.reason.clone(), Some(RowReason::UnsupportedFunction));
    assert!(f.editable);

    // PlayStation output: it is not executed, and it says what its equivalent is.
    let f = row(&v, "mp_left_puff");
    assert_eq!(f.action.as_deref(), Some("Round"));
    assert!(!f.supported);
    assert_eq!(
        f.reason.clone(),
        Some(RowReason::PlaystationOutput { xbox: "B".into() })
    );

    // Both rows of the input are editable, in file order, and the controller runs both.
    let f = row(&v, "mp_center_sip");
    assert_eq!(f.output.as_deref(), Some("A"));
    assert!(f.editable && f.supported);
    let both: Vec<&RowView> = v.modes[0]
        .rows
        .iter()
        .filter(|f| f.inputs == ["mp_center_sip"])
        .collect();
    assert_eq!(both.len(), 2, "the second row of mp_center_sip");
    let second = both[1];
    assert!(second.editable);
    assert!(second.row > f.row);
    assert_eq!(second.output.as_deref(), Some("X"));
    assert!(second.supported && second.available);
    assert_eq!(second.reason, None);
    // A tube combination is editable, like a single tube, and the controller runs it.
    let combined = row(&v, "mp_left_center_sip");
    assert!(combined.editable);
    assert!(combined.supported, "the controller runs tube combinations");
    assert_eq!(combined.reason.clone(), None);
    // Sequences: kept, not editable, and run or not like on the controller.
    let leftover: Vec<&RowView> = v.modes[0].rows.iter().filter(|f| !f.editable).collect();
    let sequence = leftover
        .iter()
        .find(|f| f.inputs.iter().any(|e| e == "mp_center_puff_soft"))
        .unwrap();
    assert_eq!(
        sequence.reason.clone(),
        Some(RowReason::UnsupportedSequence)
    );
    // Mode settings are kept too, in their own list: sip_puff_threshold is a preference the mode can set.
    let setting = &v.modes[0].settings;
    assert_eq!(setting.len(), 1, "{setting:?}");
    assert_eq!(setting[0].name, "sip_puff_threshold");
    assert_eq!(setting[0].value, "45");
    assert_eq!(setting[0].reason, None);
    // Rows that do nothing (no output or no input) do not get in the way, and a second row of an input is not set apart.
    assert_eq!(leftover.len(), 1, "{leftover:?}");
    assert!(
        !v.modes[0]
            .rows
            .iter()
            .any(|f| f.output.as_deref() == Some("dpad_N"))
    );

    // Editing an input does not touch any of those rows.
    let before = ProfileFile::load(&e.profile_csv());
    e.assign(1, "mp_center_sip", "dpad_S", None).unwrap();
    let after = ProfileFile::load(&e.profile_csv());
    for (i, (a, d)) in before.grid.iter().zip(&after.grid).enumerate() {
        if a != d {
            assert_eq!(a[2], "mp_center_sip", "row {} changed", i + 1);
        }
    }
    // And removing the input's first row deletes only that one.
    let first = row_of(&e, 1, "mp_center_sip");
    e.remove_row(1, first, "mp_center_sip").unwrap();
    let v = view(&e);
    let f = row(&v, "mp_center_sip");
    assert_eq!(
        f.output.as_deref(),
        Some("X"),
        "the second becomes the first"
    );
}

#[test]
fn each_row_says_its_function_and_an_empty_cell_is_normal() {
    // Only the first word counts ("macro_b 300" is `macro_b`); an empty cell is `normal`, which is what the controller does with it.
    let csv = "QuadStick Configuration,Version 1.5,,Test
Profile Name,,Mode one
test_f.csv
XBox Outputs,Function,usb,,,,,,,,,Action
A,,mp_center_puff
B,macro_a,mp_center_sip
X,macro_b 300,mp_left_puff
Y,normal,mp_center_sip
start,macro_a,mp_center_puff_soft,mp_center_sip_soft
left_trigger,macro_c,mp_left_center_sip
";
    let e = Editing::new(csv, None).unwrap();
    let v = view(&e);
    assert_eq!(row(&v, "mp_center_puff").function, "normal", "empty cell");
    assert_eq!(row(&v, "mp_center_sip").function, "macro_a");
    assert_eq!(
        row(&v, "mp_left_puff").function,
        "macro_b",
        "only the first word"
    );
    // An input with no rows: it does nothing, and its function is the default one.
    assert_eq!(row(&v, "lip").function, "normal");
    assert!(row(&v, "lip").output.is_none());
    // Every row carries it: the input's second row, the sequence that v1 does not edit, and the combination, which is
    // editable.
    let second = v.modes[0]
        .rows
        .iter()
        .filter(|f| f.inputs == ["mp_center_sip"])
        .nth(1)
        .expect("the second row of mp_center_sip");
    assert!(second.editable);
    assert_eq!(second.function, "normal");
    let sequence = v.modes[0]
        .rows
        .iter()
        .find(|f| !f.editable && f.inputs.iter().any(|e| e == "mp_center_puff_soft"))
        .expect("the sequence");
    assert_eq!(sequence.function, "macro_a");
    assert_eq!(row(&v, "mp_left_center_sip").function, "macro_c");
    // v1 only executes `normal`: the rest is still not accepted.
    assert!(row(&v, "mp_center_puff").supported);
    assert!(!row(&v, "mp_center_sip").supported);
    assert!(!row(&v, "mp_left_puff").supported);
}

#[test]
fn the_function_of_a_row_does_not_change_when_editing_it_in_the_view_if_untouched() {
    // Assigning another input does not move the other inputs' function.
    let mut e = Editing::new(WITH_ODD_THINGS, None).unwrap();
    e.assign(1, "lip", "dpad_S", None).unwrap();
    let v = view(&e);
    assert_eq!(row(&v, "mp_left_sip").function, "macro_a");
    assert_eq!(row(&v, "lip").function, "normal");
}

#[test]
fn a_profile_that_is_not_a_profile_is_an_error() {
    for garbage in [
        "",
        "   \n",
        "hello",
        "a,b,c\n1,2,3\n",
        "Preferences,,,,\nprefs.csv\nPreference,Value\nx,1\n",
        "QuadStick Configuration,Version 1.5\n",
    ] {
        assert!(
            matches!(
                Editing::new(garbage, None),
                Err(ProfileError::UnreadableProfile(_))
            ),
            "{garbage:?}"
        );
    }
}

#[test]
fn editing_does_not_panic_on_odd_texts() {
    let mut state = 0xabcd_1234_u32;
    for _ in 0..150 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let len = (state % 300) as usize;
        let mut s = String::from("Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\n");
        for _ in 0..len {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            s.push(match state >> 28 {
                0 => ',',
                1 => '"',
                2 => '\n',
                3 => '\r',
                4 => 'é',
                5 => ' ',
                6 => '日',
                _ => char::from(b'a' + ((state >> 8) % 26) as u8),
            });
        }
        let prefs = format!("Preferences,,,,\nprefs.csv\nPreference,Value\n{s}");
        let _ = Editing::new("Profile Name,,M", Some(&prefs));
        if let Ok(mut e) = Editing::new(&s, Some(&prefs)).or_else(|_| Editing::new(&s, None)) {
            let _ = view(&e);
            let _ = e.assign(1, "lip", "A", Some("x")).is_ok();
            let lip = view(&e).modes.first().and_then(|m| {
                m.rows
                    .iter()
                    .find_map(|f| f.row.filter(|_| f.inputs == ["lip"]))
            });
            if let Some(lip) = lip {
                e.remove_row(1, lip, "lip").unwrap();
            }
            let _ = e.set_pref("sip_puff_threshold", 50, PrefScope::Controller);
            let _ = e.profile_csv();
            let _ = e.prefs_csv();
        }
    }
}

#[test]
fn clear_removes_the_dirt() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "lip", "dpad_N", None).unwrap();
    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    assert!(e.is_dirty());
    e.clear();
    assert!(!e.is_dirty());
}

#[test]
fn the_profile_keeps_what_it_does_not_edit() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_left_puff", "X", Some("shoot")).unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    assert_eq!(pf.document.title(), "Test");
    assert_eq!(pf.document.sheets.len(), 2);
    assert_eq!(pf.document.sheets[1].mode_name, "Mode two");
    assert_eq!(pf.document.sheets[1].bindings[0].output, "Y");
    assert_eq!(pf.grid[1][10], "Notes", "the caption of column K");
    assert_eq!(pf.grid[4][10], "saltar, rápido", "the note of another row");
}

// ---- Preferences ----

#[test]
fn prefs_order() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.prefs_csv();
    // By default: soft 8, hard 40, maximum 70.
    let err = e
        .set_pref("sip_puff_threshold_soft", 50, PrefScope::Controller)
        .unwrap_err();
    assert!(matches!(err, ProfileError::Order(_)), "{err:?}");
    assert!(!e.is_dirty());
    assert_eq!(e.prefs_csv(), before, "it changes nothing");
    // Just as bad: soft = hard, and one point apart (the validator asks for two).
    assert!(
        e.set_pref("sip_puff_threshold_soft", 40, PrefScope::Controller)
            .is_err()
    );
    assert!(
        e.set_pref("sip_puff_threshold_soft", 39, PrefScope::Controller)
            .is_err()
    );
    e.set_pref("sip_puff_threshold_soft", 38, PrefScope::Controller)
        .unwrap();
    // The hard threshold cannot go past the maximum nor below the soft one.
    assert!(
        e.set_pref("sip_puff_threshold", 69, PrefScope::Controller)
            .is_err()
    );
    assert!(
        e.set_pref("sip_puff_threshold", 39, PrefScope::Controller)
            .is_err()
    );
    assert!(
        e.set_pref("sip_puff_maximum", 41, PrefScope::Controller)
            .is_err()
    );
    e.set_pref("sip_puff_maximum", 42, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_threshold", 40, PrefScope::Controller)
        .unwrap();
}

#[test]
fn prefs_order_with_the_effective_sip_and_puff_values() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    // A 0 means "use the general one": the sip's soft at 60, against the general hard, 40.
    assert!(matches!(
        e.set_pref("sip_threshold_soft", 60, PrefScope::Controller),
        Err(ProfileError::Order(_))
    ));
    // And the other way round: lowering the general hard below the sip's soft (which is already 30).
    e.set_pref("sip_threshold_soft", 30, PrefScope::Controller)
        .unwrap();
    assert!(matches!(
        e.set_pref("sip_puff_threshold", 31, PrefScope::Controller),
        Err(ProfileError::Order(_))
    ));
    // The puff has no soft of its own: its soft is still the general one, so 31 is fine for it,
    // but the sip prevents it: the rule governs the effective values of both.
    e.set_pref("sip_puff_threshold", 32, PrefScope::Controller)
        .unwrap();
    // With own values on the sip, the general one can move without affecting it.
    e.set_pref("sip_maximum", 90, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_threshold", 70, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_threshold_soft", 60, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_threshold", 20, PrefScope::Controller)
        .unwrap();
    // Puff: while it uses the general ones (8, 20, 70), an own soft of 19 does not fit.
    assert!(
        e.set_pref("puff_threshold_soft", 19, PrefScope::Controller)
            .is_err()
    );
    e.set_pref("puff_threshold_soft", 18, PrefScope::Controller)
        .unwrap();
    // Going back to 0 is "use the general one" and always fits.
    e.set_pref("puff_threshold_soft", 0, PrefScope::Controller)
        .unwrap();
}

#[test]
fn prefs_range() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.prefs_csv();
    for (name, value) in [
        ("sip_puff_threshold_soft", 4),
        ("sip_puff_threshold_soft", 101),
        ("sip_puff_threshold", 0),
        ("sip_puff_maximum", 101),
        ("sip_puff_delay_soft", 99),
        ("sip_puff_delay_soft", 3001),
        ("sip_threshold_soft", -1),
        ("puff_maximum", 101),
        ("joystick_deflection_minimum", -1),
        ("joystick_deflection_minimum", 101),
        ("joystick_deflection_maximum", 9),
        ("joystick_deflection_maximum", 101),
        ("sip_puff_delay_soft", i64::MAX),
        ("sip_puff_delay_soft", i64::MIN),
    ] {
        let err = e.set_pref(name, value, PrefScope::Controller).unwrap_err();
        assert!(
            matches!(err, ProfileError::OutOfRange { min, max, .. } if min <= max),
            "{name}={value}: {err:?}"
        );
        assert!(!e.is_dirty(), "{name}={value}");
        assert_eq!(e.prefs_csv(), before, "{name}={value}");
    }
    // The extremes are valid.
    e.set_pref("sip_puff_delay_soft", 100, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_delay_soft", 3000, PrefScope::Controller)
        .unwrap();
    e.set_pref("joystick_deflection_minimum", 0, PrefScope::Controller)
        .unwrap();
    e.set_pref("joystick_deflection_minimum", 20, PrefScope::Controller)
        .unwrap();
    e.set_pref("joystick_deflection_maximum", 10, PrefScope::Controller)
        .unwrap();
    e.set_pref("joystick_deflection_maximum", 50, PrefScope::Controller)
        .unwrap();
    assert!(e.is_dirty());
}

#[test]
fn prefs_only_the_ones_v1_edits() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    for name in [
        "anti_dead_zone",
        "enable_DS3_emulation",
        "",
        "sip_puff_threshold ",
        "nothing",
    ] {
        assert!(
            matches!(
                e.set_pref(name, 1, PrefScope::Controller),
                Err(ProfileError::UnknownPreference(_))
            ),
            "{name:?}"
        );
    }
    assert!(!e.is_dirty());
}

#[test]
fn prefs_csv_has_the_quadstick_header_and_is_read_back() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let initial = e.prefs_csv();
    assert!(
        initial.starts_with(
            "QuadStick Configuration,Version 1.1\r\nPreferences,,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\n"
        ),
        "{initial}"
    );
    assert_eq!(
        pref_en(&initial, "sip_puff_threshold_soft").as_deref(),
        Some("8")
    );
    assert_eq!(
        pref_en(&initial, "sip_puff_threshold").as_deref(),
        Some("40")
    );
    assert_eq!(pref_en(&initial, "sip_puff_maximum").as_deref(), Some("70"));
    assert_eq!(
        pref_en(&initial, "sip_puff_delay_soft").as_deref(),
        Some("1300")
    );
    assert_eq!(pref_en(&initial, "sip_threshold").as_deref(), Some("0"));
    assert_eq!(
        pref_en(&initial, "joystick_deflection_minimum").as_deref(),
        Some("8")
    );
    assert_eq!(
        pref_en(&initial, "joystick_deflection_maximum").as_deref(),
        Some("25")
    );
    assert!(
        initial.contains("\r\nsip_puff_threshold,40,percent,\r\n"),
        "{initial}"
    );
    assert!(initial.contains("\r\nsip_puff_delay_soft,1300,milliseconds,\r\n"));

    e.set_pref("sip_puff_threshold", 45, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_delay_soft", 900, PrefScope::Controller)
        .unwrap();
    e.set_pref("joystick_deflection_minimum", 12, PrefScope::Controller)
        .unwrap();
    let csv = e.prefs_csv();
    assert_eq!(pref_en(&csv, "sip_puff_threshold").as_deref(), Some("45"));

    let another = Editing::new(PROFILE, Some(&csv)).unwrap();
    assert!(!another.is_dirty());
    let v = view(&another);
    let value = |n: &str| v.prefs.iter().find(|p| p.name == n).unwrap().value;
    assert_eq!(value("sip_puff_threshold"), 45);
    assert_eq!(value("sip_puff_delay_soft"), 900);
    assert_eq!(value("joystick_deflection_minimum"), 12);
    assert_eq!(value("sip_puff_maximum"), 70);
    // The profile does not change with the preferences.
    assert_eq!(
        e.profile_csv(),
        Editing::new(PROFILE, None).unwrap().profile_csv()
    );
}

#[test]
fn the_preferences_view_brings_label_range_and_unit() {
    let e = Editing::new(PROFILE, None).unwrap();
    let v = view(&e);
    let names: Vec<&str> = v.prefs.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "sip_puff_threshold_soft",
            "sip_puff_threshold",
            "sip_puff_maximum",
            "sip_puff_delay_soft",
            "sip_threshold_soft",
            "sip_threshold",
            "sip_maximum",
            "puff_threshold_soft",
            "puff_threshold",
            "puff_maximum",
            "joystick_deflection_minimum",
            "joystick_deflection_maximum",
            "deflection_multiplier_up",
            "deflection_multiplier_down",
            "deflection_multiplier_left",
            "deflection_multiplier_right",
            "joystick_D_Pad_inner",
            "joystick_D_Pad_outer",
            "mouse_speed",
            "mouse_response_curve",
            "joystick_dead_zone_shape",
            "brightness",
            "volume",
            "digital_out_1",
            "digital_out_2",
            "lip_position_minimum",
            "lip_position_maximum",
            "enable_swap_inputs",
        ]
    );
    for p in &v.prefs {
        // The label is no longer the core's: the interface looks it up by `name`. A fresh profile has nothing wrong.
        assert!(p.problems.is_empty(), "{}", p.name);
        assert!(p.min <= p.value && p.value <= p.max, "{}", p.name);
    }
    let p = &v.prefs[0];
    assert_eq!((p.min, p.max, p.value), (5, 100, 8));
    assert_eq!(p.unit, "percent");
    let p = v
        .prefs
        .iter()
        .find(|p| p.name == "sip_puff_delay_soft")
        .unwrap();
    assert_eq!((p.min, p.max, p.value), (100, 3000, 1300));
    assert_eq!(p.unit, "milliseconds");
    let p = v
        .prefs
        .iter()
        .find(|p| p.name == "joystick_deflection_maximum")
        .unwrap();
    assert_eq!((p.min, p.max, p.value), (10, 100, 25));
}

#[test]
fn existing_prefs_are_kept_and_the_missing_ones_are_added() {
    let prefs = "QuadStick Configuration,Version 1.1\r\nPreferences,,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\nanti_dead_zone,50,,\r\nsip_puff_threshold,44,percent,\r\n";
    let mut e = Editing::new(PROFILE, Some(prefs)).unwrap();
    let v = view(&e);
    // Those that are not there get their default value.
    let value = |v: &ProfileView, n: &str| v.prefs.iter().find(|p| p.name == n).unwrap().value;
    assert_eq!(value(&v, "sip_puff_threshold"), 44);
    assert_eq!(value(&v, "sip_puff_threshold_soft"), 8);
    e.set_pref("sip_puff_threshold_soft", 12, PrefScope::Controller)
        .unwrap();
    e.set_pref("sip_puff_threshold", 46, PrefScope::Controller)
        .unwrap();
    let csv = e.prefs_csv();
    assert_eq!(
        pref_en(&csv, "anti_dead_zone").as_deref(),
        Some("50"),
        "it is not lost"
    );
    assert_eq!(pref_en(&csv, "sip_puff_threshold").as_deref(), Some("46"));
    assert_eq!(
        pref_en(&csv, "sip_puff_threshold_soft").as_deref(),
        Some("12")
    );
    assert!(csv.contains("sip_puff_threshold_soft,12,percent"), "{csv}");
    // A value that is not a number gets the default in the view, and is overwritten when set.
    let broken = prefs.replace("sip_puff_threshold,44", "sip_puff_threshold,a lot");
    let mut e = Editing::new(PROFILE, Some(&broken)).unwrap();
    assert_eq!(value(&view(&e), "sip_puff_threshold"), 40);
    e.set_pref("sip_puff_threshold", 41, PrefScope::Controller)
        .unwrap();
    assert_eq!(
        pref_en(&e.prefs_csv(), "sip_puff_threshold").as_deref(),
        Some("41")
    );
}

#[test]
fn prefs_that_are_not_a_prefs_csv_are_an_error() {
    // A profile where the preferences should be.
    assert!(matches!(
        Editing::new(PROFILE, Some(PROFILE)),
        Err(ProfileError::UnreadableProfile(_))
    ));
    assert!(matches!(
        Editing::new(PROFILE, Some("hello")),
        Err(ProfileError::UnreadableProfile(_))
    ));
    // An empty prefs.csv (legal on the controller) means the default preferences.
    let e = Editing::new(PROFILE, Some("")).unwrap();
    assert_eq!(view(&e).prefs[1].value, 40);
    assert!(!e.is_dirty());
}

#[test]
fn the_effective_soft_of_sip_and_of_puff_does_not_go_below_2() {
    // The release is half the soft and needs one point of margin, so a soft of 1 % cannot
    // be met. The own 0 is "use the general one" (8): it does not count as a soft of 0.
    let mut e = Editing::new(PROFILE, None).unwrap();
    for name in ["sip_threshold_soft", "puff_threshold_soft"] {
        let before = e.prefs_csv();
        let err = e.set_pref(name, 1, PrefScope::Controller).unwrap_err();
        assert!(matches!(err, ProfileError::Order(_)), "{name}: {err:?}");
        let text = err.to_string();
        assert!(
            text.contains("2 % or more") && text.contains("the release is half of the soft one"),
            "{text}"
        );
        assert_eq!(e.prefs_csv(), before, "it changes nothing");
        // 2 is fine (it fits between the release, 1, and the hard), and 0 goes back to the general one.
        e.set_pref(name, 2, PrefScope::Controller).unwrap();
        e.set_pref(name, 0, PrefScope::Controller).unwrap();
    }
    // The message says whose soft it is.
    let t = e
        .set_pref("sip_threshold_soft", 1, PrefScope::Controller)
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "The soft threshold of sip (1 %) must be 2 % or more: the release is half of the soft one and needs a point of margin below it"
    );
    let t = e
        .set_pref("puff_threshold_soft", 1, PrefScope::Controller)
        .unwrap_err()
        .to_string();
    assert!(t.starts_with("The soft threshold of puff (1 %)"), "{t}");
    // Leaving an own 0 with a low general one does not work either: the general one does not go below 5 because of its range, so
    // the only way to an effective 1 is the own one.
    assert!(
        e.set_pref("sip_puff_threshold_soft", 1, PrefScope::Controller)
            .is_err()
    );
}

#[test]
fn set_function_at_writes_the_function_cell_of_the_row() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "A", None).unwrap();
    let sip = row_of(&e, 1, "mp_center_sip");
    e.set_function_at(1, sip, "mp_center_sip", "pulse  300\t2")
        .unwrap();
    assert!(e.is_dirty());
    let raw = raw_row(&e.profile_csv(), "mp_center_sip");
    assert_eq!(raw[1], "pulse 300 2", "the blanks are reduced to one space");
    let v = view(&e);
    let f = row(&v, "mp_center_sip");
    assert_eq!(f.function, "pulse");
    assert_eq!(f.params, "300 2");
    assert!(f.supported);

    // Repeating the same thing does not make it dirty; empty means "normal" and leaves the cell as it was at the start.
    let before = e.profile_csv();
    e.set_function_at(1, sip, "mp_center_sip", "pulse 300 2")
        .unwrap();
    assert_eq!(e.profile_csv(), before);
    e.set_function_at(1, sip, "mp_center_sip", "").unwrap();
    let v = view(&e);
    assert_eq!(row(&v, "mp_center_sip").function, "normal");
    assert_eq!(row(&v, "mp_center_sip").params, "");
}

#[test]
fn set_function_at_rejects_what_the_controller_does_not_run() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_center_sip", "A", None).unwrap();
    let sip = row_of(&e, 1, "mp_center_sip");
    for bad in [
        "macro",
        "pulse 0",
        "pulse 1 2 3",
        "less_than 101",
        "delay_on 300 0",
    ] {
        let before = e.profile_csv();
        assert!(
            matches!(
                e.set_function_at(1, sip, "mp_center_sip", bad),
                Err(ProfileError::InvalidFunction(_))
            ),
            "{bad}"
        );
        assert_eq!(e.profile_csv(), before, "{bad} does not touch the profile");
    }
    assert!(matches!(
        e.set_function_at(1, sip, "does_not_exist", "toggle"),
        Err(ProfileError::InvalidInput(_))
    ));
    // With its row removed, there is no row to put a function on (a row with no output: `editing_rows.rs`).
    let lip = row_of(&e, 1, "lip");
    e.remove_row(1, lip, "lip").unwrap();
    let before = e.profile_csv();
    assert!(e.set_function_at(1, lip, "lip", "toggle").is_err());
    assert_eq!(e.profile_csv(), before);
}
/// A profile with mode 1 (`mode_1` rows after its header) and mode 2 (`mode_2` rows).
fn two_modes(mode_1: &str, mode_2: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.5,,Test\r\nProfile Name,,Mode one\r\nt.csv\r\nXBox Outputs,Function,usb\r\n{mode_1}\r\nProfile Name,,Mode two\r\n\r\nXBox Outputs,Function,usb\r\n{mode_2}"
    )
}

#[test]
fn the_rows_of_an_input_in_mode_2_are_editable() {
    let csv = two_modes(
        "A,normal,lip
",
        "A,normal,mp_center_puff
kb_w,macro,lip
",
    );
    let e = Editing::new(&csv, None).unwrap();
    let v = view(&e);
    assert_eq!(v.modes.len(), 2);
    let m = &v.modes[1];
    assert_eq!(m.n, 2);
    let puff = m
        .rows
        .iter()
        .find(|r| r.inputs == ["mp_center_puff"])
        .unwrap();
    assert!(puff.editable, "{puff:?}");
    assert_eq!(puff.output.as_deref(), Some("A"));
    let lip = m.rows.iter().find(|r| r.inputs == ["lip"]).unwrap();
    assert!(lip.editable, "{lip:?}");
    assert!(!lip.supported);
    assert!(
        matches!(lip.reason, Some(RowReason::UnsupportedFunction)),
        "{:?}",
        lip.reason
    );
}

#[test]
fn a_repeated_input_in_mode_2_is_run_twice() {
    let csv = two_modes(
        "A,normal,lip\r\n",
        "A,normal,mp_center_puff\r\nB,normal,mp_center_puff\r\n",
    );
    let v = view(&Editing::new(&csv, None).unwrap());
    let rows: Vec<&RowView> = v.modes[1]
        .rows
        .iter()
        .filter(|r| r.output.is_some())
        .collect();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|r| r.supported && r.available), "{rows:?}");
    // Both are the input's editable rows, one after the other, as in mode 1.
    assert!(
        rows.iter()
            .all(|r| r.editable && r.inputs == ["mp_center_puff"]),
        "{rows:?}"
    );
    assert_eq!(rows[0].row.map(|n| n + 1), rows[1].row);
}

#[test]
fn assigning_in_mode_1_does_not_touch_the_other_modes() {
    let csv = two_modes(
        "A,normal,lip\r\n",
        "B,normal,mp_center_puff\r\nX,normal,mp_left_sip\r\n",
    );
    let mut e = Editing::new(&csv, None).unwrap();
    let before = view(&e).modes[1].clone();
    e.assign(1, "mp_center_sip", "dpad_N", None).unwrap();
    let mut after = view(&e).modes[1].clone();
    // The new row of mode 1 moves mode 2's rows down by one: the CSV row numbers are all that changes.
    for (b, a) in before.rows.iter().zip(after.rows.iter_mut()) {
        assert_eq!(a.row, b.row.map(|n| n + 1), "{a:?}");
        a.row = b.row;
    }
    assert_eq!(before, after);
}

#[test]
fn mode_1_rows_get_the_mode_reasons() {
    let mut rows = String::new();
    for _ in 0..130 {
        rows.push_str("A,normal,mp_center_puff\r\n");
    }
    let e = Editing::new(&two_modes(&rows, "B,normal,lip\r\n"), None).unwrap();
    let v = view(&e);
    assert!(
        v.modes[0]
            .rows
            .iter()
            .any(|r| matches!(r.reason, Some(RowReason::TooManyRows { max: 128 }))),
        "{:?}",
        v.modes[0].rows
    );
}

#[test]
fn move_row_takes_the_whole_row_to_the_new_input() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let puff = row_of(&e, 1, "mp_center_puff");
    e.set_function_at(1, puff, "mp_center_puff", "toggle")
        .unwrap();
    let before = raw_row(&e.profile_csv(), "mp_center_puff");
    e.move_row(1, puff, "mp_center_puff", "mp_left_puff")
        .unwrap();
    let after = raw_row(&e.profile_csv(), "mp_left_puff");
    assert_eq!(after[0], before[0], "the output");
    assert_eq!(after[1], "toggle", "the behaviour");
    assert_eq!(after[10], before[10], "the note");
    assert_eq!(after[11], before[11], "the name of the action");
    let v = view(&e);
    assert_eq!(row(&v, "mp_center_puff").output, None);
}

#[test]
fn move_row_keeps_what_the_new_input_did() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let puff = row_of(&e, 1, "mp_center_puff");
    e.move_row(1, puff, "mp_center_puff", "mp_center_sip")
        .unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    let carriers: Vec<&str> = pf.document.sheets[0]
        .bindings
        .iter()
        .filter(|b| b.inputs == ["mp_center_sip"])
        .map(|b| b.output.as_str())
        .collect();
    assert_eq!(carriers, ["A", "B"], "both rows, in file order");
    assert_eq!(row(&view(&e), "mp_center_puff").output, None);
}

#[test]
fn move_row_to_its_own_gesture_does_not_dirty_and_rejects_unknown_inputs() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let puff = row_of(&e, 1, "mp_center_puff");
    // A row that is not that gesture's (it has none) is refused.
    assert!(
        e.move_row(1, puff, "mp_left_puff", "mp_center_sip")
            .is_err()
    );
    e.move_row(1, puff, "mp_center_puff", "mp_center_puff")
        .unwrap();
    assert!(!e.is_dirty());
    assert!(matches!(
        e.move_row(1, puff, "mp_center_puff", "nope"),
        Err(ProfileError::InvalidInput(_))
    ));
    assert!(matches!(
        e.move_row(1, puff, "nope", "mp_center_puff"),
        Err(ProfileError::InvalidInput(_))
    ));
    assert!(!e.is_dirty());
}

/// The error is `InvalidNote(reason)`.
fn note_error(result: Result<(), ProfileError>) -> NoteReason {
    match result {
        Err(ProfileError::InvalidNote(reason)) => reason,
        other => panic!("expected InvalidNote, got {other:?}"),
    }
}

/// Cell `col` of a raw row, empty if the row is shorter.
fn cell(raw: &[String], col: usize) -> &str {
    raw.get(col).map_or("", String::as_str)
}

#[test]
fn the_view_shows_the_note() {
    let e = Editing::new(PROFILE, None).unwrap();
    let v = view(&e);
    assert_eq!(
        row(&v, "mp_center_puff").note.as_deref(),
        Some("saltar, rápido")
    );
    assert_eq!(row(&v, "mp_center_sip").note, None, "an empty K is no note");
    assert_eq!(row(&v, "mp_left_puff").note, None, "an input with no row");
}

#[test]
fn a_note_round_trips() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = raw_row(&e.profile_csv(), "mp_center_sip");
    let note = "dice \"hola\", año";
    let sip = row_of(&e, 1, "mp_center_sip");
    e.set_note_at(1, sip, "mp_center_sip", Some(note)).unwrap();
    assert!(e.is_dirty());
    let csv = e.profile_csv();
    let reopened = Editing::new(&csv, None).unwrap();
    assert_eq!(
        row(&view(&reopened), "mp_center_sip").note.as_deref(),
        Some(note)
    );
    let after = raw_row(&csv, "mp_center_sip");
    assert_eq!(cell(&after, 10), note, "the note in column K");
    for col in (0..before.len().max(after.len())).filter(|&c| c != 10) {
        assert_eq!(cell(&after, col), cell(&before, col), "column {col}");
    }
    // The other rows of the file stay as they were.
    let other = raw_row(&csv, "mp_center_puff");
    assert_eq!(other, raw_row(PROFILE, "mp_center_puff"));
}

#[test]
fn a_note_goes_to_the_row_of_its_mode() {
    // `mp_left_sip` has a row only in mode 2: the row is looked up in that mode's sheet.
    let mut e = Editing::new(PROFILE, None).unwrap();
    let in_two = row_of(&e, 2, "mp_left_sip");
    e.set_note_at(2, in_two, "mp_left_sip", Some("in mode two"))
        .unwrap();
    let csv = e.profile_csv();
    let pf = ProfileFile::load(&csv);
    let b = pf.document.sheets[1]
        .bindings
        .iter()
        .find(|b| b.inputs == ["mp_left_sip"])
        .expect("mode 2 has mp_left_sip");
    assert_eq!(cell(&pf.grid[b.row - 1], 10), "in mode two");
    let v = view(&e);
    let in_mode_2 = v.modes[1]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_left_sip"])
        .expect("the view of mode 2 has mp_left_sip");
    assert_eq!(in_mode_2.note.as_deref(), Some("in mode two"));
    // Mode 1 has no row on that gesture, and it stays so: mode 2's row is not one of mode 1.
    assert!(matches!(
        e.set_note_at(1, in_two, "mp_left_sip", Some("x")),
        Err(ProfileError::Grid(GridReason::RowMoved { .. }))
    ));
    assert_eq!(
        raw_row(&csv, "mp_center_sip"),
        raw_row(PROFILE, "mp_center_sip")
    );
}

#[test]
fn a_note_with_a_line_break_is_rejected() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    let sip = row_of(&e, 1, "mp_center_sip");
    for note in ["one\ntwo", "one\rtwo", "one\r\ntwo"] {
        assert_eq!(
            note_error(e.set_note_at(1, sip, "mp_center_sip", Some(note))),
            NoteReason::LineBreak
        );
    }
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
}

#[test]
fn a_note_that_makes_the_row_too_long_is_rejected() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    let sip = row_of(&e, 1, "mp_center_sip");
    let NoteReason::TooLong { fits } =
        note_error(e.set_note_at(1, sip, "mp_center_sip", Some(&"x".repeat(1100))))
    else {
        panic!("expected TooLong");
    };
    assert!(fits > 0 && fits < 1023, "fits = {fits}");
    assert_eq!(e.profile_csv(), before, "a rejected note changes nothing");
    assert!(!e.is_dirty());
    // One byte more than what fits does not enter either; exactly what fits does.
    assert_eq!(
        note_error(e.set_note_at(1, sip, "mp_center_sip", Some(&"x".repeat(fits + 1)))),
        NoteReason::TooLong { fits }
    );
    e.set_note_at(1, sip, "mp_center_sip", Some(&"x".repeat(fits)))
        .unwrap();
    e.check_format().unwrap();
    assert_eq!(
        row(&view(&e), "mp_center_sip").note.as_deref(),
        Some("x".repeat(fits).as_str())
    );
}

#[test]
fn clearing_a_note_empties_column_k() {
    for clear in [None, Some(""), Some("   ")] {
        let mut e = Editing::new(PROFILE, None).unwrap();
        let puff = row_of(&e, 1, "mp_center_puff");
        e.set_note_at(1, puff, "mp_center_puff", clear).unwrap();
        assert!(e.is_dirty());
        let raw = raw_row(&e.profile_csv(), "mp_center_puff");
        assert_eq!(cell(&raw, 10), "", "column K is empty");
        assert_eq!(cell(&raw, 11), "Jump", "the action name stays");
        assert_eq!(row(&view(&e), "mp_center_puff").note, None);
    }
}

#[test]
fn setting_the_same_note_does_not_dirty() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    let (puff, sip) = (
        row_of(&e, 1, "mp_center_puff"),
        row_of(&e, 1, "mp_center_sip"),
    );
    e.set_note_at(1, puff, "mp_center_puff", Some("saltar, rápido"))
        .unwrap();
    e.set_note_at(1, sip, "mp_center_sip", None).unwrap();
    e.set_note_at(1, sip, "mp_center_sip", Some("")).unwrap();
    assert!(!e.is_dirty());
    assert_eq!(e.profile_csv(), before);
}

#[test]
fn a_note_on_a_gesture_with_no_row_is_rejected() {
    // A row with no output is no row of the gesture: `NoteReason::NoRow` (`editing_rows.rs`). Here, a gesture with no
    // row at all, which has no row number to give.
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    let sip = row_of(&e, 1, "mp_center_sip");
    assert!(matches!(
        e.set_note_at(1, sip, "mp_left_puff", Some("nothing here")),
        Err(ProfileError::Grid(GridReason::RowMoved { .. }))
    ));
    assert!(matches!(
        e.set_note_at(3, sip, "mp_center_sip", Some("x")),
        Err(ProfileError::Mode(_))
    ));
    assert!(matches!(
        e.set_note_at(1, sip, "nope", Some("x")),
        Err(ProfileError::InvalidInput(_))
    ));
    assert_eq!(e.profile_csv(), before);
    assert!(!e.is_dirty());
}

// ---- tube combinations (spec 2026-12-03) ----

/// Mode 1 with the same combination on two rows, a combination with no output and a sequence.
const WITH_COMBINATIONS: &str = "QuadStick Configuration,Version 1.5,,Test\n\
Profile Name,,Mode one\n\
c.csv\n\
XBox Outputs,Function,usb\n\
B,normal,mp_right_center_sip\n\
X,normal,mp_right_center_sip\n\
,normal,mp_triple_puff\n\
Y,normal,mp_left_sip,mp_left_puff\n";

fn editable_inputs(v: &ProfileView) -> Vec<&str> {
    v.modes[0]
        .rows
        .iter()
        .filter(|f| f.editable)
        .map(|f| f.inputs[0].as_str())
        .collect()
}

#[test]
fn a_combination_is_assigned_moved_noted_and_removed() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_left_center_puff", "A", None).unwrap();
    let v = view(&e);
    let f = row(&v, "mp_left_center_puff");
    assert!(f.editable);
    assert_eq!(f.output.as_deref(), Some("A"));
    let combination = row_of(&e, 1, "mp_left_center_puff");
    e.set_note_at(1, combination, "mp_left_center_puff", Some("both"))
        .unwrap();
    e.set_function_at(1, combination, "mp_left_center_puff", "toggle")
        .unwrap();

    e.move_row(1, combination, "mp_left_center_puff", "mp_triple_puff")
        .unwrap();
    let v = view(&e);
    assert_eq!(row(&v, "mp_left_center_puff").output, None);
    assert_eq!(row(&v, "mp_triple_puff").output.as_deref(), Some("A"));

    e.move_row(1, combination, "mp_triple_puff", "mp_left_puff")
        .unwrap();
    let raw = raw_row(&e.profile_csv(), "mp_left_puff");
    assert_eq!(raw[0], "A");
    assert_eq!(raw[1], "toggle", "the behaviour goes with the row");
    assert_eq!(raw[10], "both", "the note goes with the row");
    assert_eq!(row(&view(&e), "mp_triple_puff").output, None);

    e.assign(1, "mp_left_right_sip", "B", None).unwrap();
    let both = row_of(&e, 1, "mp_left_right_sip");
    e.remove_row(1, both, "mp_left_right_sip").unwrap();
    assert_eq!(row(&view(&e), "mp_left_right_sip").output, None);
}

#[test]
fn every_mode_lists_the_sixteen_combinations_after_the_inputs() {
    let e = Editing::new(PROFILE, None).unwrap();
    let v = view(&e);
    let caps = Capabilities::v1();
    let editable = editable_inputs(&v);
    assert_eq!(editable.len(), caps.inputs.len() + 16);
    let combos: Vec<&str> = caps.combination_inputs().collect();
    assert_eq!(&editable[caps.inputs.len()..], combos.as_slice());
    for c in &combos {
        assert_eq!(row(&v, c).output, None, "{c}");
    }
}

#[test]
fn inputs_that_are_not_assignable_are_rejected() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    let before = e.profile_csv();
    let puff = row_of(&e, 1, "mp_center_puff");
    for bad in ["mp_right_mode_sip", "MP_LEFT_CENTER_SIP", "NE"] {
        let invalid = |r: Result<(), ProfileError>| matches!(r, Err(ProfileError::InvalidInput(_)));
        assert!(invalid(e.assign(1, bad, "A", None)), "{bad}");
        assert!(
            invalid(e.add_output(1, bad, "A", None).map(|_| ())),
            "{bad}"
        );
        assert!(invalid(e.move_row(1, puff, "mp_center_puff", bad)), "{bad}");
        assert!(invalid(e.move_row(1, puff, bad, "mp_center_puff")), "{bad}");
        assert!(invalid(e.set_note_at(1, puff, bad, Some("x"))), "{bad}");
        assert!(invalid(e.set_function_at(1, puff, bad, "toggle")), "{bad}");
        assert!(invalid(e.set_output_at(1, puff, bad, "A", None)), "{bad}");
        assert!(invalid(e.remove_row(1, puff, bad)), "{bad}");
    }
    assert_eq!(e.profile_csv(), before);
}

#[test]
fn an_imported_combination_row_is_editable_and_so_is_its_second_row() {
    let e = Editing::new(WITH_COMBINATIONS, None).unwrap();
    let v = view(&e);
    let f = row(&v, "mp_right_center_sip");
    assert!(f.editable);
    assert_eq!(f.output.as_deref(), Some("B"));
    let rows: Vec<&RowView> = v.modes[0]
        .rows
        .iter()
        .filter(|f| f.inputs == ["mp_right_center_sip"])
        .collect();
    assert_eq!(rows.len(), 2, "the second row of the combination");
    assert_eq!(rows[1].output.as_deref(), Some("X"));
    assert_eq!(rows[1].row, Some(6));
    assert!(rows[1].editable);
    assert_eq!(rows[1].reason, None);
    // With no output it counts as empty, and is not a row of the gesture.
    assert_eq!(row(&v, "mp_triple_puff").output, None);
    assert_eq!(row(&v, "mp_triple_puff").row, None);
}

#[test]
fn a_profile_with_combinations_is_saved_unchanged() {
    let e = Editing::new(WITH_COMBINATIONS, None).unwrap();
    let _ = view(&e);
    // The writer always ends lines with CRLF; apart from that, not a byte changes.
    assert_eq!(e.profile_csv(), WITH_COMBINATIONS.replace('\n', "\r\n"));
    assert!(!e.is_dirty());
}

#[test]
fn moving_onto_a_combination_keeps_what_it_did() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_left_puff", "A", None).unwrap();
    e.assign(1, "mp_left_center_puff", "B", None).unwrap();
    let left = row_of(&e, 1, "mp_left_puff");
    e.move_row(1, left, "mp_left_puff", "mp_left_center_puff")
        .unwrap();
    let pf = ProfileFile::load(&e.profile_csv());
    let carriers: Vec<&str> = pf.document.sheets[0]
        .bindings
        .iter()
        .filter(|b| b.inputs == ["mp_left_center_puff"])
        .map(|b| b.output.as_str())
        .collect();
    assert_eq!(carriers, ["A", "B"], "both rows, in file order");
}

#[test]
fn a_combination_with_a_sensor_not_fitted_is_unavailable() {
    let mut e = Editing::new(PROFILE, None).unwrap();
    e.assign(1, "mp_left_center_puff", "A", None).unwrap();
    let fitted = Fitted {
        ps: [true, false, true, true],
        ..ALL_FITTED
    };
    let v = e.view(&Capabilities::v1(), &fitted);
    for input in ["mp_left_center_sip", "mp_left_center_puff"] {
        let f = row(&v, input);
        assert!(!f.available, "{input}");
        assert_eq!(
            f.reason,
            Some(RowReason::SensorNotFitted { sensor: 2 }),
            "{input}"
        );
    }
    let f = row(&v, "mp_left_right_sip");
    assert!(f.available);
    assert_eq!(f.reason, None);
}

/// Real QuadStick profiles from the repository (`Perfiles_ajenos/para_la_app/`) that carry tube combinations: imported,
/// opened and looked at, nothing changes, and every combination row the editor shows for it is editable. Skipped with a
/// note if the folder is not there.
#[test]
fn real_profiles_with_combinations_open_editable_and_unchanged() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../Perfiles_ajenos/para_la_app");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        eprintln!("SKIPPED: no {}", dir.display());
        return;
    };
    let caps = Capabilities::v1();
    let mut checked = 0;
    for path in entries.map(|e| e.unwrap().path()) {
        if !path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("csv"))
        {
            continue;
        }
        let Ok((text, _)) = profiles::import_profile(&path, &caps, &ALL_FITTED) else {
            continue;
        };
        let e = Editing::new(&text, None).unwrap();
        let v = view(&e);
        let combos: Vec<&RowView> = v
            .modes
            .iter()
            .flat_map(|m| &m.rows)
            .filter(|f| {
                f.inputs.len() == 1
                    && protocol::combination_sensors(&f.inputs[0]).is_some()
                    && f.output.is_some()
            })
            .collect();
        if combos.is_empty() {
            continue;
        }
        checked += 1;
        let name = path.display();
        assert!(!e.is_dirty(), "{name}");
        assert_eq!(e.profile_csv(), text, "{name}");
        // The first row of each combination in a mode is the editable one; only a repetition is fixed.
        for m in &v.modes {
            for f in m.rows.iter().filter(|f| {
                f.inputs.len() == 1 && protocol::combination_sensors(&f.inputs[0]).is_some()
            }) {
                // A fixed one is a repetition: the mode has the editable row of that combination (empty if the first
                // row of the file has no output, as with a single tube). Its reason is the controller's if it has one.
                if !f.editable {
                    assert!(
                        m.rows.iter().any(|g| g.editable && g.inputs == f.inputs),
                        "{name}: {:?}",
                        f.inputs
                    );
                }
            }
            for c in caps.combination_inputs() {
                assert_eq!(
                    m.rows
                        .iter()
                        .filter(|f| f.editable && f.inputs == [c])
                        .count(),
                    1,
                    "{name}: {c}"
                );
            }
        }
    }
    assert!(
        checked > 0,
        "no profile in {} carries a tube combination",
        dir.display()
    );
    eprintln!("{checked} real profiles with tube combinations checked");
}

#[test]
fn a_look_alike_combination_in_a_profile_stays_fixed() {
    // The controller reads input names case-sensitively: these are not combinations it runs, and the editor does not
    // offer them as one.
    let csv = "QuadStick Configuration,Version 1.5,,Test\n\
Profile Name,,Mode one\n\
c.csv\n\
XBox Outputs,Function,usb\n\
A,normal,MP_LEFT_CENTER_SIP\n\
B,normal,mp_center_left_sip\n\
X,normal,mp_right_mode_sip\n";
    let e = Editing::new(csv, None).unwrap();
    let v = view(&e);
    for input in [
        "MP_LEFT_CENTER_SIP",
        "mp_center_left_sip",
        "mp_right_mode_sip",
    ] {
        let rows: Vec<&RowView> = v.modes[0]
            .rows
            .iter()
            .filter(|f| f.inputs == [input])
            .collect();
        assert_eq!(rows.len(), 1, "{input}");
        assert!(!rows[0].editable, "{input}");
        assert!(!rows[0].supported, "{input}");
    }
    // And the real combination stays empty and editable.
    let f = row(&v, "mp_left_center_sip");
    assert!(f.editable);
    assert_eq!(f.output, None);
}
