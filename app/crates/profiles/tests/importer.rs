mod common;

use std::fs;

use common::{ALL_FITTED, PROFILE, canonical, excel_es};
use profiles::{Format, ProfileError, RowReason, export_profile, import_profile};
use protocol::{Capabilities, Fitted};
use qcm_config::{ProfileFile, export_xlsx};

/// First mode: two executable rows, a `toggle`, one on a sensor that is not mounted, one
/// with a tube combination (executed), one with a PlayStation output (converted to Xbox on import), a sequence, three mode settings (one
/// executed, one the controller does not run and one with its value out of range) and two rows that do nothing. Second
/// mode with one row.
const SEVERAL: &str = "QuadStick Configuration,Version 1.5,,Several\n\
Profile Name,,Mode one\n\
game.csv\n\
XBox Outputs,Function,usb,,,,,,,,,Action\n\
A,normal,mp_left_sip\n\
B,macro,mp_center_sip\n\
X,normal,mp_right_sip\n\
left_trigger,normal,mp_center_puff\n\
Y,normal,mp_left_center_sip\n\
circle,normal,mp_left_puff\n\
start,normal,lip\n\
back,normal,mp_left_sip_soft,mp_left_puff_soft\n\
,normal,mp_center_sip_soft\n\
dpad_N,normal\n\
sip_puff_threshold,,45\n\
enable_rumble,,1\n\
sip_puff_delay_soft,,50\n\
\n\
Profile Name,,Mode two\n\
\n\
XBox Outputs,Function,usb\n\
Y,normal,mp_left_sip\n";

fn fitted_ps_1_2() -> Fitted {
    Fitted {
        ps: [true, true, false, false],
        lip: true,
        joy: true,
        in_jack: false,
    }
}

fn writes(dir: &tempfile::TempDir, name: &str, bytes: &[u8]) -> std::path::PathBuf {
    let path = dir.path().join(name);
    fs::write(&path, bytes).unwrap();
    path
}

#[test]
fn import_reports() {
    let t = tempfile::tempdir().unwrap();
    let path = writes(&t, "several.csv", SEVERAL.as_bytes());
    let (text, report) = import_profile(&path, &Capabilities::v1(), &fitted_ps_1_2()).unwrap();

    // A single input per supported row (the sequences are not supported).
    let inputs = |v: &[profiles::ReportRow]| -> Vec<(String, String)> {
        v.iter()
            .map(|f| (f.inputs.join(" "), f.output.clone()))
            .collect()
    };
    assert_eq!(
        inputs(&report.modes[0].supported),
        [
            ("mp_left_sip".into(), "A".into()),
            ("mp_center_puff".into(), "left_trigger".into()),
            ("mp_left_center_sip".into(), "Y".into()),
            ("mp_left_puff".into(), "B".into()),
            ("lip".into(), "start".into()),
            ("45".into(), "sip_puff_threshold".into()),
        ]
    );
    assert!(report.modes[0].supported.iter().all(|f| f.reason.is_none()));

    let reason_of = |inputs: &[&str]| -> RowReason {
        report.modes[0]
            .unsupported
            .iter()
            .find(|f| f.inputs == inputs)
            .unwrap_or_else(|| panic!("{inputs:?} is not in unsupported"))
            .reason
            .clone()
            .expect("it carries a reason")
    };
    assert_eq!(
        reason_of(&["mp_center_sip"]),
        RowReason::UnsupportedFunction
    );
    assert_eq!(
        reason_of(&["mp_right_sip"]),
        RowReason::SensorNotFitted { sensor: 3 }
    );
    // `circle` arrives converted to `B`.
    assert_eq!(report.converted_to_xbox, 1);
    assert_eq!(
        reason_of(&["mp_left_sip_soft", "mp_left_puff_soft"]),
        RowReason::UnsupportedSequence
    );
    assert_eq!(reason_of(&["1"]), RowReason::UnsupportedSetting);
    assert_eq!(
        reason_of(&["50"]),
        RowReason::InvalidSettingValue {
            min: 100,
            max: 3000
        }
    );
    assert_eq!(
        report.modes[0].unsupported.len(),
        5,
        "{:?}",
        report.modes[0].unsupported
    );

    // The second mode is kept and reported on its own, like the first.
    assert_eq!(report.modes.len(), 2);
    assert_eq!(report.modes[1].n, 2);
    assert_eq!(report.modes[1].name.as_deref(), Some("Mode two"));

    // The rows are those of the returned text, which is the one that gets saved.
    for f in report
        .modes
        .iter()
        .flat_map(|m| m.supported.iter().chain(&m.unsupported))
    {
        let row = ProfileFile::load(&text).grid[f.row - 1].clone();
        assert_eq!(row[0], f.output, "row {}", f.row);
    }
    // And it is returned whole: nothing that is not executed gets lost.
    let doc = ProfileFile::load(&text).document;
    assert_eq!(doc.sheets.len(), 2);
    assert_eq!(doc.sheets[0].bindings.len(), 13);
}

