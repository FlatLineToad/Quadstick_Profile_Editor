//! Contract of the rows with the firmware (exhaustive review): a row the app considers
//! **accepted** must be a row the firmware executes with the text that is sent to it, and vice versa.
//!
//! The firmware reads each cell with `split`/`trim` from `firmware/core/qs_csv.c` (it cuts the cell at 63 bytes and then
//! trims **only** spaces and tabs from the edges) and decides the function with `function_is_normal` from
//! `qs_run.c` (its first word, **up to a space or a tab**; only `normal`, in that lower case, or the
//! empty cell, is executed). Rust's `str::split_whitespace` cuts at any Unicode space (U+00A0, U+3000,
//! the vertical tab...), so a cell `normal<U+00A0>300` came out accepted in the view and the firmware
//! skipped the row.
//!
//! Two tests:
//!
//! - `the_function_is_cut_only_at_space_and_tab` and `the_editor_view_...`: they always run. They pin down the
//!   ten Unicode separators that V1 enumerated, plus those that cover the rest of the families.
//! - `what_the_app_supports_is_what_the_firmware_runs`: compiles the REAL firmware reader
//!   (`firmware/core/*.c` with the `c_driver/qs_load_driver.c` harness) and compares, case by case, the rows the app says
//!   it executes and skips against `n_rows` and `skipped` from `qs_load`. It needs a C compiler (`cc`, `gcc`,
//!   `clang`, or MSVC from Visual Studio, found with `vswhere`). **Without a compiler it is skipped WITH A WARNING** (in
//!   the test output, which `cargo test -- --nocapture` shows); with `QUAD_REQUIRE_C_COMPILER=1` a missing
//!   compiler is a failure, for continuous integration.
//! - `each_mode_says_what_the_firmware_does`: the same, mode by mode, with profiles of several modes (channels, more than
//!   16 modes, more than 128 rows, a mode the firmware ends early, mode 1 not for USB): what the app says of every mode
//!   against `n_modes`, `ignored_modes` and `mode_n[]` of `qs_load` (spec `2026-11-13-revision-por-modos` §6). And
//!   `the_limits_are_the_firmware_ones` pins `MAX_MODES` and `MAX_ROWS_PER_MODE` to `qs_run.h`.
//! - `factory_profiles_say_mode_by_mode_what_the_firmware_does`: the same comparison over the QuadStick factory profiles.
//!   They are third-party content and are not in the repository, so the test is `#[ignore]`: run it with
//!   `cargo test -p profiles --test firmware_contract -- --ignored factory_profiles` and the profiles in
//!   `QUAD_FACTORY_PROFILES` (default `%LOCALAPPDATA%\quad-build\perfiles-qs\csv`).

mod common;

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use common::ALL_FITTED;
use profiles::{
    Editing, ImportReport, MAX_MODES, MAX_ROWS_PER_MODE, ModeReport, ModeState, ProblemCode,
    ProfileError, ReportRow, RowReason, UnreadableReason, import_profile,
};
use protocol::Capabilities;

/// A one-mode profile with a single row.
fn profile(output: &str, function: &str, input: &str) -> String {
    format!(
        "QuadStick Configuration,Version 1.5,,Test\n\
         Profile Name,,Mode one\n\
         test.csv\n\
         XBox Outputs,Function,usb\n\
         {output},{function},{input}\n"
    )
}

/// What the app says about the row: `Some(true)` accepted, `Some(false)` not accepted, `None` if it does not read it. And the
/// text that would be saved (the one that reaches the controller).
fn imported(output: &str, function: &str, input: &str) -> Option<(bool, String)> {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.csv");
    fs::write(&path, profile(output, function, input)).unwrap();
    let (text, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).ok()?;
    match (
        report.modes[0].supported.len(),
        report.modes[0].unsupported.len(),
    ) {
        (1, 0) => Some((true, text)),
        (0, 1) => Some((false, text)),
        _ => None,
    }
}

/// What the editor view says about the `mp_center_puff` row.
fn supported_in_view(output: &str, function: &str) -> bool {
    let e = Editing::new(&profile(output, function, "mp_center_puff"), None)
        .unwrap_or_else(|err| panic!("the profile with {function:?} does not open: {err}"));
    let view = e.view(&Capabilities::v1(), &ALL_FITTED);
    view.modes[0]
        .rows
        .iter()
        .find(|f| f.inputs == ["mp_center_puff"])
        .expect("the view carries the mp_center_puff row")
        .supported
}

/// The Unicode spaces that `char::is_whitespace` counts as a space and the firmware does not: V1 tried ten, one per
/// family, and the missing ones are the same family (`is_whitespace` versus `' '`/`'\t'`).
const SEPARATORS_FIRMWARE_DOES_NOT_SPLIT: &[char] = &[
    '\u{a0}', '\u{b}', '\u{c}', '\u{85}', '\u{1680}', '\u{2000}', '\u{2001}', '\u{2002}',
    '\u{2003}', '\u{2004}', '\u{2005}', '\u{2006}', '\u{2007}', '\u{2008}', '\u{2009}', '\u{200a}',
    '\u{2028}', '\u{2029}', '\u{202f}', '\u{205f}', '\u{3000}',
];

#[test]
fn the_function_is_cut_only_at_space_and_tab() {
    // These two do cut (like the firmware): the first word is `normal` and the row is executed.
    for cut in [' ', '\t'] {
        let function = format!("normal{cut}300");
        let (supported, _) = imported("A", &function, "mp_center_puff").unwrap();
        assert!(
            supported,
            "{function:?} is `normal` with a parameter: it is run"
        );
    }
    // These do not: the word continues (`normal<sep>300` is not `normal`) and the firmware skips the row.
    let mut bad = Vec::new();
    for &sep in SEPARATORS_FIRMWARE_DOES_NOT_SPLIT {
        let function = format!("normal{sep}300");
        match imported("A", &function, "mp_center_puff") {
            Some((false, _)) => {}
            other => bad.push(format!("U+{:04X}: {other:?}", u32::from(sep))),
        }
    }
    assert!(
        bad.is_empty(),
        "the app counts as supported a row the firmware skips:\n{}",
        bad.join("\n")
    );
}

#[test]
fn the_editor_view_says_the_same_as_the_firmware() {
    for (function, firmware_runs_it) in [
        ("normal", true),
        ("", true),
        ("normal 300", true),
        ("normal\t300", true),
        ("toggle", true),
        ("macro", false),
        ("pulse 0", false),
        ("pulse 100 3", true),
        ("pulse 100 3 4", false),
        ("delay_on 300 0", false),
        ("NORMAL", false),
        ("normal\u{a0}300", false),
        ("normal\u{b}300", false),
        ("normal\u{3000}300", false),
        ("normal\u{2028}x", false),
    ] {
        assert_eq!(
            supported_in_view("A", function),
            firmware_runs_it,
            "the editor view with the function {function:?}"
        );
    }
}

