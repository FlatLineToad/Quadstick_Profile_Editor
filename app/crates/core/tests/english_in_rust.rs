//! English in Rust (translations plan D-3, D-7, D-10, §4.5): **the Rust code writes no Spanish**.
//!
//! What Rust writes ends up in the log, in the diagnostics report and in the `Display` of the errors, all of them in English and
//! never translated (D-3, D-7). What the screen shows in its own language comes from the catalogs of the interface
//! (`ui/src/i18n/catalogs/`), which take the codes the core sends; the core sends no sentence to the screen (see
//! `no_sentences_to_ui.rs`). So a literal with Spanish letters in the production code is either a sentence that
//! was left untranslated, or a piece of data that has to be written down here on purpose.
//!
//! It replaces `neutral_address.rs`, which kept the Spanish texts of the core free of the second person («tú»). That
//! rule did not disappear: it lives on in its TypeScript twin, `ui/src/i18n/rules/es.test.ts`, which walks the Spanish
//! catalog, the only place where Spanish text is written now.
//!
//! **What it walks:** the `.rs` files under `crates/*/src` and `src-tauri/src` (not `vendor/`, not the `tests/` folders, not
//! the `#[cfg(test)]` modules, where the tests may carry Spanish fixtures and messages), and in them every string literal.
//! Comments do not count.
//!
//! **What fails:** a literal with `ñ`, a vowel with an acute accent, `ü`, `¿`, `¡`, `«` or `»`. The rule is closed: what
//! is allowed is listed in [`EXCEPTIONS`] with its reason, and an exception that no longer appears also fails.
//!
//! **What it does not see:** Spanish without any of those letters («no hay», «el perfil»): a sentence is not found
//! by its words but by its letters, which is cheap and catches nearly all of it. For the rest there is the review, and
//! the plan's inventory of Rust texts.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

/// The letters that give Spanish away.
const SPANISH_LETTERS: &str = "ñÑáéíóúÁÉÍÓÚüÜ¿¡«»";

/// The literals that may carry them, with the reason. The key is the file (relative to `app/`, with `/`) and the
/// text of the literal.
///
/// Every one of these is **data**, not a sentence for a person:
const EXCEPTIONS: &[(&str, &str, &str)] = &[
    // The descriptions the app wrote in Spanish before it went to English (`ParamDef::old_description`): a profile that carries
    // one in its `Description` column is still read the same and comes out in English on saving (translations plan T4, N-2).
    (
        "crates/profiles/src/advanced.rs",
        "Presión que se toma como el 100 %",
        "an old description: compatibility data that is read, never shown",
    ),
    (
        "crates/profiles/src/advanced.rs",
        "Desde aquí se activa la entrada suave",
        "an old description: compatibility data that is read, never shown",
    ),
    (
        "crates/profiles/src/advanced.rs",
        "Desde aquí se activa la entrada fuerte",
        "an old description: compatibility data that is read, never shown",
    ),
    (
        "crates/profiles/src/advanced.rs",
        "Aquí llega al tope la salida proporcional",
        "an old description: compatibility data that is read, never shown",
    ),
    (
        "crates/profiles/src/advanced.rs",
        "Qué parte del recorrido del joystick se usa desde el centro hasta el tope",
        "an old description: compatibility data that is read, never shown",
    ),
    (
        "crates/profiles/src/advanced.rs",
        "Un cero nuevo más lejos que esto del guardado se rechaza",
        "an old description: compatibility data that is read, never shown",
    ),
    (
        "crates/profiles/src/advanced.rs",
        "Cuánto puede moverse la lectura para considerarla plana",
        "an old description: compatibility data that is read, never shown",
    ),
    (
        "crates/profiles/src/advanced.rs",
        "Lo más que puede cambiar el cero en un re-cero",
        "an old description: compatibility data that is read, never shown",
    ),
    // The controller's yes/no in a spreadsheet: an Excel in Spanish writes «sí» for 1.
    (
        "crates/profiles/src/advanced.rs",
        "sí",
        "a value that a Spanish spreadsheet writes for 1: the reader still accepts it",
    ),
];

