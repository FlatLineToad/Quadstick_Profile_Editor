// SPDX-License-Identifier: GPL-3.0-or-later
//! The CSV text of a profile: a small reader and writer, as tolerant as the files in the wild need.
//!
//! This is not RFC 4180. A quote opens a quoted stretch anywhere in a field, carriage returns outside
//! quotes are dropped, and the writer ends every row with CRLF.

/// The cells of a file, by row. Rows may have different lengths, and a row may have no cells at all.
pub type Grid = Vec<Vec<String>>;

/// Reads CSV text into rows of cells.
pub fn parse(text: &str) -> Grid {
    let mut rows = Grid::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c != '"' {
                field.push(c);
            } else if chars.peek() == Some(&'"') {
                chars.next();
                field.push('"');
            } else {
                quoted = false;
            }
            continue;
        }
        match c {
            '"' => quoted = true,
            ',' => row.push(std::mem::take(&mut field)),
            '\n' => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            '\r' => {}
            other => field.push(other),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// Writes one row, with its CRLF, onto `out`.
pub(crate) fn write_row(out: &mut String, row: &[String]) {
    for (i, cell) in row.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        if cell.contains([',', '"', '\n', '\r']) {
            out.push('"');
            for c in cell.chars() {
                if c == '"' {
                    out.push('"');
                }
                out.push(c);
            }
            out.push('"');
        } else {
            out.push_str(cell);
        }
    }
    out.push_str("\r\n");
}

/// Writes rows of cells as CSV text. Every row ends with CRLF.
pub fn write(rows: &[Vec<String>]) -> String {
    let mut out = String::new();
    for row in rows {
        write_row(&mut out, row);
    }
    out
}
