// SPDX-License-Identifier: GPL-3.0-or-later
//! Writing a profile as an Excel workbook (`.xlsx`), one tab per sheet.
//!
//! The workbook is the smallest package Excel opens: the content types, the relationships, the
//! workbook and one worksheet per tab, every part Deflate-compressed. Every cell is an inline string,
//! so a value that starts with `=` stays text and is never a formula. Reading the workbook back with
//! [`crate::import_xlsx`] gives the same CSV text for a profile whose modes have distinct names.

use std::collections::HashSet;
use std::fmt::{self, Write as _};
use std::io::{self, Cursor, Write};

use zip::result::ZipError;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::document::SheetType;
use crate::profile::ProfileFile;

/// The longest tab name Excel accepts.
const MAX_TAB_NAME: usize = 31;
/// Characters a tab name cannot hold.
const NOT_IN_TAB_NAMES: [char; 7] = ['[', ']', ':', '*', '?', '/', '\\'];

const MAIN_NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const DOC_RELS_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELS_NS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NS: &str = "http://schemas.openxmlformats.org/package/2006/content-types";
const XML_DECLARATION: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;

/// Why a workbook could not be written.
#[derive(Debug)]
pub enum WorkbookExportError {
    /// The zip archive could not be built.
    Archive(ZipError),
    /// Writing into the archive failed.
    Io(io::Error),
}

impl fmt::Display for WorkbookExportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Archive(e) => write!(f, "could not create the spreadsheet: {e}"),
            Self::Io(e) => write!(f, "could not create the spreadsheet: {e}"),
        }
    }
}

impl std::error::Error for WorkbookExportError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Archive(e) => Some(e),
            Self::Io(e) => Some(e),
        }
    }
}

impl From<ZipError> for WorkbookExportError {
    fn from(e: ZipError) -> Self {
        Self::Archive(e)
    }
}

impl From<io::Error> for WorkbookExportError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

/// Writes `profile` as an `.xlsx` workbook, from its raw cells. See the module documentation.
pub fn export_xlsx(profile: &ProfileFile) -> Result<Vec<u8>, WorkbookExportError> {
    let tabs = tabs(profile);
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut put = |name: &str, text: &str| -> Result<(), WorkbookExportError> {
        zip.start_file(name, options)?;
        zip.write_all(text.as_bytes())?;
        Ok(())
    };
    put("[Content_Types].xml", &content_types(tabs.len()))?;
    put("_rels/.rels", &root_relationships())?;
    put("xl/workbook.xml", &workbook(&tabs))?;
    put(
        "xl/_rels/workbook.xml.rels",
        &workbook_relationships(tabs.len()),
    )?;
    for (i, (_, rows)) in tabs.iter().enumerate() {
        put(
            &format!("xl/worksheets/sheet{}.xml", i + 1),
            &worksheet(rows),
        )?;
    }
    Ok(zip.finish()?.into_inner())
}

/// The tabs of the workbook: name and rows. Sheet 0 starts at the first row of the file, so it keeps
/// the version header and anything before the first keyword; each later sheet starts at its keyword.
/// Each tab ends before the next sheet's keyword, without its trailing empty rows.
fn tabs(profile: &ProfileFile) -> Vec<(String, &[Vec<String>])> {
    let grid = &profile.grid;
    let sheets = &profile.document.sheets;
    if sheets.is_empty() {
        return vec![("Profile 1".to_owned(), trimmed(grid))];
    }
    // The grid index where each sheet's tab starts, kept in order and inside the grid.
    let mut starts: Vec<usize> = Vec::with_capacity(sheets.len());
    for (i, sheet) in sheets.iter().enumerate() {
        let start = if i == 0 {
            0
        } else {
            sheet.start_row.saturating_sub(1)
        };
        let floor = starts.last().copied().unwrap_or(0);
        starts.push(start.clamp(floor, grid.len()));
    }
    let mut used = HashSet::new();
    sheets
        .iter()
        .enumerate()
        .map(|(i, sheet)| {
            let end = starts.get(i + 1).copied().unwrap_or(grid.len());
            let base = match sheet.sheet_type {
                SheetType::Preferences => "Preferences".to_owned(),
                SheetType::Infrared => "Infrared".to_owned(),
                SheetType::ProfileName if sheet.mode_name.trim().is_empty() => {
                    format!("Mode {}", i + 1)
                }
                SheetType::ProfileName => sheet.mode_name.clone(),
            };
            (
                unique(clean_tab_name(&base), &mut used),
                trimmed(&grid[starts[i]..end]),
            )
        })
        .collect()
}

