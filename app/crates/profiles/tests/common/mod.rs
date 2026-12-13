//! Utilities for the `profiles` tests. Everything under test is generated here: there are no third-party
//! profiles in the repository.

#![allow(dead_code)]

use protocol::Fitted;
use qcm_config::{ProfileFile, parse_csv};

/// A two-mode profile, written the way this app saves it (commas, UTF-8).
/// Mode 1: three rows that controller v1 executes and a note containing a comma in column K.
pub const PROFILE: &str = "QuadStick Configuration,Version 1.5,,Test\n\
Profile Name,,Mode one,,,,,,,,Notes\n\
test.csv\n\
XBox Outputs,Function,usb,,,,,,,,,Action\n\
A,normal,mp_center_puff,,,,,,,,\"saltar, rápido\",Jump\n\
B,normal,mp_center_sip\n\
left_trigger,normal,lip\n\
\n\
Profile Name,,Mode two\n\
\n\
XBox Outputs,Function,usb\n\
Y,normal,mp_left_sip\n";

/// A two-mode profile with PlayStation output names: the twelve that have an exact Xbox equivalent
/// (in mode 1, one per input), `start` (which has the same name), `touch` (no equivalent) and an
/// output that is already an Xbox one. With notes, an action name and an M column.
pub const WITH_PLAYSTATION: &str = "QuadStick Configuration,Version 1.5,,With PlayStation\n\
Profile Name,,Mode one,,,,,,,,Notes\n\
ps.csv\n\
PlayStation Outputs,Function,usb,,,,,,,,,Action\n\
x,normal,mp_left_sip,,,,,,,,\"note, with a comma\",Jump,column M\n\
circle,normal,mp_left_puff\n\
square,normal,mp_center_sip\n\
triangle,normal,mp_center_puff\n\
left_1,normal,mp_right_sip\n\
left_2,normal,mp_right_puff\n\
left_3,normal,mp_left_sip_soft\n\
right_1,normal,mp_left_puff_soft\n\
right_2,normal,mp_center_sip_soft\n\
right_3,normal,mp_center_puff_soft\n\
select,normal,mp_right_sip_soft\n\
ps3,normal,mp_right_puff_soft\n\
start,normal,lip\n\
touch,normal,up\n\
A,normal,right_sip,,,,,,,,Xbox only\n\
\n\
Profile Name,,Mode two\n\
\n\
PlayStation Outputs,Function,usb\n\
x,normal,lip\n";

/// The thirteen PlayStation → Xbox pairs, written here separately from the crate's own so that a change
/// to the table gets noticed.
pub const PS_XBOX_PAIRS: [(&str, &str); 13] = [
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

pub const ALL_FITTED: Fitted = Fitted {
    ps: [true, true, true, true],
    lip: true,
    joy: true,
    in_jack: true,
};

/// The version of that text that Excel writes in Spanish: `;` separator, quotes only where
/// they are needed with `;`, and Windows-1252.
pub fn excel_es(csv: &str) -> Vec<u8> {
    let mut output = String::new();
    for row in parse_csv(csv) {
        let cells: Vec<String> = row
            .iter()
            .map(|c| {
                if c.contains([';', '"', '\n', '\r']) {
                    format!("\"{}\"", c.replace('"', "\"\""))
                } else {
                    c.clone()
                }
            })
            .collect();
        output.push_str(&cells.join(";"));
        output.push_str("\r\n");
    }
    let (bytes, _, gaps) = encoding_rs::WINDOWS_1252.encode(&output);
    assert!(!gaps, "the test text fits in Windows-1252");
    bytes.into_owned()
}

/// The canonical text of a CSV as the app saves it.
pub fn canonical(csv: &str) -> String {
    let mut p = ProfileFile::load(csv);
    p.normalize_for_device_csv();
    p.to_csv_text()
}

/// What the last `name` row of the `Preferences` sheet of a `prefs.csv` says (column B).
pub fn pref_en(prefs_csv: &str, name: &str) -> Option<String> {
    let p = ProfileFile::load(prefs_csv);
    p.document
        .sheets
        .iter()
        .flat_map(|s| s.bindings.iter())
        .rfind(|b| b.output == name)
        .map(|b| b.function.clone())
}

/// The number and name of each mode of a view's modes.
pub fn mode_names(modes: &[profiles::ModeView]) -> Vec<(u32, Option<String>)> {
    modes.iter().map(|m| (m.n, m.name.clone())).collect()
}
