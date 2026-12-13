//! The protocol v1 contract lives **only once**, in `app/PROTOCOL.md` and `app/protocol/` (exhaustive review,
//! an architecture finding). The firmware had a hand-made copy of both (`firmware/PROTOCOLO_v1.md`,
//! `firmware/tests/casos_v1/`) that fell behind: §6.1 and cases 13 to 15 were missing, and nothing checked it. Now
//! its tests read the cases in `app/protocol/cases` and its document only points to the app's.
//!
//! This test fails if a copy reappears. If the tree has no `firmware/` (a copy of `app/` only), it says so
//! and checks nothing.

use std::fs;
use std::path::PathBuf;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn text(path: &PathBuf) -> String {
    fs::read_to_string(path).unwrap_or_else(|e| panic!("could not read {}: {e}", path.display()))
}

#[test]
fn the_firmware_does_not_have_its_own_copy_of_the_contract() {
    let firmware = repo_root().join("firmware");
    if !firmware.is_dir() {
        eprintln!(
            "without {}: the firmware is not checked",
            firmware.display()
        );
        return;
    }
    let mut failures = Vec::new();
    if firmware.join("tests/casos_v1").exists() {
        failures.push("firmware/tests/casos_v1 exists: it is a copy of app/protocol".to_owned());
    }
    let cmake = text(&firmware.join("tests/CMakeLists.txt"));
    if !cmake.contains("app/protocol/cases") {
        failures.push(
            "firmware/tests/CMakeLists.txt does not pass the cases of app/protocol/cases"
                .to_owned(),
        );
    }
    let serial_script = text(&firmware.join("tools/v1_cases_serial.py"));
    if !serial_script.contains("\"protocol\" / \"cases\"") {
        failures.push(
            "firmware/tools/v1_cases_serial.py does not read the cases of app/protocol/cases"
                .to_owned(),
        );
    }
    let document = text(&firmware.join("PROTOCOLO_v1.md"));
    if !document.contains("app/PROTOCOL.md")
        || document.lines().filter(|l| !l.trim().is_empty()).count() > 3
    {
        failures.push(
            "firmware/PROTOCOLO_v1.md has to refer to app/PROTOCOL.md, not copy it".to_owned(),
        );
    }
    assert!(
        failures.is_empty(),
        "the contract is there twice:\n{}",
        failures.join("\n")
    );
}

/// And what the firmware tests read exists: the app's cases, with the 13, 14 and 15 that the copy lacked.
#[test]
fn the_cases_the_firmware_reads_are_in_the_app() {
    let cases = repo_root().join("app/protocol/cases");
    for n in ["13_", "14_", "15_"] {
        let present = fs::read_dir(&cases)
            .unwrap()
            .filter_map(Result::ok)
            .any(|e| e.file_name().to_string_lossy().starts_with(n));
        assert!(present, "case {n}* is missing in {}", cases.display());
    }
}

/// The board test cannot hard-code how many cases there are: the cases are now the app's (currently 15) and a hand-written
/// "12/12" made it fail every time (wave 2 review).
#[test]
fn the_board_test_does_not_fix_the_number_of_cases() {
    let path = repo_root().join("firmware/tools/v1_board_test.py");
    if !path.is_file() {
        eprintln!("without {}: not checked", path.display());
        return;
    }
    let source = text(&path);
    for fixed in ["12/12", "12 cases"] {
        assert!(
            !source.contains(fixed),
            "{} has «{fixed}» written by hand: the cases are those of app/protocol/cases",
            path.display()
        );
    }
}

/// With no cases (a tree without `app/`) the serial test has to fail, not print "0/0 cases" and pass
/// (wave 2 review). The same as `run_v1_cases.py` does.
#[test]
fn the_serial_test_fails_without_cases() {
    let path = repo_root().join("firmware/tools/v1_cases_serial.py");
    if !path.is_file() {
        eprintln!("without {}: not checked", path.display());
        return;
    }
    let source = text(&path);
    let checks = source
        .find("if not cases:")
        .unwrap_or_else(|| panic!("{} does not check that there are cases", path.display()));
    let start_line = source
        .find("m = Controller(")
        .unwrap_or_else(|| panic!("{} does not open the controller", path.display()));
    assert!(
        checks < start_line,
        "{} has to check whether there are cases before opening the port",
        path.display()
    );
    assert!(
        source[checks..start_line].contains("sys.exit("),
        "{} has to exit with an error if there are no cases",
        path.display()
    );
}
