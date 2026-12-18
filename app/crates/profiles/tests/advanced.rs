//! The profile's advanced settings: the parameter table, precedence (own > general from
//! `prefs.csv` > factory), the ranges and the order of the thresholds, and how the rows of the `Preferences`
//! sheet are read (with the tolerance of the other CSVs). Writing them to the profile, the CSV and
//! Excel round trip and the import report are in `advanced_profile.rs`.

mod common;

use profiles::{
    AdvancedEditing, AdvancedReport, AdvancedThresholds, Direction, Editing, GeneralPrefs, Group,
    Origin, ParamCode, ParamKind, PrefScope, ProfileError, ResetScope, groups, params,
};
use protocol::Capabilities;
use sheetfile::ProfileFile;

// ---------------------------------------------------------------------------- helpers

/// A `prefs.csv` with these preferences.
fn prefs(values: &[(&str, i64)]) -> GeneralPrefs {
    let mut t = String::from(
        "QuadStick Configuration,Version 1.1\r\nPreferences,,,,\r\nprefs.csv,,,,\r\nPreference,Value,Units,Description,\r\n",
    );
    for (n, v) in values {
        t.push_str(&format!("{n},{v},percent,\r\n"));
    }
    GeneralPrefs::from_csv(&t)
}

fn without_prefs() -> GeneralPrefs {
    GeneralPrefs::default()
}

/// A minimal QuadStick profile: one mode with one row. Its 5 lines are the first ones of the text.
const MINIMAL_PROFILE: &str = "QuadStick Configuration,Version 1.5,,P\nProfile Name,,Mode one\np.csv\nXBox Outputs,Function,usb\nA,normal,mp_left_puff\n";

/// The line (from 1) of the first row of the `Preferences` sheet of [`profile_with`]: 5 of the profile, one
/// blank, `Preferences`, one blank and the header.
const FIRST_ROW: usize = 10;

/// The minimal profile with a `Preferences` sheet at the end that carries these CSV lines (one per row,
/// `name,value[,…]`). With no lines (`""`), the profile does not have that sheet.
fn profile_with(lines: &str) -> ProfileFile {
    let mut t = MINIMAL_PROFILE.to_owned();
    if !lines.is_empty() {
        t.push_str("\nPreferences\n\nPreference,Value,Units,Description\n");
        t.push_str(lines);
    }
    ProfileFile::load(&t)
}

/// The own values of a profile with those lines in its `Preferences` sheet, and what the read says.
fn read(lines: &str) -> (AdvancedEditing, AdvancedReport) {
    AdvancedEditing::from_profile(&profile_with(lines))
}

/// An edit with these own values, without checking the order (it starts from a profile).
fn with(rows: &[(&str, &str)]) -> AdvancedEditing {
    let lines: String = rows.iter().map(|(k, v)| format!("{k},{v},,\n")).collect();
    let (e, report) = read(&lines);
    assert!(report.errors.is_empty(), "{report:?}");
    e
}

// -------------------------------------------------------------------------------- the table

#[test]
fn the_table_has_the_58_firmware_parameters_in_a_stable_order() {
    let t = params();
    // 4 sensors x (fs, hyst and 2 directions x [release, soft, hard, max, delay]) + 5 + 5.
    assert_eq!(t.len(), 4 * (2 + 2 * 5) + 5 + 5);
    let keys: Vec<&str> = t.iter().map(|d| d.key.as_str()).collect();
    let mut without_repeats = keys.clone();
    without_repeats.sort_unstable();
    without_repeats.dedup();
    assert_eq!(without_repeats.len(), keys.len(), "repeated keys");
    assert_eq!(
        &keys[..12],
        [
            "ps1.fs",
            "ps1.hyst",
            "ps1.puff.release",
            "ps1.puff.soft",
            "ps1.puff.hard",
            "ps1.puff.max",
            "ps1.puff.delay",
            "ps1.sip.release",
            "ps1.sip.soft",
            "ps1.sip.hard",
            "ps1.sip.max",
            "ps1.sip.delay",
        ]
    );
    assert_eq!(keys[12], "ps2.fs");
    assert_eq!(
        &keys[48..],
        [
            "joy.half",
            "joy.dz",
            "joy.expo",
            "joy.invx",
            "joy.invy",
            "az.n",
            "az.maxdev",
            "az.band",
            "az.ms",
            "az.step",
        ]
    );
}

#[test]
fn each_parameter_is_self_consistent() {
    for d in params() {
        assert!(
            d.min <= d.default_value && d.default_value <= d.max,
            "{}",
            d.key
        );
        assert!(d.step > 0.0 && d.step <= d.max - d.min, "{}", d.key);
        assert!(
            !d.full_name().is_empty() && !d.description.is_empty(),
            "{}",
            d.key
        );
        assert!(
            !d.description.contains(['\n', ',', '\r']),
            "{}: {}",
            d.key,
            d.description
        );
        assert!(d.description.len() <= 90, "{}: {}", d.key, d.description);
        // The thresholds and the direction go together.
        assert_eq!(
            d.direction.is_some(),
            d.key.contains(".puff.") || d.key.contains(".sip.")
        );
        // The integers and the yes/no values have a factory value and extremes that are theirs.
        if d.kind != ParamKind::Decimal {
            assert_eq!(d.default_value.fract(), 0.0, "{}", d.key);
            assert_eq!(d.min.fract(), 0.0, "{}", d.key);
            assert_eq!(d.max.fract(), 0.0, "{}", d.key);
        }
    }
}

#[test]
fn the_ranges_and_the_factory_values_are_the_firmwares() {
    let d = |k: &str| params().iter().find(|d| d.key == k).unwrap();
    let range = |k: &str| {
        let p = d(k);
        (p.min, p.max, p.default_value, p.unit.as_str(), p.kind)
    };
    // Sensor: fs from 0.1 to 2 kPa (2.0), hysteresis in % (2).
    for n in 1..=4 {
        assert_eq!(
            range(&format!("ps{n}.fs")),
            (0.1, 2.0, 2.0, "kPa", ParamKind::Decimal)
        );
        assert_eq!(
            range(&format!("ps{n}.hyst")),
            (0.0, 10.0, 2.0, "%", ParamKind::Decimal)
        );
        for s in ["puff", "sip"] {
            assert_eq!(
                range(&format!("ps{n}.{s}.delay")),
                (0.0, 10_000.0, 1300.0, "ms", ParamKind::Integer)
            );
        }
    }
    // Factory thresholds: what firmware v1 applies when there is nothing (`qs_apply_prefs` with the
    // preferences' default values): 8 / 40 / 70 on **all four** sensors and in both
    // directions, and the release is half the soft threshold. The 3/6/12/60 of sensor 1 are no longer factory.
    for s in ["puff", "sip"] {
        for (k, v) in [
            ("release", 4.0),
            ("soft", 8.0),
            ("hard", 40.0),
            ("max", 70.0),
        ] {
            for n in 1..=4 {
                assert_eq!(
                    range(&format!("ps{n}.{s}.{k}")),
                    (0.0, 100.0, v, "%", ParamKind::Decimal),
                    "ps{n}.{s}.{k}"
                );
            }
        }
    }
    // Joystick and auto-zero. The factory travel and dead zone come from the default preferences
    // (maximum deflection 25 and minimum 8): 25/100 and 8/25.
    assert_eq!(range("joy.half"), (0.05, 0.5, 0.25, "", ParamKind::Decimal));
    assert_eq!(range("joy.dz"), (0.0, 0.9, 0.32, "", ParamKind::Decimal));
    assert_eq!(range("joy.expo"), (0.3, 4.0, 1.0, "", ParamKind::Decimal));
    assert_eq!(range("joy.invx"), (0.0, 1.0, 0.0, "", ParamKind::Boolean));
    assert_eq!(range("joy.invy"), (0.0, 1.0, 0.0, "", ParamKind::Boolean));
    assert_eq!(
        range("az.n"),
        (1.0, 65_535.0, 500.0, "samples", ParamKind::Integer)
    );
    // The three ADC counts are integers, like `az.n` and `az.ms`: the app's reader does not accept "120.5" or "1.200".
    assert_eq!(
        range("az.maxdev"),
        (1.0, 4095.0, 120.0, "counts", ParamKind::Integer)
    );
    assert_eq!(
        range("az.band"),
        (1.0, 4095.0, 6.0, "counts", ParamKind::Integer)
    );
    assert_eq!(
        range("az.ms"),
        (100.0, 65_535.0, 3000.0, "ms", ParamKind::Integer)
    );
    assert_eq!(
        range("az.step"),
        (0.0, 4095.0, 30.0, "counts", ParamKind::Integer)
    );
    // Each one in its group.
    assert_eq!(d("ps3.sip.soft").group, Group::Sensor { n: 3 });
    assert_eq!(d("ps3.sip.soft").direction, Some(Direction::Sip));
    assert_eq!(d("ps2.puff.hard").direction, Some(Direction::Puff));
    assert_eq!(d("joy.dz").group, Group::Joystick);
    assert_eq!(d("az.ms").group, Group::AutoZero);
    assert_eq!(d("ps4.fs").direction, None);
}

#[test]
fn the_groups_are_four_sensors_the_joystick_and_the_auto_zero() {
    assert_eq!(
        groups(),
        [
            Group::Sensor { n: 1 },
            Group::Sensor { n: 2 },
            Group::Sensor { n: 3 },
            Group::Sensor { n: 4 },
            Group::Joystick,
            Group::AutoZero,
        ]
    );
    // The screen writes each group's title from its catalog by its `kind` (and `n`): phase 5 R1.
    let kinds: Vec<serde_json::Value> = groups()
        .into_iter()
        .map(|g| serde_json::to_value(g).unwrap()["kind"].clone())
        .collect();
    assert_eq!(
        kinds,
        [
            "sensor",
            "sensor",
            "sensor",
            "sensor",
            "joystick",
            "auto_zero"
        ]
    );
}

/// The person playing knows the tube, not the board's sensor. The title of each pressure group is the tube's name (PS1 the
/// left one, PS2 the centre one, PS3 the right one and PS4 the side one: the same as the editor) and the "PSn" is added by the screen after it, in parentheses.
#[test]
fn the_title_of_each_pressure_group_is_the_name_of_its_tube() {
    // The title is the screen's (`groups.sensor(n)` in its catalog): what Rust gives is the board's sensor, 1 to 4 in tube
    // order, and the full name of its parameters ends in that tube.
    let sensors: Vec<u8> = groups()
        .into_iter()
        .filter_map(|g| match g {
            Group::Sensor { n } => Some(n),
            _ => None,
        })
        .collect();
    assert_eq!(sensors, [1, 2, 3, 4]);
    let tube_names = ["left", "center", "right", "side"];
    for (n, tube) in sensors.into_iter().zip(tube_names) {
        let d = params()
            .iter()
            .find(|d| d.group == Group::Sensor { n })
            .unwrap();
        assert!(d.full_name().ends_with(&format!("{tube} tube")));
    }
}

/// None of the texts that reach the screen from the parameter table (full name and description) says "sensor": they say "tube".
#[test]
fn the_parameter_texts_talk_about_the_tube_and_not_the_sensor() {
    let names = ["left", "center", "right", "side"];
    for d in params() {
        let complete = d.full_name();
        let all = format!("{complete} | {}", d.description).to_lowercase();
        assert!(!all.contains("sensor"), "«{}» names a sensor: {all}", d.key);
        if let Group::Sensor { n } = d.group {
            let tube = names[usize::from(n) - 1];
            assert!(
                complete.ends_with(&format!("{tube} tube")),
                "\"{complete}\" does not end in {tube} tube"
            );
        } else {
            assert!(
                !complete.contains(" on the "),
                "the other groups carry no suffix: {complete}"
            );
        }
    }
}

/// The texts of the settings shown in Advanced read without electronics vocabulary ("full scale", "hysteresis", "voltage")
/// and without starting with a number that looks like a command ("1 inverts…"). And no setting has "fraction" or "exponent" as its unit: they are jargon, and
/// the unit is only what the screen writes next to the field (the app does not store it in the profile, `set_row` writes the key and the value).
/// What the finding asks for besides, the useful travel and the dead zone **in %**, is more than text (it changes what is saved).
#[test]
fn the_setting_texts_read_without_jargon() {
    let d = |k: &str| {
        params()
            .iter()
            .find(|d| d.key == k)
            .unwrap_or_else(|| panic!("{k} is missing"))
    };
    assert_eq!(d("ps1.fs").code, ParamCode::MaxPressure);
    assert_eq!(d("ps1.fs").full_name(), "Maximum pressure on the left tube");
    // The description is the `Description` column of the file: in English (D-2). The screen shows its catalog's.
    assert_eq!(d("ps1.fs").description, "Pressure taken as 100 %");
    assert_eq!(d("ps3.hyst").code, ParamCode::GestureMargin);
    assert_eq!(
        d("ps3.hyst").description,
        "Keeps the gesture from flickering on release"
    );
    assert_eq!(
        d("joy.half").description,
        "How much of the joystick travel is used from the center to the end"
    );
    assert_eq!(
        d("joy.expo").description,
        "Shape of the curve (1 = straight)"
    );
    assert_eq!(
        d("joy.invx").description,
        "Inverts the X axis (left ↔ right)"
    );
    assert_eq!(d("joy.invy").description, "Inverts the Y axis (up ↔ down)");
    for p in params() {
        let all = format!("{} | {}", p.full_name(), p.description).to_lowercase();
        for jargon in [
            "fondo de escala",
            "histéresis",
            "tensión",
            "exponente",
            "full scale",
            "hysteresis",
            "voltage",
            "exponent",
        ] {
            assert!(!all.contains(jargon), "«{}» says «{jargon}»: {all}", p.key);
        }
        assert!(
            !["fracción", "exponente", "fraction", "exponent"].contains(&p.unit.as_str()),
            "«{}» carries the unit «{}»",
            p.key,
            p.unit
        );
        assert!(
            !p.description.starts_with(|c: char| c.is_ascii_digit()),
            "«{}» starts with a number: {}",
            p.key,
            p.description
        );
    }
}

