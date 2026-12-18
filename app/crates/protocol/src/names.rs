//! Controller file names (PROTOCOL.md §6).

/// Maximum characters of a name (`MAX_FILE_NAME` in `sheetfile`'s validator).
pub const MAX_NAME: usize = 31;

/// Is a valid file name for the controller (§6): at most [`MAX_NAME`] characters, only
/// `[A-Za-z0-9_.-]`, ending in `.csv` (case-insensitive) with at least one character
/// before it, and what comes before the first dot is not a reserved Windows name (`CON`, `PRN`,
/// `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to `LPT9`, in any combination of upper and lower case).
///
/// A name that does not comply gives the `name` error in the protocol.
pub fn valid_name(name: &str) -> bool {
    // Everything allowed is ASCII: the length in bytes is the length in characters.
    if name.len() > MAX_NAME
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    {
        return false;
    }
    let Some(before) = name.len().checked_sub(".csv".len()).filter(|&n| n > 0) else {
        return false;
    };
    if !name[before..].eq_ignore_ascii_case(".csv") {
        return false;
    }
    !is_windows_reserved(name)
}

/// What comes before the first dot, uppercased, is a Windows device name
/// (`is_reserved_name` in `sheetfile`'s validator).
fn is_windows_reserved(name: &str) -> bool {
    let base = name.split('.').next().unwrap_or("");
    let numbered = |prefix: &str| {
        base.len() == prefix.len() + 1
            && base[..prefix.len()].eq_ignore_ascii_case(prefix)
            && matches!(base.as_bytes()[prefix.len()], b'1'..=b'9')
    };
    ["CON", "PRN", "AUX", "NUL"]
        .iter()
        .any(|r| base.eq_ignore_ascii_case(r))
        || numbered("COM")
        || numbered("LPT")
}

/// Two names are the same file: they are compared case-insensitively, ASCII
/// only (§6).
pub fn same_name(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// The controller's preferences file: the **default** values of the sensitivity, which each profile can
/// override with its own in its `Preferences` sheet (§6.1).
/// **Reserved** name: it is never a profile (§6).
pub const PREFS_NAME: &str = "prefs.csv";

/// The controller's slots file: which profile goes in each of the 5 slots, its colour and the switch gesture.
/// **Reserved** name: it is never a profile.
pub const SLOTS_NAME: &str = "slots.csv";

/// The controller's reserved names, as they are stored (lowercase): `prefs.csv` and `slots.csv`. The
/// advanced settings of each sensor have **no** file of their own, they are rows of the profile's `Preferences`
/// sheet (§6.1).
const RESERVED: [&str; 2] = [PREFS_NAME, SLOTS_NAME];

/// If `name` is one of the reserved files (case-insensitive), how it is always stored
/// on the controller: `prefs.csv`, lowercase (§6).
pub fn reserved(name: &str) -> Option<&'static str> {
    RESERVED.into_iter().find(|r| same_name(name, r))
}

/// The name is that of a reserved controller file ([`PREFS_NAME`]), in
/// any combination of upper and lower case. A reserved file **never counts as "the profile"**:
/// neither for the single-profile limit, nor in `status.profile`, nor to decide whether the controller is saving
/// another game's profile.
pub fn reserved_name(name: &str) -> bool {
    reserved(name).is_some()
}

