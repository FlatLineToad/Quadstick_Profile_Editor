//! Profile text: encoding, Excel separator and the controller's file names.

use std::borrow::Cow;
use std::fs::File;
use std::io::Read;
use std::path::Path;

use encoding_rs::{Encoding, WINDOWS_1252};
use protocol::{MAX_NAME, is_profile, valid_name};
use qcm_config::{Grid, write_csv};

use crate::{Problem, ProblemCode, ProfileError};

/// The most that is read of a CSV profile, in bytes. The controller stores 64 KiB in total (§6 of
/// `PROTOCOL.md`): a file larger than this is not a profile, and is not loaded whole into memory.
pub(crate) const MAX_TEXT: usize = 1024 * 1024;

/// Length of the part of the name that comes before `.csv`.
const BASE_MAX: usize = MAX_NAME - ".csv".len();

/// Turns the bytes of a profile into the text `qcm-config` understands: UTF-8 with commas.
///
/// - Encoding: UTF-8 (with or without a BOM), UTF-16 with a BOM (Excel's "Unicode Text") or,
///   if the bytes are not UTF-8, Windows-1252, which is what Spanish-locale Excel writes.
/// - Separator: if outside the quotes there are more `;` than `,`, it is a Spanish-locale Excel CSV and it is
///   rewritten with commas, splitting the fields at the `;` and adding quotes where needed.
///   The rest of the text is left alone.
/// - A comma CSV that Spanish-locale Excel opened with a double click and saved again (each line in
///   column A, and those that had quotes wrapped in quotes) is undone: see [`repair_excel`].
///
/// Fails if the file exceeds [`MAX_TEXT`] or is not text (it contains the null character: a zip,
/// for example).
pub fn normalize(bytes: &[u8]) -> Result<String, ProfileError> {
    normalize_with_notice(bytes).map(|(text, _)| text)
}

/// Like [`normalize`], and with the [`ProblemCode::ExcelColumnsRejoined`] warning if Excel's damage had to be undone
/// (what is told to whoever imports a file that Excel had mangled and that was left as it was).
pub(crate) fn normalize_with_notice(
    bytes: &[u8],
) -> Result<(String, Option<Problem>), ProfileError> {
    if bytes.len() > MAX_TEXT {
        return Err(ProfileError::TooLarge { max: MAX_TEXT });
    }
    let text = decode(bytes);
    if text.contains('\0') {
        return Err(ProfileError::NotText);
    }
    if let Some(original) = repair_excel(&text) {
        return Ok((
            original,
            Some(Problem::warning(ProblemCode::ExcelColumnsRejoined)),
        ));
    }
    if uses_semicolon(&text) {
        Ok((write_csv(&rows_with_separator(&text, ';')), None))
    } else {
        Ok((text.into_owned(), None))
    }
}

/// Undoes what Spanish-locale Excel does to a comma CSV opened with a double click and saved again as "CSV"
///. With `;` as the list separator, each whole line lands in column A, and on
/// saving Excel **wraps in quotes any cell that contains `"`, `;` or a line break** (doubling the inner `"`) and leaves
/// the others as they were. A row with a quoted cell (an action name with a comma, a note) became ONE
/// cell and its assignment disappeared without warning.
///
/// The mangling is deterministic, so it is undone without loss: each wrapped line becomes the original line again
/// (without the outer quotes and with the inner ones undoubled), and the others are left alone. It is only repaired with the
/// full signature of the damage; as soon as something does not fit, `None` is returned and the text stays as it is:
/// - there is at least one `"` in the text, and **all** the lines that carry one are wrapped (they start and end in `"` and
///   inside the `"` come in pairs): a comma row with a quoted cell (`A,normal,x,"a, b"`) is not;
/// - no line without quotes carries `;` (Excel would have quoted it);
/// - the inside of each wrapped line, split by commas, has three cells or more (it is not a one-cell note with a
///   comma) and carries no stray `\r`.
///
/// Cells with line breaks inside are not repaired (the app does not write them).
fn repair_excel(text: &str) -> Option<String> {
    if !text.contains('"') {
        return None;
    }
    let mut original = String::with_capacity(text.len());
    for (line, end) in lines(text) {
        if line.contains('"') {
            original.push_str(&unwrap_line(line)?);
        } else if line.contains(';') {
            return None;
        } else {
            original.push_str(line);
        }
        original.push_str(end);
    }
    Some(original)
}

