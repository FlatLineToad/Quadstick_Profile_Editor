//! Which pressure sensor measures each tube of the mouthpiece (PROTOCOL.md §7).
//!
//! This table is the only mapping: the app and the firmware share it. A profile's input
//! tokens (`mp_center_puff_soft`, `right_sip`...) carry the tube prefix.

/// The four tubes of the mouthpiece.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Tube {
    Left,
    Center,
    Right,
    /// The side tube.
    Side,
}

/// Tube, the `PSn` sensor that measures it (1 to 4) and the prefix of its input tokens.
pub const TUBES: [(Tube, u8, &str); 4] = [
    (Tube::Left, 1, "mp_left"),
    (Tube::Center, 2, "mp_center"),
    (Tube::Right, 3, "mp_right"),
    (Tube::Side, 4, "right"),
];

/// Gestures of a tube that exist as an input token: sip and puff, normal and soft.
const GESTURES: [&str; 4] = ["sip", "puff", "sip_soft", "puff_soft"];

/// The `PSn` sensor (1 to 4) that measures a tube input: `mp_center_puff_soft` gives `Some(2)`.
///
/// It only recognises a token of **a single tube**, exactly as is (case-sensitive, no trimming of
/// spaces). The lip (`lip`), the joystick directions (`left`, `right`, `up`, `down`), combined
/// tokens and those that do not exist give `None`.
pub fn input_sensor(token: &str) -> Option<u8> {
    TUBES.iter().find_map(|&(_, sensor, prefix)| {
        let gesture = token.strip_prefix(prefix)?.strip_prefix('_')?;
        GESTURES.contains(&gesture).then_some(sensor)
    })
}

/// The mouthpiece tube combinations (`mp_left_center_puff`: puffing into the left and center tubes at once): the prefix
/// of their tokens and the sensors of their tubes, like `COMBO` and `COMBO_MASK` of `firmware/core/qs_run.c`.
const COMBINATIONS: [(&str, &[u8]); 4] = [
    ("mp_left_center", &[1, 2]),
    ("mp_right_center", &[2, 3]),
    ("mp_left_right", &[1, 3]),
    ("mp_triple", &[1, 2, 3]),
];

/// The `PSn` sensors (1 to 4) a tube combination input uses: `mp_right_center_sip_soft` gives `Some(&[2, 3])`. Like
/// [`input_sensor`], case-sensitive and without trimming; a single tube or anything else gives `None`.
pub fn combination_sensors(token: &str) -> Option<&'static [u8]> {
    COMBINATIONS.iter().find_map(|&(prefix, sensors)| {
        let gesture = token.strip_prefix(prefix)?.strip_prefix('_')?;
        GESTURES.contains(&gesture).then_some(sensors)
    })
}

/// The eight joystick zones, from north clockwise (`ZONE` of `qs_run.c`): the token is the zone (outer ring) or the zone
/// and `_inner` (inner ring).
const JOYSTICK_ZONES: [&str; 8] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/// The input is measured with the joystick: a direction (`left`, `right`, `up`, `down`), a zone (`NE`, `NE_inner`...),
/// `any_direction` or `center`. Case-sensitive, like the firmware.
pub fn joystick_input(token: &str) -> bool {
    matches!(
        token,
        "left" | "right" | "up" | "down" | "any_direction" | "center"
    ) || JOYSTICK_ZONES
        .iter()
        .any(|z| token == *z || token.strip_prefix(z) == Some("_inner"))
}

/// The input is measured with the lip sensor: `lip`, or `lip_soft` (the lip held half way, a level of the position sensor;
/// `IN_LIP_SOFT` of `qs_run.c`). Case-sensitive, like the firmware.
pub fn lip_input(token: &str) -> bool {
    matches!(token, "lip" | "lip_soft")
}

