//! The PlayStation output names that have an exact Xbox equivalent.
//!
//! The QuadStick template and many profiles in its library are written with PlayStation names
//! (`left_1`, `x`, `circle`...). The v1 controller capabilities (`capabilities_v1.json`) use the
//! Xbox ones (`left_bumper`, `A`, `B`...) and do **not** accept the others as synonyms: a row
//! with a PlayStation output does not run, and the message says which its equivalent is.
//!
//! So the app converts them **on import** ([`crate::import_profile`], owner's decision of 2026-11-13): the firmware keeps
//! reading only the Xbox names. A profile that reaches the profiles folder some other way keeps them until
//! [`crate::Editing::convert_to_xbox`]; and one copied to the controller without the app (USB drive mode) is not converted.
//!
//! The table is explicit: the name catalogue ([`sheetfile::vocab::output_platform`]) says which convention each output
//! name belongs to, but does not pair them. The test `each_pair_is_a_playstation_name_and_its_xbox_partner` checks
//! every pair against it.

use sheetfile::{ProfileFile, SheetType};

/// PlayStation -> Xbox pairs. `start` has the same name in both.
pub(crate) const PLAYSTATION_TO_XBOX: [(&str, &str); 13] = [
    ("left_1", "left_bumper"),
    ("left_2", "left_trigger"),
    ("left_3", "left_stick"),
    ("right_1", "right_bumper"),
    ("right_2", "right_trigger"),
    ("right_3", "right_stick"),
    ("x", "A"),
    ("circle", "B"),
    ("square", "X"),
    ("triangle", "Y"),
    ("select", "back"),
    ("ps3", "guide"),
    ("start", "start"),
];

/// The label of cell A3 of each mode when its names are the PlayStation / the Xbox ones.
const PLAYSTATION_CAPTION: &str = "PlayStation Outputs";
const XBOX_CAPTION: &str = "XBox Outputs";

/// The Xbox output equivalent to a PlayStation output (`circle` gives `B`). Case-sensitive,
/// like the controller: `x` is the PlayStation cross and `X` is the Xbox X button. `None`
/// if it is not one of the twelve that change name (`start` is already valid as is).
pub(crate) fn xbox_equivalent(output: &str) -> Option<&'static str> {
    PLAYSTATION_TO_XBOX
        .iter()
        .find(|(ps, xbox)| *ps == output && ps != xbox)
        .map(|&(_, xbox)| xbox)
}

/// What [`convert`] changed: how many outputs (column A of a row) and how many "PlayStation Outputs" labels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct Conversion {
    pub outputs: usize,
    pub captions: usize,
}

impl Conversion {
    /// All the cells it changed.
    pub fn cells(self) -> usize {
        self.outputs + self.captions
    }
}

/// Converts the PlayStation outputs of the table, and the "PlayStation Outputs" label of every
/// profile mode, to Xbox. Only the cell of that output (column A) and that of the label change: the notes,
/// the action names and the other columns stay as they were. Returns how many outputs and labels it
/// changed.
pub(crate) fn convert(profile: &mut ProfileFile) -> Conversion {
    // (row, new value, it is an output)
    let mut changes: Vec<(usize, &'static str, bool)> = Vec::new();
    for sheet in profile
        .document
        .sheets
        .iter()
        .filter(|s| s.sheet_type == SheetType::ProfileName)
    {
        if sheet.header_label.eq_ignore_ascii_case(PLAYSTATION_CAPTION) {
            changes.push((sheet.start_row + 2, XBOX_CAPTION, false));
        }
        for b in &sheet.bindings {
            if let Some(xbox) = xbox_equivalent(&b.output) {
                changes.push((b.row, xbox, true));
            }
        }
    }
    // No cell changes row, so the row numbers above stay valid throughout.
    let mut done = Conversion::default();
    for (row, new_value, is_output) in changes {
        if profile.set_cell(row, 0, new_value.to_owned()) {
            if is_output {
                done.outputs += 1;
            } else {
                done.captions += 1;
            }
        }
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_is_the_one_in_the_contract() {
        assert_eq!(
            PLAYSTATION_TO_XBOX,
            [
                ("left_1", "left_bumper"),
                ("left_2", "left_trigger"),
                ("left_3", "left_stick"),
                ("right_1", "right_bumper"),
                ("right_2", "right_trigger"),
                ("right_3", "right_stick"),
                ("x", "A"),
                ("circle", "B"),
                ("square", "X"),
                ("triangle", "Y"),
                ("select", "back"),
                ("ps3", "guide"),
                ("start", "start"),
            ]
        );
    }

    #[test]
    fn each_pair_is_a_playstation_name_and_its_xbox_partner() {
        // In the catalogue each PlayStation name of the table is only a PlayStation name and its partner only an Xbox
        // one; `start`, the same in both, is both: this is not an assumption.
        use sheetfile::Platform;
        use sheetfile::vocab::output_platform;
        for (ps, xbox) in PLAYSTATION_TO_XBOX {
            if ps == xbox {
                assert_eq!(output_platform(ps), Some(Platform::Both), "{ps}");
            } else {
                assert_eq!(output_platform(ps), Some(Platform::Playstation), "{ps}");
                assert_eq!(output_platform(xbox), Some(Platform::Xbox), "{xbox}");
            }
        }
        assert_eq!(
            PLAYSTATION_TO_XBOX
                .iter()
                .filter(|(ps, xbox)| ps != xbox)
                .count(),
            12
        );
    }

    #[test]
    fn the_xbox_ones_belong_to_the_controller_and_the_playstation_ones_do_not() {
        let caps = protocol::Capabilities::v1();
        for (ps, xbox) in PLAYSTATION_TO_XBOX {
            assert!(caps.output(xbox), "{xbox}");
            assert_eq!(caps.output(ps), ps == xbox, "{ps}");
        }
    }

    #[test]
    fn the_equivalent_is_case_sensitive_and_makes_nothing_up() {
        assert_eq!(xbox_equivalent("x"), Some("A"));
        assert_eq!(xbox_equivalent("X"), None, "X is the Xbox X button");
        assert_eq!(xbox_equivalent("circle"), Some("B"));
        assert_eq!(xbox_equivalent("start"), None, "already valid");
        assert_eq!(xbox_equivalent("touch"), None, "no equivalent in the table");
        assert_eq!(xbox_equivalent("increment_mode"), None);
        assert_eq!(xbox_equivalent(""), None);
    }
}