#[test]
fn the_kinds_travel_in_json_as_the_typescript_types_say() {
    assert_eq!(
        serde_json::to_value(Group::Sensor { n: 2 }).unwrap(),
        serde_json::json!({"kind": "sensor", "n": 2})
    );
    assert_eq!(
        serde_json::to_value(Group::Joystick).unwrap(),
        serde_json::json!({"kind": "joystick"})
    );
    assert_eq!(
        serde_json::from_value::<Group>(serde_json::json!({"kind": "auto_zero"})).unwrap(),
        Group::AutoZero
    );
    assert_eq!(
        serde_json::from_value::<Group>(serde_json::json!({"kind": "sensor", "n": 4})).unwrap(),
        Group::Sensor { n: 4 }
    );
    assert_eq!(serde_json::to_value(Direction::Puff).unwrap(), "puff");
    assert_eq!(serde_json::to_value(Direction::Sip).unwrap(), "sip");
    assert_eq!(serde_json::to_value(ParamKind::Boolean).unwrap(), "boolean");
    assert_eq!(serde_json::to_value(Origin::Factory).unwrap(), "factory");
    assert_eq!(serde_json::to_value(Origin::General).unwrap(), "general");
    assert_eq!(serde_json::to_value(Origin::Own).unwrap(), "own");
}

/// Phase 5 R1: the screen looks up the name and the description of each parameter in its catalog by `code`. Each code is
/// `snake_case` English, the 58 parameters use the 17 codes, and the code of a threshold is the same in the four sensors and both
/// directions (one entry of the catalog per code). The table no longer carries the Spanish name.
#[test]
fn each_parameter_carries_its_english_code_and_not_its_name() {
    let json = serde_json::to_value(params()).unwrap();
    let mut codes = std::collections::BTreeSet::new();
    for p in json.as_array().unwrap() {
        assert!(p.get("etiqueta").is_none(), "{p}");
        let c = p["code"].as_str().unwrap().to_owned();
        assert!(
            c.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'),
            "{c}"
        );
        codes.insert(c);
    }
    assert_eq!(codes.len(), 17, "{codes:?}");
    let code = |k: &str| params().iter().find(|d| d.key == k).unwrap().code;
    for n in 1..=4 {
        for s in ["puff", "sip"] {
            assert_eq!(code(&format!("ps{n}.{s}.soft")), ParamCode::SoftThreshold);
            assert_eq!(code(&format!("ps{n}.{s}.delay")), ParamCode::SoftDelay);
        }
    }
    assert_eq!(
        serde_json::to_value(ParamCode::MaxRezeroStep).unwrap(),
        "max_rezero_step"
    );
    assert_eq!(
        serde_json::to_value(ParamCode::InvertX).unwrap(),
        "invert_x"
    );
    assert_eq!(code("az.step"), ParamCode::MaxRezeroStep);
    assert_eq!(code("joy.dz"), ParamCode::DeadZone);
    // The view carries the code and neither the name nor the description; the group, no title.
    let v = AdvancedEditing::new().view(&without_prefs());
    let g = serde_json::to_value(&v[0]).unwrap();
    assert!(g.get("titulo").is_none(), "{g}");
    let p = &g["params"][0];
    assert_eq!(p["code"], "max_pressure");
    assert!(
        p.get("etiqueta").is_none() && p.get("description").is_none(),
        "{p}"
    );
    assert_eq!(p["unit"], "kPa");
}

/// D-2 and D-5: the `Description` and `Units` columns are English, and the units metric. No description or unit of the
/// table carries a Spanish letter, and the units are one of a closed list (the screen has a word for each).
#[test]
fn the_descriptions_and_the_units_are_in_english() {
    for d in params() {
        assert!(
            !d.description
                .chars()
                .any(|c| "áéíóúñÁÉÍÓÚÑ¿¡«»".contains(c)),
            "{}: {}",
            d.key,
            d.description
        );
        assert!(
            ["", "%", "kPa", "ms", "counts", "samples"].contains(&d.unit.as_str()),
            "{}: {}",
            d.key,
            d.unit
        );
    }
}

// ------------------------------------------ profiles with the Spanish `Units` and `Description` (N-2)

/// The rows of a profile with `Units` and `Description` as the app had them in Spanish (until 2026-11-11), and the same
/// rows in English.
const ROWS_IN_SPANISH: &str = "az.maxdev,150,cuentas,Un cero nuevo más lejos que esto del guardado se rechaza\n\
ps2.puff.soft,12,%,Desde aquí se activa la entrada suave\n\
az.n,600,muestras,Muestras con las que se calcula el cero al arrancar\n";
const ROWS_IN_ENGLISH: &str = "az.maxdev,150,counts,A new zero farther than this from the saved one is rejected\n\
ps2.puff.soft,12,%,From here the soft input turns on\n\
az.n,600,samples,Samples used to work out the zero at startup\n";

/// N-2: a profile with the Spanish `Units` and `Description` is read exactly as before (same own values, same view, no
/// error and no note), and as the same profile in English or with those columns empty.
#[test]
fn a_profile_with_units_and_descriptions_in_spanish_is_read_the_same() {
    let (e, report) = read(ROWS_IN_SPANISH);
    let (e_en, report_en) = read(ROWS_IN_ENGLISH);
    let (e_empty, report_empty) = read("az.maxdev,150,,\nps2.puff.soft,12,,\naz.n,600,,\n");
    assert!(
        report.errors.is_empty() && report.warnings.is_empty(),
        "{report:?}"
    );
    assert_eq!(report, report_en);
    assert_eq!(report, report_empty);
    assert_eq!(report.loaded, 3);
    for d in params() {
        assert_eq!(e.own_value(&d.key), e_en.own_value(&d.key), "{}", d.key);
        assert_eq!(e.own_value(&d.key), e_empty.own_value(&d.key), "{}", d.key);
    }
    assert_eq!(e.own_value("az.maxdev"), Some(150.0));
    assert_eq!(e.own_value("ps2.puff.soft"), Some(12.0));
    assert_eq!(e.own_value("az.n"), Some(600.0));
    assert_eq!(e.view(&without_prefs()), e_en.view(&without_prefs()));
}

/// N-2: opening does not change anything (not dirty, nothing to report) and saving writes the two columns in English. A
/// text that is not the app's old one (written by hand, or another language) is left as it is.
#[test]
fn on_save_the_units_and_descriptions_in_spanish_come_out_in_english() {
    let rows = format!("{ROWS_IN_SPANISH}joy.dz,0.4,whatever,my note\n");
    let csv = profile_with(&rows).to_csv_text();
    let ed = Editing::new(&csv, None).unwrap();
    assert!(!ed.is_dirty(), "opening does not dirty");
    assert!(ed.normalizations().is_empty(), "{:?}", ed.normalizations());
    let saved = ed.profile_csv();
    for line in ROWS_IN_ENGLISH.lines() {
        assert!(saved.contains(line), "«{line}» is missing in:\n{saved}");
    }
    assert!(saved.contains("joy.dz,0.4,whatever,my note"), "{saved}");
    assert!(
        !saved.contains("cuentas") && !saved.contains("muestras"),
        "{saved}"
    );
    // Byte for byte, only those two columns change: the rest of the file is the one that was opened.
    let expected = ROWS_IN_SPANISH
        .lines()
        .zip(ROWS_IN_ENGLISH.lines())
        .fold(csv.clone(), |t, (es, en)| t.replacen(es, en, 1));
    assert_eq!(saved, expected);
    // The one in English is already canonical: opening and saving it leaves it as it is.
    let in_english = profile_with(ROWS_IN_ENGLISH).to_csv_text();
    assert_eq!(
        Editing::new(&in_english, None).unwrap().profile_csv(),
        in_english
    );
    // Two copies that differ only in those columns are the same profile.
    assert_eq!(
        profiles::canonical_profile(&csv),
        profiles::canonical_profile(&ed.profile_csv())
    );
}

/// T4 (decided 2026-11-11): the app does not write `Units` and `Description` in the Advanced rows. A row it adds has
/// only the key and the value; changing a row keeps what its other cells say (a note by hand, a QuadStick-style text), and
/// the QuadStick rows of the sheet are never touched, whatever their language. Neither the app nor the controller reads those
/// two columns, the controller cuts each cell at 63 bytes (`CELL_MAX`) and some descriptions are longer; the screen takes
/// its description from its catalog.
#[test]
fn the_app_writes_no_units_or_description_and_keeps_the_existing_ones() {
    let csv = profile_with(
        "sip_puff_threshold,45,%,Hard threshold for sip and puff\njoy.dz,0.4,,my note\n",
    )
    .to_csv_text();
    let mut ed = Editing::new(&csv, None).unwrap();
    ed.edit_advanced(|a, g| a.set("joy.dz", Some(0.3), g))
        .unwrap();
    ed.edit_advanced(|a, g| a.set("az.n", Some(500.0), g))
        .unwrap();
    let saved = ed.profile_csv();
    let lines: Vec<&str> = saved.lines().collect();
    assert!(
        lines.contains(&"sip_puff_threshold,45,%,Hard threshold for sip and puff"),
        "{saved}"
    );
    assert!(lines.contains(&"joy.dz,0.3,,my note"), "{saved}");
    assert!(
        lines
            .iter()
            .any(|l| l.split(',').take(2).eq(["az.n", "500"])
                && l.split(',').skip(2).all(str::is_empty)),
        "{saved}"
    );
    assert!(
        !saved.contains("Samples used"),
        "no description written: {saved}"
    );
}

// ------------------------------------------------------------------------- precedence

#[test]
fn with_nothing_everything_is_factory() {
    let e = AdvancedEditing::new();
    for d in params() {
        assert_eq!(e.own_value(&d.key), None, "{}", d.key);
        assert_eq!(
            e.effective_value(&d.key, &without_prefs()),
            Some(d.default_value),
            "{}",
            d.key
        );
        assert_eq!(
            e.origin(&d.key, &without_prefs()),
            Some(Origin::Factory),
            "{}",
            d.key
        );
    }
    assert!(!e.is_dirty());
    assert_eq!(e.defined(), 0);
}

#[test]
fn an_unknown_key_has_no_value_or_origin() {
    let e = AdvancedEditing::new();
    assert_eq!(e.own_value("ps9.fs"), None);
    assert_eq!(e.effective_value("ps9.fs", &without_prefs()), None);
    assert_eq!(e.origin("nothing", &without_prefs()), None);
    assert_eq!(e.equivalent_kpa("nothing", &without_prefs()), None);
}

#[test]
fn with_prefs_the_thresholds_and_the_delay_are_general() {
    let p = prefs(&[
        ("sip_puff_threshold_soft", 10),
        ("sip_puff_threshold", 50),
        ("sip_puff_maximum", 80),
        ("sip_puff_delay_soft", 700),
    ]);
    let e = AdvancedEditing::new();
    for n in 1..=4 {
        for s in ["puff", "sip"] {
            // The release is half the general soft threshold (`qs_apply_prefs`), and is general like it.
            for (k, v) in [
                ("release", 5.0),
                ("soft", 10.0),
                ("hard", 50.0),
                ("max", 80.0),
                ("delay", 700.0),
            ] {
                let key = format!("ps{n}.{s}.{k}");
                assert_eq!(e.effective_value(&key, &p), Some(v), "{key}");
                assert_eq!(e.origin(&key, &p), Some(Origin::General), "{key}");
            }
        }
        // The full scale and the hysteresis are not in prefs.csv.
        assert_eq!(e.origin(&format!("ps{n}.fs"), &p), Some(Origin::Factory));
        assert_eq!(e.origin(&format!("ps{n}.hyst"), &p), Some(Origin::Factory));
    }
    // With no joystick rows in prefs.csv, the joystick is factory; auto-zero never has a general value.
    for k in [
        "joy.half", "joy.dz", "joy.expo", "joy.invx", "az.n", "az.ms",
    ] {
        assert_eq!(e.origin(k, &p), Some(Origin::Factory), "{k}");
    }
}

#[test]
fn the_sip_or_puff_specific_threshold_of_prefs_wins_over_the_common_one() {
    // As in QuadStick: an own value for the direction that is not 0 replaces the common one; 0 means "use the common one".
    let p = prefs(&[
        ("sip_puff_threshold_soft", 8),
        ("sip_puff_threshold", 40),
        ("sip_puff_maximum", 70),
        ("puff_threshold_soft", 12),
        ("sip_threshold", 35),
        ("sip_maximum", 0),
        ("puff_maximum", 90),
    ]);
    let e = AdvancedEditing::new();
    let v = |k: &str| e.effective_value(k, &p).unwrap();
    assert_eq!(v("ps2.puff.soft"), 12.0);
    assert_eq!(v("ps2.sip.soft"), 8.0);
    assert_eq!(v("ps2.puff.hard"), 40.0);
    assert_eq!(v("ps2.sip.hard"), 35.0);
    assert_eq!(v("ps2.puff.max"), 90.0);
    assert_eq!(v("ps2.sip.max"), 70.0);
    // The release follows the soft threshold of its direction.
    assert_eq!(v("ps2.puff.release"), 6.0);
    assert_eq!(v("ps2.sip.release"), 4.0);
}

