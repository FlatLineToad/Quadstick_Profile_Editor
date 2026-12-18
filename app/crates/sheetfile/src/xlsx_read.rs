// SPDX-License-Identifier: GPL-3.0-or-later
//! Reading a profile from an Excel workbook (`.xlsx`).
//!
//! The workbook is read in memory, never unpacked to disk. Each tab that holds a profile sheet becomes a
//! stretch of rows of the CSV text, with one empty row between tabs; tabs that do not are skipped, and
//! the ones worth telling the user about are listed. Everything read is bounded: the file, each part
//! once unpacked, the tabs, the rows and the text, so that a hostile file gives an error and never
//! fills the memory.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::io::{Cursor, Read};

use quick_xml::events::{BytesRef, BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use serde::Serialize;
use zip::ZipArchive;
use zip::result::ZipError;

use crate::csv::{Grid, write};
use crate::document::{SheetType, cell};
use crate::keywords::{is_file_header, is_sheet_keyword, sheet_type};
use crate::vocab::function_arity;

/// The largest `.xlsx` file that is read, in bytes.
pub const XLSX_MAX_WORKBOOK_BYTES: usize = 32 * 1024 * 1024;
/// The largest part of the archive, once unpacked.
const MAX_PART_BYTES: usize = 32 * 1024 * 1024;
/// The most cell text the whole workbook may produce. A shared string can be used by many cells, so
/// this is what keeps a small file from expanding into a huge text.
const MAX_TEXT_BYTES: usize = 32 * 1024 * 1024;
/// The most tabs (distinct worksheet parts) that are read.
const MAX_TABS: usize = 64;
/// The last row of a tab that is read.
const MAX_ROWS_PER_TAB: usize = 20_000;
/// Once the tabs read reach this many rows, no more tabs are read.
const MAX_ROWS: usize = 30_000;
/// The last column read, from 0 (`BL`).
const LAST_COLUMN: usize = 63;

/// The workbook part that lists the tabs, and the one that says where each tab is.
const WORKBOOK_PART: &str = "xl/workbook.xml";
const WORKBOOK_RELS_PART: &str = "xl/_rels/workbook.xml.rels";
const SHARED_STRINGS_PART: &str = "xl/sharedStrings.xml";

/// Tabs of the workbooks QuadStick ships that help the user and hold no profile sheet.
const HELPER_TABS: [&str; 4] = ["Inputs", "Outputs", "Voice", "Reference Card"];
/// Names that say nothing about a mode: as a mode name they are worth replacing, and as a tab name
/// they are not worth using.
const GENERIC_NAMES: [&str; 8] = [
    "Left Joystick",
    "Right Joystick",
    "Mouse Mode",
    "Solo",
    "Mode",
    "Profile",
    "Profile Name",
    "Sheet1",
];

/// A workbook read as a profile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkbookImport {
    /// The CSV text of the tabs that hold profile sheets, CRLF line endings.
    pub csv: String,
    /// The tabs left out that the user should hear about, in workbook order.
    pub skipped: Vec<SkippedTab>,
    /// A limit that cut what was read, if any.
    pub limitation: Option<WorkbookLimitation>,
}

/// A tab left out of the profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SkippedTab {
    /// The tab name, as written in the workbook.
    pub name: String,
    /// Why it was left out.
    pub kind: SkippedTabKind,
}

/// Why a tab was left out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SkippedTabKind {
    /// One of the help tabs QuadStick workbooks carry (inputs, outputs, voice, reference card).
    Helper,
    /// It holds rows that look like a mode, but its first cell does not name a sheet.
    UnreadableA1,
}

/// A limit that cut what was read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WorkbookLimitation {
    /// The workbook has more tabs than are read: only the first `max` came in.
    SheetCount { max: usize },
    /// The tab `tab` has text below row `max`, which was left out.
    SheetRows { tab: String, max: usize },
    /// The tabs read reached `max` rows and the rest were not read: `remaining_tabs` of them, when
    /// no other limitation came first.
    WorkbookRows {
        max: usize,
        remaining_tabs: Option<usize>,
    },
}