/// Each family the firmware runs beyond the editor's, with what the app has to say (it always runs: the comparison with
/// the real reader below only checks that the two agree, and would also pass if both said "not run").
#[test]
fn each_family_the_firmware_runs_is_supported() {
    for (output, function, input, runs) in [
        ("A", "normal", "mp_left_center_puff", true),
        ("A", "normal", "mp_triple_sip_soft", true),
        ("A", "normal", "NE", true),
        ("A", "normal", "SW_inner", true),
        ("A", "normal", "any_direction", true),
        ("A", "normal", "center", true),
        ("A", "normal", "constant", true),
        ("A", "normal", "lip_soft", true),
        ("dpad_NE", "normal", "mp_center_puff", true),
        ("mouse_left", "normal", "left", true),
        ("mouse_left_button", "toggle", "mp_center_puff", true),
        ("kb_a", "normal", "mp_center_puff", true),
        ("kb_left_shift", "pulse 100 2", "mp_center_puff", true),
        ("increment_mode", "normal", "right_puff", true),
        ("decrement_mode", "normal", "right_sip", true),
        ("mouse_speed", "normal", "200", true),
        ("Mouse_Speed", "macro", "200", true),
        // And the ones it does not run.
        ("kb_A", "normal", "mp_center_puff", false),
        ("mouse_left", "macro", "mp_center_puff", false),
        ("A", "normal", "ne", false),
        ("mouse_speed", "normal", "1001", false),
        ("mouse_speed", "normal", "abc", false),
        ("mouse_speed", "normal", "200,300", false),
        ("enable_rumble", "normal", "1", false),
        ("digital_out_1", "normal", "1", false),
    ] {
        let (supported, _) = imported(output, function, input).unwrap_or_else(|| {
            panic!("{output},{function},{input}: the app does not read the row")
        });
        assert_eq!(supported, runs, "{output},{function},{input}");
    }
}

/// The reason the app gives for a mode setting whose value the controller does not apply, and for one it does not run.
#[test]
fn the_reason_of_a_mode_setting_says_its_range() {
    let reason = |output: &str, input: &str| {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.csv");
        fs::write(&path, profile(output, "normal", input)).unwrap();
        let (_, report) = import_profile(&path, &Capabilities::v1(), &ALL_FITTED).unwrap();
        report.modes[0]
            .unsupported
            .first()
            .and_then(|r| r.reason.clone())
    };
    assert_eq!(
        reason("mouse_speed", "1001"),
        Some(profiles::RowReason::InvalidSettingValue { min: 0, max: 1000 })
    );
    assert_eq!(
        reason("joystick_d_pad_inner", "abc"),
        Some(profiles::RowReason::InvalidSettingValue { min: 10, max: 100 })
    );
    assert_eq!(
        reason("enable_rumble", "1"),
        Some(profiles::RowReason::UnsupportedSetting)
    );
    assert_eq!(
        reason("ENABLE_RUMBLE", "1"),
        Some(profiles::RowReason::UnsupportedSetting)
    );
    assert_eq!(reason("mouse_speed", "200"), None);
}

// ---------------------------------------------------------------------------------------------------
// Comparison with the firmware's real reader.
// ---------------------------------------------------------------------------------------------------

/// The cases: (what is tested, output, function, input).
fn cases() -> Vec<(String, String, String, String)> {
    let mut v: Vec<(String, String, String, String)> = Vec::new();
    let mut case = |name: String, s: &str, f: &str, e: &str| {
        v.push((name, s.to_owned(), f.to_owned(), e.to_owned()));
    };
    // Function.
    for f in [
        "",
        "normal",
        "normal 300",
        "normal\t300",
        "normal  \t 300",
        "toggle",
        "pulse 300",
        "macro",
        "pulse 0",
        "pulse 100 3",
        "pulse 100 3 4",
        "delay_on 300 0",
        "tap 50",
        "greater_than 101",
        "repeat 1001",
        "NORMAL",
        "Normal",
        "normals",
        "norma",
        "\u{a0}normal",
        "normal\u{a0}",
        "\u{feff}normal",
        "normal\u{200b}300",
    ] {
        case(format!("function {f:?}"), "A", f, "mp_center_puff");
    }
    for &sep in SEPARATORS_FIRMWARE_DOES_NOT_SPLIT {
        case(
            format!("function normal + U+{:04X} + 300", u32::from(sep)),
            "A",
            &format!("normal{sep}300"),
            "mp_center_puff",
        );
    }
    // A cell of more than 63 bytes: the firmware cuts it before trimming it.
    case(
        "function normal + 70 spaces + x".to_owned(),
        "A",
        &format!("normal{}x", " ".repeat(70)),
        "mp_center_puff",
    );
    case(
        "function normal + 80 letters".to_owned(),
        "A",
        &format!("normal{}", "a".repeat(80)),
        "mp_center_puff",
    );
    // Output.
    for s in [
        "A",
        "a",
        "B",
        "left_trigger",
        "left_joy_left",
        "dpad_N",
        "x",
        "circle",
        "touch",
        "does_not_exist",
    ] {
        case(format!("output {s:?}"), s, "normal", "mp_center_puff");
    }
    // The 64-byte column: the firmware cuts at 63 before trimming, and reads `A`.
    case(
        "output A + 62 spaces + x".to_owned(),
        &format!("A{}x", " ".repeat(62)),
        "normal",
        "mp_center_puff",
    );
    case(
        "output A + 61 spaces + e with an acute accent (cut in the middle of the letter)"
            .to_owned(),
        &format!("A{}é", " ".repeat(61)),
        "normal",
        "mp_center_puff",
    );
    case(
        "output A + 60 spaces + NBSP + x (the cut at 63 ends in NBSP)".to_owned(),
        &format!("A{}\u{a0}x", " ".repeat(60)),
        "normal",
        "mp_center_puff",
    );
    case(
        "output A + 70 spaces".to_owned(),
        &format!("A{}", " ".repeat(70)),
        "normal",
        "mp_center_puff",
    );
    // Input.
    for e in [
        "mp_center_puff",
        "mp_left_sip_soft",
        "lip",
        "left",
        "does_not_exist",
    ] {
        case(format!("input {e:?}"), "A", "normal", e);
    }
    case(
        "input lip + 62 spaces + x".to_owned(),
        "A",
        "normal",
        &format!("lip{}x", " ".repeat(62)),
    );
    // Two inputs on the same row: a sequence, which the controller does not execute.
    case(
        "two inputs".to_owned(),
        "A",
        "normal",
        "mp_center_puff,mp_left_sip",
    );
    // Inputs the editor does not offer: tube combinations, joystick zones and the rest of `input_id`.
    for e in [
        "mp_left_center_puff",
        "mp_right_center_sip_soft",
        "mp_left_right_sip",
        "mp_triple_puff_soft",
        "mp_triple_puff_hard",
        "mp_center_left_puff",
        "N",
        "SE",
        "NW_inner",
        "n",
        "N_outer",
        "any_direction",
        "center",
        "constant",
        "Constant",
        "lip_soft",
        "Lip_soft",
    ] {
        case(format!("input {e:?}"), "A", "normal", e);
    }
    // The diagonal D-pad, the mouse and the keyboard, with exact case like `output_id`.
    for s in [
        "dpad_NE",
        "dpad_nw",
        "mouse_left",
        "mouse_wheel_down",
        "mouse_left_button",
        "mouse_middle_button",
        "mouse_LEFT",
        "mouse_button_4",
        "kb_a",
        "kb_A",
        "KB_a",
        "kb_",
        "kb_enter",
        "kb_left_shift",
        "kb_keypad_hexadecimal",
        "kb_does_not_exist",
    ] {
        case(format!("output {s:?}"), s, "normal", "mp_center_puff");
    }
    // A key with a function and a joystick zone: a family with the rest of the row.
    case(
        "output kb_space with toggle".to_owned(),
        "kb_space",
        "toggle",
        "mp_center_puff",
    );
    case(
        "output kb_space with macro".to_owned(),
        "kb_space",
        "macro",
        "mp_center_puff",
    );
    case(
        "output mouse_up from up".to_owned(),
        "mouse_up",
        "normal",
        "up",
    );
    case(
        "output kb_w from N_inner".to_owned(),
        "kb_w",
        "pulse 100 2",
        "N_inner",
    );
    // The mode change: its rows are run (on the edge of their input) even with a single mode.
    for (s, f, e) in [
        ("increment_mode", "normal", "mp_center_puff"),
        ("decrement_mode", "", "right_sip"),
        ("increment_mode", "toggle", "mp_triple_sip"),
        ("Increment_mode", "normal", "mp_center_puff"),
        ("increment_mode", "macro", "mp_center_puff"),
    ] {
        case(format!("mode change {s:?} {f:?} {e:?}"), s, f, e);
    }
    // A preference set by the mode while it is active: the value is column C, the only input, a whole number in the range of
    // `PREFS`; column B is ignored. The name without regard to case.
    for (s, f, e) in [
        ("mouse_speed", "normal", "200"),
        ("mouse_speed", "", "0"),
        ("mouse_speed", "macro", "1000"),
        ("mouse_speed", "normal", "1001"),
        ("mouse_speed", "normal", "-1"),
        ("mouse_speed", "normal", "+250"),
        ("mouse_speed", "normal", "007"),
        ("mouse_speed", "normal", "20.5"),
        ("mouse_speed", "normal", "abc"),
        ("mouse_speed", "normal", "2e2"),
        ("mouse_speed", "normal", "99999999999"),
        ("mouse_speed", "normal", "200,300"),
        ("Mouse_Speed", "normal", "200"),
        ("MOUSE_SPEED", "normal", "200"),
        ("sip_puff_delay_soft", "normal", "99"),
        ("sip_puff_delay_soft", "normal", "3000"),
        ("joystick_D_Pad_inner", "normal", "30"),
        ("joystick_d_pad_outer", "normal", "9"),
        ("joystick_deflection_minimum", "normal", "100"),
        ("enable_swap_inputs", "normal", "1"),
        ("enable_swap_inputs", "normal", "2"),
        ("mouse_response_curve", "normal", "2"),
        ("lip_position_minimum", "normal", "0"),
        // The relays are not a mode setting (and not a controller output), nor a QuadStick preference the firmware does not
        // have, nor one of the Preferences sheet only.
        ("digital_out_1", "normal", "1"),
        ("enable_rumble", "normal", "1"),
        ("bluetooth_device_mode", "normal", "0"),
    ] {
        case(format!("mode setting {s:?} {f:?} {e:?}"), s, f, e);
    }
    v
}

