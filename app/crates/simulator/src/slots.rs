//! `slots.csv`: which profile goes in each of the controller's 5 slots (PROTOCOL.md §6).
//!
//! It reads the file **the same as the firmware** (`firmware/core/slots.c`, `slots_parse`): rows
//! `slot,<1 to 5>,<file or empty>,<RRGGBB>` separated by `\n` (with or without `\r`), no header. A bad
//! row is ignored; a bad colour leaves the default (but the file does count); a file repeated
//! in two slots stays in the lower-numbered one. The `hold_ms` and `direction` rows belong to the side
//! tube gesture, which the simulator does not measure, and are skipped like any other.

/// Slots of the controller (`hello.slots`).
pub(crate) const N_SLOTS: usize = 5;
/// LED colour of a slot with no colour of its own: `0050FF`.
pub(crate) const DEFAULT_COLOR: [u8; 3] = [0x00, 0x50, 0xFF];
/// The longest a file name can be (`V1_NAME_MAX`).
const MAX_NAME: usize = 31;

/// A slot: the file it names (empty = empty slot), as it comes in `slots.csv`, and its colour.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Slot {
    pub(crate) file: Vec<u8>,
    pub(crate) color: [u8; 3],
}

impl Default for Slot {
    fn default() -> Self {
        Self {
            file: Vec::new(),
            color: DEFAULT_COLOR,
        }
    }
}

/// Unsigned decimal integer of 1 to 9 digits.
fn integer(c: &[u8]) -> Option<u32> {
    if c.is_empty() || c.len() > 9 || !c.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(c.iter().fold(0, |x, d| x * 10 + u32::from(d - b'0')))
}

/// Six hexadecimal digits, upper or lower case.
fn color(c: &[u8]) -> Option<[u8; 3]> {
    if c.len() != 6 {
        return None;
    }
    // Byte by byte, like `hexv` of the firmware: a character that is not ASCII is not a hexadecimal digit.
    let hex = |b: u8| char::from(b).to_digit(16).filter(|_| b.is_ascii_hexdigit());
    let mut rgb = [0; 3];
    for (i, v) in rgb.iter_mut().enumerate() {
        let high = hex(c[2 * i])?;
        let low = hex(c[2 * i + 1])?;
        *v = u8::try_from(high * 16 + low).ok()?;
    }
    Some(rgb)
}

/// A row without its `\r\n`.
fn row(r: &mut [Slot; N_SLOTS], l: &[u8]) {
    let fields: Vec<&[u8]> = l.split(|&b| b == b',').collect();
    if fields.len() != 4 || fields[0] != b"slot" {
        return;
    }
    let Some(k) = integer(fields[1]).filter(|k| (1..=N_SLOTS as u32).contains(k)) else {
        return;
    };
    if fields[2].len() > MAX_NAME {
        return;
    }
    r[k as usize - 1] = Slot {
        file: fields[2].to_vec(),
        color: color(fields[3]).unwrap_or(DEFAULT_COLOR),
    };
}

/// What a `slots.csv` says, before checking whether its files exist.
pub(crate) fn read(text: &[u8]) -> [Slot; N_SLOTS] {
    let mut r: [Slot; N_SLOTS] = Default::default();
    for line in text.split(|&b| b == b'\n') {
        let l = line.strip_suffix(b"\r").unwrap_or(line);
        if !l.is_empty() {
            row(&mut r, l);
        }
    }
    for a in 0..N_SLOTS {
        if r[a].file.is_empty() {
            continue;
        }
        for b in a + 1..N_SLOTS {
            if !r[b].file.is_empty() && r[a].file.eq_ignore_ascii_case(&r[b].file) {
                r[b].file.clear();
            }
        }
    }
    r
}

/// The next slot (1 to 5) with a profile after `active`, wrapping around (`slots_next`); `active` if there is no
/// other; 0 if there is none. An `active` outside 1 to 5 gives the first with a profile.
pub(crate) fn next(active: u8, with_profile: &[bool; N_SLOTS]) -> u8 {
    if !with_profile.iter().any(|&b| b) {
        return 0;
    }
    let active = if (1..=N_SLOTS as u8).contains(&active) {
        usize::from(active)
    } else {
        0
    };
    (1..=N_SLOTS)
        .map(|k| (active + k - 1) % N_SLOTS)
        .find(|&i| with_profile[i])
        .map_or(active as u8, |i| i as u8 + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_like_the_firmware() {
        let r = read(
            b"slot,1,a.csv,ff8800\r\nslot,2,b.csv,FF88\nslot,3,A.CSV,000000\n\
slot,4,x.csv,000000,extra\nslot,0,y.csv,000000\nslot,5,\nhold_ms,2000\n\nslot,5,,123456",
        );
        assert_eq!(r[0].file, b"a.csv");
        assert_eq!(r[0].color, [0xFF, 0x88, 0x00]);
        assert_eq!(
            (r[1].file.as_slice(), r[1].color),
            (&b"b.csv"[..], DEFAULT_COLOR)
        );
        assert!(r[2].file.is_empty(), "repeated: slot 1 wins");
        assert!(r[3].file.is_empty(), "five fields");
        assert_eq!(
            (r[4].file.as_slice(), r[4].color),
            (&b""[..], [0x12, 0x34, 0x56])
        );
    }

    #[test]
    fn a_colour_with_a_non_ascii_character_is_not_a_colour() {
        // «aébcd» is 6 bytes (the é takes two): it does not blow up and leaves the default colour.
        assert_eq!("aébcd".len(), 6);
        assert_eq!(color("aébcd".as_bytes()), None);
        let r = read("slot,1,a.csv,aébcd\n".as_bytes());
        assert_eq!(
            (r[0].file.as_slice(), r[0].color),
            (&b"a.csv"[..], DEFAULT_COLOR)
        );
        assert_eq!(color(b"0a0B0f"), Some([0x0A, 0x0B, 0x0F]));
    }

    #[test]
    fn next_with_wrap_around() {
        let with = [true, false, true, false, false];
        assert_eq!(next(1, &with), 3);
        assert_eq!(next(3, &with), 1);
        assert_eq!(next(0, &with), 1);
        assert_eq!(next(2, &with), 3);
        assert_eq!(next(1, &[true, false, false, false, false]), 1);
        assert_eq!(next(1, &[false; 5]), 0);
    }
}