/// Why a workbook could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorkbookError {
    /// The file is larger than [`XLSX_MAX_WORKBOOK_BYTES`].
    FileTooLarge { limit: usize, actual: usize },
    /// It is not a zip archive, or the archive is damaged.
    InvalidArchive,
    /// A part of the archive unpacks to more than `limit` bytes.
    PartTooLarge { limit: usize, actual: usize },
    /// A part is not well-formed UTF-8 XML, or it declares a document type.
    InvalidXml,
    /// The archive lacks the workbook or the list of where its tabs are.
    MissingWorkbookParts,
    /// The cells hold more than `limit` bytes of text in all.
    TooMuchText { limit: usize },
}

impl fmt::Display for WorkbookError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::FileTooLarge { limit, actual } => write!(
                f,
                "the spreadsheet is {actual} bytes, more than the {limit} that are read"
            ),
            Self::PartTooLarge { limit, actual } => write!(
                f,
                "a part of the spreadsheet unpacks to {actual} bytes, more than the {limit} that are read"
            ),
            Self::TooMuchText { limit } => {
                write!(f, "the spreadsheet holds more than {limit} bytes of text")
            }
            Self::InvalidArchive | Self::InvalidXml | Self::MissingWorkbookParts => {
                f.write_str("not a readable spreadsheet")
            }
        }
    }
}

impl std::error::Error for WorkbookError {}

/// Reads the profile an `.xlsx` workbook holds. See the module documentation.
pub fn import_xlsx(content: &[u8]) -> Result<WorkbookImport, WorkbookError> {
    if content.len() > XLSX_MAX_WORKBOOK_BYTES {
        return Err(WorkbookError::FileTooLarge {
            limit: XLSX_MAX_WORKBOOK_BYTES,
            actual: content.len(),
        });
    }
    if !content.starts_with(b"PK") {
        return Err(WorkbookError::InvalidArchive);
    }
    let mut package = Package::open(content)?;
    let workbook = package
        .read(WORKBOOK_PART)?
        .ok_or(WorkbookError::MissingWorkbookParts)?;
    let rels = package
        .read(WORKBOOK_RELS_PART)?
        .ok_or(WorkbookError::MissingWorkbookParts)?;
    let targets = relationships(as_text(&rels)?)?;
    let listed = listed_sheets(as_text(&workbook)?)?;
    drop((workbook, rels));

    let mut tabs: Vec<Tab> = Vec::new();
    let mut parts_seen = HashSet::new();
    for (name, id) in listed {
        let Some(target) = id.and_then(|id| targets.get(&id)) else {
            continue;
        };
        let path = part_path(target);
        if parts_seen.insert(path.clone()) {
            tabs.push(Tab { name, path });
        }
    }
    let mut limitation = None;
    if tabs.len() > MAX_TABS {
        tabs.truncate(MAX_TABS);
        limitation = Some(WorkbookLimitation::SheetCount { max: MAX_TABS });
    }

    let shared = match package.read(SHARED_STRINGS_PART)? {
        Some(bytes) => shared_strings(as_text(&bytes)?)?,
        None => SharedStrings::default(),
    };
    let mut text_budget = TextBudget::default();

    let mut out = Grid::new();
    let mut skipped = Vec::new();
    let mut renaming = Vec::new();
    let mut rows_read = 0;
    for (index, tab) in tabs.iter().enumerate() {
        let helper = is_helper(&tab.name);
        let sheet = match read_tab(&mut package, &tab.path, &shared, &mut text_budget) {
            Ok(sheet) => sheet,
            Err(WorkbookError::InvalidXml) if helper => {
                skipped.push(SkippedTab {
                    name: tab.name.clone(),
                    kind: SkippedTabKind::Helper,
                });
                continue;
            }
            Err(e) => return Err(e),
        };
        let a1 = sheet.rows.first().map_or("", |row| cell(row, 0));
        let keyword = is_sheet_keyword(a1);
        if keyword || is_file_header(a1) {
            if sheet.lost_rows && limitation.is_none() {
                limitation = Some(WorkbookLimitation::SheetRows {
                    tab: tab.name.clone(),
                    max: MAX_ROWS_PER_TAB,
                });
            }
            if !out.is_empty() {
                out.push(Vec::new());
            }
            if keyword && sheet_type(a1) == SheetType::ProfileName {
                renaming.push((out.len(), tab.name.as_str()));
            }
            rows_read += sheet.rows.len();
            out.extend(sheet.rows);
        } else if helper {
            skipped.push(SkippedTab {
                name: tab.name.clone(),
                kind: SkippedTabKind::Helper,
            });
            continue;
        } else if sheet
            .rows
            .iter()
            .any(|row| function_arity(cell(row, 1).trim()).is_some())
        {
            skipped.push(SkippedTab {
                name: tab.name.clone(),
                kind: SkippedTabKind::UnreadableA1,
            });
            rows_read += sheet.rows.len();
        } else {
            continue;
        }
        if rows_read >= MAX_ROWS {
            let remaining = tabs.len() - index - 1;
            if remaining > 0 {
                let remaining_tabs = limitation.is_none().then_some(remaining);
                limitation = Some(WorkbookLimitation::WorkbookRows {
                    max: MAX_ROWS,
                    remaining_tabs,
                });
            }
            break;
        }
    }
    name_modes_after_tabs(&mut out, &renaming);
    Ok(WorkbookImport {
        csv: write(&out),
        skipped,
        limitation,
    })
}