/// A C compiler: `cc`/`gcc`/`clang`, or Visual Studio's `cl` with its `vcvars64.bat`.
enum Compiler {
    Cc(String),
    Msvc(PathBuf),
}

fn find_compiler() -> Option<Compiler> {
    for cc in ["cc", "gcc", "clang"] {
        if Command::new(cc)
            .arg("--version")
            .output()
            .is_ok_and(|o| o.status.success())
        {
            return Some(Compiler::Cc(cc.to_owned()));
        }
    }
    if cfg!(windows) {
        let pf86 = std::env::var_os("ProgramFiles(x86)")?;
        let vswhere = Path::new(&pf86).join("Microsoft Visual Studio/Installer/vswhere.exe");
        let output = Command::new(vswhere)
            .args(["-latest", "-products", "*", "-property", "installationPath"])
            .output()
            .ok()?;
        let installation = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        let vcvars = Path::new(&installation).join("VC/Auxiliary/Build/vcvars64.bat");
        return vcvars.is_file().then_some(Compiler::Msvc(vcvars));
    }
    None
}

/// Compiles the firmware's real reader with the harness and returns the executable. `Err` carries the reason it
/// could not be done (no compiler, no `firmware/core`, or a compilation error).
fn harness() -> Result<&'static Path, String> {
    static HARNESS: OnceLock<Result<PathBuf, String>> = OnceLock::new();
    HARNESS
        .get_or_init(|| {
            let here = Path::new(env!("CARGO_MANIFEST_DIR"));
            // No `canonicalize`: on Windows it gives a `\\?\...` path that `cl` does not understand.
            let core = here.join("../../../firmware/core");
            if !core.join("qs_run.c").is_file() {
                return Err(
                    "firmware/core/qs_run.c is not there: this test needs the firmware in the repository"
                        .to_owned(),
                );
            }
            let driver = here.join("tests/c_driver/qs_load_driver.c");
            let compiler = find_compiler()
                .ok_or("there is no C compiler (cc, gcc, clang or Visual Studio)".to_owned())?;
            let output = std::env::temp_dir().join(format!("quad_qs_load_{}", std::process::id()));
            fs::create_dir_all(&output).map_err(|e| e.to_string())?;
            let sources = ["qs_run.c", "qs_csv.c", "mapping.c", "sippuff.c", "autozero.c", "config.c"];
            let exe = output.join(if cfg!(windows) { "driver.exe" } else { "driver" });
            let result = match compiler {
                Compiler::Cc(cc) => Command::new(cc)
                    .arg("-O1")
                    .arg("-I")
                    .arg(&core)
                    .arg(&driver)
                    .args(sources.iter().map(|f| core.join(f)))
                    .arg("-lm")
                    .arg("-o")
                    .arg(&exe)
                    .output(),
                Compiler::Msvc(vcvars) => {
                    let list: Vec<String> = sources
                        .iter()
                        .map(|f| format!("\"{}\"", core.join(f).display()))
                        .collect();
                    let bat = output.join("compile.bat");
                    fs::write(
                        &bat,
                        format!(
                            "@echo off\r\ncall \"{}\" >nul || exit /b 1\r\ncd /d \"{}\"\r\ncl /nologo /O1 /I\"{}\" \"{}\" {} /Fe:driver.exe /Fo:.\\\r\n",
                            vcvars.display(),
                            output.display(),
                            core.display(),
                            driver.display(),
                            list.join(" ")
                        ),
                    )
                    .map_err(|e| e.to_string())?;
                    Command::new("cmd").arg("/C").arg(&bat).output()
                }
            }
            .map_err(|e| format!("could not launch the compiler: {e}"))?;
            if !result.status.success() || !exe.is_file() {
                return Err(format!(
                    "the compiler failed:\n{}\n{}",
                    String::from_utf8_lossy(&result.stdout),
                    String::from_utf8_lossy(&result.stderr)
                ));
            }
            Ok(exe)
        })
        .as_ref()
        .map(PathBuf::as_path)
        .map_err(Clone::clone)
}

