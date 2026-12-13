mod common;

use common::{PROFILE, excel_es};
use profiles::{ProfileError, name_for_controller, normalize};
use protocol::valid_name;
use qcm_config::ProfileFile;

#[test]
fn loads_csv_from_spanish_excel() {
    // Review Focus 2: the same profile, with `;` and in Windows-1252, gives the same document.
    let es = excel_es(PROFILE);
    assert!(
        std::str::from_utf8(&es).is_err(),
        "the test is only valid if it is not UTF-8"
    );
    assert!(es.windows(2).any(|w| w == b";;"), "Excel separator");

    let normal = normalize(&es).expect("it is read");
    let expected = ProfileFile::load(PROFILE).document;
    let read_back = ProfileFile::load(&normal).document;
    assert_eq!(read_back, expected);

    // And the accents in column L and the K cell with a comma have really come through.
    let mode1 = &read_back.sheets[0];
    assert_eq!(mode1.bindings[0].action_name, "Jump");
    assert!(normal.contains("saltar, rápido"));
}

#[test]
fn accent_and_enye_in_column_l() {
    let csv = "Profile Name,,Año\nf.csv\nXBox Outputs,Function,usb,,,,,,,,,Action\nA,normal,lip,,,,,,,,,Acción\nB,normal,up,,,,,,,,,Año nuevo\n";
    let read_back = ProfileFile::load(&normalize(&excel_es(csv)).unwrap()).document;
    let actions: Vec<&str> = read_back.sheets[0]
        .bindings
        .iter()
        .map(|b| b.action_name.as_str())
        .collect();
    assert_eq!(actions, ["Acción", "Año nuevo"]);
}

#[test]
fn utf8_with_commas_is_left_alone() {
    assert_eq!(normalize(PROFILE.as_bytes()).unwrap(), PROFILE);
}

#[test]
fn utf8_with_a_bom_is_read_without_the_bom() {
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(PROFILE.as_bytes());
    assert_eq!(normalize(&bytes).unwrap(), PROFILE);
}

#[test]
fn utf16_with_a_bom_is_fine_too() {
    // Excel calls this "Unicode Text".
    let mut bytes = vec![0xFF, 0xFE];
    for u in PROFILE.encode_utf16() {
        bytes.extend_from_slice(&u.to_le_bytes());
    }
    assert_eq!(normalize(&bytes).unwrap(), PROFILE);
}

#[test]
fn semicolon_respects_the_quotes() {
    // A cell with `;` inside quotes is still one cell; a stray comma splits nothing.
    let es =
        b"Profile Name;;\"a;b\"\r\nf.csv\r\nXBox;Function;usb\r\nA;normal;lip;;;;;;;;one, two\r\n";
    let text = normalize(es).unwrap();
    let rows = qcm_config::parse_csv(&text);
    assert_eq!(rows[0], ["Profile Name", "", "a;b"]);
    assert_eq!(rows[3][10], "one, two");
}

#[test]
fn a_comma_file_with_a_semicolon_in_a_note_stays_with_commas() {
    let csv = "Profile Name,,Mode\nf.csv\nXBox Outputs,Function,usb\nA,normal,lip,,,,,,,,\"look; this\"\n";
    assert_eq!(normalize(csv.as_bytes()).unwrap(), csv);
}

#[test]
fn what_is_not_text_is_rejected() {
    // An .xlsx (zip) with a PK header and zeros.
    let zip = b"PK\x03\x04\x14\x00\x00\x00\x08\x00\x00\x00";
    assert!(matches!(normalize(zip), Err(ProfileError::NotText)));
    // Too large.
    let huge = vec![b'a'; 2 * 1024 * 1024];
    assert!(matches!(
        normalize(&huge),
        Err(ProfileError::TooLarge { .. })
    ));
}

#[test]
fn arbitrary_bytes_do_not_cause_a_panic() {
    let mut state = 0x9e37_79b9_u32;
    for _ in 0..3_000 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let len = (state % 200) as usize;
        let mut bytes = Vec::with_capacity(len);
        for _ in 0..len {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            // Lots of separators and quotes, to reach the odd code paths.
            bytes.push(match state >> 28 {
                0 => b';',
                1 => b'"',
                2 => b'\n',
                3 => b'\r',
                4 => 0xE9,
                5 => 0x00,
                6 => b',',
                _ => (state >> 8) as u8,
            });
        }
        let _ = normalize(&bytes);
    }
}

#[test]
fn name_for_controller_strips_diacritics() {
    assert_eq!(name_for_controller("Ōkami HD"), "Okami_HD.csv");
    assert_eq!(name_for_controller("Okami HD"), "Okami_HD.csv");
}

#[test]
fn a_long_name_ends_up_at_31() {
    let len = "a".repeat(50);
    let n = name_for_controller(&len);
    assert_eq!(n.len(), 31);
    assert!(n.ends_with(".csv"));
    assert!(valid_name(&n));
    let with_words =
        name_for_controller("The Legend of Zelda: Breath of the Wild - Master Edition");
    assert!(with_words.len() <= 31 && valid_name(&with_words));
    assert!(!with_words.contains("__"), "{with_words}");
}

#[test]
fn the_name_is_always_valid_for_the_controller() {
    let cases = [
        "",
        " ",
        "...",
        "-_-",
        "CON",
        "con",
        "Con.Text",
        "NUL",
        "COM1",
        "lpt9",
        "prefs",
        "PREFS",
        "Prefs.csv",
        "prefs.csv",
        "perfil_avanzado",
        "Perfil Avanzado",
        "PERFIL-AVANZADO",
        "perfil_avanzado.csv",
        ".csv",
        "a.csv",
        "Assassin's Creed: Valhalla™",
        "DOOM (2016)",
        "Hollow Knight: Silksong",
        "日本語のゲーム",
        "🎮🎮🎮",
        "Ünïcödé Ñandú Çedilla",
        "NieR:Automata™ BECOME AS GODS Edition",
        "a/b\\c:d*e?f\"g<h>i|j",
        "tab\tnew\nline",
        "\u{0}\u{1}\u{7f}",
    ];
    for case in cases {
        let n = name_for_controller(case);
        assert!(valid_name(&n), "{case:?} gave {n:?}");
        assert!(
            !protocol::reserved_name(&n),
            "{case:?} gave a name reserved by the controller"
        );
    }
    // And with pseudo-random strings from all of Unicode.
    let mut state = 0x1234_5678_u32;
    for _ in 0..2_000 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let len = (state % 60) as usize;
        let mut s = String::new();
        for _ in 0..len {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            if let Some(c) = char::from_u32(state % 0x30000) {
                s.push(c);
            }
        }
        let n = name_for_controller(&s);
        assert!(valid_name(&n), "{s:?} gave {n:?}");
    }
}

#[test]
fn reserved_names_are_told_apart() {
    assert_ne!(name_for_controller("CON"), "CON.csv");
    assert_ne!(name_for_controller("prefs"), "prefs.csv");
    // Advanced settings no longer have their own file (they are profile rows): a game called
    // "Perfil avanzado" is a game like any other.
    assert_eq!(
        name_for_controller("perfil avanzado"),
        "perfil_avanzado.csv"
    );
    assert_eq!(
        name_for_controller("Perfil_Avanzado"),
        "Perfil_Avanzado.csv"
    );
    assert!(name_for_controller("Con.Text").starts_with("Con"));
}