/// A tab of the workbook: its name and the part that holds its cells.
struct Tab {
    name: String,
    path: String,
}

/// The tab name is one of the help tabs, ignoring blanks around it and ASCII case.
fn is_helper(name: &str) -> bool {
    let name = name.trim();
    HELPER_TABS.iter().any(|h| name.eq_ignore_ascii_case(h))
}

fn is_generic(name: &str) -> bool {
    GENERIC_NAMES.iter().any(|g| name.eq_ignore_ascii_case(g))
}

/// A default tab name such as `Sheet3`, `Tab 2` or `page`: the word and then only spaces and digits.
fn is_numbered_default(name: &str) -> bool {
    ["sheet", "tab", "page"].iter().any(|word| {
        name.get(..word.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(word))
            && name[word.len()..]
                .chars()
                .all(|c| c == ' ' || c.is_ascii_digit())
    })
}

/// Gives each mode whose name says nothing (empty, generic or shared with another mode) the name of
/// its tab, when the tab name says something. `modes` holds, for each mode tab, the index of its
/// keyword row in `out` and the tab name.
fn name_modes_after_tabs(out: &mut Grid, modes: &[(usize, &str)]) {
    let names: Vec<String> = modes
        .iter()
        .map(|(row, _)| cell(&out[*row], 2).trim().to_owned())
        .collect();
    let lowercase: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    for (i, (row, tab)) in modes.iter().enumerate() {
        let name = &names[i];
        let shared = lowercase.iter().filter(|n| **n == lowercase[i]).count() > 1;
        let worth_replacing = name.is_empty() || is_generic(name) || shared;
        let tab = tab.trim();
        let usable = !tab.is_empty()
            && !is_generic(tab)
            && !is_numbered_default(tab)
            && !tab.eq_ignore_ascii_case(name);
        if worth_replacing && usable {
            let keyword_row = &mut out[*row];
            if keyword_row.len() < 3 {
                keyword_row.resize(3, String::new());
            }
            keyword_row[2] = tab.to_owned();
        }
    }
}

// -------------------------------------------------------------------------------------------------
// The archive

/// The zip archive, read part by part.
struct Package<'a> {
    archive: ZipArchive<Cursor<&'a [u8]>>,
}

impl<'a> Package<'a> {
    fn open(content: &'a [u8]) -> Result<Self, WorkbookError> {
        let archive =
            ZipArchive::new(Cursor::new(content)).map_err(|_| WorkbookError::InvalidArchive)?;
        Ok(Self { archive })
    }