#[test]
fn what_the_app_supports_is_what_the_firmware_runs() {
    let exe = match harness() {
        Ok(exe) => exe,
        Err(reason) => {
            let warning = format!(
                "WARNING: test SKIPPED, the app is not compared with the firmware's real reader: {reason}"
            );
            assert!(
                std::env::var_os("QUAD_REQUIRE_C_COMPILER").is_none(),
                "{warning} (QUAD_REQUIRE_C_COMPILER is set: it is a failure)"
            );
            eprintln!("{warning}");
            return;
        }
    };
    let dir = tempfile::tempdir().unwrap();
    let mut with_app = Vec::new(); // (name, accepted according to the app)
    let mut files = Vec::new();
    let mut unread = Vec::new();
    for (name, output, function, input) in cases() {
        match imported(&output, &function, &input) {
            Some((supported, text)) => {
                let path = dir.path().join(format!("case_{}.csv", files.len()));
                fs::write(&path, text).unwrap();
                files.push(path);
                with_app.push((name, supported));
            }
            None => unread.push(name),
        }
    }
    let output = Command::new(exe).args(&files).output().unwrap();
    assert!(
        output.status.success(),
        "the C test program failed: {}",
        String::from_utf8_lossy(&output.stdout)
    );
    let text = String::from_utf8_lossy(&output.stdout);
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), files.len(), "one line per case:\n{text}");

    let mut different = Vec::new();
    for ((name, supported), line) in with_app.iter().zip(&lines) {
        let numbers: Vec<i32> = line.split(' ').map(|n| n.parse().unwrap()).collect();
        // `n_rows` + `mode_settings`: a mode setting with a valid value is run without being a row of `n_rows`.
        let (runs, skips) = (numbers[0] + numbers[3], numbers[1]);
        // A single row of the sheet: it either executes it or skips it.
        let firmware = match (runs, skips) {
            (1, 0) => true,
            (0, 1) => false,
            _ => panic!("{name}: the firmware runs {runs} and skips {skips} of one row"),
        };
        if *supported != firmware {
            different.push(format!(
                "{name}: the app says {} and the firmware {}",
                if *supported {
                    "supported"
                } else {
                    "not supported"
                },
                if firmware { "runs it" } else { "skips it" }
            ));
        }
    }
    assert!(
        different.is_empty(),
        "the app and the firmware do not read {} of {} cases the same:\n{}\n(not read in the app: {unread:?})",
        different.len(),
        with_app.len(),
        different.join("\n")
    );
}

#[test]
fn a_unicode_blank_at_the_edge_is_removed_on_save_and_the_controller_reads_the_clean_cell() {
    // The app's reader (`qcm-config`) trims Unicode blanks at the edge of each cell and the saved text
    // no longer carries them: what the controller reads is `A,normal,mp_center_puff`, which it executes. The app says "accepted"
    // and that is true of that text (the test against the real firmware compares with the saved text, not with the
    // input one).
    let nbsp = '\u{a0}';
    for (what, output, function, input) in [
        (
            "function with a leading NBSP",
            "A".to_owned(),
            format!("{nbsp}normal"),
            "mp_center_puff".to_owned(),
        ),
        (
            "function with a trailing NBSP",
            "A".to_owned(),
            format!("normal{nbsp}"),
            "mp_center_puff".to_owned(),
        ),
        (
            "output with a leading NBSP",
            format!("{nbsp}A"),
            "normal".to_owned(),
            "mp_center_puff".to_owned(),
        ),
        (
            "output with a trailing NBSP",
            format!("A{nbsp}"),
            "normal".to_owned(),
            "mp_center_puff".to_owned(),
        ),
        (
            "input with a leading NBSP",
            "A".to_owned(),
            "normal".to_owned(),
            format!("{nbsp}mp_center_puff"),
        ),
        (
            "input with a trailing NBSP",
            "A".to_owned(),
            "normal".to_owned(),
            format!("mp_center_puff{nbsp}"),
        ),
    ] {
        let (supported, text) = imported(&output, &function, &input)
            .unwrap_or_else(|| panic!("{what}: the app does not read the profile"));
        assert!(supported, "{what}: the saved text is run");
        assert!(
            !text.contains(nbsp),
            "{what}: the saved text keeps the NBSP:\n{text:?}"
        );
    }
}

#[test]
fn a_cell_of_64_bytes_is_read_up_to_byte_63_as_the_firmware_does() {
    // `A` + 62 spaces + `x`: the firmware cuts at 63 bytes and trims, and executes output `A`. The same with the
    // `lip` input. The app counted them as not accepted (it read the whole name).
    let (supported, text) =
        imported(&format!("A{}x", " ".repeat(62)), "normal", "mp_center_puff").unwrap();
    assert!(
        supported,
        "output of 64 bytes: the controller reads `A`\n{text:?}"
    );
    let (supported, text) = imported("A", "normal", &format!("lip{}x", " ".repeat(62))).unwrap();
    assert!(
        supported,
        "input of 64 bytes: the controller reads `lip`\n{text:?}"
    );
}

#[test]
fn a_cut_at_63_bytes_that_ends_in_nbsp_is_not_trimmed() {
    // `A` + 60 spaces + U+00A0 (2 bytes) are exactly 63 bytes; the `x` falls outside. The firmware cuts there and only
    // trims ' ' and '\t': the cell is `A<60 spaces><NBSP>`, which is no output, and the row is skipped. A
    // Unicode trim (`str::trim`) would leave it as `A` and count it as accepted. The NBSP is not at the edge of the
    // saved text (the `x` comes after it), so the app's reader leaves it.
    let output = format!("A{}\u{a0}x", " ".repeat(60));
    let (supported, text) = imported(&output, "normal", "mp_center_puff").unwrap();
    assert!(
        !supported,
        "the firmware reads `A` + 60 spaces + NBSP, which is not an output: it skips the row\n{text:?}"
    );
}

/// The four sip/puff preferences, in the order the harness prints them in `--prefs` mode.
const COMPARED_PREFS: [&str; 4] = [
    "sip_puff_threshold_soft",
    "sip_puff_threshold",
    "sip_puff_maximum",
    "sip_puff_delay_soft",
];

/// The preference values the app shows for a profile opened with those controller preferences.
fn prefs_in_the_app(profile: &str, prefs: &str) -> Vec<i64> {
    let e = Editing::new(profile, Some(prefs)).expect("the test profile opens");
    let view = e.view(&Capabilities::v1(), &ALL_FITTED);
    COMPARED_PREFS
        .iter()
        .map(|n| {
            view.prefs
                .iter()
                .find(|p| p.name == *n)
                .unwrap_or_else(|| panic!("there is no {n}"))
                .value
        })
        .collect()
}

