//! The model of `slots.csv`: the controller's 5 slots (which profile goes in each one and which colour
//! the LEDs show for it) and the side-tube gesture that switches slot.
//!
//! It is read with the same rules as `firmware/core/slots.c`: `hold_ms` from 500 to 5000 (otherwise the
//! default value), `direction` `puff` or `sip`, slot from 1 to 5, a repeated file stays
//! in the lowest-numbered slot and a colour that is not valid becomes the factory `0050FF`. The app, however, always writes the yellow `FFD000` ([`SLOT_COLOR`]).

use std::fmt;

use protocol::same_name;
use serde::{Deserialize, Serialize};

/// Number of slots on the controller.
pub const N_SLOTS: usize = 5;
/// Default colour of a slot in the firmware (blue).
pub const DEFAULT_COLOR: [u8; 3] = [0x00, 0x50, 0xFF];
/// The LED colour of every slot according to the app: yellow `FFD000`. It is not chosen and is always written to `slots.csv`.
pub const SLOT_COLOR: [u8; 3] = [0xFF, 0xD0, 0x00];
/// Default time the side tube's puff (or sip) has to be held.
pub const DEFAULT_HOLD_MS: u16 = 2000;
/// Minimum gesture time.
pub const HOLD_MIN_MS: u16 = 500;
/// Maximum gesture time.
pub const HOLD_MAX_MS: u16 = 5000;
/// Maximum bytes of a file's name (the firmware's `V1_NAME_MAX` counts bytes).
const MAX_FILE_NAME: usize = 31;

/// A slot: the profile it holds (if any) and the colour of its LEDs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Slot {
    pub file: Option<String>,
    pub color: [u8; 3],
}

impl Slot {
    fn empty() -> Self {
        Self {
            file: None,
            color: DEFAULT_COLOR,
        }
    }
}

/// Which way the side-tube gesture is made.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum GestureDirection {
    Puff,
    Sip,
}

/// A row of `slots.csv` that could not be used, or a file that is discarded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SlotsNotice {
    /// The row (the first is 1) is not valid; it is ignored, or the default value is used.
    InvalidRow(usize),
    /// The file was in two slots; it stays in the lowest-numbered one.
    RepeatedFile(String),
}

/// Why a change to the slots is rejected.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SlotsError {
    /// The gesture time is outside 500 to 5000 ms.
    HoldOutOfRange(u16),
}

impl fmt::Display for SlotsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::HoldOutOfRange(v) => write!(
                f,
                "{v} ms is not valid for the gesture: it must be between {HOLD_MIN_MS} and {HOLD_MAX_MS} ms"
            ),
        }
    }
}

impl std::error::Error for SlotsError {}

/// The contents of `slots.csv`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Slots {
    pub slots: [Slot; N_SLOTS],
    pub hold_ms: u16,
    pub direction: GestureDirection,
}

fn color_of(t: &str) -> Option<[u8; 3]> {
    if t.len() != 6 || !t.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let v = |i: usize| u8::from_str_radix(&t[i..i + 2], 16).ok();
    Some([v(0)?, v(2)?, v(4)?])
}

fn integer(t: &str) -> Option<u32> {
    if t.is_empty() || t.len() > 9 || !t.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    t.parse().ok()
}

impl Slots {
    /// Five empty slots, factory colour, 2000 ms and puff.
    pub fn with_defaults() -> Self {
        Self {
            slots: std::array::from_fn(|_| Slot::empty()),
            hold_ms: DEFAULT_HOLD_MS,
            direction: GestureDirection::Puff,
        }
    }

    /// Reads a `slots.csv`. Never fails: whatever is not valid is ignored (or becomes the default value) and
    /// is counted in the warnings.
    pub fn read(text: &str) -> (Self, Vec<SlotsNotice>) {
        let mut r = Self::with_defaults();
        let mut warnings = Vec::new();
        for (i, line) in text.split('\n').enumerate() {
            let line = line.strip_suffix('\r').unwrap_or(line);
            if line.is_empty() {
                continue;
            }
            if !r.row(line) {
                warnings.push(SlotsNotice::InvalidRow(i + 1));
            }
        }
        // A file in two slots: the lowest-numbered one wins.
        for a in 0..N_SLOTS {
            let Some(fa) = r.slots[a].file.clone() else {
                continue;
            };
            for b in a + 1..N_SLOTS {
                if r.slots[b]
                    .file
                    .as_deref()
                    .is_some_and(|fb| same_name(&fa, fb))
                {
                    r.slots[b].file = None;
                    warnings.push(SlotsNotice::RepeatedFile(fa.clone()));
                }
            }
        }
        (r, warnings)
    }

