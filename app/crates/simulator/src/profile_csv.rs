//! The mode sheets and the preferences of a controller file, read with the same rules as the firmware's reader
//! (`qs_parse` in `firmware/core/qs_csv.c`, and what `on_sheet` / `on_binding` / `on_pref` of `firmware/core/qs_run.c` keep
//! of them).
//!
//! It is a port, kept close to the C on purpose so that the two can be compared line by line:
//!
//! - a row is one physical line (split at `\n`); a line of more than [`LINE_MAX`] bytes is skipped;
//! - cells follow `Csv.Parse`: double quotes, `""` inside quotes is one quote, a `\r` outside quotes is ignored, each
//!   cell keeps at most [`CELL_MAX`] bytes and only the first [`CELLS`] (A to L) are kept; each is trimmed of spaces and
//!   tabs only;
//! - a sheet opens on a row whose cell A starts with `Profile`, `Preferences` or `Infrared`; its second row is the file
//!   name and its third the header (cell C = the channel); only a **truly blank line** closes it (`,,,` does not);
//! - each `Profile` sheet is a mode, in order (mode 1 is the first), up to [`MAX_MODES`]: the rest are ignored; the rows of
//!   a mode count only if its channel is `usb` or `both`, but a mode with another channel still counts as a mode;
//! - a row with nothing in cells A to J is skipped; the inputs of a row are the non-empty cells C to J, and cells K and L
//!   (comments, the action name) are ignored;
//! - each row of a `Preferences` sheet with something in cell A is a preference: its name (A) and its value (B).

/// Cells kept per row: A to L (`NCELLS`).
pub(crate) const CELLS: usize = 12;
/// Bytes kept per cell (`QS_CELL_MAX`).
pub(crate) const CELL_MAX: usize = 63;
/// The longest line read, in bytes (`QS_LINE_MAX`).
pub(crate) const LINE_MAX: usize = 1023;
/// Input cells, C to J (`QS_MAX_INPUTS`).
pub(crate) const MAX_INPUTS: usize = 8;
/// Mode sheets kept per profile (`QS_MAX_MODES`).
pub(crate) const MAX_MODES: usize = 16;

/// A row split into cells.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Row {
    /// Cells A to L, trimmed; empty when the row had fewer.
    pub(crate) cells: [String; CELLS],
    /// How many cells the row really had, even past [`CELLS`].
    pub(crate) n: usize,
}

/// One row of a mode: output (A), function (B) and the non-empty inputs (C to J), in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Binding {
    pub(crate) output: String,
    pub(crate) function: String,
    pub(crate) inputs: Vec<String>,
}

/// A mode sheet: whether it is for USB (`usb` or `both`) and, if it is, its rows; a mode for another channel has none.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct ModeSheet {
    pub(crate) usb: bool,
    pub(crate) rows: Vec<Binding>,
}

/// What the firmware keeps of a file: its mode sheets (mode 1 first) and the rows of its `Preferences` sheets (name and
/// value), in order.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Sheets {
    pub(crate) modes: Vec<ModeSheet>,
    pub(crate) prefs: Vec<(String, String)>,
}

fn is_space(b: u8) -> bool {
    b == b' ' || b == b'\t'
}

fn trim(cell: &[u8]) -> &[u8] {
    let start = cell
        .iter()
        .position(|&b| !is_space(b))
        .unwrap_or(cell.len());
    let end = cell
        .iter()
        .rposition(|&b| !is_space(b))
        .map_or(start, |i| i + 1);
    &cell[start..end.max(start)]
}

/// Splits one line (without its `\n`) into cells, like `split` in `qs_csv.c`.
pub(crate) fn split(line: &[u8]) -> Row {
    let mut cells: Vec<Vec<u8>> = vec![Vec::new(); CELLS];
    let mut n = 1usize;
    let mut quoted = false;
    let push = |cells: &mut Vec<Vec<u8>>, n: usize, b: u8| {
        if n <= CELLS && cells[n - 1].len() < CELL_MAX {
            cells[n - 1].push(b);
        }
    };
    let mut i = 0;
    while i < line.len() {
        let ch = line[i];
        if quoted {
            if ch == b'"' {
                if line.get(i + 1) == Some(&b'"') {
                    push(&mut cells, n, b'"');
                    i += 1;
                } else {
                    quoted = false;
                }
            } else {
                push(&mut cells, n, ch);
            }
        } else if ch == b'"' {
            quoted = true;
        } else if ch == b',' {
            n += 1;
        } else if ch != b'\r' {
            push(&mut cells, n, ch);
        }
        i += 1;
    }
    let mut row = Row {
        n,
        ..Row::default()
    };
    for (dst, src) in row.cells.iter_mut().zip(&cells) {
        *dst = String::from_utf8_lossy(trim(src)).into_owned();
    }
    row
}

/// Only a really empty line (or one of spaces) closes a mode; `,,,` does not (`blank_line`).
fn blank_line(r: &Row) -> bool {
    r.n == 1 && r.cells[0].is_empty()
}