    /// The bytes of the part `name`, or `None` if the archive does not have it. The size the archive
    /// declares is checked before reading, and the reading itself stops one byte past the limit, so
    /// a part that lies about its size cannot unpack more than that.
    fn read(&mut self, name: &str) -> Result<Option<Vec<u8>>, WorkbookError> {
        let mut file = match self.archive.by_name(name) {
            Ok(file) => file,
            Err(ZipError::FileNotFound) => return Ok(None),
            Err(_) => return Err(WorkbookError::InvalidArchive),
        };
        let declared = usize::try_from(file.size()).unwrap_or(usize::MAX);
        if declared > MAX_PART_BYTES {
            return Err(WorkbookError::PartTooLarge {
                limit: MAX_PART_BYTES,
                actual: declared,
            });
        }
        let mut bytes = Vec::with_capacity(declared);
        let limit = u64::try_from(MAX_PART_BYTES).unwrap_or(u64::MAX) + 1;
        (&mut file)
            .take(limit)
            .read_to_end(&mut bytes)
            .map_err(|_| WorkbookError::InvalidArchive)?;
        if bytes.len() > MAX_PART_BYTES {
            return Err(WorkbookError::PartTooLarge {
                limit: MAX_PART_BYTES,
                actual: bytes.len(),
            });
        }
        Ok(Some(bytes))
    }
}

/// The path inside the archive of a relationship target: without leading slashes, under `xl/`.
fn part_path(target: &str) -> String {
    let target = target.trim_start_matches('/');
    if target.starts_with("xl/") {
        target.to_owned()
    } else {
        format!("xl/{target}")
    }
}

/// The text of a part, which must be UTF-8. A byte order mark is dropped.
fn as_text(bytes: &[u8]) -> Result<&str, WorkbookError> {
    let text = std::str::from_utf8(bytes).map_err(|_| WorkbookError::InvalidXml)?;
    Ok(text.strip_prefix('\u{feff}').unwrap_or(text))
}

// -------------------------------------------------------------------------------------------------
// XML

/// Reads the XML `text` event by event, handing each one to `each`. Fails on anything that is not
/// well-formed, on a document type declaration and on an element left open at the end.
fn walk_xml<'x>(
    text: &'x str,
    mut each: impl FnMut(&Event<'x>) -> Result<(), WorkbookError>,
) -> Result<(), WorkbookError> {
    let mut reader = Reader::from_str(text);
    let mut depth = 0_usize;
    loop {
        let event = reader.read_event().map_err(|_| WorkbookError::InvalidXml)?;
        match &event {
            Event::Eof => break,
            Event::DocType(_) => return Err(WorkbookError::InvalidXml),
            Event::Start(_) => depth += 1,
            Event::End(_) => depth = depth.checked_sub(1).ok_or(WorkbookError::InvalidXml)?,
            _ => {}
        }
        each(&event)?;
    }
    if depth == 0 {
        Ok(())
    } else {
        Err(WorkbookError::InvalidXml)
    }
}

/// The element's name without its namespace prefix.
fn local_name<'b>(element: &'b BytesStart<'_>) -> &'b str {
    element.local_name().into_inner()
}

/// The value of the first attribute whose name, without prefix, is `name`, normalized as XML 1.0
/// does with attribute values.
fn attribute(element: &BytesStart<'_>, name: &str) -> Result<Option<String>, WorkbookError> {
    for attr in element.attributes() {
        let attr = attr.map_err(|_| WorkbookError::InvalidXml)?;
        if attr.key.local_name().into_inner() == name {
            let value = attr
                .normalized_value(XmlVersion::Implicit1_0)
                .map_err(|_| WorkbookError::InvalidXml)?;
            return Ok(Some(value.into_owned()));
        }
    }
    Ok(None)
}