/// Preference names in another case, in the profile's `Preferences` sheet and in `prefs.csv`: the firmware
/// applies them (`pref_name_cmp`) and the app must show the same values.
#[test]
fn preference_rows_in_another_case_are_read_as_the_firmware_reads_them() {
    let exe = match harness() {
        Ok(exe) => exe,
        Err(reason) => {
            let warning = format!(
                "WARNING: test SKIPPED, the preferences are not compared with the firmware's real reader: {reason}"
            );
            assert!(
                std::env::var_os("QUAD_REQUIRE_C_COMPILER").is_none(),
                "{warning} (QUAD_REQUIRE_C_COMPILER is set: it is a failure)"
            );
            eprintln!("{warning}");
            return;
        }
    };
    let prefs = "QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\nPreference,Value,Units,Description,\nSIP_PUFF_THRESHOLD_SOFT,15,percent,\n";
    let cases = [
        "SIP_PUFF_THRESHOLD,30,percent,\n",
        "Sip_Puff_Delay_Soft,900,milliseconds,\n",
        "sip_puff_threshold,45,percent,\nSIP_PUFF_THRESHOLD,50,percent,\n",
        "SIP_PUFF_MAXIMUM,80,percent,\nsip_puff_maximum,abc,percent,\n",
    ];
    let dir = tempfile::tempdir().unwrap();
    let prefs_path = dir.path().join("prefs.csv");
    fs::write(&prefs_path, prefs).unwrap();
    let mut files = Vec::new();
    let mut app_value = Vec::new();
    for (i, rows) in cases.iter().enumerate() {
        let text = format!(
            "{}\nPreferences\n\nPreference,Value,Units,Description\n{rows}",
            profile("A", "normal", "mp_center_puff")
        );
        let path = dir.path().join(format!("prefs_case_{i}.csv"));
        fs::write(&path, &text).unwrap();
        files.push(path);
        app_value.push(prefs_in_the_app(&text, prefs));
    }
    let output = Command::new(exe)
        .arg("--prefs")
        .arg(&prefs_path)
        .args(&files)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "the C test program failed: {}",
        String::from_utf8_lossy(&output.stdout)
    );
    let text = String::from_utf8_lossy(&output.stdout);
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), cases.len(), "one line per case:\n{text}");
    for ((rows, app), line) in cases.iter().zip(&app_value).zip(&lines) {
        let numbers: Vec<i64> = line.split(' ').map(|n| n.parse().unwrap()).collect();
        assert_eq!(app.as_slice(), &numbers[..4], "{rows:?}: app vs firmware");
    }
    // And the firmware really applied the odd-case rows (not just both falling back to the factory values).
    assert_eq!(app_value[0], vec![15, 30, 70, 1300]);
    assert_eq!(app_value[1], vec![15, 40, 70, 900]);
}

// ---------------------------------------------------------------------------------------------------
// Mode by mode: profiles of several modes against the firmware's real reader.
// ---------------------------------------------------------------------------------------------------

/// The header of the firmware that sets its limits. `None`, with a warning, in a copy of `app/` without the
/// repository's firmware (the public one).
fn firmware_header() -> Option<String> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../firmware/core/qs_run.h");
    if !path.is_file() {
        eprintln!(
            "WARNING: test SKIPPED, {} is not there: this copy of app/ has no firmware",
            path.display()
        );
        return None;
    }
    Some(fs::read_to_string(&path).unwrap_or_else(|e| {
        panic!(
            "{} cannot be read ({e}): this test needs the firmware in the repository",
            path.display()
        )
    }))
}

/// The value of `#define NAME value` in `header`.
fn define(header: &str, name: &str) -> usize {
    header
        .lines()
        .find_map(|line| {
            let mut words = line.split_whitespace();
            (words.next() == Some("#define") && words.next() == Some(name))
                .then(|| words.next())
                .flatten()
        })
        .unwrap_or_else(|| panic!("qs_run.h has no #define {name}"))
        .parse()
        .unwrap_or_else(|e| panic!("#define {name} is not a number: {e}"))
}

#[test]
fn the_limits_are_the_firmware_ones() {
    let Some(header) = firmware_header() else {
        return;
    };
    assert_eq!(define(&header, "QS_MAX_MODES"), MAX_MODES);
    assert_eq!(define(&header, "QS_MAX_ROWS"), MAX_ROWS_PER_MODE);
    // The values themselves, so that the test does not pass if both change together without a look at the app.
    assert_eq!((MAX_MODES, MAX_ROWS_PER_MODE), (16, 128));
}

/// The harness, or `None` with a warning if it cannot be built (a failure with `QUAD_REQUIRE_C_COMPILER`).
fn harness_or_skip(what: &str) -> Option<&'static Path> {
    match harness() {
        Ok(exe) => Some(exe),
        Err(reason) => {
            let warning = format!("WARNING: test SKIPPED, {what}: {reason}");
            assert!(
                std::env::var_os("QUAD_REQUIRE_C_COMPILER").is_none(),
                "{warning} (QUAD_REQUIRE_C_COMPILER is set: it is a failure)"
            );
            eprintln!("{warning}");
            None
        }
    }
}

/// A row every mode runs.
const RUNS: &str = "A,normal,mp_center_puff";

/// A profile with one mode per `(name, channel, rows)`, each closed by a blank line (the separator the writer would add
/// if it were missing). The rows are whole, an output and an input each: a half row is counted in `skipped` by the
/// firmware and not listed by the app (spec §3.5).
fn profile_with_modes(spec: &[(&str, &str, &[&str])]) -> String {
    let mut text = String::from("QuadStick Configuration,Version 1.5,,Test\n");
    for (name, channel, rows) in spec {
        text.push_str(&format!(
            "Profile Name,,{name}\ntest.csv\nXBox Outputs,Function,{channel}\n"
        ));
        for row in *rows {
            text.push_str(row);
            text.push('\n');
        }
        text.push('\n');
    }
    text
}

/// A two-mode profile after the edits that touch modes beyond the first: a row in mode 2, a new mode with the mode-change
/// output, a copy of mode 2 and a rename.
fn edited_in_the_app() -> String {
    let mut e = Editing::new(
        &profile_with_modes(&[("One", "usb", &[RUNS]), ("Two", "usb", &[RUNS])]),
        None,
    )
    .unwrap();
    e.assign(2, "mp_left_sip", "B", None).unwrap();
    e.add_mode("Three").unwrap();
    e.assign(3, "mp_center_sip", "increment_mode", None)
        .unwrap();
    e.duplicate_mode(2, "Four").unwrap();
    e.rename_mode(1, "Uno").unwrap();
    e.profile_csv()
}

/// `n` modes named `M1`, `M2`... with one row each that runs.
fn numbered_modes(n: usize) -> String {
    let names: Vec<String> = (1..=n).map(|i| format!("M{i}")).collect();
    let spec: Vec<(&str, &str, &[&str])> = names
        .iter()
        .map(|name| (name.as_str(), "usb", &[RUNS][..]))
        .collect();
    profile_with_modes(&spec)
}