    /// A line without a line break. `false` if it is not valid (even if something may have changed, such as the colour).
    fn row(&mut self, line: &str) -> bool {
        let fields: Vec<&str> = line.split(',').collect();
        match fields[0] {
            "slot" => {
                let [_, n, file, color] = fields[..] else {
                    return false;
                };
                let Some(n) = integer(n).filter(|n| (1..=N_SLOTS as u32).contains(n)) else {
                    return false;
                };
                if file.len() > MAX_FILE_NAME {
                    return false;
                }
                let s = &mut self.slots[n as usize - 1];
                s.file = (!file.is_empty()).then(|| file.to_string());
                match color_of(color) {
                    Some(c) => {
                        s.color = c;
                        true
                    }
                    None => {
                        s.color = DEFAULT_COLOR;
                        false
                    }
                }
            }
            "hold_ms" => {
                let [_, v] = fields[..] else { return false };
                match integer(v).filter(|v| (HOLD_MIN_MS as u32..=HOLD_MAX_MS as u32).contains(v)) {
                    Some(v) => {
                        self.hold_ms = v as u16;
                        true
                    }
                    None => false,
                }
            }
            "direction" => match fields[..] {
                [_, "puff"] => {
                    self.direction = GestureDirection::Puff;
                    true
                }
                [_, "sip"] => {
                    self.direction = GestureDirection::Sip;
                    true
                }
                _ => false,
            },
            _ => false,
        }
    }

    /// The text of `slots.csv`, exactly as the firmware writes it.
    pub fn to_text(&self) -> String {
        let mut t = String::new();
        for (i, s) in self.slots.iter().enumerate() {
            t.push_str(&format!(
                "slot,{},{},{:02X}{:02X}{:02X}\n",
                i + 1,
                s.file.as_deref().unwrap_or(""),
                s.color[0],
                s.color[1],
                s.color[2]
            ));
        }
        t.push_str(&format!("hold_ms,{}\n", self.hold_ms));
        t.push_str(match self.direction {
            GestureDirection::Puff => "direction,puff\n",
            GestureDirection::Sip => "direction,sip\n",
        });
        t
    }

    /// The number (1 to 5) of the slot that holds that file, ignoring case.
    pub fn slot_of(&self, file: &str) -> Option<u8> {
        self.slots
            .iter()
            .position(|r| r.file.as_deref().is_some_and(|f| same_name(f, file)))
            .map(|i| i as u8 + 1)
    }

    /// The first slot (1 to 5) without a file.
    pub fn first_free(&self) -> Option<u8> {
        self.slots
            .iter()
            .position(|r| r.file.is_none())
            .map(|i| i as u8 + 1)
    }

    /// Sets (or removes, with `None`) the file of slot `n` (1 to 5; any other number does nothing).
    /// A file cannot be in two slots: if it was already in another, it is removed from it.
    pub fn assign(&mut self, n: u8, file: Option<String>) {
        let Some(i) = Self::index(n) else { return };
        if let Some(f) = &file {
            for (j, r) in self.slots.iter_mut().enumerate() {
                if j != i && r.file.as_deref().is_some_and(|g| same_name(g, f)) {
                    r.file = None;
                }
            }
        }
        self.slots[i].file = file;
    }

    /// Changes the gesture. The time has to be between 500 and 5000 ms.
    pub fn set_gesture(&mut self, hold_ms: u16, d: GestureDirection) -> Result<(), SlotsError> {
        if !(HOLD_MIN_MS..=HOLD_MAX_MS).contains(&hold_ms) {
            return Err(SlotsError::HoldOutOfRange(hold_ms));
        }
        self.hold_ms = hold_ms;
        self.direction = d;
        Ok(())
    }

    fn index(n: u8) -> Option<usize> {
        (1..=N_SLOTS as u8).contains(&n).then(|| n as usize - 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_the_shared_example() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../protocol/slots/example.csv"
        );
        let text = std::fs::read_to_string(path).expect("example.csv");
        let (r, warnings) = Slots::read(&text);
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(r.slots[0].file.as_deref(), Some("Baldurs_Gate_3.csv"));
        assert_eq!(r.slots[0].color, [0x00, 0x50, 0xFF]);
        assert_eq!(r.slots[1].file.as_deref(), Some("Elden_Ring.csv"));
        assert_eq!(r.slots[1].color, [0xFF, 0x88, 0x00]);
        for i in 2..N_SLOTS {
            assert_eq!(r.slots[i].file, None);
            assert_eq!(r.slots[i].color, DEFAULT_COLOR);
        }
        assert_eq!(r.hold_ms, 2000);
        assert_eq!(r.direction, GestureDirection::Puff);
    }

    #[test]
    fn round_trip() {
        let mut r = Slots::with_defaults();
        r.assign(2, Some("One.csv".into()));
        r.assign(5, Some("Two.csv".into()));
        r.set_gesture(3500, GestureDirection::Sip).unwrap();
        let (v, warnings) = Slots::read(&r.to_text());
        assert!(warnings.is_empty());
        assert_eq!(v, r);
        assert!(r.to_text().contains("slot,5,Two.csv,0050FF\n"));
        assert!(r.to_text().ends_with("hold_ms,3500\ndirection,sip\n"));
    }