fn firmware_keyword(a: &str) -> bool {
    a.starts_with("Profile") || a.starts_with("Preferences") || a.starts_with("Infrared")
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SheetType {
    Profile,
    Prefs,
    Infrared,
}

fn type_of(a: &str) -> SheetType {
    if a.starts_with("Preferences") {
        SheetType::Prefs
    } else if a.starts_with("Infrared") {
        SheetType::Infrared
    } else {
        SheetType::Profile
    }
}

/// The walk of `qs_parse`, keeping what `qs_run.c` keeps: the mode sheets and the preferences.
#[derive(Default)]
struct Walk {
    inside: bool,
    announced: bool,
    start: usize,
    sheets: usize,
    kind: Option<SheetType>,
    /// The mode the current sheet is (`None` if it is not a `Profile` sheet, or it is one past [`MAX_MODES`]).
    mode: Option<usize>,
    out: Sheets,
}

impl Walk {
    /// `on_sheet`: a `Profile` sheet becomes a mode when its header row (or its end) is reached.
    fn announce(&mut self, channel: &str) {
        if self.announced {
            return;
        }
        self.announced = true;
        if self.kind == Some(SheetType::Profile) && self.out.modes.len() < MAX_MODES {
            let usb = channel.eq_ignore_ascii_case("usb") || channel.eq_ignore_ascii_case("both");
            self.mode = Some(self.out.modes.len());
            self.out.modes.push(ModeSheet {
                usb,
                rows: Vec::new(),
            });
        }
    }

    fn open_sheet(&mut self, r: &Row, row: usize) {
        if self.inside {
            self.announce("");
        }
        self.inside = true;
        self.announced = false;
        self.start = row;
        self.sheets += 1;
        self.kind = Some(type_of(&r.cells[0]));
        self.mode = None;
    }

    fn handle_row(&mut self, r: &Row, row: usize) {
        if !self.inside {
            if firmware_keyword(&r.cells[0]) {
                self.open_sheet(r, row);
            }
            return;
        }
        let off = row - self.start;
        if off == 1 {
            return; // the file name
        }
        if off == 2 {
            let channel = r.cells[2].clone();
            self.announce(&channel);
            return;
        }
        if blank_line(r) {
            self.announce("");
            self.inside = false;
            return;
        }
        // A new sheet in the middle of a mode: Preferences, Infrared, or a "Profile…" with cell B empty.
        let a = r.cells[0].as_str();
        if firmware_keyword(a) && (a == "Preferences" || a == "Infrared" || r.cells[1].is_empty()) {
            self.open_sheet(r, row);
            return;
        }
        if !r.cells[..2 + MAX_INPUTS].iter().any(|c| !c.is_empty()) {
            return;
        }
        match self.kind {
            Some(SheetType::Profile) => {
                if let Some(m) = self.mode.filter(|&m| self.out.modes[m].usb) {
                    self.out.modes[m].rows.push(Binding {
                        output: r.cells[0].clone(),
                        function: r.cells[1].clone(),
                        inputs: r.cells[2..2 + MAX_INPUTS]
                            .iter()
                            .filter(|c| !c.is_empty())
                            .cloned()
                            .collect(),
                    });
                }
            }
            Some(SheetType::Prefs) if !r.cells[0].is_empty() => {
                self.out
                    .prefs
                    .push((r.cells[0].clone(), r.cells[1].clone()));
            }
            _ => {}
        }
    }
}

/// The mode sheets and the preferences of a controller file.
pub(crate) fn read(text: &[u8]) -> Sheets {
    let mut w = Walk::default();
    let mut row = 0usize;
    let mut lines = text.split(|&b| b == b'\n').peekable();
    while let Some(line) = lines.next() {
        if lines.peek().is_none() && line.is_empty() {
            break; // the text ends in `\n`
        }
        if line.len() <= LINE_MAX {
            let r = split(line);
            let header = row == 0
                && r.cells[0]
                    .get(..23)
                    .is_some_and(|p| p.eq_ignore_ascii_case("QuadStick Configuration"));
            if !header {
                w.handle_row(&r, row);
            }
        }
        row += 1;
    }
    if w.inside {
        w.announce("");
    }
    w.out
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = "QuadStick Configuration,Version 1.5,,v.csv\nProfile Name,,V,,,,,,,,Comments\nv.csv,,,,,,,,,,\nXbox Outputs,Function,usb,,,,,,,,\n";

    /// The rows of mode 1 (none if the file has no mode).
    fn mode_one_rows(text: &[u8]) -> Vec<Binding> {
        read(text)
            .modes
            .into_iter()
            .next()
            .map(|m| m.rows)
            .unwrap_or_default()
    }

    fn rows(body: &str) -> Vec<Binding> {
        mode_one_rows(format!("{HEAD}{body}").as_bytes())
    }

    fn one(output: &str, input: &str) -> Binding {
        Binding {
            output: output.into(),
            function: "normal".into(),
            inputs: vec![input.into()],
        }
    }

    #[test]
    fn split_follows_the_firmware() {
        let r = split(b" A ,\t\"x, \"\"y\"\"\" ,,\r");
        assert_eq!(r.n, 4);
        assert_eq!(r.cells[0], "A");
        assert_eq!(r.cells[1], "x, \"y\"");
        assert!(r.cells[2..].iter().all(String::is_empty));
        // Only spaces and tabs are trimmed.
        assert_eq!(split("\u{a0}A".as_bytes()).cells[0], "\u{a0}A");
        // 63 bytes per cell, 12 cells kept, the rest counted.
        let long = "x".repeat(100);
        let r = split(format!("{long},{}", ",".repeat(20)).as_bytes());
        assert_eq!(r.cells[0].len(), CELL_MAX);
        assert_eq!(r.n, 22);
    }

    #[test]
    fn columns_k_and_l_are_ignored_and_inputs_come_from_c_to_j() {
        assert_eq!(
            rows("A,normal,mp_left_puff,,,,,,,,,Jump\n"),
            [one("A", "mp_left_puff")]
        );
        assert_eq!(
            rows("A,normal,mp_left_puff,,,,,,,,note\n"),
            [one("A", "mp_left_puff")]
        );
        assert_eq!(rows("A,normal,,mp_left_puff\n"), [one("A", "mp_left_puff")]);
        assert_eq!(
            rows("A,normal,mp_left_puff,\"\",,,,,,,\"note, with comma\"\n"),
            [one("A", "mp_left_puff")]
        );
        assert_eq!(
            rows("A,normal,mp_left_puff,mp_left_sip\n")[0].inputs.len(),
            2
        );
    }

    #[test]
    fn only_a_blank_line_ends_mode_one() {
        let r = rows(
            "A,normal,mp_left_puff\n,,,\n,normal,\nB,normal,mp_left_sip\n\nX,normal,mp_left_puff\n",
        );
        let outputs: Vec<&str> = r.iter().map(|b| b.output.as_str()).collect();
        // The row with empty A but content is still a row (with an empty output, which nothing runs).
        assert_eq!(outputs, ["A", "", "B"]);
    }

    #[test]
    fn each_profile_sheet_is_a_mode_and_a_non_usb_one_has_no_rows() {
        let text = format!(
            "{HEAD}A,normal,mp_left_puff\n\nProfile Name,,Two\nv.csv\nXbox Outputs,Function,bt\nB,normal,mp_left_puff\n\n\
             Profile Name,,Three\nv.csv\nXbox Outputs,Function,Both\nX,normal,mp_left_puff\n"
        );
        let modes = read(text.as_bytes()).modes;
        let usb: Vec<bool> = modes.iter().map(|m| m.usb).collect();
        assert_eq!(usb, [true, false, true]);
        assert_eq!(modes[0].rows, [one("A", "mp_left_puff")]);
        assert!(modes[1].rows.is_empty());
        assert_eq!(modes[2].rows, [one("X", "mp_left_puff")]);
        let bt = HEAD.replace("Function,usb", "Function,bt");
        assert!(mode_one_rows(format!("{bt}A,normal,mp_left_puff\n").as_bytes()).is_empty());
        // A Preferences sheet first does not make mode 1.
        let prefs =
            "QuadStick Configuration\nPreferences,,,,\nv.csv\nPreference,Value\nmouse,1\n\n";
        let text = format!(
            "{prefs}{}A,normal,mp_left_puff\n",
            &HEAD[HEAD.find("Profile").unwrap()..]
        );
        assert_eq!(mode_one_rows(text.as_bytes()), [one("A", "mp_left_puff")]);
    }

    #[test]
    fn only_16_modes_are_kept() {
        let mut text = HEAD.to_owned();
        for n in 2..=17 {
            text.push_str(&format!(
                "\nProfile Name,,M{n}\nv.csv\nXbox Outputs,Function,usb\nA,normal,mp_left_puff\n"
            ));
        }
        assert_eq!(read(text.as_bytes()).modes.len(), MAX_MODES);
    }

    #[test]
    fn the_preferences_sheets_give_name_and_value() {
        let text = format!(
            "QuadStick Configuration\nPreferences,,,,\nv.csv\nPreference,Value\nmouse_speed,200,units\n,5\n\n\
             {}A,normal,mp_left_puff\n\nPreferences\nv.csv\nPreference,Value\nvolume, 30 \n",
            &HEAD[HEAD.find("Profile").unwrap()..]
        );
        let sheets = read(text.as_bytes());
        // The third row of the sheet is its header, not a preference; a row with A empty is not one either.
        assert_eq!(
            sheets.prefs,
            [
                ("mouse_speed".to_owned(), "200".to_owned()),
                ("volume".to_owned(), "30".to_owned())
            ]
        );
        assert_eq!(sheets.modes.len(), 1);
    }

    #[test]
    fn a_line_longer_than_the_firmware_buffer_is_skipped() {
        let long = format!("B,normal,mp_left_sip,,,,,,,,{}\n", "x".repeat(LINE_MAX));
        assert_eq!(
            rows(&format!("{long}A,normal,mp_left_puff\n")),
            [one("A", "mp_left_puff")]
        );
    }
}