/// What `qs_load` leaves for a profile: a line of the harness,
/// `n_rows skipped flags mode_settings n_modes ignored_modes mode_n[0] … mode_n[n_modes-1]`.
#[derive(Debug)]
struct Loaded {
    n_rows: usize,
    skipped: usize,
    flags: usize,
    mode_settings: usize,
    n_modes: usize,
    ignored_modes: usize,
    mode_n: Vec<usize>,
}

impl Loaded {
    fn parse(line: &str) -> Loaded {
        let numbers: Vec<usize> = line
            .split(' ')
            .map(|n| {
                n.parse()
                    .unwrap_or_else(|e| panic!("{n:?} is not a number ({e}) in {line:?}"))
            })
            .collect();
        assert!(
            numbers.len() >= 6,
            "the harness line does not carry the modes: {line:?}"
        );
        let n_modes = numbers[4];
        assert_eq!(
            numbers.len(),
            6 + n_modes,
            "one mode_n per loaded mode: {line:?}"
        );
        Loaded {
            n_rows: numbers[0],
            skipped: numbers[1],
            flags: numbers[2],
            mode_settings: numbers[3],
            n_modes,
            ignored_modes: numbers[5],
            mode_n: numbers[6..].to_vec(),
        }
    }
}

/// `qs_load` over each of `files`, in order.
fn load_all(exe: &Path, files: &[PathBuf]) -> Vec<Loaded> {
    let output = Command::new(exe).args(files).output().unwrap();
    assert!(
        output.status.success(),
        "the C test program failed: {}",
        String::from_utf8_lossy(&output.stdout)
    );
    let text = String::from_utf8_lossy(&output.stdout);
    let loaded: Vec<Loaded> = text.lines().map(Loaded::parse).collect();
    assert_eq!(loaded.len(), files.len(), "one line per profile:\n{text}");
    loaded
}

/// The counters the app and the firmware are compared on (spec §6).
#[derive(Debug, PartialEq, Eq)]
struct Counts {
    /// Modes the controller loads, whether it runs their rows or not.
    n_modes: usize,
    /// Profile sheets beyond the 16th.
    ignored_modes: usize,
    /// Rows run in each loaded mode, without the preferences the mode sets.
    mode_n: Vec<usize>,
    /// Rows run in all the modes, preferences of the mode included.
    runs: usize,
    /// Rows the controller reads as rows of a loaded mode and does not run.
    skipped: usize,
}

impl Counts {
    fn of_firmware(l: &Loaded) -> Counts {
        Counts {
            n_modes: l.n_modes,
            ignored_modes: l.ignored_modes,
            mode_n: l.mode_n.clone(),
            runs: l.n_rows + l.mode_settings,
            skipped: l.skipped,
        }
    }

    /// From the report: `n_modes` = modes `Runs` + `NotUsb`; `ignored_modes` = modes `Ignored`; `mode_n[m]` = rows run of
    /// mode `m` that are not a preference of the mode; `runs` = rows run of all the modes; `skipped` = rows not run of
    /// the modes that are not `Ignored`, without those of `ModeEndsEarly` and `RowTooLong` (the firmware does not read
    /// them as rows of the mode). Only for a file where both number the modes the same (no `Misread`).
    fn of_app(report: &ImportReport, caps: &Capabilities) -> Counts {
        let loaded =
            |m: &&ModeReport| matches!(m.state, ModeState::Runs | ModeState::NotUsb { .. });
        let ignored = |m: &&ModeReport| matches!(m.state, ModeState::Ignored { .. });
        let mode_setting =
            |r: &ReportRow| caps.mode_setting(&r.output).is_some() && !caps.runs_output(&r.output);
        Counts {
            n_modes: report.modes.iter().filter(loaded).count(),
            ignored_modes: report.modes.iter().filter(ignored).count(),
            mode_n: report
                .modes
                .iter()
                .filter(loaded)
                .map(|m| m.supported.iter().filter(|r| !mode_setting(r)).count())
                .collect(),
            runs: report.modes.iter().map(|m| m.supported.len()).sum(),
            skipped: report
                .modes
                .iter()
                .filter(|m| !ignored(m))
                .flat_map(|m| &m.unsupported)
                .filter(|r| {
                    !matches!(
                        r.reason,
                        Some(RowReason::ModeEndsEarly { .. } | RowReason::RowTooLong { .. })
                    )
                })
                .count(),
        }
    }
}

/// The reasons of the rows the app does not run in `mode`, in report order.
fn unsupported_reasons(mode: &ModeReport) -> Vec<Option<RowReason>> {
    mode.unsupported.iter().map(|r| r.reason.clone()).collect()
}