/// The string literals of a Rust source, with their line. Comments and character literals are skipped.
fn literals(source: &str) -> Vec<(usize, String)> {
    let c: Vec<char> = source.chars().collect();
    let mut output = Vec::new();
    let (mut i, mut line) = (0, 1);
    while i < c.len() {
        match c[i] {
            '\n' => {
                line += 1;
                i += 1;
            }
            // Line comment: to the end of the line.
            '/' if c.get(i + 1) == Some(&'/') => {
                while i < c.len() && c[i] != '\n' {
                    i += 1;
                }
            }
            // Block comment (they can nest).
            '/' if c.get(i + 1) == Some(&'*') => {
                let mut level = 1;
                i += 2;
                while i < c.len() && level > 0 {
                    if c[i] == '\n' {
                        line += 1;
                    }
                    if c[i] == '/' && c.get(i + 1) == Some(&'*') {
                        level += 1;
                        i += 2;
                    } else if c[i] == '*' && c.get(i + 1) == Some(&'/') {
                        level -= 1;
                        i += 2;
                    } else {
                        i += 1;
                    }
                }
            }
            // Raw string: r"…", r#"…"#, br"…".
            'r' | 'b' if is_raw(&c, i) => {
                let mut j = i + usize::from(c[i] == 'b') + 1;
                let mut hashes = 0;
                while c[j] == '#' {
                    hashes += 1;
                    j += 1;
                }
                j += 1; // the opening quote
                let start = j;
                let end: Vec<char> = std::iter::once('"')
                    .chain(std::iter::repeat_n('#', hashes))
                    .collect();
                while j + end.len() <= c.len() && c[j..j + end.len()] != end[..] {
                    j += 1;
                }
                let text: String = c[start..j].iter().collect();
                let start_line = line;
                line += text.matches('\n').count();
                output.push((start_line, text));
                i = j + end.len();
            }
            // Normal string (also b"…"): up to the unescaped quote.
            '"' => {
                let mut j = i + 1;
                let mut text = String::new();
                let start_line = line;
                while j < c.len() && c[j] != '"' {
                    if c[j] == '\\' {
                        // A `\` at the end of the line swallows the newline and the indentation that follows.
                        if c.get(j + 1) == Some(&'\n') {
                            j += 2;
                            line += 1;
                            while j < c.len() && c[j].is_whitespace() {
                                if c[j] == '\n' {
                                    line += 1;
                                }
                                j += 1;
                            }
                            continue;
                        }
                        text.push(' ');
                        j += 2;
                        continue;
                    }
                    if c[j] == '\n' {
                        line += 1;
                    }
                    text.push(c[j]);
                    j += 1;
                }
                output.push((start_line, text));
                i = j + 1;
            }
            // A character in single quotes ('"', '\''), or a lifetime ('a): neither is a string.
            '\'' => {
                if c.get(i + 1) == Some(&'\\') {
                    i += 2;
                    while i < c.len() && c[i] != '\'' {
                        i += 1;
                    }
                    i += 1;
                } else if c.get(i + 2) == Some(&'\'') {
                    i += 3;
                } else {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    output
}

/// `r"`, `r#"`, `br"`… start a raw string (and are not the end of an identifier such as `chr` or `per`).
fn is_raw(c: &[char], i: usize) -> bool {
    if i > 0 && (c[i - 1].is_alphanumeric() || c[i - 1] == '_') {
        return false;
    }
    let mut j = i;
    if c[j] == 'b' {
        j += 1;
    }
    if c.get(j) != Some(&'r') {
        return false;
    }
    j += 1;
    while c.get(j) == Some(&'#') {
        j += 1;
    }
    c.get(j) == Some(&'"')
}

/// The source with comments, the inside of strings and character literals turned into spaces (newlines kept), so that
/// counting braces on it is safe.
fn neutralized(source: &str) -> Vec<char> {
    let c: Vec<char> = source.chars().collect();
    let mut o = c.clone();
    let blanks = |o: &mut Vec<char>, from: usize, until: usize| {
        for x in o.iter_mut().take(until.min(c.len())).skip(from) {
            if *x != '\n' {
                *x = ' ';
            }
        }
    };
    let mut i = 0;
    while i < c.len() {
        match c[i] {
            '/' if c.get(i + 1) == Some(&'/') => {
                let ini = i;
                while i < c.len() && c[i] != '\n' {
                    i += 1;
                }
                blanks(&mut o, ini, i);
            }
            '/' if c.get(i + 1) == Some(&'*') => {
                let ini = i;
                let mut level = 1;
                i += 2;
                while i < c.len() && level > 0 {
                    if c[i] == '/' && c.get(i + 1) == Some(&'*') {
                        level += 1;
                        i += 2;
                    } else if c[i] == '*' && c.get(i + 1) == Some(&'/') {
                        level -= 1;
                        i += 2;
                    } else {
                        i += 1;
                    }
                }
                blanks(&mut o, ini, i);
            }
            'r' | 'b' if is_raw(&c, i) => {
                let ini = i;
                let mut j = i + usize::from(c[i] == 'b') + 1;
                let mut hashes = 0;
                while c[j] == '#' {
                    hashes += 1;
                    j += 1;
                }
                j += 1;
                let end: Vec<char> = std::iter::once('"')
                    .chain(std::iter::repeat_n('#', hashes))
                    .collect();
                while j + end.len() <= c.len() && c[j..j + end.len()] != end[..] {
                    j += 1;
                }
                i = j + end.len();
                blanks(&mut o, ini, i);
            }
            '"' => {
                let ini = i;
                let mut j = i + 1;
                while j < c.len() && c[j] != '"' {
                    j += if c[j] == '\\' { 2 } else { 1 };
                }
                i = j + 1;
                blanks(&mut o, ini, i);
            }
            '\'' => {
                if c.get(i + 1) == Some(&'\\') {
                    let ini = i;
                    i += 2;
                    while i < c.len() && c[i] != '\'' {
                        i += 1;
                    }
                    i += 1;
                    blanks(&mut o, ini, i);
                } else if c.get(i + 2) == Some(&'\'') {
                    blanks(&mut o, i, i + 3);
                    i += 3;
                } else {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    o
}

/// The source without its `#[cfg(test)]` modules (their lines are left empty, so the numbering holds).
fn without_test_modules(source: &str) -> String {
    let clean = neutralized(source);
    let text: Vec<char> = source.chars().collect();
    let mut outside = vec![false; text.len()];
    let stamp: Vec<char> = "#[cfg(test)]".chars().collect();
    let mut i = 0;
    while i + stamp.len() <= clean.len() {
        if clean[i..i + stamp.len()] != stamp[..] {
            i += 1;
            continue;
        }
        // What follows must be a `mod` (a `#[cfg(test)]` on a function or an `impl` only covers its own item).
        let mut j = i + stamp.len();
        while j < clean.len() && clean[j].is_whitespace() {
            j += 1;
        }
        let rest: String = clean[j..].iter().take(12).collect();
        let is_mod = rest.starts_with("mod ") || rest.starts_with("pub mod ");
        if !is_mod {
            i += stamp.len();
            continue;
        }
        // The module's body: from its `{` to the one that closes it.
        let Some(start_line) = clean[j..].iter().position(|&x| x == '{').map(|p| j + p) else {
            i += stamp.len();
            continue;
        };
        let (mut depth, mut k) = (0usize, start_line);
        while k < clean.len() {
            match clean[k] {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                _ => {}
            }
            k += 1;
        }
        for f in outside.iter_mut().take(k + 1).skip(i) {
            *f = true;
        }
        i = k + 1;
    }
    text.iter()
        .zip(&outside)
        .map(|(&c, &removes)| if removes && c != '\n' { ' ' } else { c })
        .collect()
}

fn rs_files(dir: &Path, output: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let path = e.path();
        if path.is_dir() {
            if path
                .file_name()
                .is_some_and(|n| n == "target" || n == "vendor" || n == "node_modules")
            {
                continue;
            }
            rs_files(&path, output);
        } else if path.extension().is_some_and(|x| x == "rs") {
            output.push(path);
        }
    }
}

fn app_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

/// The app's production Rust code (`app/crates/*/src` and `app/src-tauri/src`).
fn sources() -> Vec<PathBuf> {
    let app = app_root();
    let mut v = Vec::new();
    for crate_dir in fs::read_dir(app.join("crates"))
        .expect("the crates/ folder")
        .flatten()
    {
        rs_files(&crate_dir.path().join("src"), &mut v);
    }
    rs_files(&app.join("src-tauri").join("src"), &mut v);
    v.sort();
    v
}

/// All the production literals with their file (relative to `app/`, with `/`) and their line.
fn all_literals() -> Vec<(String, usize, String)> {
    let root = app_root();
    let mut v = Vec::new();
    for f in sources() {
        let source = without_test_modules(&fs::read_to_string(&f).unwrap());
        let name = f
            .strip_prefix(&root)
            .unwrap_or(&f)
            .display()
            .to_string()
            .replace('\\', "/");
        for (line, text) in literals(&source) {
            v.push((name.clone(), line, text));
        }
    }
    v
}

fn carries_spanish(text: &str) -> bool {
    text.chars().any(|c| SPANISH_LETTERS.contains(c))
}

fn is_allowed(file: &str, text: &str) -> bool {
    EXCEPTIONS
        .iter()
        .any(|(f, t, _)| *f == file && text.contains(t))
}

#[test]
fn really_walks_the_app_code() {
    let all = sources();
    assert!(all.len() > 30, "only {} files were found", all.len());
    let n = all_literals().len();
    assert!(n > 1000, "only {n} strings were read");
}

#[test]
fn the_rule_sees_itself() {
    assert!(carries_spanish("la configuración"));
    assert!(carries_spanish("¿seguro?"));
    assert!(carries_spanish("«x»"));
    assert!(carries_spanish("pingüino"));
    assert!(!carries_spanish("the configuration"));
    assert!(!carries_spanish("100 % · row 3 → 4"));
}

#[test]
fn the_literal_reader_skips_comments_and_chars() {
    let source = "// \"not a text\"\nlet a = \"x\"; /* \"y\" */ let b = '\"'; let c = r#\"z\"#; let d = \"u\\\"v\";\nlet e = \"w\";";
    let v = literals(source);
    let texts: Vec<&str> = v.iter().map(|(_, t)| t.as_str()).collect();
    assert_eq!(texts, ["x", "z", "u v", "w"]);
    assert_eq!(v[3].0, 3, "the line of each string");
}

#[test]
fn test_modules_do_not_count_and_what_follows_does() {
    let source = "fn a() { let x = \"ñ1\"; }\n#[cfg(test)]\nmod tests {\n    fn t() { let y = \"ñ2\"; let c = '}'; let z = \"}\"; }\n}\nfn b() { let w = \"ñ3\"; }\n#[cfg(test)]\nfn solo_esta() { let v = \"ñ4\"; }\n";
    let v = literals(&without_test_modules(source));
    let texts: Vec<&str> = v.iter().map(|(_, t)| t.as_str()).collect();
    // The module is left out (with a brace in a string and in a character inside it); what follows it and a
    // `#[cfg(test)]` that is not on a module stay in.
    assert_eq!(texts, ["ñ1", "ñ3", "ñ4"]);
    assert_eq!(v[1].0, 6, "the numbering holds");
}

#[test]
fn no_literal_of_the_app_code_carries_spanish() {
    let mut bad = Vec::new();
    for (file, line, text) in all_literals() {
        if carries_spanish(&text) && !is_allowed(&file, &text) {
            let short: String = text.chars().take(100).collect();
            bad.push(format!("{file}:{line}: '{short}'"));
        }
    }
    assert!(
        bad.is_empty(),
        "literals with Spanish letters in the production code (translate them, or list them in EXCEPTIONS with their reason):\n{}",
        bad.join("\n")
    );
}

#[test]
fn each_exception_is_still_needed() {
    let all = all_literals();
    let views: BTreeSet<(&str, &str)> = EXCEPTIONS
        .iter()
        .filter(|(f, t, _)| {
            all.iter()
                .any(|(file, _, text)| file == f && text.contains(t))
        })
        .map(|(f, t, _)| (*f, *t))
        .collect();
    let extra: Vec<&(&str, &str, &str)> = EXCEPTIONS
        .iter()
        .filter(|(f, t, _)| !views.contains(&(*f, *t)))
        .collect();
    assert!(
        extra.is_empty(),
        "exceptions that no longer appear in any text (remove them): {extra:?}"
    );
    // And each one has to carry Spanish letters, or the exception was never needed.
    let without_letters: Vec<&&str> = EXCEPTIONS
        .iter()
        .map(|(_, t, _)| t)
        .filter(|t| !carries_spanish(t))
        .collect();
    assert!(
        without_letters.is_empty(),
        "exceptions with no Spanish letters (remove them): {without_letters:?}"
    );
}
