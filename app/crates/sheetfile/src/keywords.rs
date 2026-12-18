// SPDX-License-Identifier: GPL-3.0-or-later
//! How a cell is recognised as the start of a sheet or as the file's version header.
//!
//! Two readers look at a sheet keyword. This app is lenient (so that it can show a sheet and say what
//! is wrong with it); the controller's firmware is strict. Both rules are here.

use crate::document::SheetType;

/// The words that start the version header in cell A1.
pub(crate) const FILE_HEADER: &str = "QuadStick Configuration";

const PROFILE: &str = "Profile";
const PREFERENCES: &str = "Preferences";
const INFRARED: &str = "Infrared";

/// `text` contains `word`, comparing ASCII letters without case.
fn contains_ignoring_ascii_case(text: &str, word: &str) -> bool {
    let word = word.as_bytes();
    text.as_bytes()
        .windows(word.len())
        .any(|window| window.eq_ignore_ascii_case(word))
}

/// The lenient rule, for a trimmed cell: it mentions `Profile`, or it is `Preferences` or `Infrared`.
pub(crate) fn is_sheet_keyword(cell: &str) -> bool {
    let cell = cell.trim();
    contains_ignoring_ascii_case(cell, PROFILE)
        || cell.eq_ignore_ascii_case(PREFERENCES)
        || cell.eq_ignore_ascii_case(INFRARED)
}

/// The strict rule, for the raw cell: it starts with one of the three keywords, exactly as written.
pub(crate) fn firmware_reads_keyword(raw: &str) -> bool {
    raw.starts_with(PROFILE) || raw.starts_with(PREFERENCES) || raw.starts_with(INFRARED)
}

/// The cell is exactly `Preferences` or `Infrared` once trimmed.
pub(crate) fn is_exact_side_sheet(cell: &str) -> bool {
    matches!(cell.trim(), PREFERENCES | INFRARED)
}

/// The kind of sheet a keyword cell opens. Only meaningful for a cell that passes [`is_sheet_keyword`].
pub(crate) fn sheet_type(cell: &str) -> SheetType {
    let cell = cell.trim();
    if contains_ignoring_ascii_case(cell, PROFILE) {
        SheetType::ProfileName
    } else if cell.eq_ignore_ascii_case(PREFERENCES) {
        SheetType::Preferences
    } else {
        SheetType::Infrared
    }
}

/// Cell A1 is a version header: after its leading blanks it starts with the header words, comparing
/// ASCII letters without case, byte by byte.
pub(crate) fn is_file_header(a1: &str) -> bool {
    let bytes = a1.trim_start().as_bytes();
    bytes.len() >= FILE_HEADER.len()
        && bytes[..FILE_HEADER.len()].eq_ignore_ascii_case(FILE_HEADER.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_lenient_rule_looks_for_profile_anywhere() {
        for yes in [
            "Profile Name",
            "GTA Profile",
            "profile name",
            "my_profile_x",
            " PROFILE ",
            "Preferences",
            "preferences",
            " Infrared ",
            "INFRARED",
        ] {
            assert!(is_sheet_keyword(yes), "{yes}");
        }
        for no in [
            "",
            "Prof",
            "Preferences 2",
            "Infrared codes",
            "left_trigger",
            "Pro file",
        ] {
            assert!(!is_sheet_keyword(no), "{no}");
        }
    }

    #[test]
    fn the_strict_rule_wants_the_keyword_at_the_start_as_written() {
        for yes in [
            "Profile Name",
            "Profile",
            "Preferences",
            "Infrared",
            "Preferences 2",
            "Profiles",
        ] {
            assert!(firmware_reads_keyword(yes), "{yes}");
        }
        for no in [
            " Profile",
            "profile name",
            "GTA Profile",
            "PREFERENCES",
            "",
            "infrared",
        ] {
            assert!(!firmware_reads_keyword(no), "{no}");
        }
    }

    #[test]
    fn the_sheet_type_comes_from_the_trimmed_keyword() {
        assert_eq!(sheet_type("Profile Name"), SheetType::ProfileName);
        assert_eq!(sheet_type(" gta profile "), SheetType::ProfileName);
        assert_eq!(sheet_type("Preferences Profile"), SheetType::ProfileName);
        assert_eq!(sheet_type("preferences"), SheetType::Preferences);
        assert_eq!(sheet_type(" Infrared"), SheetType::Infrared);
        assert!(is_exact_side_sheet(" Preferences "));
        assert!(is_exact_side_sheet("Infrared"));
        assert!(!is_exact_side_sheet("preferences"));
        assert!(!is_exact_side_sheet("Profile Name"));
    }

    #[test]
    fn the_version_header_is_matched_in_ascii_only() {
        assert!(is_file_header("QuadStick Configuration"));
        assert!(is_file_header("  quadstick configuration file"));
        assert!(is_file_header("QUADSTICK CONFIGURATIONé"));
        assert!(!is_file_header("QuadStick Config"));
        assert!(!is_file_header("x QuadStick Configuration"));
        // The Kelvin sign lowercases to `k`, but it is not the ASCII letter.
        assert!(!is_file_header("\u{212A}uadStick Configuration"));
        assert!(!is_file_header("QuadStic\u{212A} Configuration"));
        // A multi-byte character right where the header would end must not panic.
        assert!(!is_file_header("QuadStick Configuratioñ"));
        assert!(!is_file_header(""));
    }
}