#[test]
fn each_mode_says_what_the_firmware_does() {
    let Some(exe) = harness_or_skip("the modes are not compared with the firmware's real reader")
    else {
        return;
    };
    let caps = Capabilities::v1();
    let mut rows_130 = vec![RUNS; 130];
    rows_130.push("mouse_speed,normal,200");
    let cases: Vec<(&str, String)> = vec![
        (
            "three usb modes",
            profile_with_modes(&[
                (
                    "One",
                    "usb",
                    &[RUNS, "B,normal,mp_left_puff", "X,macro,mp_center_sip"],
                ),
                (
                    "Two",
                    "usb",
                    &[RUNS, "mouse_speed,normal,200", "kb_A,normal,mp_left_sip"],
                ),
                (
                    "Three",
                    "usb",
                    &[
                        "Y,normal,mp_right_puff",
                        "increment_mode,normal,mp_right_sip",
                        "A,normal,mp_center_puff,mp_left_sip",
                        "mouse_speed,normal,1001",
                    ],
                ),
            ]),
        ),
        (
            "channels",
            profile_with_modes(&[
                ("One", "usb", &[RUNS]),
                ("Two", "bluetooth", &[RUNS, "mouse_speed,normal,200"]),
                ("Three", "none", &[RUNS]),
                ("Four", "Both", &[RUNS]),
                ("Five", "USB", &[RUNS]),
                // The app's writer trims the channel, so a mode 2+ channel with spaces never reaches the controller and its own
                // trimming cannot be exercised from the app.
                ("Six", " usb ", &[RUNS]),
                ("Seven", "", &[RUNS]),
            ]),
        ),
        ("17 modes", numbered_modes(17)),
        ("18 modes", numbered_modes(18)),
        (
            "130 rows and a mode setting after them",
            profile_with_modes(&[("One", "usb", &rows_130)]),
        ),
        (
            "mode 2 ended early",
            profile_with_modes(&[
                ("One", "usb", &[RUNS]),
                (
                    "Two",
                    "usb",
                    &[
                        RUNS,
                        "Preferences2,,lip",
                        "B,normal,mp_left_puff",
                        "X,normal,mp_left_sip",
                    ],
                ),
                ("Three", "usb", &[RUNS]),
            ]),
        ),
        (
            "mode 1 bluetooth",
            profile_with_modes(&[
                ("One", "bluetooth", &[RUNS, "B,normal,mp_left_puff"]),
                ("Two", "usb", &[RUNS]),
                ("Three", "usb", &[RUNS, "mouse_speed,normal,200"]),
            ]),
        ),
        ("edited in the app", edited_in_the_app()),
    ];
    let dir = tempfile::tempdir().unwrap();
    let mut reports = Vec::new();
    let mut saved_texts = Vec::new();
    let mut files = Vec::new();
    for (i, (name, text)) in cases.iter().enumerate() {
        let input = dir.path().join(format!("input_{i}.csv"));
        fs::write(&input, text).unwrap();
        let (saved, report) = import_profile(&input, &caps, &ALL_FITTED)
            .unwrap_or_else(|e| panic!("{name}: the app does not import it: {e:?}"));
        // What the controller reads is the saved text.
        let path = dir.path().join(format!("saved_{i}.csv"));
        fs::write(&path, &saved).unwrap();
        files.push(path);
        reports.push(report);
        saved_texts.push(saved);
    }
    let loaded = load_all(exe, &files);

    let mut different = Vec::new();
    for (((name, _), report), firmware) in cases.iter().zip(&reports).zip(&loaded) {
        if report.modes.iter().any(|m| m.state == ModeState::Misread) {
            different.push(format!(
                "{name}: the app numbers the modes differently from the firmware"
            ));
            continue;
        }
        let (app, firmware) = (Counts::of_app(report, &caps), Counts::of_firmware(firmware));
        if app != firmware {
            different.push(format!(
                "{name}:\n  app      {app:?}\n  firmware {firmware:?}"
            ));
        }
    }
    assert!(
        different.is_empty(),
        "the app and the firmware do not read {} of {} profiles the same, mode by mode:\n{}",
        different.len(),
        cases.len(),
        different.join("\n")
    );

    // Fixed values, so that the test does not pass if both get a case wrong the same way.
    let index = |name: &str| {
        cases
            .iter()
            .position(|(n, _)| *n == name)
            .unwrap_or_else(|| panic!("there is no case {name:?}"))
    };
    let case = |name: &str| (&reports[index(name)], &loaded[index(name)]);
    let (report, firmware) = case("three usb modes");
    assert_eq!(firmware.mode_n, [2, 1, 2]);
    assert_eq!(
        (firmware.n_rows, firmware.mode_settings, firmware.skipped),
        (5, 1, 4)
    );
    assert_eq!(report.modes.len(), 3);

    let (report, firmware) = case("channels");
    // The writer trims the spaces of ` usb ` (mode 6): the controller reads `usb`, as it would from ` usb ` (it trims
    // spaces and tabs). The other channels reach it as written.
    let channels: Vec<&str> = saved_texts[index("channels")]
        .lines()
        .filter_map(|l| l.strip_prefix("XBox Outputs,Function,"))
        .collect();
    assert_eq!(
        channels,
        ["usb", "bluetooth", "none", "Both", "USB", "usb", ""]
    );
    assert_eq!(firmware.mode_n, [1, 0, 0, 1, 1, 1, 0]);
    assert_eq!(
        firmware.mode_n[1], 0,
        "the bluetooth mode runs none of its rows"
    );
    assert_eq!(firmware.mode_settings, 0, "not even its mode setting");
    assert_eq!(
        unsupported_reasons(&report.modes[1]),
        [Some(RowReason::ModeNotUsb), Some(RowReason::ModeNotUsb)]
    );
    assert!(report.modes[1].supported.is_empty());
    assert_eq!(
        report
            .modes
            .iter()
            .map(|m| m.state.clone())
            .collect::<Vec<_>>(),
        [
            ModeState::Runs,
            ModeState::NotUsb {
                channel: "bluetooth".to_owned()
            },
            ModeState::NotUsb {
                channel: "none".to_owned()
            },
            ModeState::Runs,
            ModeState::Runs,
            ModeState::Runs,
            ModeState::NotUsb {
                channel: String::new()
            },
        ]
    );

    for (name, ignored) in [("17 modes", 1), ("18 modes", 2)] {
        let (report, firmware) = case(name);
        assert_eq!(firmware.ignored_modes, ignored, "{name}");
        assert_eq!(firmware.n_modes, 16, "{name}");
        assert_eq!(report.modes.len(), 16 + ignored, "{name}");
        for m in &report.modes[16..] {
            assert_eq!(
                m.state,
                ModeState::Ignored { max: 16 },
                "{name}, mode {}",
                m.n
            );
            assert_eq!(
                unsupported_reasons(m),
                [Some(RowReason::ModeIgnored { max: 16 })],
                "{name}, mode {}",
                m.n
            );
        }
    }

    let (report, firmware) = case("130 rows and a mode setting after them");
    assert_eq!(firmware.mode_n, [128]);
    assert_eq!(
        firmware.mode_settings, 1,
        "the mode setting after the 128th row"
    );
    assert_eq!(firmware.skipped, 2);
    assert_eq!(
        unsupported_reasons(&report.modes[0]),
        [
            Some(RowReason::TooManyRows { max: 128 }),
            Some(RowReason::TooManyRows { max: 128 })
        ]
    );
    assert_eq!(report.modes[0].supported.len(), 129);

    let (report, firmware) = case("mode 2 ended early");
    assert_eq!(firmware.mode_n, [1, 1, 1]);
    assert_eq!(firmware.skipped, 0);
    // The firmware ends mode 2 at `Preferences2,,lip` (which the writer keeps): it opens a preferences sheet there.
    let end = saved_texts[index("mode 2 ended early")]
        .lines()
        .position(|l| l.starts_with("Preferences2,"))
        .expect("the saved text keeps the Preferences2 row")
        + 1;
    assert_eq!(
        unsupported_reasons(&report.modes[1]),
        [
            Some(RowReason::ModeEndsEarly { row: end }),
            Some(RowReason::ModeEndsEarly { row: end }),
            Some(RowReason::ModeEndsEarly { row: end })
        ]
    );

    let (report, firmware) = case("mode 1 bluetooth");
    assert_ne!(firmware.flags & 4, 0, "QS_E_NO_MODE: {firmware:?}");
    assert!(report.uses_factory_profile);
    assert_eq!(firmware.mode_n, [0, 1, 1]);
    assert_eq!((firmware.mode_settings, firmware.skipped), (1, 2));
}

/// A profile sheet the app opens and the firmware does not (`profile Name`: the firmware only opens `Profile…`) shifts the
/// numbering of the modes: the app says so, and the firmware loads one mode fewer than the app shows.
#[test]
fn a_mode_the_firmware_does_not_read_is_a_numbering_error() {
    let text = profile_with_modes(&[
        ("One", "usb", &[RUNS]),
        ("Two", "usb", &[RUNS]),
        ("Three", "usb", &[RUNS]),
    ])
    .replacen("Profile Name,,Two", "profile Name,,Two", 1);
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("input.csv");
    fs::write(&input, &text).unwrap();
    let (saved, report) = import_profile(&input, &Capabilities::v1(), &ALL_FITTED).unwrap();
    assert!(
        saved.contains("\nprofile Name,,Two"),
        "the writer keeps the sheet the firmware does not open:\n{saved}"
    );
    assert_eq!(report.modes.len(), 3, "the app shows the three modes");
    assert!(
        report
            .problems
            .iter()
            .any(|p| matches!(p.code, ProblemCode::ModeNumbering { .. })),
        "the app gives the numbering error: {:?}",
        report.problems
    );
    let Some(exe) =
        harness_or_skip("the numbering is not compared with the firmware's real reader")
    else {
        return;
    };
    let path = dir.path().join("saved.csv");
    fs::write(&path, &saved).unwrap();
    let loaded = load_all(exe, &[path]);
    assert_eq!(loaded[0].n_modes, report.modes.len() - 1, "{:?}", loaded[0]);
}