    #[test]
    fn an_out_of_range_hold_is_warned_about_and_uses_the_default() {
        for h in ["499", "5001", "0", "abc", "-1"] {
            let (r, warnings) = Slots::read(&format!("hold_ms,{h}\r\ndirection,odd\r\n"));
            assert_eq!(r.hold_ms, DEFAULT_HOLD_MS, "{h}");
            assert_eq!(r.direction, GestureDirection::Puff);
            assert_eq!(
                warnings,
                vec![SlotsNotice::InvalidRow(1), SlotsNotice::InvalidRow(2)]
            );
        }
        let (r, warnings) = Slots::read("hold_ms,500\nhold_ms,5000\n");
        assert_eq!(r.hold_ms, 5000);
        assert!(warnings.is_empty());
    }

    #[test]
    fn set_gesture_rejects_499_and_5001() {
        let mut r = Slots::with_defaults();
        assert_eq!(
            r.set_gesture(499, GestureDirection::Sip),
            Err(SlotsError::HoldOutOfRange(499))
        );
        assert!(r.set_gesture(5001, GestureDirection::Sip).is_err());
        assert_eq!(r.hold_ms, DEFAULT_HOLD_MS);
        assert_eq!(r.direction, GestureDirection::Puff);
        assert!(r.set_gesture(500, GestureDirection::Sip).is_ok());
        assert!(r.set_gesture(5000, GestureDirection::Puff).is_ok());
    }

    #[test]
    fn the_file_name_is_measured_in_bytes() {
        // 31 bytes are valid; 16 "ñ" are 16 characters but 32 bytes, as the firmware counts them.
        let len = format!("{}.csv", "a".repeat(27));
        let (r, warnings) = Slots::read(&format!(
            "slot,1,{len},0050FF
"
        ));
        assert!(warnings.is_empty());
        assert_eq!(r.slots[0].file.as_deref(), Some(len.as_str()));
        let (r, warnings) = Slots::read(&format!(
            "slot,1,{},0050FF
",
            "ñ".repeat(16)
        ));
        assert_eq!(warnings, vec![SlotsNotice::InvalidRow(1)]);
        assert_eq!(r.slots[0].file, None);
    }

    #[test]
    fn slot_of_ignores_case() {
        let mut r = Slots::with_defaults();
        r.assign(3, Some("Elden_Ring.csv".into()));
        assert_eq!(r.slot_of("elden_ring.CSV"), Some(3));
        assert_eq!(r.slot_of("other.csv"), None);
    }

    #[test]
    fn first_free_and_none() {
        let mut r = Slots::with_defaults();
        assert_eq!(r.first_free(), Some(1));
        r.assign(1, Some("a.csv".into()));
        r.assign(3, Some("c.csv".into()));
        assert_eq!(r.first_free(), Some(2));
        for (n, f) in [(2, "b.csv"), (4, "d.csv"), (5, "e.csv")] {
            r.assign(n, Some(f.into()));
        }
        assert_eq!(r.first_free(), None);
    }

    #[test]
    fn assigning_an_already_assigned_file_removes_it_from_the_other_slot() {
        let mut r = Slots::with_defaults();
        r.assign(1, Some("Game.csv".into()));
        r.assign(4, Some("GAME.csv".into()));
        assert_eq!(r.slots[0].file, None);
        assert_eq!(r.slot_of("game.csv"), Some(4));
        r.assign(4, None);
        assert_eq!(r.slot_of("game.csv"), None);
        // Outside 1 to 5 it does nothing.
        r.assign(0, Some("x.csv".into()));
        r.assign(6, Some("x.csv".into()));
        assert_eq!(r, Slots::with_defaults());
    }

    #[test]
    fn repeated_the_lowest_wins_bad_colour_and_odd_rows() {
        let (r, warnings) = Slots::read(
            "slot,1,A.csv,00ff00\nslot,2,a.CSV,zzzzzz\nslot,6,B.csv,000000\nfoo,1\nslot,3,C.csv\n",
        );
        assert_eq!(r.slots[0].file.as_deref(), Some("A.csv"));
        assert_eq!(r.slots[1].file, None);
        assert_eq!(r.slots[1].color, DEFAULT_COLOR);
        assert_eq!(
            warnings,
            vec![
                SlotsNotice::InvalidRow(2),
                SlotsNotice::InvalidRow(3),
                SlotsNotice::InvalidRow(4),
                SlotsNotice::InvalidRow(5),
                SlotsNotice::RepeatedFile("A.csv".into()),
            ]
        );
    }
}