/// The character an entity or character reference stands for. Only the five references XML defines
/// exist: a document type declaration, which could define more, is refused.
fn resolve(reference: &BytesRef<'_>) -> Result<char, WorkbookError> {
    if reference.is_char_ref() {
        return reference
            .resolve_char_ref()
            .ok()
            .flatten()
            .ok_or(WorkbookError::InvalidXml);
    }
    match &**reference {
        "amp" => Ok('&'),
        "lt" => Ok('<'),
        "gt" => Ok('>'),
        "quot" => Ok('"'),
        "apos" => Ok('\''),
        _ => Err(WorkbookError::InvalidXml),
    }
}

/// Appends to `out` the character data `event` carries, if it carries any.
fn push_text(out: &mut String, event: &Event<'_>) -> Result<(), WorkbookError> {
    match event {
        Event::Text(text) => out.push_str(&text.xml10_content()),
        Event::CData(data) => out.push_str(&data.xml10_content()),
        Event::GeneralRef(reference) => out.push(resolve(reference)?),
        _ => {}
    }
    Ok(())
}

/// The workbook's relationships: target by id. The first relationship with an id wins; those without
/// an id or a target are left out.
fn relationships(text: &str) -> Result<HashMap<String, String>, WorkbookError> {
    let mut targets = HashMap::new();
    walk_xml(text, |event| {
        if let Event::Start(e) | Event::Empty(e) = event
            && local_name(e) == "Relationship"
        {
            let id = attribute(e, "Id")?.unwrap_or_default();
            let target = attribute(e, "Target")?.unwrap_or_default();
            if !id.is_empty() && !target.is_empty() {
                targets.entry(id).or_insert(target);
            }
        }
        Ok(())
    })?;
    Ok(targets)
}

/// The tabs the workbook lists, in order: name and relationship id.
fn listed_sheets(text: &str) -> Result<Vec<(String, Option<String>)>, WorkbookError> {
    let mut sheets = Vec::new();
    walk_xml(text, |event| {
        if let Event::Start(e) | Event::Empty(e) = event
            && local_name(e) == "sheet"
        {
            let name = attribute(e, "name")?.unwrap_or_default();
            let id = attribute(e, "id")?;
            sheets.push((name, id));
        }
        Ok(())
    })?;
    Ok(sheets)
}

/// The shared strings, kept in one buffer.
#[derive(Default)]
struct SharedStrings {
    text: String,
    ends: Vec<usize>,
}

impl SharedStrings {
    /// The string at `index`, or `None` if there is none.
    fn get(&self, index: usize) -> Option<&str> {
        let end = *self.ends.get(index)?;
        let start = index.checked_sub(1).map_or(0, |i| self.ends[i]);
        Some(&self.text[start..end])
    }
}

/// Reads the shared strings: each `si` is the text of every `t` inside it, phonetic runs included.
fn shared_strings(text: &str) -> Result<SharedStrings, WorkbookError> {
    let mut shared = SharedStrings::default();
    let mut in_item = false;
    let mut in_text = false;
    walk_xml(text, |event| {
        match event {
            Event::Start(e) => match local_name(e) {
                "si" => in_item = true,
                "t" if in_item => in_text = true,
                _ => {}
            },
            Event::Empty(e) if local_name(e) == "si" => shared.ends.push(shared.text.len()),
            Event::End(e) => match e.local_name().into_inner() {
                "si" => {
                    in_item = false;
                    in_text = false;
                    shared.ends.push(shared.text.len());
                }
                "t" => in_text = false,
                _ => {}
            },
            other if in_text => push_text(&mut shared.text, other)?,
            _ => {}
        }
        Ok(())
    })?;
    Ok(shared)
}

// -------------------------------------------------------------------------------------------------
// Cells

/// The text the cells have produced so far, against [`MAX_TEXT_BYTES`].
#[derive(Default)]
struct TextBudget {
    used: usize,
}

impl TextBudget {
    fn take(&mut self, bytes: usize) -> Result<(), WorkbookError> {
        self.used = self.used.saturating_add(bytes);
        if self.used > MAX_TEXT_BYTES {
            return Err(WorkbookError::TooMuchText {
                limit: MAX_TEXT_BYTES,
            });
        }
        Ok(())
    }
}