#[test]
fn what_is_not_a_prefs_csv_says_nothing() {
    for text in ["", "hello", "Profile Name,,M\nx.csv\n"] {
        let p = GeneralPrefs::from_csv(text);
        assert_eq!(p, GeneralPrefs::default(), "{text:?}");
    }
    // A prefs.csv without those rows does not either.
    let p = prefs(&[("mouse_speed", 8)]);
    assert_eq!(
        AdvancedEditing::new().origin("ps1.puff.soft", &p),
        Some(Origin::Factory)
    );
    assert_eq!(
        AdvancedEditing::new().origin("joy.half", &p),
        Some(Origin::Factory)
    );
}

#[test]
fn the_own_value_wins_over_the_general_and_the_factory_one() {
    let p = prefs(&[("sip_puff_threshold_soft", 9), ("sip_puff_delay_soft", 700)]);
    let mut e = AdvancedEditing::new();
    e.set("ps2.puff.soft", Some(20.0), &p).unwrap();
    e.set("ps1.puff.delay", Some(200.0), &p).unwrap();
    e.set("joy.dz", Some(0.2), &p).unwrap();
    assert_eq!(e.effective_value("ps2.puff.soft", &p), Some(20.0));
    assert_eq!(e.origin("ps2.puff.soft", &p), Some(Origin::Own));
    assert_eq!(e.own_value("ps2.puff.soft"), Some(20.0));
    assert_eq!(e.effective_value("ps1.puff.delay", &p), Some(200.0));
    assert_eq!(e.effective_value("joy.dz", &p), Some(0.2));
    assert_eq!(e.origin("joy.dz", &p), Some(Origin::Own));
    // Only the direction and the sensor that were touched. The release follows the GENERAL soft threshold, not the own one.
    assert_eq!(e.origin("ps2.sip.soft", &p), Some(Origin::General));
    assert_eq!(e.origin("ps3.puff.soft", &p), Some(Origin::General));
    assert_eq!(e.effective_value("ps2.puff.release", &p), Some(4.5));
    assert_eq!(e.origin("ps2.puff.release", &p), Some(Origin::General));
    // With no prefs.csv, the own value rules all the same and the rest is factory.
    assert_eq!(
        e.effective_value("ps2.puff.soft", &without_prefs()),
        Some(20.0)
    );
    assert_eq!(
        e.effective_value("ps2.sip.soft", &without_prefs()),
        Some(8.0)
    );
    // Resetting it gives back the general one (or the factory one with no prefs.csv).
    e.set("ps2.puff.soft", None, &p).unwrap();
    assert_eq!(e.effective_value("ps2.puff.soft", &p), Some(9.0));
    assert_eq!(e.origin("ps2.puff.soft", &p), Some(Origin::General));
    assert_eq!(
        e.effective_value("ps2.puff.soft", &without_prefs()),
        Some(8.0)
    );
}

#[test]
fn keys_are_looked_up_ignoring_case_and_spaces() {
    let mut e = AdvancedEditing::new();
    e.set(" PS2.Puff.SOFT ", Some(15.0), &without_prefs())
        .unwrap();
    assert_eq!(e.own_value("ps2.puff.soft"), Some(15.0));
    assert_eq!(
        e.effective_value("Ps2.PUFF.soft", &without_prefs()),
        Some(15.0)
    );
}

// --------------------------------------------------------------------------------- the kPa

#[test]
fn the_kpa_are_the_effective_percentage_times_the_effective_full_scale() {
    let mut e = AdvancedEditing::new();
    // Factory: 8 % of the puff of sensor 2 of 2 kPa, and the same on sensor 1.
    assert_eq!(
        e.equivalent_kpa("ps2.puff.soft", &without_prefs()),
        Some(0.16)
    );
    assert_eq!(
        e.equivalent_kpa("ps1.puff.soft", &without_prefs()),
        Some(0.16)
    );
    e.set("ps2.puff.soft", Some(12.0), &without_prefs())
        .unwrap();
    assert_eq!(
        e.equivalent_kpa("ps2.puff.soft", &without_prefs()),
        Some(0.24)
    );
    // With another full scale.
    e.set("ps2.fs", Some(0.5), &without_prefs()).unwrap();
    assert_eq!(
        e.equivalent_kpa("ps2.puff.soft", &without_prefs()),
        Some(0.06)
    );
    assert_eq!(
        e.equivalent_kpa("ps2.puff.max", &without_prefs()),
        Some(0.35)
    );
    assert_eq!(
        e.equivalent_kpa("ps2.puff.release", &without_prefs()),
        Some(0.02)
    );
    // With a general value from prefs.csv; the derived release also has its kPa.
    let p = prefs(&[("sip_puff_threshold", 50), ("sip_puff_threshold_soft", 10)]);
    assert_eq!(e.equivalent_kpa("ps2.sip.hard", &p), Some(0.25));
    assert_eq!(e.equivalent_kpa("ps3.sip.hard", &p), Some(1.0));
    assert_eq!(e.equivalent_kpa("ps3.sip.release", &p), Some(0.1));
    // It does not round badly the ones that do not divide evenly.
    e.set("ps3.fs", Some(0.3), &without_prefs()).unwrap();
    e.set("ps3.puff.soft", Some(10.0), &without_prefs())
        .unwrap();
    assert_eq!(
        e.equivalent_kpa("ps3.puff.soft", &without_prefs()),
        Some(0.03)
    );
    // Only the thresholds have kPa.
    for k in ["ps1.fs", "ps1.hyst", "ps1.puff.delay", "joy.dz", "az.n"] {
        assert_eq!(e.equivalent_kpa(k, &without_prefs()), None, "{k}");
    }
}

// ---------------------------------------------------------------------- setting: the values

#[test]
fn set_checks_the_range_and_changes_nothing_if_it_fails() {
    let mut e = AdvancedEditing::new();
    let p = without_prefs();
    for (k, v) in [
        ("ps1.fs", 0.09),
        ("ps1.fs", 2.01),
        ("ps1.hyst", -1.0),
        ("ps1.hyst", 10.5),
        ("ps2.puff.soft", 100.5),
        ("ps2.puff.soft", -0.5),
        ("ps2.sip.delay", 10_001.0),
        ("ps2.sip.delay", -1.0),
        ("joy.half", 0.04),
        ("joy.half", 0.51),
        ("joy.dz", 0.91),
        ("joy.expo", 0.29),
        ("joy.expo", 4.1),
        ("az.n", 0.0),
        ("az.n", 65_536.0),
        ("az.maxdev", 0.0),
        ("az.band", 0.5),
        ("az.ms", 99.0),
        ("az.step", -1.0),
    ] {
        let before = e.clone();
        let err = e.set(k, Some(v), &p).unwrap_err();
        assert!(
            matches!(err, ProfileError::SettingOutOfRange { .. }),
            "{k}={v}: {err:?}"
        );
        assert_eq!(e, before, "{k}={v}");
    }
    // The extremes are valid.
    for (k, v) in [
        ("ps1.fs", 0.1),
        ("ps1.fs", 2.0),
        ("ps1.hyst", 0.0),
        ("ps1.hyst", 10.0),
        ("ps2.sip.delay", 0.0),
        ("ps2.sip.delay", 10_000.0),
        ("joy.half", 0.05),
        ("joy.half", 0.5),
        ("joy.dz", 0.0),
        ("joy.dz", 0.9),
        ("joy.expo", 0.3),
        ("joy.expo", 4.0),
        ("az.n", 1.0),
        ("az.n", 65_535.0),
        ("az.ms", 100.0),
        ("az.step", 0.0),
    ] {
        e.set(k, Some(v), &p)
            .unwrap_or_else(|err| panic!("{k}={v}: {err}"));
    }
}

#[test]
fn the_out_of_range_message_is_a_plain_sentence_and_gives_the_range_with_its_unit() {
    let mut e = AdvancedEditing::new();
    let t = e
        .set("ps1.puff.soft", Some(120.0), &without_prefs())
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "120 % is not valid for \"Soft threshold for puff on the left tube\": it must be between 0 % and 100 %"
    );
    let t = e
        .set("ps2.fs", Some(5.0), &without_prefs())
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "5 kPa is not valid for \"Maximum pressure on the center tube\": it must be between 0.1 kPa and 2 kPa"
    );
    let t = e
        .set("joy.dz", Some(2.0), &without_prefs())
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "2 is not valid for \"Dead zone\": it must be between 0 and 0.9"
    );
}

#[test]
fn integers_and_yes_no_values_have_to_be_so() {
    let mut e = AdvancedEditing::new();
    let p = without_prefs();
    for (k, v) in [("ps1.puff.delay", 12.5), ("az.n", 1.5), ("az.ms", 150.5)] {
        let err = e.set(k, Some(v), &p).unwrap_err();
        assert!(
            matches!(err, ProfileError::InvalidSetting(_)),
            "{k}={v}: {err:?}"
        );
        assert!(err.to_string().contains("whole number"), "{err}");
    }
    for v in [0.5, 2.0] {
        let err = e.set("joy.invx", Some(v), &p).unwrap_err();
        assert!(
            matches!(
                err,
                ProfileError::SettingOutOfRange { .. } | ProfileError::InvalidSetting(_)
            ),
            "{v}: {err:?}"
        );
    }
    let err = e.set("joy.invx", Some(0.5), &p).unwrap_err();
    assert!(err.to_string().contains("0 or 1"), "{err}");
    e.set("joy.invx", Some(1.0), &p).unwrap();
    e.set("joy.invy", Some(0.0), &p).unwrap();
    assert_eq!(e.own_value("joy.invx"), Some(1.0));
    // A decimal can be a decimal.
    e.set("ps1.puff.soft", Some(7.5), &p).unwrap();
    // And the ADC counts cannot: they are integers, like `az.n`.
    for k in ["az.maxdev", "az.band", "az.step", "az.n"] {
        let before = e.clone();
        let err = e.set(k, Some(100.5), &p).unwrap_err();
        assert!(
            matches!(&err, ProfileError::InvalidSetting(t) if t.to_string().contains("whole number")),
            "{k}: {err:?}"
        );
        assert_eq!(e, before, "{k}");
    }
}

#[test]
fn a_value_that_is_not_a_number_is_invalid() {
    let mut e = AdvancedEditing::new();
    for v in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        let err = e.set("ps1.fs", Some(v), &without_prefs()).unwrap_err();
        assert!(
            matches!(err, ProfileError::InvalidSetting(_)),
            "{v}: {err:?}"
        );
        assert!(err.to_string().contains("number"), "{err}");
    }
    assert!(!e.is_dirty());
}

#[test]
fn setting_a_key_that_is_not_the_apps_is_an_error() {
    let mut e = AdvancedEditing::new();
    for k in [
        "",
        "ps5.fs",
        "led0.on",
        "ps1.puff.nothing",
        "s1.fs",
        "prefs",
    ] {
        let err = e.set(k, Some(1.0), &without_prefs()).unwrap_err();
        assert!(
            matches!(err, ProfileError::UnknownPreference(_)),
            "{k}: {err:?}"
        );
        assert!(e.set(k, None, &without_prefs()).is_err(), "{k}");
    }
    assert_eq!(e, AdvancedEditing::new());
}

#[test]
fn asking_for_what_is_already_there_does_not_dirty_and_neither_does_resetting_what_is_not() {
    let mut e = AdvancedEditing::new();
    e.set("ps1.puff.soft", None, &without_prefs()).unwrap();
    assert!(!e.is_dirty());
    e.set("ps1.puff.soft", Some(10.0), &without_prefs())
        .unwrap();
    assert!(e.is_dirty());
    e.clear();
    e.set("ps1.puff.soft", Some(10.0), &without_prefs())
        .unwrap();
    assert!(!e.is_dirty(), "the same value is not a change");
    // Writing the factory value is an own value: it stays defined.
    e.set("ps1.puff.hard", Some(12.0), &without_prefs())
        .unwrap();
    assert!(e.is_dirty());
    assert_eq!(
        e.origin("ps1.puff.hard", &without_prefs()),
        Some(Origin::Own)
    );
}

// ----------------------------------------------------------------------------- the order

#[test]
fn the_thresholds_have_to_be_in_order_with_a_one_point_gap() {
    let mut e = AdvancedEditing::new();
    let p = without_prefs();
    // Factory PS2: 4 < 8 < 40 < 70.
    e.set("ps2.puff.soft", Some(39.0), &p).unwrap();
    // 39 and 40: exactly one point.
    let err = e.set("ps2.puff.soft", Some(39.5), &p).unwrap_err();
    assert!(matches!(err, ProfileError::Order(_)), "{err:?}");
    assert_eq!(
        e.own_value("ps2.puff.soft"),
        Some(39.0),
        "it changes nothing if it fails"
    );
    assert!(e.set("ps2.puff.soft", Some(40.0), &p).is_err());
    assert!(e.set("ps2.puff.soft", Some(41.0), &p).is_err());
    assert!(e.set("ps2.puff.hard", Some(39.5), &p).is_err());
    e.set("ps2.puff.hard", Some(40.5), &p).unwrap();
    assert!(e.set("ps2.puff.max", Some(40.0), &p).is_err());
    e.set("ps2.puff.max", Some(41.5), &p).unwrap();
    assert!(e.set("ps2.puff.release", Some(38.5), &p).is_err());
    e.set("ps2.puff.release", Some(38.0), &p).unwrap();
    // The maximum does not exceed 100 (the range) and the release does not go below 0.
    e.set("ps2.puff.max", Some(100.0), &p).unwrap();
    assert!(e.set("ps2.puff.hard", Some(100.0), &p).is_err());
}