#[test]
fn with_the_sensor_fitted_the_row_becomes_supported() {
    let t = tempfile::tempdir().unwrap();
    let path = writes(&t, "several.csv", SEVERAL.as_bytes());
    let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(
        report.modes[0]
            .supported
            .iter()
            .any(|f| f.inputs == ["mp_right_sip"])
    );
    assert!(
        !report.modes[0]
            .unsupported
            .iter()
            .any(|f| f.inputs == ["mp_right_sip"])
    );
    // Without the lip sensor.
    let without_lip = Fitted {
        lip: false,
        ..ALL_FITTED
    };
    let (_, report) = import_profile(&path, &Capabilities::v1(), &without_lip).unwrap();
    let lip = report.modes[0]
        .unsupported
        .iter()
        .find(|f| f.inputs == ["lip"])
        .unwrap();
    assert_eq!(lip.reason.clone(), Some(RowReason::LipNotFitted));
    // Without the joystick.
    let csv = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\nleft_joy_left,normal,left\n";
    let path = writes(&t, "joy.csv", csv.as_bytes());
    let without_joy = Fitted {
        joy: false,
        in_jack: false,
        ..ALL_FITTED
    };
    let (_, report) = import_profile(&path, &Capabilities::v1(), &without_joy).unwrap();
    assert_eq!(
        report.modes[0].unsupported[0].reason.clone(),
        Some(RowReason::JoystickNotFitted)
    );
}

#[test]
fn import_xlsx() {
    let t = tempfile::tempdir().unwrap();
    let canon = canonical(PROFILE);
    let bytes = export_xlsx(&ProfileFile::load(&canon)).unwrap();
    let path = writes(&t, "profile.xlsx", &bytes);
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert_eq!(text, canon);
    assert_eq!(report.modes[0].supported.len(), 3);
    assert_eq!(report.modes.len(), 2);
    assert_eq!(report.modes[1].name.as_deref(), Some("Mode two"));

    // The extension is recognised case-insensitively.
    let path = writes(&t, "PROFILE.XLSX", &bytes);
    assert_eq!(
        import_profile(&path, &Capabilities::v1(), &ALL_FITTED)
            .unwrap()
            .0,
        canon
    );
}

#[test]
fn import_a_csv_from_spanish_excel() {
    let t = tempfile::tempdir().unwrap();
    let path = writes(&t, "es.csv", &excel_es(PROFILE));
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert_eq!(text, canonical(PROFILE));
    assert_eq!(report.modes[0].supported.len(), 3);
}

#[test]
fn import_adds_the_header_and_numbers_the_rows_of_the_returned_text() {
    let t = tempfile::tempdir().unwrap();
    // Without the version line: the saved text carries one more.
    let without_header = "Profile Name,,Mode\nf.csv\nXBox Outputs,Function,usb\nA,normal,lip\n";
    let path = writes(&t, "without.csv", without_header.as_bytes());
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(text.starts_with("QuadStick Configuration,Version 1.5,"));
    assert_eq!(report.modes[0].supported[0].row, 5);
    assert_eq!(ProfileFile::load(&text).grid[4][0], "A");
}

#[test]
fn import_brings_the_validators_problems() {
    let t = tempfile::tempdir().unwrap();
    let csv = "Profile Name,,M\nf.csv\nXBox Outputs,Function,usb\nmade_up_output,normal,lip\n";
    let path = writes(&t, "p.csv", csv.as_bytes());
    let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    // As a code, with the row and without qcm-config's English: the screen writes the sentence (phase 5 R2).
    let p = report
        .problems
        .iter()
        .find(|p| !p.is_error && p.cell == "A5")
        .unwrap_or_else(|| panic!("{:?}", report.problems));
    assert_eq!(p.row, Some(5));
    assert_eq!(p.code, profiles::ProblemCode::UnknownOutput);
}