/// The cells of one tab.
struct TabCells {
    /// The rows from row 1, missing rows as empty ones, with no trailing empty cells or rows.
    rows: Grid,
    /// Some text was below the last row read.
    lost_rows: bool,
}

/// Reads the tab in the part `path`. A part the archive lacks is an empty tab.
fn read_tab(
    package: &mut Package<'_>,
    path: &str,
    shared: &SharedStrings,
    budget: &mut TextBudget,
) -> Result<TabCells, WorkbookError> {
    let Some(bytes) = package.read(path)? else {
        return Ok(TabCells {
            rows: Grid::new(),
            lost_rows: false,
        });
    };
    read_cells(as_text(&bytes)?, shared, budget)
}

/// The type of a cell, from its `t` attribute.
#[derive(Clone, Copy, PartialEq, Eq)]
enum CellType {
    Shared,
    Inline,
    Boolean,
    /// Numbers, formula strings, errors and cells without a type: the value as written.
    Plain,
}

impl CellType {
    fn of(t: Option<&str>) -> Self {
        match t {
            Some("s") => Self::Shared,
            Some("inlineStr") => Self::Inline,
            Some("b") => Self::Boolean,
            _ => Self::Plain,
        }
    }
}

/// The cell being read.
struct OpenCell {
    column: usize,
    kind: CellType,
    /// The text of its `v` elements.
    value: String,
    /// The text of its `t` elements (inline strings).
    inline: String,
}

impl OpenCell {
    /// The value the cell shows.
    fn shown<'s>(&'s self, shared: &'s SharedStrings) -> Cow<'s, str> {
        match self.kind {
            CellType::Shared => Cow::Borrowed(
                self.value
                    .trim()
                    .parse::<usize>()
                    .ok()
                    .and_then(|i| shared.get(i))
                    .unwrap_or(""),
            ),
            CellType::Inline => Cow::Borrowed(&self.inline),
            CellType::Boolean => Cow::Borrowed(if self.value == "1" { "TRUE" } else { "FALSE" }),
            CellType::Plain => Cow::Borrowed(&self.value),
        }
    }
}

/// The row being read.
struct OpenRow {
    number: usize,
    cells: Vec<String>,
    /// The column of the last cell read, to place a cell that has no reference.
    last_column: Option<usize>,
}

/// The row number in a `r` attribute: a positive whole number (saturated if huge), or `None`.
fn row_number(r: Option<&str>) -> Option<usize> {
    let r = r?;
    if r.is_empty() || !r.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n = r.bytes().fold(0_usize, |n, b| {
        n.saturating_mul(10).saturating_add(usize::from(b - b'0'))
    });
    (n > 0).then_some(n)
}

/// The column, from 0, of a cell reference that starts with letters (`A1` is 0, `AA7` is 26).
/// Saturates on absurd references instead of overflowing.
fn column_of(reference: Option<&str>) -> Option<usize> {
    let letters: Vec<u8> = reference?
        .bytes()
        .take_while(u8::is_ascii_alphabetic)
        .collect();
    if letters.is_empty() {
        return None;
    }
    let n = letters.iter().fold(0_usize, |n, b| {
        n.saturating_mul(26)
            .saturating_add(usize::from(b.to_ascii_uppercase() - b'A') + 1)
    });
    Some(n - 1)
}