/// The name can be that of a profile: it is a valid file name ([`valid_name`]) and is not
/// reserved ([`reserved_name`]).
pub fn is_profile(name: &str) -> bool {
    valid_name(name) && !reserved_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_names() {
        for n in [
            "prefs.csv",
            "game.csv",
            "Game_A.csv",
            "PREFS.CSV",
            "a.csv",
            "a-b_c.d.csv",
            "a.CSV",
            "a.Csv",
            ".csv.csv",
            "..csv",
            "console.csv",
            "con_.csv",
            "com10.csv",
            "lpt0.csv",
            "com0.csv",
            "xcon.csv",
        ] {
            assert!(valid_name(n), "{n:?} should be valid");
        }
    }

    #[test]
    fn the_limit_is_31_characters() {
        let exact = format!("{}.csv", "a".repeat(27));
        assert_eq!(exact.len(), 31);
        assert!(valid_name(&exact));
        let len = format!("{}.csv", "a".repeat(28));
        assert_eq!(len.len(), 32);
        assert!(!valid_name(&len));
    }

    #[test]
    fn invalid_names() {
        for n in [
            "",
            ".csv",
            "csv",
            "game",
            "game.txt",
            "game.csv.txt",
            "game.csvx",
            "game .csv",
            "game csv.csv",
            "game\n.csv",
            "a/b.csv",
            "a\\b.csv",
            "a:b.csv",
            "a*b.csv",
            "a?b.csv",
            "ñ.csv",
            "gamé.csv",
            "日本.csv",
            "a\0.csv",
            "a+b.csv",
            "a,b.csv",
            "a\"b.csv",
        ] {
            assert!(!valid_name(n), "{n:?} should not be valid");
        }
    }

    #[test]
    fn windows_reserved_names() {
        // What comes before the first dot, in uppercase.
        let mut reserved: Vec<String> = ["CON", "PRN", "AUX", "NUL"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        for i in 1..=9 {
            reserved.push(format!("COM{i}"));
            reserved.push(format!("LPT{i}"));
        }
        for r in reserved {
            for n in [
                format!("{r}.csv"),
                r.to_lowercase() + ".csv",
                format!("{r}.x.csv"),
                format!("{r}.CSV"),
            ] {
                assert!(!valid_name(&n), "{n:?} is a reserved name");
            }
        }
        // With a mix of upper and lower case too.
        assert!(!valid_name("Con.csv"));
        assert!(!valid_name("cOm1.csv"));
        assert!(!valid_name("nUL.x.y.csv"));
    }

    #[test]
    fn same_name_ignores_ascii_case() {
        assert!(same_name("prefs.csv", "PREFS.CSV"));
        assert!(same_name("Game_A.csv", "game_a.CSV"));
        assert!(same_name("", ""));
        assert!(!same_name("game_a.csv", "game_b.csv"));
        assert!(!same_name("game.csv", "game.csv "));
        // ASCII only: `ñ` and `Ñ` are different.
        assert!(!same_name("ñ.csv", "Ñ.csv"));
    }
    #[test]
    fn the_reserved_names_are_prefs_and_slots() {
        for n in [
            "prefs.csv",
            "PREFS.CSV",
            "Prefs.Csv",
            "slots.csv",
            "SLOTS.CSV",
            "Slots.Csv",
        ] {
            assert!(reserved_name(n), "{n:?} is reserved");
        }
        for n in [
            "",
            "prefs",
            "prefs.csv ",
            "prefs2.csv",
            "slots",
            "slots.csv ",
            "slots2.csv",
            "my_prefs.csv",
            // The advanced settings no longer have a file of their own (design change of 2026-10-26): a
            // file with that name is a normal name, not a reserved one.
            "perfil_avanzado.csv",
            "Perfil_Avanzado.CSV",
            "perfil_avanzado",
            "perfil_avanzado.csv.csv",
            "perfil_avanzado2.csv",
            "perfil-avanzado.csv",
            "game.csv",
            "default.csv",
        ] {
            assert!(!reserved_name(n), "{n:?} is not reserved");
        }
    }

    #[test]
    fn the_canonical_name_of_a_reserved_file_is_lower_case() {
        assert_eq!(reserved("PREFS.csv"), Some(PREFS_NAME));
        assert_eq!(reserved("Perfil_AVANZADO.CSV"), None);
        assert_eq!(reserved("game.csv"), None);
    }

    #[test]
    fn only_a_valid_name_that_is_not_reserved_is_a_profile() {
        assert!(is_profile("game.csv"));
        assert!(is_profile("Game_A.CSV"));
        assert!(is_profile("perfil.csv"));
        assert!(is_profile("avanzado.csv"));
        assert!(is_profile("perfil_avanzado_2.csv"));
        // It is no longer reserved: a game with that name is a profile like any other.
        assert!(is_profile("perfil_avanzado.csv"));
        assert!(is_profile("Perfil_Avanzado.csv"));
        for n in [
            "prefs.csv",
            "PREFS.CSV",
            // Nor those that are not valid as a controller file name.
            "",
            "game.txt",
            "con.csv",
            "a b.csv",
        ] {
            assert!(!is_profile(n), "{n:?} is not a profile");
        }
    }
}