#[test]
fn import_rejects_what_is_not_a_profile() {
    let t = tempfile::tempdir().unwrap();
    let caps = Capabilities::v1();
    for (name, bytes) in [
        ("a.csv", b"hello,this,is,not,a,profile\n1,2,3\n".as_slice()),
        ("b.csv", b"".as_slice()),
        (
            "c.csv",
            b"Preferences,,,,\nprefs.csv\nPreference,Value\nx,1\n".as_slice(),
        ),
        ("d.xlsx", b"this is not a zip".as_slice()),
        ("e.xlsx", b"PK\x03\x04garbage".as_slice()),
        ("f.txt", PROFILE.as_bytes()),
        ("no_extension", PROFILE.as_bytes()),
    ] {
        let path = writes(&t, name, bytes);
        assert!(
            import_profile(&path, &caps, &ALL_FITTED).is_err(),
            "{name} should be an error"
        );
    }
    assert!(matches!(
        import_profile(&t.path().join("missing.csv"), &caps, &ALL_FITTED),
        Err(ProfileError::Io(_))
    ));
    assert!(matches!(
        import_profile(&writes(&t, "g.txt", b"x"), &caps, &ALL_FITTED),
        Err(ProfileError::UnsupportedFormat(_))
    ));
}

#[test]
fn import_does_not_panic_on_garbage() {
    let t = tempfile::tempdir().unwrap();
    let caps = Capabilities::v1();
    let mut state = 0xdead_beef_u32;
    for i in 0..60 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let len = (state % 400) as usize;
        let mut bytes = Vec::with_capacity(len);
        if i % 3 == 0 {
            bytes.extend_from_slice(b"PK\x03\x04");
        }
        for _ in 0..len {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            bytes.push((state >> 16) as u8);
        }
        for name in ["x.csv", "x.xlsx"] {
            let path = writes(&t, name, &bytes);
            let _ = import_profile(&path, &caps, &ALL_FITTED);
        }
    }
    // And malformed pieces of profile text.
    for cut in (0..PROFILE.len()).step_by(7) {
        let path = writes(&t, "cut.csv", &PROFILE.as_bytes()[..cut]);
        let _ = import_profile(&path, &caps, &ALL_FITTED);
    }
}