#[test]
fn the_order_error_names_the_parameters_and_their_values() {
    let mut e = AdvancedEditing::new();
    let p = without_prefs();
    let t = e
        .set("ps1.puff.soft", Some(40.0), &p)
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "The soft threshold for puff on the left tube (40 %) must stay at least 1 point below the hard threshold (40 %)"
    );
    let t = e
        .set("ps3.sip.hard", Some(70.0), &p)
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "The hard threshold for sip on the right tube (70 %) must stay at least 1 point below the maximum (70 %)"
    );
    let t = e
        .set("ps4.sip.release", Some(8.0), &p)
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "The release threshold for sip on the side tube (8 %) must stay at least 1 point below the soft threshold (8 %)"
    );
}

#[test]
fn the_order_is_checked_with_the_effective_values_including_the_general_ones() {
    // prefs.csv: soft 30, hard 50, maximum 80 (the general release comes out at 15).
    let p = prefs(&[
        ("sip_puff_threshold_soft", 30),
        ("sip_puff_threshold", 50),
        ("sip_puff_maximum", 80),
    ]);
    let mut e = AdvancedEditing::new();
    // An own hard threshold below the GENERAL soft (30) is not valid...
    assert!(e.set("ps1.puff.hard", Some(30.0), &p).is_err());
    e.set("ps1.puff.hard", Some(31.0), &p).unwrap();
    // ...and an own soft above the own hard, neither.
    assert!(e.set("ps1.puff.soft", Some(31.0), &p).is_err());
    // An own maximum below the effective hard threshold (50, general, on sensor 2).
    assert!(e.set("ps2.puff.max", Some(50.0), &p).is_err());
    e.set("ps2.puff.max", Some(51.0), &p).unwrap();
    // The general release (15) leaves room; an own one equal to the soft is not valid.
    assert!(e.set("ps2.sip.release", Some(30.0), &p).is_err());
    e.set("ps2.sip.release", Some(29.0), &p).unwrap();
    // With no prefs.csv the effective values are different: a hard of 31 with the factory soft (8) is valid.
    e.set("ps3.puff.hard", Some(31.0), &without_prefs())
        .unwrap();
}

#[test]
fn resetting_a_value_that_breaks_the_order_is_rejected() {
    let p = without_prefs();
    let mut e = AdvancedEditing::new();
    // PS2: own release 30 with own soft 40 (plenty of gap); resetting the soft leaves it at
    // 8, below the release 30.
    e.set("ps2.puff.soft", Some(35.0), &p).unwrap();
    e.set("ps2.puff.release", Some(30.0), &p).unwrap();
    let err = e.set("ps2.puff.soft", None, &p).unwrap_err();
    assert!(matches!(err, ProfileError::Order(_)), "{err:?}");
    assert_eq!(e.own_value("ps2.puff.soft"), Some(35.0));
    // But resetting the release does.
    e.set("ps2.puff.release", None, &p).unwrap();
    e.set("ps2.puff.soft", None, &p).unwrap();
}

#[test]
fn only_the_pairs_the_change_moves_are_checked() {
    // A file that already arrives badly ordered (soft 50 > hard 40 on sensor 2) is loaded...
    let mut e = with(&[("ps2.puff.soft", "50")]);
    let p = without_prefs();
    assert_eq!(e.order_problems(&p).len(), 1);
    // ...and the joystick, or the sip, or the maximum (another pair) can be touched without it getting in the way...
    e.set("joy.dz", Some(0.1), &p).unwrap();
    e.set("ps2.sip.soft", Some(10.0), &p).unwrap();
    e.set("ps2.puff.max", Some(90.0), &p).unwrap();
    // ...and it is fixed step by step: raising the hard threshold sets it right.
    e.set("ps2.puff.hard", Some(60.0), &p).unwrap();
    assert!(e.order_problems(&p).is_empty());
    e.check_order(&p).unwrap();
}

#[test]
fn check_order_gives_the_first_problem_and_problems_gives_them_all() {
    let e = with(&[
        ("ps1.puff.soft", "20"),
        ("ps1.puff.hard", "10"),
        ("ps3.sip.max", "5"),
    ]);
    let p = without_prefs();
    let all = e.order_problems(&p);
    // PS1 puff: soft 20 > hard 10; also the hard 10 < max 60 is fine; PS3 sip: hard 40 > max 5 and
    // soft 8 ... max 5 < soft? only consecutive pairs count: (hard, max).
    assert_eq!(all.len(), 2, "{all:?}");
    assert!(all[0].contains("left tube"), "{all:?}");
    assert!(
        all[1].contains("right tube") && all[1].contains("sip"),
        "{all:?}"
    );
    assert!(matches!(e.check_order(&p), Err(ProfileError::Order(t)) if t.to_string() == all[0]));
    assert!(AdvancedEditing::new().order_problems(&p).is_empty());
    assert!(
        AdvancedEditing::new()
            .check_order(&prefs(&[("sip_puff_threshold_soft", 8)]))
            .is_ok()
    );
}

#[test]
fn a_change_in_the_general_values_is_checked_against_the_own_ones() {
    let p0 = prefs(&[("sip_puff_threshold_soft", 8), ("sip_puff_threshold", 40)]);
    let mut e = AdvancedEditing::new();
    // Own hard threshold 30 on sensor 2.
    e.set("ps2.puff.hard", Some(30.0), &p0).unwrap();
    // Raising the general soft above the own hard (30) leaves it wrong.
    let p1 = prefs(&[("sip_puff_threshold_soft", 31), ("sip_puff_threshold", 40)]);
    let err = e.check_general_prefs_change(&p0, &p1).unwrap_err();
    assert!(matches!(err, ProfileError::Order(_)), "{err:?}");
    assert!(err.to_string().contains("center tube"), "{err}");
    // Raising it to 20 does not.
    let p2 = prefs(&[("sip_puff_threshold_soft", 20), ("sip_puff_threshold", 40)]);
    e.check_general_prefs_change(&p0, &p2).unwrap();
    // A change that moves no own pair (the sensor with its own soft does not notice it)... and the edit does not change.
    assert_eq!(e.own_value("ps2.puff.hard"), Some(30.0));
}

// ------------------------------------------------------------------------ resetting groups

#[test]
fn resetting_a_group_removes_its_values_and_leaves_the_rest() {
    let p = without_prefs();
    let mut e = with(&[
        ("ps1.fs", "1"),
        ("ps1.puff.soft", "10"),
        ("ps2.puff.soft", "10"),
        ("joy.dz", "0.2"),
        ("joy.invx", "1"),
        ("az.n", "100"),
    ]);
    e.reset_group(Group::Sensor { n: 1 });
    assert_eq!(e.own_value("ps1.fs"), None);
    assert_eq!(e.own_value("ps1.puff.soft"), None);
    assert_eq!(e.own_value("ps2.puff.soft"), Some(10.0));
    e.reset_group(Group::Joystick);
    assert_eq!(e.own_value("joy.dz"), None);
    assert_eq!(e.own_value("joy.invx"), None);
    assert_eq!(e.own_value("az.n"), Some(100.0));
    e.reset_group(Group::AutoZero);
    assert_eq!(e.own_value("az.n"), None);
    // A sensor that does not exist does nothing.
    e.reset_group(Group::Sensor { n: 9 });
    e.reset_group(Group::Sensor { n: 2 });
    assert_eq!(e.defined(), 0);
    assert_eq!(e.effective_value("ps1.puff.soft", &p), Some(8.0));
}

#[test]
fn resetting_a_group_does_not_fail_even_if_the_general_values_break_the_order() {
    // Sensor 2's own hard threshold (30) is below the general soft (31): it already arrives wrong.
    let p = prefs(&[("sip_puff_threshold_soft", 31)]);
    let mut e = with(&[("ps2.puff.hard", "30"), ("ps3.puff.hard", "30")]);
    assert_eq!(e.order_problems(&p).len(), 2);
    // Resetting a group never fails, and removes only its own values.
    e.reset_group(Group::Sensor { n: 2 });
    assert_eq!(e.effective_value("ps2.puff.hard", &p), Some(40.0));
    assert_eq!(e.order_problems(&p).len(), 1);
    e.reset_group(Group::Sensor { n: 3 });
    assert!(e.order_problems(&p).is_empty());
}

// ------------------------------------------------------ when a chain change overwrites values

#[test]
fn would_override_values_says_whether_a_chain_change_would_change_a_different_own_value() {
    let p = without_prefs();
    let trigger = AdvancedThresholds {
        release: Some(3.0),
        soft: Some(6.0),
        hard: Some(12.0),
        max: Some(60.0),
    };
    let changes = [(1, Direction::Puff, trigger), (1, Direction::Sip, trigger)];
    let mut e = AdvancedEditing::new();
    assert!(
        !e.would_overwrite_values(&changes),
        "without own values there is nothing to override"
    );
    // What the change does not touch does not count: another sensor, and on sensor 1 what is not thresholds.
    e.set("ps2.puff.soft", Some(10.0), &p).unwrap();
    e.set("ps1.puff.delay", Some(500.0), &p).unwrap();
    e.set("ps1.fs", Some(1.0), &p).unwrap();
    e.set("joy.dz", Some(0.4), &p).unwrap();
    assert!(!e.would_overwrite_values(&changes));
    // A different own value in a threshold of the change does, and only in the direction it affects.
    e.set("ps1.sip.soft", Some(10.0), &p).unwrap();
    assert!(e.would_overwrite_values(&changes));
    assert!(e.would_overwrite_values(&changes[1..]), "the sip");
    assert!(
        !e.would_overwrite_values(&changes[..1]),
        "the puff has nothing of its own"
    );
    // One equal to the one that would be set is not lost: it does not overwrite.
    e.reset(&ResetScope::Key("ps1.sip.soft".into()), &p)
        .unwrap();
    e.set("ps1.sip.hard", Some(12.0), &p).unwrap();
    assert!(!e.would_overwrite_values(&changes));
    e.set("ps1.sip.max", Some(50.0), &p).unwrap();
    assert!(e.would_overwrite_values(&changes));
    e.set("ps1.sip.max", Some(60.0), &p).unwrap();
    assert!(!e.would_overwrite_values(&changes));
    // The thresholds the change does not state (`None`) are not overwritten.
    e.set("ps1.puff.max", Some(50.0), &p).unwrap();
    let only_soft = AdvancedThresholds {
        soft: Some(6.0),
        ..AdvancedThresholds::default()
    };
    assert!(!e.would_overwrite_values(&[(1, Direction::Puff, only_soft)]));
    assert!(e.would_overwrite_values(&[(1, Direction::Puff, trigger)]));
    // And a sensor that does not exist is not a failure: there is nothing to overwrite.
    assert!(!e.would_overwrite_values(&[(9, Direction::Puff, trigger)]));
    // Each of the four thresholds, in each direction, counts on its own.
    for direction in ["puff", "sip"] {
        for (threshold, value) in [
            ("release", 2.0),
            ("soft", 10.0),
            ("hard", 30.0),
            ("max", 50.0),
        ] {
            let key = format!("ps1.{direction}.{threshold}");
            let mut only = AdvancedEditing::new();
            only.set(&key, Some(value), &p).unwrap();
            assert!(only.would_overwrite_values(&changes), "{key}");
        }
    }
    // Applying the change leaves the edit with nothing more to overwrite.
    e.set_chains(&changes, &p).unwrap();
    assert!(!e.would_overwrite_values(&changes));
}

// --------------------------------------------------------- writing to the Preferences sheet

#[test]
fn numbers_are_written_without_zeros_or_odd_notation() {
    let mut ed = Editing::new(MINIMAL_PROFILE, None).unwrap();
    for (k, v) in [
        ("ps1.fs", 0.5),
        ("ps1.hyst", 2.0),
        ("joy.half", 0.35),
        ("az.maxdev", 100.0),
        ("joy.expo", 1.5),
    ] {
        ed.edit_advanced(|a, g| a.set(k, Some(v), g)).unwrap();
    }
    let csv = ed.profile_csv();
    for line in [
        "ps1.fs,0.5",
        "ps1.hyst,2",
        "joy.half,0.35",
        "az.maxdev,100",
        "joy.expo,1.5",
    ] {
        assert!(
            csv.lines().any(|l| l == line),
            "{line} has to be a whole row in\n{csv}"
        );
    }
}

#[test]
fn with_the_58_own_values_the_profile_grows_very_little() {
    let mut ed = Editing::new(MINIMAL_PROFILE, None).unwrap();
    let before = ed.profile_csv().len();
    for d in params() {
        // A sensor's thresholds do not all fit at the maximum (the order prevents it): it starts from the factory ones.
        let _ = ed.edit_advanced(|a, g| a.set(&d.key, Some(d.default_value), g));
    }
    let a = ed.advanced();
    assert!(a.defined() >= 50, "{} defined", a.defined());
    // One `name,value` row per parameter: not even 2 KiB, out of the 64 that fit on the controller.
    let growth = ed.profile_csv().len() - before;
    assert!(growth < 2 * 1024, "it grows {growth} bytes");
}

// --------------------------------------------------------- reading a profile's rows