/// The folder with the QuadStick factory profiles, one CSV each: `QUAD_FACTORY_PROFILES`, or by default
/// `%LOCALAPPDATA%\quad-build\perfiles-qs\csv`, where `firmware/tools/compat` downloads them. They are third-party
/// content, so they live outside the repository.
fn factory_profiles_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("QUAD_FACTORY_PROFILES") {
        return PathBuf::from(dir);
    }
    let local = std::env::var_os("LOCALAPPDATA").unwrap_or_default();
    Path::new(&local).join("quad-build/perfiles-qs/csv")
}

/// The QuadStick factory profiles, imported as the app imports them (PlayStation names converted, written as they would be
/// saved) and loaded by the real `qs_load`: every mode of every profile says the same in both (spec §6, optional test).
///
/// It compares what [`Counts`] compares, with one difference: the firmware also counts in `skipped` the half rows (an
/// output without an input, a function alone...) that the app does not list, so here the firmware may skip **more** rows
/// than the app reports, never fewer. A profile in which the two number the modes differently has to carry the app's
/// numbering error, and is not compared further. A file the app refuses for having no profile sheet (the factory set
/// carries a few `prefs.csv` files) has to be one the firmware does not run either (`QS_E_NO_PROFILE`).
#[test]
#[ignore = "needs the QuadStick factory profiles, which are not in the repository"]
fn factory_profiles_say_mode_by_mode_what_the_firmware_does() {
    let source = factory_profiles_dir();
    let mut paths: Vec<PathBuf> = fs::read_dir(&source)
        .unwrap_or_else(|e| {
            panic!(
                "no factory profiles in {} ({e}): set QUAD_FACTORY_PROFILES to their folder",
                source.display()
            )
        })
        .map(|entry| entry.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("csv")))
        .collect();
    paths.sort();
    assert!(
        !paths.is_empty(),
        "no .csv in {}: set QUAD_FACTORY_PROFILES to the factory profiles' folder",
        source.display()
    );
    let Some(exe) = harness_or_skip("the factory profiles are not compared with the firmware")
    else {
        return;
    };
    let caps = Capabilities::v1();
    let dir = tempfile::tempdir().unwrap();
    let mut unread = Vec::new();
    let mut without_profile = Vec::new(); // files the app refuses for having no profile sheet (a `prefs.csv`...)
    let mut imported = Vec::new(); // (file name, report, saved copy)
    for path in &paths {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        match import_profile(path, &caps, &ALL_FITTED) {
            Ok((saved, report)) => {
                let copy = dir.path().join(format!("factory_{}.csv", imported.len()));
                fs::write(&copy, saved).unwrap();
                imported.push((name, report, copy));
            }
            Err(ProfileError::UnreadableProfile(UnreadableReason::FileWithoutProfileSheet)) => {
                without_profile.push(path.clone());
            }
            Err(e) => unread.push(format!("{name}: {e}")),
        }
    }
    // A few dozen paths per run: the Windows command line has a length limit.
    let copies: Vec<PathBuf> = imported.iter().map(|(_, _, copy)| copy.clone()).collect();
    let loaded: Vec<Loaded> = copies
        .chunks(40)
        .flat_map(|chunk| load_all(exe, chunk))
        .collect();

    let mut different = Vec::new();
    // What the app refuses as a profile, the firmware does not run as one either: it finds no profile sheet
    // (QS_E_NO_PROFILE) and runs the factory profile.
    for (path, firmware) in without_profile.iter().zip(load_all(exe, &without_profile)) {
        if firmware.flags & 2 == 0 {
            different.push(format!(
                "{}: the app finds no profile sheet and the firmware loads {} modes (flags {})",
                path.file_name().unwrap().to_string_lossy(),
                firmware.n_modes,
                firmware.flags
            ));
        }
    }
    let mut misread = 0;
    let (mut modes, mut runs, mut skipped, mut not_listed) = (0, 0, 0, 0);
    for ((name, report, _), firmware) in imported.iter().zip(&loaded) {
        // The firmware discards the profile and runs the factory one: QS_E_NO_PROFILE | QS_E_NO_MODE | QS_E_FORMAT.
        let firmware_uses_factory = firmware.flags & (2 | 4 | 8) != 0;
        if report.uses_factory_profile != firmware_uses_factory {
            different.push(format!(
                "{name}: the app says uses_factory_profile = {} and the firmware's flags are {}",
                report.uses_factory_profile, firmware.flags
            ));
        }
        if report
            .modes
            .iter()
            .any(|m| matches!(m.state, ModeState::Misread))
        {
            misread += 1;
            let said = report.problems.iter().any(|p| {
                p.is_error
                    && matches!(
                        p.code,
                        ProblemCode::ModeNumbering { .. }
                            | ProblemCode::Mode1EarlierSheet { .. }
                            | ProblemCode::Mode1ReadAsOtherSheet { .. }
                            | ProblemCode::Mode1Misread { .. }
                            | ProblemCode::Mode1Unrecognized { .. }
                    )
            });
            if !said {
                different.push(format!(
                    "{name}: some mode is misread and the app gives no numbering error"
                ));
            }
            continue;
        }
        let app = Counts::of_app(report, &caps);
        let fw = Counts::of_firmware(firmware);
        let same = app.n_modes == fw.n_modes
            && app.ignored_modes == fw.ignored_modes
            && app.mode_n == fw.mode_n
            && app.runs == fw.runs
            && app.skipped <= fw.skipped;
        if !same {
            different.push(format!("{name}:\n  app      {app:?}\n  firmware {fw:?}"));
        }
        modes += fw.n_modes;
        runs += fw.runs;
        skipped += fw.skipped;
        not_listed += fw.skipped.saturating_sub(app.skipped);
    }
    eprintln!(
        "factory profiles: {} in {}, {} imported, {} without a profile sheet (the firmware agrees), {} not read by the \
         app; {modes} modes, {runs} rows run and {skipped} skipped by the firmware ({not_listed} of them half rows the \
         app does not list); {misread} with a numbering difference",
        paths.len(),
        source.display(),
        imported.len(),
        without_profile.len(),
        unread.len()
    );
    assert!(
        unread.is_empty(),
        "the app does not import {} factory profiles:\n{}",
        unread.len(),
        unread.join("\n")
    );
    assert!(
        different.is_empty(),
        "the app and the firmware do not read {} of {} factory profiles the same:\n{}",
        different.len(),
        imported.len(),
        different.join("\n")
    );
}