#[test]
fn export_csv_writes_the_text_as_is() {
    let t = tempfile::tempdir().unwrap();
    let canon = canonical(PROFILE);
    let path = t.path().join("outside.csv");
    export_profile(&canon, &path, Format::Csv).unwrap();
    assert_eq!(fs::read(&path).unwrap(), canon.as_bytes());
    // No write leftovers.
    let leftovers: Vec<_> = fs::read_dir(t.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(leftovers, ["outside.csv"]);
}

#[test]
fn an_exported_xlsx_is_imported_back_the_same() {
    let t = tempfile::tempdir().unwrap();
    let canon = canonical(PROFILE);
    let path = t.path().join("outside.xlsx");
    export_profile(&canon, &path, Format::Xlsx).unwrap();
    assert!(fs::read(&path).unwrap().starts_with(b"PK"));
    let (text, _) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert_eq!(text, canon);
}

#[test]
fn exporting_to_a_folder_that_does_not_exist_is_an_error() {
    let t = tempfile::tempdir().unwrap();
    let path = t.path().join("not").join("there").join("x.csv");
    assert!(export_profile("x", &path, Format::Csv).is_err());
}

#[test]
fn import_fixes_the_header_in_lower_case_and_with_accents() {
    // A case that required reading `normalize_for_device_csv` carefully (it cuts the header text
    // by bytes): the profile name contains letters that take more than one byte.
    let t = tempfile::tempdir().unwrap();
    let csv = "quadstick configuration,Version 1.5,,Ñandú Ωmega\nProfile Name,,Mode\nf.csv\nXBox Outputs,Function,usb\nA,normal,lip\n";
    let path = writes(&t, "min.csv", csv.as_bytes());
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(
        text.starts_with("QuadStick Configuration,Version 1.5,,Ñandú Ωmega\r\n"),
        "{text}"
    );
    assert_eq!(report.modes[0].supported.len(), 1);
    // And with a header so odd that it is no header at all.
    let csv = "\u{212a}uadStick Configuration,Version 1.5\nProfile Name,,Mode\nf.csv\nXBox Outputs,Function,usb\nA,normal,lip\n";
    let path = writes(&t, "odd.csv", csv.as_bytes());
    let _ = import_profile(&path, &Capabilities::v1(), &ALL_FITTED);
}

#[test]
fn an_advanced_settings_file_in_the_old_format_is_a_file_that_is_not_a_profile() {
    // The `perfil_avanzado.csv` of earlier versions is no longer anything special (advanced settings
    // go in the profile): imported as a profile, it gives the usual error of a file without a "Profile" sheet.
    let t = tempfile::tempdir().unwrap();
    let legacy = "Configurador,Version 1
Advanced,,,,
perfil_avanzado.csv,,,,
Parameter,Value,Units,Description,
ps2.puff.soft,20,%,x
";
    let path = writes(&t, "a.csv", legacy.as_bytes());
    let err = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap_err();
    assert!(matches!(err, ProfileError::UnreadableProfile(_)), "{err:?}");
    assert!(err.to_string().contains("\"Profile\" sheet"), "{err}");
}

/// An `.xlsx` whose CSV is larger than the limit of a profile text (1 MiB, the same as a `.csv`): the workbook is
/// within its own limits (bytes and rows), but the text it produces is not, and it is refused like a large `.csv`.
#[test]
fn an_xlsx_whose_csv_is_too_large_is_refused() {
    let mut csv = String::from(
        "QuadStick Configuration,Version 1.5,,Large\nProfile Name,,Mode one\nlarge.csv\nXBox Outputs,Function,usb,,,,,,,,Notes\n",
    );
    for i in 0..15_000 {
        csv.push_str(&format!(
            "A,normal,mp_left_puff,,,,,,,,note {i:05} with filler text to make it heavy\n"
        ));
    }
    assert!(csv.len() > 1024 * 1024, "{}", csv.len());
    let t = tempfile::tempdir().unwrap();
    let bytes = export_xlsx(&ProfileFile::load(&csv)).unwrap();
    let path = writes(&t, "large.xlsx", &bytes);
    match import_profile(&path, &Capabilities::v1(), &ALL_FITTED) {
        Err(ProfileError::TooLarge { max }) => assert_eq!(max, 1024 * 1024),
        other => panic!(
            "expected TooLarge, got {:?}",
            other.map(|(text, _)| text.len())
        ),
    }
}

const THREE_MODES: &str = "QuadStick Configuration\r\nProfile Name,,One\r\nf.csv\r\nXBox Outputs,Function,usb\r\nA,normal,lip\r\n\r\nProfile Name,,Two\r\n\r\nXBox Outputs,Function,usb\r\nB,macro,mp_left_sip\r\nX,normal,mp_left_puff\r\n\r\nProfile Name,,Three\r\n\r\nXBox Outputs,Function,usb\r\nY,normal,lip\r\n";

#[test]
fn the_report_has_every_mode() {
    let t = tempfile::tempdir().unwrap();
    let path = writes(&t, "three.csv", THREE_MODES.as_bytes());
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert_eq!(report.modes.len(), 3);
    assert_eq!(
        report.modes.iter().map(|m| m.n).collect::<Vec<_>>(),
        [1, 2, 3]
    );
    assert_eq!(
        report
            .modes
            .iter()
            .map(|m| m.name.clone())
            .collect::<Vec<_>>(),
        [Some("One".into()), Some("Two".into()), Some("Three".into())]
    );
    let two = &report.modes[1];
    assert_eq!(two.unsupported.len(), 1);
    assert_eq!(two.unsupported[0].inputs, ["mp_left_sip"]);
    assert_eq!(
        two.unsupported[0].reason,
        Some(RowReason::UnsupportedFunction)
    );
    assert_eq!(two.supported.len(), 1);
    assert_eq!(report.modes[2].supported.len(), 1);
    // The row numbers are those of the returned text.
    let grid = ProfileFile::load(&text).grid;
    for m in &report.modes {
        for f in m.supported.iter().chain(&m.unsupported) {
            assert_eq!(grid[f.row - 1][0], f.output, "row {}", f.row);
        }
    }
}

#[test]
fn a_bluetooth_mode_is_reported_with_its_state() {
    let t = tempfile::tempdir().unwrap();
    let csv = THREE_MODES.replacen("Function,usb\r\nB,", "Function,bluetooth\r\nB,", 1);
    let path = writes(&t, "bt.csv", csv.as_bytes());
    let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    let two = &report.modes[1];
    assert_eq!(
        two.state,
        profiles::ModeState::NotUsb {
            channel: "bluetooth".into()
        }
    );
    assert!(two.supported.is_empty());
    assert_eq!(two.unsupported.len(), 2);
    assert!(
        two.unsupported
            .iter()
            .all(|f| f.reason == Some(RowReason::ModeNotUsb))
    );
    assert_eq!(report.modes[0].state, profiles::ModeState::Runs);
}

#[test]
fn a_profile_the_controller_would_not_use_says_so() {
    let t = tempfile::tempdir().unwrap();
    let path = writes(&t, "ok.csv", THREE_MODES.as_bytes());
    let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(!report.uses_factory_profile);
    let csv = THREE_MODES.replacen("Function,usb", "Function,bluetooth", 1);
    let path = writes(&t, "bt1.csv", csv.as_bytes());
    let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(report.uses_factory_profile);
}
