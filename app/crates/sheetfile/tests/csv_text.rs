// SPDX-License-Identifier: GPL-3.0-or-later
//! The CSV reader and writer.

use sheetfile::{Grid, parse_csv, write_csv};

fn grid(rows: &[&[&str]]) -> Grid {
    rows.iter()
        .map(|r| r.iter().map(|c| (*c).to_owned()).collect())
        .collect()
}

#[test]
fn plain_rows_split_on_commas_and_newlines() {
    assert_eq!(parse_csv("a,b\nc,d\n"), grid(&[&["a", "b"], &["c", "d"]]));
    assert_eq!(parse_csv("a,b\r\nc"), grid(&[&["a", "b"], &["c"]]));
}

#[test]
fn the_end_of_text_cases() {
    assert_eq!(parse_csv(""), Grid::new());
    assert_eq!(parse_csv("\n"), grid(&[&[""]]));
    assert_eq!(parse_csv(","), grid(&[&["", ""]]));
    assert_eq!(parse_csv("a\rb\r\n"), grid(&[&["ab"]]));
    assert_eq!(parse_csv("a\n"), grid(&[&["a"]]));
    assert_eq!(parse_csv("a\n\n"), grid(&[&["a"], &[""]]));
    assert_eq!(parse_csv("\"\""), Grid::new());
    assert_eq!(parse_csv("a,"), grid(&[&["a", ""]]));
}

#[test]
fn quotes_open_anywhere_and_double_quotes_are_literal() {
    assert_eq!(parse_csv("ab\"c,d\"e"), grid(&[&["abc,de"]]));
    assert_eq!(parse_csv("\"a\"\"b\",c"), grid(&[&["a\"b", "c"]]));
    assert_eq!(parse_csv("\"a\r\nb\",c\n"), grid(&[&["a\r\nb", "c"]]));
}

#[test]
fn an_open_quote_swallows_the_rest() {
    assert_eq!(parse_csv("a,\"b,c\nd"), grid(&[&["a", "b,c\nd"]]));
}

#[test]
fn every_written_row_ends_with_crlf() {
    assert_eq!(write_csv(&grid(&[&["a", "b"], &["c"]])), "a,b\r\nc\r\n");
    assert_eq!(write_csv(&[]), "");
    assert_eq!(write_csv(&[vec![]]), "\r\n");
    assert_eq!(write_csv(&grid(&[&[""]])), "\r\n");
}

#[test]
fn only_what_needs_quotes_gets_them() {
    let rows = grid(&[&["a,b", "say \"hi\"", "two\nlines", "cr\rhere", "=1", " lead"]]);
    assert_eq!(
        write_csv(&rows),
        "\"a,b\",\"say \"\"hi\"\"\",\"two\nlines\",\"cr\rhere\",=1, lead\r\n"
    );
}

#[test]
fn what_is_written_reads_back() {
    let rows = grid(&[
        &["Profile Name", "", "A, \"B\""],
        &["x\ny", ""],
        &["ñ", "日本"],
    ]);
    assert_eq!(parse_csv(&write_csv(&rows)), rows);
}