/// Reads the cells of a worksheet.
fn read_cells(
    text: &str,
    shared: &SharedStrings,
    budget: &mut TextBudget,
) -> Result<TabCells, WorkbookError> {
    let mut rows: BTreeMap<usize, Vec<String>> = BTreeMap::new();
    let mut lost_rows = false;
    let mut last_row = 0_usize;
    let mut row: Option<OpenRow> = None;
    let mut open: Option<OpenCell> = None;
    let mut in_value = false;
    let mut in_text = false;

    walk_xml(text, |event| {
        match event {
            Event::Start(e) | Event::Empty(e) => {
                let empty = matches!(event, Event::Empty(_));
                match local_name(e) {
                    "row" => {
                        if let Some(done) = row.take() {
                            finish_row(&mut rows, done);
                        }
                        let number =
                            row_number(attribute(e, "r")?.as_deref()).unwrap_or(last_row + 1);
                        last_row = number;
                        let new = OpenRow {
                            number,
                            cells: Vec::new(),
                            last_column: None,
                        };
                        if empty {
                            finish_row(&mut rows, new);
                        } else {
                            row = Some(new);
                        }
                    }
                    "c" => {
                        let Some(current) = row.as_mut() else {
                            return Ok(());
                        };
                        let column =
                            column_of(attribute(e, "r")?.as_deref()).unwrap_or_else(|| {
                                current.last_column.map_or(0, |c| c.saturating_add(1))
                            });
                        current.last_column = Some(column);
                        let cell = OpenCell {
                            column,
                            kind: CellType::of(attribute(e, "t")?.as_deref()),
                            value: String::new(),
                            inline: String::new(),
                        };
                        if empty {
                            store(current, &cell, shared, budget, &mut lost_rows)?;
                        } else {
                            open = Some(cell);
                        }
                    }
                    "v" if open.is_some() && !empty => in_value = true,
                    "t" if open.is_some() && !empty => in_text = true,
                    _ => {}
                }
            }
            Event::End(e) => match e.local_name().into_inner() {
                "row" => {
                    if let Some(done) = row.take() {
                        finish_row(&mut rows, done);
                    }
                }
                "c" => {
                    if let (Some(cell), Some(current)) = (open.take(), row.as_mut()) {
                        store(current, &cell, shared, budget, &mut lost_rows)?;
                    }
                    in_value = false;
                    in_text = false;
                }
                "v" => in_value = false,
                "t" => in_text = false,
                _ => {}
            },
            other => {
                if let Some(cell) = open.as_mut() {
                    if in_value {
                        push_text(&mut cell.value, other)?;
                    } else if in_text {
                        push_text(&mut cell.inline, other)?;
                    }
                }
            }
        }
        Ok(())
    })?;
    if let Some(done) = row.take() {
        finish_row(&mut rows, done);
    }

    let mut grid = Grid::new();
    for (number, cells) in rows {
        grid.resize(number - 1, Vec::new());
        grid.push(cells);
    }
    while grid.last().is_some_and(Vec::is_empty) {
        grid.pop();
    }
    Ok(TabCells {
        rows: grid,
        lost_rows,
    })
}

/// Keeps a finished row if it is in range, without its trailing empty cells. A row past the last one
/// read has no cells: [`store`] left them out and noted any text in them as lost.
fn finish_row(rows: &mut BTreeMap<usize, Vec<String>>, finished: OpenRow) {
    if !(1..=MAX_ROWS_PER_TAB).contains(&finished.number) {
        return;
    }
    let mut cells = finished.cells;
    while cells.last().is_some_and(String::is_empty) {
        cells.pop();
    }
    rows.insert(finished.number, cells);
}

/// Puts the value of `cell` in its row, if the row and the column are read. A value that will not be
/// kept is not copied, but text in a row past the last one read is noted as lost.
fn store(
    row: &mut OpenRow,
    cell: &OpenCell,
    shared: &SharedStrings,
    budget: &mut TextBudget,
    lost_rows: &mut bool,
) -> Result<(), WorkbookError> {
    let shown = cell.shown(shared);
    if !(1..=MAX_ROWS_PER_TAB).contains(&row.number) {
        if !shown.is_empty() && cell.column <= LAST_COLUMN {
            *lost_rows = true;
        }
        return Ok(());
    }
    if cell.column > LAST_COLUMN {
        return Ok(());
    }
    budget.take(shown.len())?;
    if row.cells.len() <= cell.column {
        row.cells.resize(cell.column + 1, String::new());
    }
    row.cells[cell.column] = shown.into_owned();
    Ok(())
}