#[test]
fn a_profile_round_trip_keeps_the_values_and_comes_out_clean() {
    let mut ed = Editing::new(MINIMAL_PROFILE, None).unwrap();
    for (k, v) in [
        ("ps1.puff.soft", 7.5),
        ("ps3.sip.hard", 55.0),
        ("ps2.fs", 0.75),
        ("joy.invy", 1.0),
        ("az.ms", 2500.0),
    ] {
        ed.edit_advanced(|a, g| a.set(k, Some(v), g)).unwrap();
    }
    let csv = ed.profile_csv();
    let (read_back, report) = AdvancedEditing::from_profile(&ProfileFile::load(&csv));
    assert!(
        report.errors.is_empty() && report.warnings.is_empty(),
        "{report:?}"
    );
    assert_eq!(report.loaded, 5);
    assert!(!read_back.is_dirty(), "what is read is what was saved");
    for d in params() {
        assert_eq!(
            read_back.own_value(&d.key),
            ed.advanced().own_value(&d.key),
            "{}",
            d.key
        );
    }
    // Writing what was read changes nothing.
    let mut another = Editing::new(&csv, None).unwrap();
    another
        .edit_advanced(|a, g| a.set("ps1.puff.soft", Some(7.5), g))
        .unwrap();
    assert_eq!(another.profile_csv(), csv);
}