/// `rows` without its trailing rows that have no text.
fn trimmed(mut rows: &[Vec<String>]) -> &[Vec<String>] {
    while let [rest @ .., last] = rows
        && last.iter().all(String::is_empty)
    {
        rows = rest;
    }
    rows
}

/// A name Excel accepts for a tab: no control characters or `[ ] : * ? / \`, at most 31 characters,
/// no blanks or apostrophes at the ends, and neither empty nor `History`.
fn clean_tab_name(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control() && !NOT_IN_TAB_NAMES.contains(c))
        .take(MAX_TAB_NAME)
        .collect();
    let name = kept.trim().trim_matches('\'').trim();
    if name.is_empty() || name.eq_ignore_ascii_case("History") {
        "Profile".to_owned()
    } else {
        name.to_owned()
    }
}

/// `name`, or `name 2`, `name 3`... (shortened to stay within 31 characters) if a tab already has it.
/// Tab names are compared without case.
fn unique(name: String, used: &mut HashSet<String>) -> String {
    if used.insert(name.to_lowercase()) {
        return name;
    }
    for n in 2_usize.. {
        let suffix = format!(" {n}");
        let stem: String = name
            .chars()
            .take(MAX_TAB_NAME.saturating_sub(suffix.chars().count()))
            .collect();
        let candidate = stem + &suffix;
        if used.insert(candidate.to_lowercase()) {
            return candidate;
        }
    }
    unreachable!("there is always a free number")
}

/// The column letters of a column counted from 0: `A`, …, `Z`, `AA`, `AB`…
fn column_letters(index: usize) -> String {
    let mut letters = Vec::new();
    let mut n = index + 1;
    while n > 0 {
        let rem = (n - 1) % 26;
        letters.push(char::from(b'A' + u8::try_from(rem).unwrap_or(0)));
        n = (n - 1) / 26;
    }
    letters.iter().rev().collect()
}

/// `text` escaped for XML. Characters XML cannot carry are left out; a carriage return is written as
/// a reference, because a reader turns a literal one into a line feed.
fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\r' => out.push_str("&#13;"),
            '\t' | '\n' => out.push(c),
            c if c.is_control() || c == '\u{fffe}' || c == '\u{ffff}' => {}
            c => out.push(c),
        }
    }
    out
}

fn content_types(tabs: usize) -> String {
    let mut xml = format!(
        r#"{XML_DECLARATION}<Types xmlns="{CONTENT_TYPES_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>"#
    );
    for n in 1..=tabs {
        let _ = write!(
            xml,
            r#"<Override PartName="/xl/worksheets/sheet{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#
        );
    }
    xml.push_str("</Types>");
    xml
}

fn root_relationships() -> String {
    format!(
        r#"{XML_DECLARATION}<Relationships xmlns="{PACKAGE_RELS_NS}"><Relationship Id="rId1" Type="{DOC_RELS_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
    )
}

fn workbook(tabs: &[(String, &[Vec<String>])]) -> String {
    let mut xml =
        format!(r#"{XML_DECLARATION}<workbook xmlns="{MAIN_NS}" xmlns:r="{DOC_RELS_NS}"><sheets>"#);
    for (i, (name, _)) in tabs.iter().enumerate() {
        let n = i + 1;
        let _ = write!(
            xml,
            r#"<sheet name="{}" sheetId="{n}" r:id="rId{n}"/>"#,
            escape(name)
        );
    }
    xml.push_str("</sheets></workbook>");
    xml
}

fn workbook_relationships(tabs: usize) -> String {
    let mut xml = format!(r#"{XML_DECLARATION}<Relationships xmlns="{PACKAGE_RELS_NS}">"#);
    for n in 1..=tabs {
        let _ = write!(
            xml,
            r#"<Relationship Id="rId{n}" Type="{DOC_RELS_NS}/worksheet" Target="worksheets/sheet{n}.xml"/>"#
        );
    }
    xml.push_str("</Relationships>");
    xml
}

/// A worksheet with the non-empty cells of `rows`, each with its reference. Rows with no text are
/// left out; the row numbers keep the gaps.
fn worksheet(rows: &[Vec<String>]) -> String {
    let mut xml = format!(r#"{XML_DECLARATION}<worksheet xmlns="{MAIN_NS}"><sheetData>"#);
    for (i, row) in rows.iter().enumerate() {
        if row.iter().all(String::is_empty) {
            continue;
        }
        let number = i + 1;
        let _ = write!(xml, r#"<row r="{number}">"#);
        for (col, text) in row.iter().enumerate() {
            if text.is_empty() {
                continue;
            }
            let _ = write!(
                xml,
                r#"<c r="{}{number}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
                column_letters(col),
                escape(text)
            );
        }
        xml.push_str("</row>");
    }
    xml.push_str("</sheetData></worksheet>");
    xml
}