/// The lines of the text, each with its ending (`\r\n`, `\n` or nothing on the last one), to return them exactly as they were.
/// It does not count quotes: a cell with a line break inside splits into two lines that are not a wrapped line, and
/// [`unwrap_line`] rejects them (one starts with `"` and does not end in `"`, and the other the other way round).
fn lines(text: &str) -> impl Iterator<Item = (&str, &str)> {
    text.split_inclusive('\n').map(|line| {
        let without_break = line.strip_suffix('\n').unwrap_or(line);
        let content = without_break.strip_suffix('\r').unwrap_or(without_break);
        (content, &line[content.len()..])
    })
}

/// The original line of a line that Excel wrapped in quotes, or `None` if it does not have exactly that shape.
fn unwrap_line(wrapped_line: &str) -> Option<String> {
    let inner = wrapped_line.strip_prefix('"')?.strip_suffix('"')?;
    if inner.replace("\"\"", "").contains('"') {
        return None;
    }
    let line = inner.replace("\"\"", "\"");
    if line.contains('\r') {
        return None;
    }
    let cells = rows_with_separator(&line, ',').first().map_or(0, Vec::len);
    (cells >= 3).then_some(line)
}

fn decode(bytes: &[u8]) -> Cow<'_, str> {
    if let Some((encoding, bom_len)) = Encoding::for_bom(bytes) {
        return encoding.decode_without_bom_handling(&bytes[bom_len..]).0;
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => Cow::Borrowed(text),
        Err(_) => WINDOWS_1252.decode_without_bom_handling(bytes).0,
    }
}

/// Outside quotes, there are more `;` than `,`.
fn uses_semicolon(text: &str) -> bool {
    let (mut commas, mut dots) = (0usize, 0usize);
    let mut in_quotes = false;
    for c in text.chars() {
        match c {
            '"' => in_quotes = !in_quotes,
            ',' if !in_quotes => commas += 1,
            ';' if !in_quotes => dots += 1,
            _ => {}
        }
    }
    dots > commas
}