#[test]
fn a_profile_from_spanish_excel_is_read() {
    // Windows-1252 and `;`, with the decimal comma and the advanced rows at the end: what Excel saves in Spanish.
    let t = tempfile::tempdir().unwrap();
    let path = t.path().join("from_excel.csv");
    let csv = format!(
        "{MINIMAL_PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nps1.fs,\"0,5\",kPa,Presión del sensor\nps1.puff.soft,12,%,Umbral\njoy.dz,\"0,12\",,Zona muerta\n"
    );
    std::fs::write(&path, common::excel_es(&csv)).unwrap();
    let (saved, report) =
        profiles::import_profile(&path, &Capabilities::v1(), &common::ALL_FITTED).unwrap();
    // Excel's decimal commas are put into their canonical form and that is reported, as a warning: nothing more.
    let mut texts: Vec<_> = report
        .problems
        .iter()
        .map(|p| (p.is_error, p.text().clone()))
        .collect();
    texts.sort();
    assert_eq!(texts.len(), 2, "{texts:?}");
    assert!(texts.iter().all(|(is_error, _)| !is_error), "{texts:?}");
    assert!(texts[0].1.starts_with("joy.dz:") && texts[0].1.contains("\"0,12\""));
    assert!(texts[1].1.starts_with("ps1.fs:") && texts[1].1.contains("\"0,5\""));
    assert!(
        saved.lines().any(|l| l.starts_with("ps1.fs,0.5,")),
        "{saved}"
    );
    assert!(
        saved.lines().any(|l| l.starts_with("joy.dz,0.12,")),
        "{saved}"
    );
    let (e, report) = AdvancedEditing::from_profile(&ProfileFile::load(&saved));
    assert!(report.errors.is_empty(), "{report:?}");
    assert_eq!(e.own_value("ps1.fs"), Some(0.5));
    assert_eq!(e.own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(e.own_value("joy.dz"), Some(0.12));
    assert_eq!(report.loaded, 3);
}

#[test]
fn it_is_read_with_a_utf8_bom_crlf_upper_case_spaces_and_empty_rows() {
    let mut bytes = b"\xEF\xBB\xBF".to_vec();
    let text = format!(
        "{MINIMAL_PROFILE}\nPreferences\n\nPreference,Value\nps1.puff.soft,15\n,,\nPS2.PUFF.HARD , 45 \n"
    )
    .replace('\n', "\r\n");
    bytes.extend_from_slice(text.as_bytes());
    let normal = profiles::normalize(&bytes).unwrap();
    let (e, report) = AdvancedEditing::from_profile(&ProfileFile::load(&normal));
    assert!(
        report.errors.is_empty() && report.warnings.is_empty(),
        "{report:?}"
    );
    assert_eq!(e.own_value("ps1.puff.soft"), Some(15.0));
    assert_eq!(e.own_value("ps2.puff.hard"), Some(45.0));
}

#[test]
fn an_empty_value_is_undefined() {
    let (e, report) = read("ps1.puff.soft,,%,x\nps1.fs,   ,kPa,x\n");
    assert!(
        report.errors.is_empty() && report.warnings.is_empty(),
        "{report:?}"
    );
    assert_eq!(report.loaded, 0);
    assert_eq!(e.defined(), 0);
}

#[test]
fn the_percentage_and_the_yes_no_values_are_read_leniently() {
    let (e, report) =
        read("ps1.puff.soft,12 %\nps1.hyst,3%\njoy.invx,sí\njoy.invy,no\nps2.fs,\"0,75\"\n");
    assert!(report.errors.is_empty(), "{report:?}");
    assert_eq!(e.own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(e.own_value("ps1.hyst"), Some(3.0));
    assert_eq!(e.own_value("joy.invx"), Some(1.0));
    assert_eq!(e.own_value("joy.invy"), Some(0.0));
    assert_eq!(e.own_value("ps2.fs"), Some(0.75));
}

#[test]
fn each_row_with_an_invalid_value_is_an_error_of_that_row_and_the_rest_are_read() {
    let (e, report) = read(
        "ps1.puff.soft,12,%,fine\n\
ps1.puff.hard,abc,%,not a number\n\
ps1.fs,9,kPa,out of range\n\
ps1.puff.delay,10.5,ms,not an integer\n\
joy.invx,2,,neither 0 nor 1\n\
az.n,0,,out of range\n\
ps2.puff.soft,inf,%,infinite\n\
ps2.puff.hard,45,%,fine\n",
    );
    assert_eq!(e.own_value("ps1.puff.soft"), Some(12.0));
    assert_eq!(e.own_value("ps2.puff.hard"), Some(45.0));
    for k in [
        "ps1.puff.hard",
        "ps1.fs",
        "ps1.puff.delay",
        "joy.invx",
        "az.n",
        "ps2.puff.soft",
    ] {
        assert_eq!(e.own_value(k), None, "{k}");
    }
    assert_eq!(report.loaded, 2);
    assert!(report.warnings.is_empty());
    let rows: Vec<(usize, &str)> = report
        .errors
        .iter()
        .map(|f| (f.row, f.key.as_str()))
        .collect();
    assert_eq!(
        rows,
        [
            (FIRST_ROW + 1, "ps1.puff.hard"),
            (FIRST_ROW + 2, "ps1.fs"),
            (FIRST_ROW + 3, "ps1.puff.delay"),
            (FIRST_ROW + 4, "joy.invx"),
            (FIRST_ROW + 5, "az.n"),
            (FIRST_ROW + 6, "ps2.puff.soft"),
        ]
    );
    let reason = |k: &str| {
        report
            .errors
            .iter()
            .find(|f| f.key == k)
            .unwrap()
            .reason()
            .clone()
    };
    assert!(
        reason("ps1.puff.hard").contains("\"abc\" is not a number"),
        "{}",
        reason("ps1.puff.hard")
    );
    assert!(
        reason("ps1.fs").contains("9 kPa is not valid"),
        "{}",
        reason("ps1.fs")
    );
    assert!(
        reason("ps1.puff.delay").contains("whole number"),
        "{}",
        reason("ps1.puff.delay")
    );
    assert!(reason("joy.invx").contains("is not valid") || reason("joy.invx").contains("0 or 1"));
    for f in &report.errors {
        assert!(!f.reason().is_empty());
    }
}

#[test]
fn an_advanced_key_this_version_does_not_know_is_warned_about_and_left_alone() {
    let (e, report) = read(
        "ps1.puff.soft,12,%,x\nled0.on,1,,An LED key, which is not in the namespace of the advanced settings\n\
ps5.puff.soft,12\njoy.new,3\naz.other,4\nled1.on,,,empty\n",
    );
    assert_eq!(report.loaded, 1);
    assert!(report.errors.is_empty());
    // In the advanced settings' namespace (`psN.`, `joy.`, `az.`) but not part of this version: a warning. Preferences
    // with any other name (`led0.on`) are QuadStick's and none of our business.
    let keys: Vec<(&str, usize)> = report
        .warnings
        .iter()
        .map(|f| (f.key.as_str(), f.row))
        .collect();
    assert_eq!(
        keys,
        [
            ("ps5.puff.soft", FIRST_ROW + 2),
            ("joy.new", FIRST_ROW + 3),
            ("az.other", FIRST_ROW + 4),
        ]
    );
    assert!(
        report.warnings[0].reason().contains("does not know"),
        "{}",
        report.warnings[0].reason()
    );
    assert_eq!(e.defined(), 1);
}

#[test]
fn a_repeated_key_takes_the_last_row_and_is_warned_about() {
    let (e, report) = read("ps1.puff.soft,10\nps1.puff.soft,20\njoy.dz,0.1\njoy.dz,\n");
    assert_eq!(e.own_value("ps1.puff.soft"), Some(20.0));
    assert_eq!(
        e.own_value("joy.dz"),
        None,
        "a later empty row leaves it undefined"
    );
    assert_eq!(report.warnings.len(), 2);
    assert!(
        report
            .warnings
            .iter()
            .all(|f| f.reason().contains("more than once"))
    );
}

#[test]
fn a_row_without_a_name_is_ignored() {
    let (e, report) = read(",12,%,orphan\nps1.fs,1\n");
    assert_eq!(e.own_value("ps1.fs"), Some(1.0));
    assert_eq!(e.defined(), 1);
    assert!(report.errors.is_empty(), "{report:?}");
}

#[test]
fn the_other_preferences_of_the_sheet_are_not_the_advanced_settings_business() {
    // QuadStick's own: neither own values nor errors, even if their values have nothing to do with it.
    let (e, report) =
        read("sip_puff_threshold,45,,\nmouse_speed,abc\njoystick_deflection_maximum,25\n");
    assert_eq!(e.defined(), 0);
    assert_eq!(report.loaded, 0);
    assert!(
        report.errors.is_empty() && report.warnings.is_empty(),
        "{report:?}"
    );
}

#[test]
fn a_profile_without_a_preferences_sheet_or_with_an_empty_one_has_no_own_values() {
    let (e, report) = AdvancedEditing::from_profile(&profile_with(""));
    assert_eq!(e.defined(), 0);
    assert_eq!(report.loaded, 0);
    let (e, _) = read("\n");
    assert_eq!(e.defined(), 0);
}

#[test]
fn reading_garbage_never_panics() {
    let mut state = 0x9e37_79b9_u32;
    for _ in 0..300 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let len = (state >> 24) as usize;
        let mut bytes = Vec::new();
        for _ in 0..len {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            bytes.push(match state >> 28 {
                0 => b',',
                1 => b'"',
                2 => b'\n',
                3 => b';',
                4 => b'.',
                5 => b'%',
                6 => b'p',
                7 => b's',
                8 => b'1',
                9 => 0xE9,
                _ => (state >> 8) as u8,
            });
        }
        let padding = String::from_utf8_lossy(&bytes);
        let profile = profile_with(&format!("{padding}\n"));
        let (e, _) = AdvancedEditing::from_profile(&profile);
        let _ = e.view(&without_prefs());
        // And editing on top does not either: if the profile can be opened, a value can be changed.
        if let Ok(mut ed) = Editing::new(&profile.to_csv_text(), None) {
            let _ = ed.edit_advanced(|a, g| a.set("ps1.fs", Some(1.0), g));
        }
    }
}

// ------------------------------------------------------------------ dirty, clean, discard

#[test]
fn is_dirty_clear_and_discard() {
    let mut e = with(&[("ps1.fs", "1")]);
    assert!(!e.is_dirty());
    e.set("ps1.fs", Some(0.5), &without_prefs()).unwrap();
    e.set("joy.dz", Some(0.1), &without_prefs()).unwrap();
    assert!(e.is_dirty());
    e.discard();
    assert!(!e.is_dirty());
    assert_eq!(e.own_value("ps1.fs"), Some(1.0));
    assert_eq!(e.own_value("joy.dz"), None);
    e.set("joy.dz", Some(0.1), &without_prefs()).unwrap();
    e.clear();
    assert!(!e.is_dirty());
    e.discard();
    assert_eq!(
        e.own_value("joy.dz"),
        Some(0.1),
        "it was already what was saved"
    );
    // Going back to the earlier value removes the change.
    e.set("joy.dz", Some(0.3), &without_prefs()).unwrap();
    assert!(e.is_dirty());
    e.set("joy.dz", Some(0.1), &without_prefs()).unwrap();
    assert!(!e.is_dirty());
}

// --------------------------------------------------------------------------- the view

#[test]
fn the_view_has_six_groups_with_their_value_origin_and_kpa() {
    let p = prefs(&[("sip_puff_threshold_soft", 9)]);
    let mut e = AdvancedEditing::new();
    e.set("ps2.puff.hard", Some(50.0), &p).unwrap();
    e.set("ps2.fs", Some(1.0), &p).unwrap();
    let v = e.view(&p);
    assert_eq!(v.len(), 6);
    assert_eq!(v[1].group, Group::Sensor { n: 2 });
    assert_eq!(v[1].params.len(), 12);
    assert_eq!(v[4].group, Group::Joystick);
    assert_eq!(v[4].params.len(), 5);
    assert_eq!(v[5].group, Group::AutoZero);
    assert_eq!(v[5].params.len(), 5);
    let total: usize = v.iter().map(|g| g.params.len()).sum();
    assert_eq!(total, 58);

    let p2h = v[1]
        .params
        .iter()
        .find(|x| x.key == "ps2.puff.hard")
        .unwrap();
    assert_eq!(
        (p2h.own, p2h.effective, p2h.origin),
        (Some(50.0), 50.0, Origin::Own)
    );
    assert_eq!(p2h.kpa, Some(0.5));
    assert_eq!(
        (
            p2h.unit.as_str(),
            p2h.min,
            p2h.max,
            p2h.step,
            p2h.default_value
        ),
        ("%", 0.0, 100.0, 1.0, 40.0)
    );
    assert_eq!(p2h.direction, Some(Direction::Puff));
    // What is edited and unsaved has no saved value.
    assert_eq!(p2h.saved, None);
    let p2s = v[1]
        .params
        .iter()
        .find(|x| x.key == "ps2.sip.soft")
        .unwrap();
    assert_eq!(
        (p2s.own, p2s.effective, p2s.origin),
        (None, 9.0, Origin::General)
    );
    assert_eq!(p2s.kpa, Some(0.09));
    // The general release is half the general soft threshold.
    let p2r = v[1]
        .params
        .iter()
        .find(|x| x.key == "ps2.sip.release")
        .unwrap();
    assert_eq!(
        (p2r.effective, p2r.origin, p2r.default_value),
        (4.5, Origin::General, 4.0)
    );
    let fs = v[1].params.iter().find(|x| x.key == "ps2.fs").unwrap();
    assert_eq!((fs.effective, fs.kpa), (1.0, None));
    let dz = v[4].params.iter().find(|x| x.key == "joy.dz").unwrap();
    assert_eq!(
        (dz.effective, dz.origin, dz.kind),
        (0.32, Origin::Factory, ParamKind::Decimal)
    );
    // It goes as JSON to the UI with the TypeScript names.
    let j = serde_json::to_value(p2h).unwrap();
    assert_eq!(j["key"], "ps2.puff.hard");
    assert_eq!(j["origin"], "own");
    assert_eq!(j["direction"], "puff");
    assert_eq!(j["kind"], "decimal");
    assert_eq!(j["own"], 50.0);
    assert_eq!(j["saved"], serde_json::Value::Null);
    assert_eq!(
        serde_json::to_value(p2s).unwrap()["own"],
        serde_json::Value::Null
    );
}

#[test]
fn the_general_values_come_from_the_preferences_of_an_editing() {
    use profiles::Editing;
    const PROFILE: &str = "QuadStick Configuration,Version 1.5,,P\nProfile Name,,Mode one\np.csv\nXBox Outputs,Function,usb\nA,normal,mp_left_puff\n";
    // With no prefs.csv, the edit starts from QuadStick's default values (8, 40, 70 and 1300).
    let mut ed = Editing::new(PROFILE, None).unwrap();
    let e = AdvancedEditing::new();
    let g = ed.general_prefs();
    assert_eq!(e.effective_value("ps2.puff.soft", &g), Some(8.0));
    assert_eq!(e.effective_value("ps2.sip.hard", &g), Some(40.0));
    assert_eq!(e.effective_value("ps3.sip.max", &g), Some(70.0));
    assert_eq!(e.effective_value("ps3.puff.delay", &g), Some(1300.0));
    // The controller has no prefs.csv: what applies is the factory value, not "general".
    assert_eq!(e.origin("ps2.puff.soft", &g), Some(Origin::Factory));
    // What is edited in the sensitivity shows.
    ed.set_pref("sip_puff_threshold_soft", 12, PrefScope::Controller)
        .unwrap();
    ed.set_pref("puff_threshold", 55, PrefScope::Controller)
        .unwrap();
    ed.set_pref("sip_puff_delay_soft", 900, PrefScope::Controller)
        .unwrap();
    let g = ed.general_prefs();
    assert_eq!(e.effective_value("ps2.puff.soft", &g), Some(12.0));
    assert_eq!(e.effective_value("ps2.puff.hard", &g), Some(55.0));
    assert_eq!(e.effective_value("ps2.sip.hard", &g), Some(40.0));
    assert_eq!(e.effective_value("ps2.sip.delay", &g), Some(900.0));
}

#[test]
fn a_preference_the_firmware_does_not_accept_is_not_general() {
    // `qs_run.c` only accepts soft 5-100, hard 1-100, maximum 10-100, delay 100-3000, maximum
    // deflection 10-100 and minimum 0-100: what is outside is ignored and the factory value applies.
    let p = prefs(&[
        ("sip_puff_threshold_soft", 4),
        ("sip_puff_threshold", 0),
        ("sip_puff_maximum", 101),
        ("sip_puff_delay_soft", 99),
        ("joystick_deflection_maximum", 9),
        ("joystick_deflection_minimum", 101),
    ]);
    let e = AdvancedEditing::new();
    for k in [
        "ps1.puff.release",
        "ps1.puff.soft",
        "ps1.puff.hard",
        "ps1.puff.max",
        "ps1.puff.delay",
        "joy.half",
        "joy.dz",
    ] {
        assert_eq!(e.origin(k, &p), Some(Origin::Factory), "{k}");
        assert_eq!(
            e.effective_value(k, &p),
            e.effective_value(k, &without_prefs())
        );
    }
    // At the limit, they are valid.
    let p = prefs(&[
        ("sip_puff_threshold_soft", 5),
        ("sip_puff_threshold", 10),
        ("sip_puff_maximum", 11),
        ("sip_puff_delay_soft", 100),
        ("joystick_deflection_maximum", 10),
        ("joystick_deflection_minimum", 0),
    ]);
    let v = |k: &str| (e.effective_value(k, &p).unwrap(), e.origin(k, &p).unwrap());
    assert_eq!(v("ps1.puff.soft"), (5.0, Origin::General));
    assert_eq!(v("ps1.puff.release"), (2.5, Origin::General));
    assert_eq!(v("ps1.puff.hard"), (10.0, Origin::General));
    assert_eq!(v("ps1.puff.max"), (11.0, Origin::General));
    assert_eq!(v("ps1.puff.delay"), (100.0, Origin::General));
    assert_eq!(v("joy.half"), (0.1, Origin::General));
    assert_eq!(v("joy.dz"), (0.0, Origin::General));
    // An invalid row does not override an earlier valid one (the firmware keeps the good one).
    let p = prefs(&[
        ("sip_puff_threshold_soft", 20),
        ("sip_puff_threshold_soft", 3),
    ]);
    assert_eq!(e.effective_value("ps1.puff.soft", &p), Some(20.0));
}

#[test]
fn the_factory_value_is_what_the_firmware_applies_with_nothing_and_does_not_change_on_saving_the_preferences()
 {
    // The default preferences (what the app writes as soon as anything is edited) are the
    // values the firmware applies even without a prefs.csv: going from "no prefs.csv" to "with the
    // factory ones" changes NO effective value, only where it comes from.
    let with_defaults = prefs(&[
        ("sip_puff_threshold_soft", 8),
        ("sip_puff_threshold", 40),
        ("sip_puff_maximum", 70),
        ("sip_puff_delay_soft", 1300),
        ("joystick_deflection_maximum", 25),
        ("joystick_deflection_minimum", 8),
    ]);
    let e = AdvancedEditing::new();
    let mut general_prefs = 0;
    for d in params() {
        assert_eq!(
            e.effective_value(&d.key, &with_defaults),
            e.effective_value(&d.key, &without_prefs()),
            "{}",
            d.key
        );
        if e.origin(&d.key, &with_defaults) == Some(Origin::General) {
            general_prefs += 1;
        }
    }
    // 4 sensors x 2 directions x (release, soft, hard, maximum and delay) + travel and dead zone.
    assert_eq!(general_prefs, 4 * 2 * 5 + 2);
}

#[test]
fn the_joystick_has_a_general_value_that_comes_from_the_deflection_of_the_preferences() {
    let e = AdvancedEditing::new();
    let v = |p: &GeneralPrefs, k: &str| (e.effective_value(k, p).unwrap(), e.origin(k, p).unwrap());
    // joy.half = maximum deflection / 100; joy.dz = minimum / maximum.
    let p = prefs(&[
        ("joystick_deflection_maximum", 40),
        ("joystick_deflection_minimum", 10),
    ]);
    assert_eq!(v(&p, "joy.half"), (0.4, Origin::General));
    assert_eq!(v(&p, "joy.dz"), (0.25, Origin::General));
    // With a single row it is completed with the factory one (25 and 8), and what does not depend on it stays factory.
    let p = prefs(&[("joystick_deflection_maximum", 50)]);
    assert_eq!(v(&p, "joy.half"), (0.5, Origin::General));
    assert_eq!(v(&p, "joy.dz"), (0.16, Origin::General));
    let p = prefs(&[("joystick_deflection_minimum", 4)]);
    assert_eq!(v(&p, "joy.half"), (0.25, Origin::Factory));
    assert_eq!(v(&p, "joy.dz"), (0.16, Origin::General));
    // The dead zone does not exceed 0.9 (`qs_apply_prefs`).
    let p = prefs(&[
        ("joystick_deflection_maximum", 10),
        ("joystick_deflection_minimum", 20),
    ]);
    assert_eq!(v(&p, "joy.dz"), (0.9, Origin::General));
    // The rest of the joystick has no general value.
    for k in ["joy.expo", "joy.invx", "joy.invy"] {
        assert_eq!(e.origin(k, &p), Some(Origin::Factory), "{k}");
    }
    // An own value rules over the general one.
    let mut e = AdvancedEditing::new();
    e.set("joy.half", Some(0.3), &p).unwrap();
    assert_eq!(value_of(&e, &p, "joy.half"), (0.3, Origin::Own));
}

fn value_of(e: &AdvancedEditing, p: &GeneralPrefs, k: &str) -> (f64, Origin) {
    (e.effective_value(k, p).unwrap(), e.origin(k, p).unwrap())
}

#[test]
fn prefs_thresholds_that_cannot_be_met_go_back_to_the_factory_ones() {
    // `qs_load` (qs_run.c:162-170): if the prefs threshold chain is not valid (here the soft 60 exceeds
    // the factory hard threshold, 40), the firmware goes back to the factory thresholds, in both directions and with
    // the per-direction rows included; the delay and the joystick stay.
    let p = prefs(&[
        ("sip_puff_threshold_soft", 60),
        ("puff_threshold_soft", 12),
        ("sip_puff_delay_soft", 700),
        ("joystick_deflection_maximum", 30),
    ]);
    let e = AdvancedEditing::new();
    for k in [
        "ps1.puff.soft",
        "ps1.sip.soft",
        "ps2.puff.hard",
        "ps1.puff.release",
    ] {
        assert_eq!(e.origin(k, &p), Some(Origin::Factory), "{k}");
        assert_eq!(
            e.effective_value(k, &p),
            e.effective_value(k, &without_prefs())
        );
    }
    assert_eq!(value_of(&e, &p, "ps1.puff.delay"), (700.0, Origin::General));
    assert_eq!(value_of(&e, &p, "joy.half"), (0.3, Origin::General));
    // A single wrong direction (hard = maximum on the sip) also throws out both.
    let p = prefs(&[("sip_maximum", 40), ("puff_threshold_soft", 12)]);
    assert_eq!(e.origin("ps1.puff.soft", &p), Some(Origin::Factory));
    assert_eq!(e.effective_value("ps1.puff.soft", &p), Some(8.0));
}

#[test]
fn the_view_shows_the_saved_value_to_mark_what_changes() {
    let p = without_prefs();
    let mut e = with(&[("ps2.puff.soft", "20"), ("joy.dz", "0.1")]);
    let saved = |e: &AdvancedEditing, k: &str| {
        e.view(&p)
            .into_iter()
            .flat_map(|g| g.params)
            .find(|x| x.key == k)
            .map(|x| (x.own, x.saved))
            .unwrap()
    };
    assert_eq!(saved(&e, "ps2.puff.soft"), (Some(20.0), Some(20.0)));
    assert_eq!(saved(&e, "ps2.sip.soft"), (None, None));
    e.set("ps2.puff.soft", Some(25.0), &p).unwrap();
    e.set("joy.dz", None, &p).unwrap();
    e.set("joy.invx", Some(1.0), &p).unwrap();
    // The saved state does not move until it is saved: the UI marks what differs and can undo it.
    assert_eq!(saved(&e, "ps2.puff.soft"), (Some(25.0), Some(20.0)));
    assert_eq!(saved(&e, "joy.dz"), (None, Some(0.1)));
    assert_eq!(saved(&e, "joy.invx"), (Some(1.0), None));
    e.clear();
    assert_eq!(saved(&e, "ps2.puff.soft"), (Some(25.0), Some(25.0)));
    assert_eq!(saved(&e, "joy.dz"), (None, None));
}

#[test]
fn set_thresholds_changes_the_whole_chain_or_changes_nothing() {
    let p = without_prefs();
    let mut e = AdvancedEditing::new();
    // A chain that can only be satisfied by changing several at once: factory 4/8/40/70.
    let values = AdvancedThresholds {
        release: Some(50.0),
        soft: Some(60.0),
        hard: Some(80.0),
        max: Some(90.0),
    };
    // One by one it would not be possible (the soft 60 would exceed the hard 40).
    assert!(e.set("ps2.puff.soft", Some(60.0), &p).is_err());
    e.set_thresholds(2, Direction::Puff, &values, &p).unwrap();
    for (k, v) in [
        ("release", 50.0),
        ("soft", 60.0),
        ("hard", 80.0),
        ("max", 90.0),
    ] {
        assert_eq!(e.own_value(&format!("ps2.puff.{k}")), Some(v), "{k}");
    }
    // The other direction and the other sensors are not touched.
    assert_eq!(e.own_value("ps2.sip.soft"), None);
    assert_eq!(e.own_value("ps1.puff.soft"), None);

    // All or nothing: with a value that leaves the effective chain wrong, none changes.
    let before = e.clone();
    let bad = AdvancedThresholds {
        soft: Some(10.0),
        hard: Some(10.0),
        ..AdvancedThresholds::default()
    };
    let err = e.set_thresholds(2, Direction::Puff, &bad, &p).unwrap_err();
    assert!(matches!(err, ProfileError::Order(_)), "{err:?}");
    assert_eq!(e, before);
    // One out of range does not either, even if the others are valid.
    let outside = AdvancedThresholds {
        soft: Some(10.0),
        max: Some(101.0),
        ..AdvancedThresholds::default()
    };
    let err = e
        .set_thresholds(3, Direction::Sip, &outside, &p)
        .unwrap_err();
    assert!(
        matches!(err, ProfileError::SettingOutOfRange { .. }),
        "{err:?}"
    );
    assert_eq!(e, before);
    // Only those stated change, and the chain is checked whole with the effective values that remain.
    let only = AdvancedThresholds {
        max: Some(95.0),
        ..AdvancedThresholds::default()
    };
    e.set_thresholds(2, Direction::Puff, &only, &p).unwrap();
    assert_eq!(e.own_value("ps2.puff.max"), Some(95.0));
    assert_eq!(e.own_value("ps2.puff.soft"), Some(60.0));
    // Asking for what is already there does not make it dirty.
    let mut clean = with(&[("ps2.puff.soft", "20")]);
    clean
        .set_thresholds(
            2,
            Direction::Puff,
            &AdvancedThresholds {
                soft: Some(20.0),
                ..AdvancedThresholds::default()
            },
            &p,
        )
        .unwrap();
    assert!(!clean.is_dirty());
}

#[test]
fn set_thresholds_checks_the_whole_chain_with_the_general_values() {
    // Soft 30, hard 50, maximum 80 in prefs.csv: the general release is 15.
    let p = prefs(&[
        ("sip_puff_threshold_soft", 30),
        ("sip_puff_threshold", 50),
        ("sip_puff_maximum", 80),
    ]);
    let mut e = AdvancedEditing::new();
    // Lowering only the own hard threshold below the general soft is not valid.
    let only = AdvancedThresholds {
        hard: Some(20.0),
        ..AdvancedThresholds::default()
    };
    assert!(e.set_thresholds(1, Direction::Puff, &only, &p).is_err());
    // Lowering the soft and the hard without the release leaves the general release (15) above the own soft:
    // the effective chain is wrong, and it says which.
    let without_release = AdvancedThresholds {
        soft: Some(10.0),
        hard: Some(20.0),
        ..AdvancedThresholds::default()
    };
    let err = e
        .set_thresholds(1, Direction::Puff, &without_release, &p)
        .unwrap_err()
        .to_string();
    assert!(err.contains("release threshold"), "{err}");
    assert!(!e.is_dirty());
    // With the release, all at once, it is.
    let complete = AdvancedThresholds {
        release: Some(5.0),
        ..without_release
    };
    e.set_thresholds(1, Direction::Puff, &complete, &p).unwrap();
    assert_eq!(e.effective_value("ps1.puff.soft", &p), Some(10.0));
    assert!(e.order_problems(&p).is_empty());
}

#[test]
fn set_thresholds_rejects_a_sensor_that_does_not_exist_and_an_empty_request() {
    let p = without_prefs();
    let mut e = AdvancedEditing::new();
    let v = AdvancedThresholds {
        soft: Some(10.0),
        ..AdvancedThresholds::default()
    };
    for sensor in [0, 5, 9, 255] {
        let err = e
            .set_thresholds(sensor, Direction::Puff, &v, &p)
            .unwrap_err();
        assert!(matches!(err, ProfileError::InvalidSetting(_)), "{err:?}");
        assert!(err.to_string().contains("sensor"), "{err}");
    }
    let err = e
        .set_thresholds(1, Direction::Puff, &AdvancedThresholds::default(), &p)
        .unwrap_err();
    assert!(err.to_string().contains("no value"), "{err}");
    for value in [f64::NAN, f64::INFINITY] {
        let bad = AdvancedThresholds {
            soft: Some(value),
            ..AdvancedThresholds::default()
        };
        assert!(e.set_thresholds(1, Direction::Puff, &bad, &p).is_err());
    }
    assert!(!e.is_dirty());
}

#[test]
fn reset_by_scope_a_value_a_group_or_everything() {
    let p = without_prefs();
    let mut e = with(&[
        ("ps1.fs", "1"),
        ("ps2.puff.soft", "20"),
        ("joy.dz", "0.1"),
        ("az.n", "100"),
    ]);
    // A value.
    e.reset(&ResetScope::Key("PS2.puff.soft".into()), &p)
        .unwrap();
    assert_eq!(e.own_value("ps2.puff.soft"), None);
    assert_eq!(e.own_value("ps1.fs"), Some(1.0));
    // An unknown value gives an error.
    assert!(matches!(
        e.reset(&ResetScope::Key("led0.on".into()), &p),
        Err(ProfileError::UnknownPreference(_))
    ));
    // A group.
    e.reset(&ResetScope::Group(Group::Sensor { n: 1 }), &p)
        .unwrap();
    assert_eq!(e.own_value("ps1.fs"), None);
    assert_eq!(e.own_value("joy.dz"), Some(0.1));
    // Everything: removes all the own values.
    e.reset(&ResetScope::All(true), &p).unwrap();
    assert_eq!(e.defined(), 0);
    assert!(e.is_dirty(), "it is a change from what was saved");
    e.discard();
    assert_eq!(e.own_value("joy.dz"), Some(0.1));
    // `all: false` is not a valid request.
    assert!(matches!(
        e.reset(&ResetScope::All(false), &p),
        Err(ProfileError::InvalidSetting(_))
    ));
}

#[test]
fn resetting_a_value_by_scope_respects_the_order_and_a_nonexistent_sensor_is_an_error() {
    let p = without_prefs();
    let mut e = with(&[("ps2.puff.release", "30"), ("ps2.puff.soft", "35")]);
    // Resetting the soft leaves it at 8, below the own release (30).
    let err = e
        .reset(&ResetScope::Key("ps2.puff.soft".into()), &p)
        .unwrap_err();
    assert!(matches!(err, ProfileError::Order(_)), "{err:?}");
    assert_eq!(e.own_value("ps2.puff.soft"), Some(35.0));
    // A group that does not exist, and the ones that do.
    for n in [0, 5, 200] {
        let err = e
            .reset(&ResetScope::Group(Group::Sensor { n }), &p)
            .unwrap_err();
        assert!(matches!(err, ProfileError::InvalidSetting(_)), "{err:?}");
        assert!(err.to_string().contains("sensor"), "{err}");
    }
    e.reset(&ResetScope::Group(Group::Sensor { n: 2 }), &p)
        .unwrap();
    assert_eq!(e.defined(), 0);
    // In JSON, with one key per variant: `{"group":…}`, `{"key":…}`, `{"all":true}`.
    use serde_json::json;
    assert_eq!(
        serde_json::from_value::<ResetScope>(json!({"group": {"kind": "sensor", "n": 2}})).unwrap(),
        ResetScope::Group(Group::Sensor { n: 2 })
    );
    assert_eq!(
        serde_json::from_value::<ResetScope>(json!({"key": "ps1.puff.soft"})).unwrap(),
        ResetScope::Key("ps1.puff.soft".into())
    );
    assert_eq!(
        serde_json::from_value::<ResetScope>(json!({"all": true})).unwrap(),
        ResetScope::All(true)
    );
    for bad in [
        json!({}),
        json!({"nothing": 1}),
        json!("all"),
        json!({"all": "si"}),
    ] {
        assert!(serde_json::from_value::<ResetScope>(bad).is_err());
    }
}

#[test]
fn a_fraction_in_a_threshold_is_warned_about_but_loaded() {
    let (e, report) = read(
        "ps2.puff.soft,0.12,%,x\nps2.puff.hard,\"0,5\",%,x\nps2.puff.max,75,%,x\nps2.sip.release,0,%,x\nps1.hyst,0.5,%,x\n",
    );
    // They load all the same (0.12 % is a possible value)...
    assert_eq!(e.own_value("ps2.puff.soft"), Some(0.12));
    assert_eq!(e.own_value("ps2.puff.hard"), Some(0.5));
    assert!(report.errors.is_empty(), "{report:?}");
    // ...but the thresholds strictly between 0 and 1 are warned about (not 0, nor the hysteresis).
    let keys: Vec<&str> = report.warnings.iter().map(|f| f.key.as_str()).collect();
    assert_eq!(keys, ["ps2.puff.soft", "ps2.puff.hard"]);
    assert_eq!(
        report.warnings[0].reason(),
        "looks like a fraction (0.12) and not a percentage (12)"
    );
    assert_eq!(
        report.warnings[1].reason(),
        "looks like a fraction (0.5) and not a percentage (50)"
    );
    assert_eq!(report.warnings[0].row, FIRST_ROW);
}

#[test]
fn an_integer_with_a_thousands_separator_is_an_error_with_a_clear_message() {
    let (e, report) = read(
        "ps2.puff.delay,\"1,000\",ms,x\nps2.sip.delay,1.300,ms,x\naz.n,\"10,000\",,x\naz.ms,\"2,500\",ms,x\nps1.puff.delay,1300,ms,x\npfake,1,,\nps3.puff.soft,\"1,000\",%,x\n",
    );
    // An integer with a comma or point and three digits after it is ambiguous (a thousand, or one with three decimals?):
    // it is never read as 1.
    for k in ["ps2.puff.delay", "ps2.sip.delay", "az.n", "az.ms"] {
        assert_eq!(e.own_value(k), None, "{k}");
        let f = report.errors.iter().find(|f| f.key == k).unwrap();
        assert!(
            f.reason().contains("ambiguous") && f.reason().contains("without separators"),
            "{k}: {}",
            f.reason()
        );
    }
    assert_eq!(
        report
            .errors
            .iter()
            .find(|f| f.key == "ps2.puff.delay")
            .unwrap()
            .reason(),
        "\"1,000\" is ambiguous in \"Soft delay for puff on the center tube\": it is not known whether it is a thousand or one with three decimals; write it without separators (1000)"
    );
    // No separator, fine. And a normal decimal in a decimal column is not ambiguous.
    assert_eq!(e.own_value("ps1.puff.delay"), Some(1300.0));
    assert_eq!(
        e.own_value("ps3.puff.soft"),
        Some(1.0),
        "decimal: 1,000 is 1"
    );
}

#[test]
fn with_four_or_more_digits_after_the_separator_it_is_not_a_thousands_number_nor_ambiguous() {
    // Thousands are grouped in threes: after "100," only three digits fit to be a "hundred thousand". "100,0000"
    // (four) cannot be one, so it is not ambiguous: it is read as what it is, 100 with four decimals (an integer).
    let (e, report) = read(
        "az.n,\"100,0000\",samples,x
az.maxdev,2.00000,counts,x
az.band,\"5,0000000\",counts,x
az.step,\"1,000,0000\",counts,x
",
    );
    assert_eq!(e.own_value("az.n"), Some(100.0));
    assert_eq!(e.own_value("az.maxdev"), Some(2.0));
    assert_eq!(e.own_value("az.band"), Some(5.0));
    // With a group of three and another of four it is not a number with thousands either; it is text that is not understood, and it says so.
    assert_eq!(e.own_value("az.step"), None);
    // The reasons as the log writes them (Rust still writes that text: phase 6 puts it in English).
    let errors_: Vec<(String, String)> = report
        .errors
        .iter()
        .map(|f| (f.key.clone(), f.reason()))
        .collect();
    let errors: Vec<(&str, &str)> = errors_
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    assert_eq!(
        errors,
        [(
            "az.step",
            "\"1,000,0000\" is not a number (in \"Maximum re-zero step\")"
        )],
        "{report:?}"
    );
}

// ------------------------------------------------------- the effective soft threshold does not go below 2

#[test]
fn the_effective_soft_of_a_direction_does_not_go_below_2() {
    let p = without_prefs();
    // With the release explicitly at 0 the order would hold (0 + 1 <= 1), but the firmware sets the release at half
    // the soft threshold and cannot satisfy it: it is rejected just like a bad order.
    let mut e = AdvancedEditing::new();
    e.set("ps1.puff.release", Some(0.0), &p).unwrap();
    for soft in [0.0, 1.0, 1.5] {
        let err = e.set("ps1.puff.soft", Some(soft), &p).unwrap_err();
        assert!(matches!(err, ProfileError::Order(_)), "{soft}: {err:?}");
    }
    let t = e
        .set("ps1.puff.soft", Some(1.0), &p)
        .unwrap_err()
        .to_string();
    assert_eq!(
        t,
        "The soft threshold for puff on the left tube (1 %) must be 2 % or more: the release is half of the soft one and needs a point of margin below it"
    );
    assert_eq!(e.own_value("ps1.puff.soft"), None, "it changes nothing");
    // 2 is already valid (with the release at 0 there are 2 points of margin).
    e.set("ps1.puff.soft", Some(2.0), &p).unwrap();
    // The sip is independent and is checked the same way.
    e.set("ps2.sip.release", Some(0.0), &p).unwrap();
    let t = e
        .set("ps2.sip.soft", Some(1.0), &p)
        .unwrap_err()
        .to_string();
    assert!(
        t.starts_with("The soft threshold for sip on the center tube (1 %)"),
        "{t}"
    );
}

#[test]
fn set_thresholds_respects_the_soft_minimum() {
    let p = without_prefs();
    let mut e = AdvancedEditing::new();
    // A chain that by order would be fine (0 < 1 < 10 < 50) but with a soft threshold of 1 %.
    let bad = AdvancedThresholds {
        release: Some(0.0),
        soft: Some(1.0),
        hard: Some(10.0),
        max: Some(50.0),
    };
    let err = e.set_thresholds(3, Direction::Sip, &bad, &p).unwrap_err();
    assert!(matches!(err, ProfileError::Order(_)), "{err:?}");
    assert!(err.to_string().contains("2 % or more"), "{err}");
    assert_eq!(e.defined(), 0, "all or nothing");
    let good = AdvancedThresholds {
        soft: Some(2.0),
        ..bad
    };
    e.set_thresholds(3, Direction::Sip, &good, &p).unwrap();
    assert_eq!(e.own_value("ps3.sip.soft"), Some(2.0));
}

#[test]
fn the_soft_minimum_shows_up_in_the_problems_and_in_check_order() {
    let p = without_prefs();
    // A file that arrives with a soft threshold of 1 % (the read does not judge it): the order problems see it,
    // and `check_order` (what "Save" and the import check) rejects it.
    let e = with(&[("ps4.puff.release", "0"), ("ps4.puff.soft", "1")]);
    let problems = e.order_problems(&p);
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert!(
        problems[0].starts_with("The soft threshold for puff on the side tube (1 %)"),
        "{problems:?}"
    );
    assert!(matches!(e.check_order(&p), Err(ProfileError::Order(_))));
    // With the soft threshold at 2 everything is fine.
    let e = with(&[("ps4.puff.release", "0"), ("ps4.puff.soft", "2")]);
    assert!(e.order_problems(&p).is_empty());
    // Factory and with valid general values nothing comes out either.
    assert!(AdvancedEditing::new().order_problems(&p).is_empty());
    assert!(
        AdvancedEditing::new()
            .order_problems(&prefs(&[("sip_puff_threshold_soft", 5)]))
            .is_empty()
    );
}

#[test]
fn a_soft_that_was_already_wrong_is_fixed_step_by_step() {
    // Same as the order: only what the change moves is checked. With a 1 % that came from a file, touching the
    // release is not rejected because of the soft threshold (it does not move it), and raising the soft to 2 is accepted.
    let p = without_prefs();
    let mut e = with(&[("ps1.puff.release", "0"), ("ps1.puff.soft", "1")]);
    e.set("ps1.puff.hard", Some(30.0), &p).unwrap();
    e.set("ps1.puff.soft", Some(2.0), &p).unwrap();
    assert!(e.order_problems(&p).is_empty());
}

// ------------------------------------------- a `null` is not "not given" in the all-at-once thresholds

#[test]
fn the_thresholds_at_once_are_read_from_json_and_a_null_is_an_error() {
    // Only the keys that are present: the rest is not touched.
    let u: AdvancedThresholds = serde_json::from_str(r#"{"soft":12,"hard":45}"#).unwrap();
    assert_eq!(
        (u.release, u.soft, u.hard, u.max),
        (None, Some(12.0), Some(45.0), None)
    );
    let empty: AdvancedThresholds = serde_json::from_str("{}").unwrap();
    assert_eq!(empty, AdvancedThresholds::default());
    // A `null` (what JSON.stringify writes for a NaN) is not read as "not given": it would apply only the rest.
    for bad in [
        r#"{"soft":null,"hard":45}"#,
        r#"{"release":null}"#,
        r#"{"max":null,"soft":10}"#,
        r#"{"hard":"45"}"#,
    ] {
        assert!(
            serde_json::from_str::<AdvancedThresholds>(bad).is_err(),
            "{bad}"
        );
    }
}

#[test]
fn the_thresholds_at_once_are_written_without_null_and_read_back() {
    // Before, `None` came out as `null`, which the read rejects: what is written has to be readable.
    let u = AdvancedThresholds {
        soft: Some(12.0),
        hard: Some(45.0),
        ..AdvancedThresholds::default()
    };
    let json = serde_json::to_string(&u).unwrap();
    assert_eq!(json, r#"{"soft":12.0,"hard":45.0}"#);
    assert!(!json.contains("null"), "{json}");
    assert_eq!(
        serde_json::from_str::<AdvancedThresholds>(&json).unwrap(),
        u
    );
    assert_eq!(
        serde_json::to_string(&AdvancedThresholds::default()).unwrap(),
        "{}"
    );
    let complete = AdvancedThresholds {
        release: Some(3.0),
        soft: Some(6.0),
        hard: Some(12.0),
        max: Some(60.0),
    };
    let json = serde_json::to_string(&complete).unwrap();
    assert_eq!(
        serde_json::from_str::<AdvancedThresholds>(&json).unwrap(),
        complete
    );
}

// ------------------------------------------------ "1.200" is a warning only where a thousand would fit

/// The warnings of a read, as `(key, reason)`.
fn notices_of(report: &profiles::AdvancedReport) -> Vec<(&str, &[profiles::AdvancedReason])> {
    report
        .warnings
        .iter()
        .map(|f| (f.key.as_str(), f.reasons.as_slice()))
        .collect()
}

#[test]
fn adc_counts_shaped_like_thousands_are_an_error_and_not_a_decimal_reading() {
    // `az.maxdev`, `az.band` and `az.step` have a range of several thousand (ADC counts): "1.200" can be 1.2 or
    // 1200 and it is not guessed. Before, they were read as decimals (1.2) with a warning; now they are integers, like `az.n` and
    // `az.ms`, and the row is an error: it is neither read nor counted as an own value.
    let (e, report) = read(
        "az.maxdev,\"1,200\",counts,x
az.band,\"1.200\",counts,x
az.step,\"2.500\",counts,x
joy.dz,0.250,,x
ps1.hyst,1.5,%,x
",
    );
    for k in ["az.maxdev", "az.band", "az.step"] {
        assert_eq!(e.own_value(k), None, "{k}");
    }
    // A decimal with a 0 in front and a one-digit one are not thousands, and are still read.
    assert_eq!(e.own_value("joy.dz"), Some(0.25));
    assert_eq!(e.own_value("ps1.hyst"), Some(1.5));
    // The reasons as the log writes them (Rust still writes that text: phase 6 puts it in English).
    let errors_: Vec<(String, String)> = report
        .errors
        .iter()
        .map(|f| (f.key.clone(), f.reason()))
        .collect();
    let errors: Vec<(&str, &str)> = errors_
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    assert_eq!(
        errors,
        [
            (
                "az.maxdev",
                "\"1,200\" is ambiguous in \"Maximum distance to the saved zero\": it is not known whether it is a thousand or one with three decimals; write it without separators (1200)"
            ),
            (
                "az.band",
                "\"1.200\" is ambiguous in \"Flat reading band\": it is not known whether it is a thousand or one with three decimals; write it without separators (1200)"
            ),
            (
                "az.step",
                "\"2.500\" is ambiguous in \"Maximum re-zero step\": it is not known whether it is a thousand or one with three decimals; write it without separators (2500)"
            ),
        ],
        "{report:?}"
    );
    // And there is no "was read as…" warning left: what is ambiguous is an error, not a read with a warning.
    assert!(notices_of(&report).is_empty(), "{report:?}");
}

#[test]
fn at_the_limit_of_the_adc_counts_range_it_is_still_an_error() {
    // 4.095 is 4095 (the maximum of the three) and 4.096 does not fit: both ways it is ambiguous, and it is not read as 4.095.
    let (e, report) = read(
        "az.maxdev,\"4.095\",counts,x
az.band,\"4,095\",counts,x
az.step,\"4.096\",counts,x
",
    );
    for k in ["az.maxdev", "az.band", "az.step"] {
        assert_eq!(e.own_value(k), None, "{k}");
    }
    assert_eq!(report.errors.len(), 3, "{report:?}");
    assert!(
        report
            .errors
            .iter()
            .all(|f| f.reason().contains("ambiguous")),
        "{report:?}"
    );
    assert!(notices_of(&report).is_empty(), "{report:?}");
}

#[test]
fn adc_counts_have_to_be_integers_in_the_sheet() {
    // A decimal ("120.5", "6,5", "0.5") is a row error with the same text as the rest of the integers, and the
    // preference goes back to its default. Integers, also written with ".0" or with an exponent, are valid.
    let (e, report) = read(
        "az.maxdev,120.5,counts,x
az.band,\"6,5\",counts,x
az.step,0.5,counts,x
",
    );
    for k in ["az.maxdev", "az.band", "az.step"] {
        assert_eq!(e.own_value(k), None, "{k}");
    }
    // The reasons as the log writes them (Rust still writes that text: phase 6 puts it in English).
    let errors_: Vec<(String, String)> = report
        .errors
        .iter()
        .map(|f| (f.key.clone(), f.reason()))
        .collect();
    let errors: Vec<(&str, &str)> = errors_
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    assert_eq!(
        errors,
        [
            (
                "az.maxdev",
                "\"Maximum distance to the saved zero\" must be a whole number"
            ),
            ("az.band", "\"Flat reading band\" must be a whole number"),
            ("az.step", "\"Maximum re-zero step\" must be a whole number"),
        ],
        "{report:?}"
    );
    let (e, report) = read(
        "az.maxdev,120.0,counts,x
az.band,6,counts,x
az.step,0,counts,x
",
    );
    assert_eq!(e.own_value("az.maxdev"), Some(120.0));
    assert_eq!(e.own_value("az.band"), Some(6.0));
    assert_eq!(e.own_value("az.step"), Some(0.0));
    assert!(report.errors.is_empty(), "{report:?}");
}

#[test]
fn no_decimal_parameter_reaches_a_thousand_so_the_thousands_shape_is_only_ambiguous_in_integers() {
    // The warning "was read as 1.2; if the value is 1200…" only made sense for a decimal with a range of several
    // thousand. Since the ADC counts are integers none is left: if one day a decimal that reaches
    // a thousand is added, the warning must come back (or it must be made an integer) before this test passes.
    for d in params() {
        if d.kind == ParamKind::Decimal {
            assert!(d.max < 1000.0, "{}: {}", d.key, d.max);
        }
    }
}

#[test]
fn a_value_shaped_like_thousands_does_not_warn_where_a_thousand_does_not_fit() {
    // `joy.expo` = 1.125 is written by the app itself (three decimals): on re-import it is not ambiguous, because
    // 1125 does not fit in 0.3-4. Same for the full scale (0.1-2 kPa) and the percentages (0-100): a thousand is not
    // possible, so there is nothing to warn about.
    let (e, report) = read(
        "joy.expo,1.125,exponente,x
joy.expo,\"1,125\",exponente,x
ps1.fs,\"1.200\",kPa,x
ps2.puff.hard,\"12.500\",%,x
ps2.sip.max,\"1,200\",%,x
",
    );
    assert_eq!(e.own_value("joy.expo"), Some(1.125));
    assert_eq!(e.own_value("ps1.fs"), Some(1.2));
    assert_eq!(e.own_value("ps2.puff.hard"), Some(12.5));
    assert_eq!(e.own_value("ps2.sip.max"), Some(1.2));
    // Only the repeated-key warning remains (`joy.expo` twice), which has nothing to do with thousands.
    assert_eq!(
        notices_of(&report),
        [("joy.expo", &[profiles::AdvancedReason::RepeatedKey][..])],
        "{report:?}"
    );
    assert!(report.errors.is_empty(), "{report:?}");
}

#[test]
fn what_the_app_writes_is_read_back_without_warnings() {
    // The round trip of settings with three decimals (what Excel shows as "1,125") warns about nothing.
    let mut ed = Editing::new(MINIMAL_PROFILE, None).unwrap();
    ed.edit_advanced(|a, g| a.set("joy.expo", Some(1.125), g))
        .unwrap();
    ed.edit_advanced(|a, g| a.set("ps1.fs", Some(1.2), g))
        .unwrap();
    let (_, report) = AdvancedEditing::from_profile(&ProfileFile::load(&ed.profile_csv()));
    assert!(report.warnings.is_empty(), "{report:?}");
    assert!(report.errors.is_empty(), "{report:?}");
}

/// Rows that belong to no sheet, after the blank line that closes the app's `Preferences` sheet: removing the
/// last advanced value removes the sheet, and only the sheet (up to its closing blank line).
#[test]
fn removing_the_app_sheet_keeps_the_rows_after_its_closing_blank_line() {
    let text = format!(
        "{MINIMAL_PROFILE}\nPreferences\n\nPreference,Value,Units,Description\nps1.puff.soft,12,,\n\nMy important note,,,\nAnother note,,,\n\nProfile Name,,Two\n\nXBox Outputs,Function,usb\nY,normal,lip\n"
    );
    let mut ed = Editing::new(&text, None).unwrap();
    ed.edit_advanced(|a, g| a.set("ps1.puff.soft", None, g))
        .unwrap();
    let csv = ed.profile_csv();
    let lines: Vec<&str> = csv.lines().collect();
    assert!(
        !lines
            .iter()
            .any(|l| l.starts_with("Preferences") || l.starts_with("ps1.puff.soft")),
        "{csv}"
    );
    let note = lines
        .iter()
        .position(|l| l.starts_with("My important note"))
        .unwrap_or_else(|| panic!("the note is gone:\n{csv}"));
    assert!(lines[note + 1].starts_with("Another note"), "{csv}");
    // The blank line that separated the first mode from the sheet now separates it from the notes.
    assert_eq!(lines[note - 1].trim_matches(','), "", "{csv}");
    assert!(
        lines[note - 2].starts_with("A,normal,mp_left_puff"),
        "{csv}"
    );
    assert!(
        lines.iter().any(|l| l.starts_with("Profile Name,,Two")),
        "{csv}"
    );
    assert!(lines.iter().any(|l| l.starts_with("Y,normal,lip")), "{csv}");
}