/// The input is a push button on the IN jack: `digital_in_1` (tip) or `digital_in_2` (ring), `IN_DIN1`/`IN_DIN2` of
/// `qs_run.c`. Case-sensitive, like the firmware.
pub fn in_jack_input(token: &str) -> bool {
    matches!(token, "digital_in_1" | "digital_in_2")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_lip_inputs() {
        assert!(lip_input("lip") && lip_input("lip_soft"));
        assert!(!lip_input("Lip") && !lip_input("lip_hard") && !joystick_input("lip_soft"));
    }

    #[test]
    fn the_in_jack_inputs() {
        assert!(in_jack_input("digital_in_1") && in_jack_input("digital_in_2"));
        assert!(
            !in_jack_input("digital_in_3")
                && !in_jack_input("Digital_in_1")
                && !lip_input("digital_in_1")
        );
    }

    const SUFFIXES: [&str; 4] = ["sip", "puff", "sip_soft", "puff_soft"];

    #[test]
    fn combinations_and_their_sensors() {
        assert_eq!(
            combination_sensors("mp_left_center_puff"),
            Some(&[1, 2][..])
        );
        assert_eq!(
            combination_sensors("mp_right_center_sip_soft"),
            Some(&[2, 3][..])
        );
        assert_eq!(combination_sensors("mp_left_right_sip"), Some(&[1, 3][..]));
        assert_eq!(
            combination_sensors("mp_triple_puff_soft"),
            Some(&[1, 2, 3][..])
        );
        for token in [
            "mp_left_puff",
            "mp_triple",
            "mp_triple_puff_hard",
            "MP_TRIPLE_PUFF",
            "mp_center_left_puff",
        ] {
            assert_eq!(combination_sensors(token), None, "{token:?}");
        }
        // A combination is not a single tube.
        assert_eq!(input_sensor("mp_left_center_puff"), None);
    }

    #[test]
    fn joystick_inputs() {
        for token in [
            "left",
            "down",
            "N",
            "NW",
            "SE_inner",
            "any_direction",
            "center",
        ] {
            assert!(joystick_input(token), "{token:?}");
        }
        for token in [
            "lip",
            "constant",
            "n",
            "NNE",
            "N_outer",
            "ne_inner",
            "_inner",
            "mp_left_sip",
        ] {
            assert!(!joystick_input(token), "{token:?}");
        }
    }

    #[test]
    fn tubes() {
        assert_eq!(input_sensor("mp_center_puff_soft"), Some(2));
        assert_eq!(input_sensor("right_sip"), Some(4));
        assert_eq!(input_sensor("left"), None);
    }

    #[test]
    fn the_table_is_the_one_in_the_contract() {
        assert_eq!(
            TUBES,
            [
                (Tube::Left, 1, "mp_left"),
                (Tube::Center, 2, "mp_center"),
                (Tube::Right, 3, "mp_right"),
                (Tube::Side, 4, "right"),
            ]
        );
    }

    #[test]
    fn each_tube_with_its_four_variants() {
        for (_, sensor, prefix) in TUBES {
            for suffix in SUFFIXES {
                let token = format!("{prefix}_{suffix}");
                assert_eq!(input_sensor(&token), Some(sensor), "{token}");
            }
        }
    }

    #[test]
    fn what_is_not_a_single_tube_has_no_sensor() {
        for token in [
            "",
            "lip",
            "left",
            "right",
            "up",
            "down", // lip and joystick
            "mp_left",
            "mp_left_",
            "right_",
            "mp_right", // tube without a gesture
            "mp_left_sip_hard",
            "mp_left_sip_soft_soft",
            "mp_left_soft", // a gesture that does not exist
            "mp_left_sip+mp_center_puff",
            "mp_left_sip mp_center_puff",
            "mp_left_sip,mp_left_puff", // combined
            "MP_LEFT_SIP",
            "mp_left_sip ",
            " mp_left_sip", // does not normalise
            "left_sip",
            "mp_up_sip",
            "up_puff", // prefixes that belong to no tube
        ] {
            assert_eq!(input_sensor(token), None, "{token:?}");
        }
    }
}