/// The same as `qcm_config::parse_csv` (same state machine: `\r` outside quotes is
/// ignored, only `\n` ends the row), but with another field separator.
fn rows_with_separator(text: &str, separator: char) -> Grid {
    let mut rows = Grid::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' {
            in_quotes = true;
        } else if c == separator {
            row.push(std::mem::take(&mut field));
        } else if c == '\n' {
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else if c != '\r' {
            field.push(c);
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// Reads a whole file without exceeding `max` bytes (without trusting the size the system reports).
pub(crate) fn read_bounded(path: &Path, max: usize) -> Result<Vec<u8>, ProfileError> {
    let mut bytes = Vec::new();
    File::open(path)?
        .take(max as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > max {
        return Err(ProfileError::TooLarge { max });
    }
    Ok(bytes)
}

/// The file name the controller accepts for a game's profile: "Ōkami HD" gives
/// `Okami_HD.csv`.
///
/// - Converts accents and letters of other alphabets to ASCII, removes apostrophes and marks
///   (™ ® ©) and replaces with a single `_` everything that is not `[A-Za-z0-9.-]`.
/// - At most 31 characters including the `.csv` (§6 of `PROTOCOL.md`): the name is trimmed.
/// - It always satisfies [`protocol::is_profile`]: it is valid and never `prefs.csv`, the controller's
///   reserved file (its preferences). A reserved Windows name (`CON`, `NUL`, `COM1`...) or `prefs`
///   gets `_game` after its first word.
///
/// It is a function of the name only: two different games can give the same one. Whoever stores the
/// profiles ([`crate::ProfileStore::free_name`]) resolves the clash with `_2`, `_3`...
pub fn name_for_controller(game_name: &str) -> String {
    let mut base = sanitized_base(game_name);
    let candidate = format!("{base}.csv");
    if !is_profile(&candidate) {
        base = with_game_after_first_word(&base);
    }
    let name = format!("{base}.csv");
    if is_profile(&name) {
        name
    } else {
        "game.csv".to_owned()
    }
}

/// What goes before `.csv`: ASCII, no leftover separators, from 1 to [`BASE_MAX`] characters.
fn sanitized_base(name: &str) -> String {
    // ™ ® © ℠ are not part of the name; `deunicode` would turn them into "tm", "(r)"...
    let without_marks: String = name
        .chars()
        .filter(|c| !matches!(c, '™' | '®' | '©' | '℠'))
        .collect();
    let mut base = String::with_capacity(without_marks.len());
    let mut pending_separator = false;
    for c in deunicode::deunicode(&without_marks).chars() {
        if matches!(c, '\'' | '`') {
            continue;
        }
        if c.is_ascii_alphanumeric() || c == '.' || c == '-' {
            if pending_separator && !base.is_empty() {
                base.push('_');
            }
            pending_separator = false;
            base.push(c);
        } else {
            pending_separator = true;
        }
    }
    let base = trim(&base, BASE_MAX);
    if base.is_empty() {
        "game".to_owned()
    } else {
        base
    }
}

/// Trims to `max` characters and removes the `.`, `-` and `_` at the ends: a
/// name does not start with a dot (the QuadStick controller deletes those files) nor end in a dot
/// (Windows strips it).
fn trim(base: &str, max: usize) -> String {
    let short: String = base.chars().take(max).collect();
    short
        .trim_matches(|c| matches!(c, '.' | '-' | '_'))
        .to_owned()
}

/// `Con.Text` becomes `Con_game.Text`, `prefs` becomes `prefs_game`.
fn with_game_after_first_word(base: &str) -> String {
    let (first, rest) = base.split_at(base.find('.').unwrap_or(base.len()));
    trim(&format!("{first}_game{rest}"), BASE_MAX)
}

/// The name of a profile's file without its `.csv` (in any case): `Okami_HD` for `Okami_HD.csv`. A name that does not end
/// in `.csv` after something comes back whole.
pub(crate) fn without_csv(file: &str) -> &str {
    file.len()
        .checked_sub(".csv".len())
        .filter(|&cut| cut > 0 && file.is_char_boundary(cut))
        .filter(|&cut| file[cut..].eq_ignore_ascii_case(".csv"))
        .map_or(file, |cut| &file[..cut])
}

/// If `name` (which ends in `.csv`) is taken, the first `base_2.csv`, `base_3.csv`... that is not.
/// The suffix fits within the 31 characters: it is the name that gets trimmed.
pub(crate) fn without_clash(name: String, busy: impl Fn(&str) -> bool) -> String {
    if !busy(&name) {
        return name;
    }
    let base = name.strip_suffix(".csv").unwrap_or(&name);
    for n in 2u64.. {
        let suffix = format!("_{n}");
        let candidate = format!(
            "{}{suffix}.csv",
            trim(base, BASE_MAX.saturating_sub(suffix.len()))
        );
        if valid_name(&candidate) && !busy(&candidate) {
            return candidate;
        }
    }
    unreachable!("there are infinitely many suffixes")
}

#[cfg(test)]
mod tests {
    use protocol::same_name;

    use super::*;

    #[test]
    fn without_csv_keeps_the_rest_of_the_name() {
        assert_eq!(without_csv("Okami_HD.csv"), "Okami_HD");
        assert_eq!(without_csv("a.b.CSV"), "a.b");
        assert_eq!(without_csv(".csv"), ".csv");
        assert_eq!(without_csv("notes.txt"), "notes.txt");
        assert_eq!(without_csv("Ō.csv"), "Ō");
    }

    #[test]
    fn the_suffix_fits_in_the_31() {
        let len = name_for_controller(&"z".repeat(60));
        assert_eq!(len.len(), 31);
        let taken = [len.clone(), format!("{}_2.csv", "z".repeat(25))];
        let n = without_clash(len, |c| taken.iter().any(|o| same_name(o, c)));
        assert_eq!(n, format!("{}_3.csv", "z".repeat(25)));
        assert!(n.len() <= 31 && valid_name(&n));
    }

    #[test]
    fn without_a_clash_it_does_not_touch_what_is_free() {
        assert_eq!(without_clash("a.csv".into(), |_| false), "a.csv");
        assert_eq!(without_clash("a.csv".into(), |n| n == "a.csv"), "a_2.csv");
    }

    #[test]
    fn marks_and_apostrophes() {
        assert_eq!(name_for_controller("DOOM™ (2016)"), "DOOM_2016.csv");
        assert_eq!(
            name_for_controller("Assassin's Creed® Valhalla"),
            "Assassins_Creed_Valhalla.csv"
        );
    }

    #[test]
    fn separator_with_escaped_double_quotes() {
        let rows = rows_with_separator("a;\"b\"\"c;d\";e\r\n", ';');
        assert_eq!(rows, [["a", "b\"c;d", "e"]]);
    }
}
