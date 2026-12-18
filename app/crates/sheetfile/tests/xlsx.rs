// SPDX-License-Identifier: GPL-3.0-or-later
//! Reading a profile from an Excel workbook and writing one. Every workbook here is built in code.

use std::io::{Cursor, Read, Write};
use std::time::Instant;

use sheetfile::{
    ProfileFile, SkippedTab, SkippedTabKind, WorkbookError, WorkbookImport, WorkbookLimitation,
    XLSX_MAX_WORKBOOK_BYTES, export_xlsx, import_xlsx, parse_csv, write_csv,
};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAIN_NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const DOC_REL_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL_NS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const MIB: usize = 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// Building workbooks

/// A zip archive holding `parts`, each compressed with `method`.
fn archive_with(method: CompressionMethod, parts: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(method);
    for (name, bytes) in parts {
        zip.start_file(*name, options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// A deflated zip archive holding `parts`.
fn archive(parts: &[(&str, String)]) -> Vec<u8> {
    let parts: Vec<(&str, &[u8])> = parts.iter().map(|(n, t)| (*n, t.as_bytes())).collect();
    archive_with(CompressionMethod::Deflated, &parts)
}

/// Text escaped for XML.
fn esc(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// `xl/workbook.xml` whose `<sheets>` holds `sheets` as written.
fn workbook_xml(sheets: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="{MAIN_NS}" xmlns:r="{DOC_REL_NS}"><sheets>{sheets}</sheets></workbook>"#
    )
}

/// `xl/_rels/workbook.xml.rels` holding `relationships` as written.
fn rels_xml(relationships: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{PKG_REL_NS}">{relationships}</Relationships>"#
    )
}

/// A worksheet whose `<sheetData>` holds `rows` as written.
fn sheet_xml(rows: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="{MAIN_NS}"><sheetData>{rows}</sheetData></worksheet>"#
    )
}

/// The reference of a cell: `col` from 0, `row` from 1.
fn reference(col: usize, row: usize) -> String {
    let mut letters = Vec::new();
    let mut n = col + 1;
    while n > 0 {
        let rem = (n - 1) % 26;
        letters.push(b'A' + u8::try_from(rem).unwrap());
        n = (n - 1) / 26;
    }
    letters.reverse();
    format!("{}{row}", String::from_utf8(letters).unwrap())
}

/// One row of inline-string cells, numbered `row`. Empty cells are not written.
fn inline_row(row: usize, cells: &[&str]) -> String {
    let mut xml = format!(r#"<row r="{row}">"#);
    for (col, text) in cells.iter().enumerate() {
        if !text.is_empty() {
            xml.push_str(&format!(
                r#"<c r="{}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
                reference(col, row),
                esc(text)
            ));
        }
    }
    xml.push_str("</row>");
    xml
}

/// A worksheet holding `rows` from row 1, as inline strings.
fn inline_sheet(rows: &[&[&str]]) -> String {
    let body: String = rows
        .iter()
        .enumerate()
        .map(|(i, cells)| inline_row(i + 1, cells))
        .collect();
    sheet_xml(&body)
}

/// A workbook whose tabs are `tabs` (name and worksheet XML) in this order, each in
/// `xl/worksheets/sheetN.xml`, plus the `extra` parts.
fn book_with(tabs: &[(&str, String)], extra: &[(&str, String)]) -> Vec<u8> {
    let mut sheets = String::new();
    let mut relationships = String::new();
    let mut parts: Vec<(String, String)> = Vec::new();
    for (i, (name, xml)) in tabs.iter().enumerate() {
        let n = i + 1;
        sheets.push_str(&format!(
            r#"<sheet name="{}" sheetId="{n}" r:id="rId{n}"/>"#,
            esc(name)
        ));
        relationships.push_str(&format!(
            r#"<Relationship Id="rId{n}" Type="{DOC_REL_NS}/worksheet" Target="worksheets/sheet{n}.xml"/>"#
        ));
        parts.push((format!("xl/worksheets/sheet{n}.xml"), xml.clone()));
    }
    parts.push(("xl/workbook.xml".to_owned(), workbook_xml(&sheets)));
    parts.push((
        "xl/_rels/workbook.xml.rels".to_owned(),
        rels_xml(&relationships),
    ));
    for (name, xml) in extra {
        parts.push(((*name).to_owned(), xml.clone()));
    }
    let parts: Vec<(&str, String)> = parts.iter().map(|(n, x)| (n.as_str(), x.clone())).collect();
    archive(&parts)
}

fn book(tabs: &[(&str, String)]) -> Vec<u8> {
    book_with(tabs, &[])
}

/// `xl/sharedStrings.xml` whose `<sst>` holds `items` as written.
fn shared_xml(items: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="{MAIN_NS}">{items}</sst>"#
    )
}

fn import(bytes: &[u8]) -> WorkbookImport {
    import_xlsx(bytes).unwrap_or_else(|e| panic!("{e:?}"))
}

fn csv(rows: &[&[&str]]) -> String {
    let grid: Vec<Vec<String>> = rows
        .iter()
        .map(|r| r.iter().map(|c| (*c).to_owned()).collect())
        .collect();
    write_csv(&grid)
}

fn skipped(name: &str, kind: SkippedTabKind) -> SkippedTab {
    SkippedTab {
        name: name.to_owned(),
        kind,
    }
}

const MODE: &[&[&str]] = &[
    &["Profile Name", "", "Driving"],
    &["f.csv"],
    &["XBox Outputs", "Function", "usb"],
    &["A", "normal", "lip"],
];

// ---------------------------------------------------------------------------------------------
// The archive and its errors

#[test]
fn the_read_limit_is_32_mib() {
    assert_eq!(XLSX_MAX_WORKBOOK_BYTES, 32 * MIB);
}

#[test]
fn a_file_over_the_limit_is_refused_before_anything_else() {
    let mut bytes = b"PK".to_vec();
    bytes.resize(XLSX_MAX_WORKBOOK_BYTES + 1, 0);
    let err = import_xlsx(&bytes).unwrap_err();
    assert_eq!(
        err,
        WorkbookError::FileTooLarge {
            limit: XLSX_MAX_WORKBOOK_BYTES,
            actual: XLSX_MAX_WORKBOOK_BYTES + 1
        }
    );
    assert!(err.to_string().contains("33554432"), "{err}");
}

#[test]
fn what_is_not_a_zip_is_an_invalid_archive() {
    for bytes in [
        b"".as_slice(),
        b"this is not a zip",
        b"PK\x03\x04garbage",
        b"Profile Name,,Mode\r\n",
    ] {
        assert_eq!(import_xlsx(bytes), Err(WorkbookError::InvalidArchive));
    }
    // A real archive, cut short.
    let whole = book(&[("Driving", inline_sheet(MODE))]);
    for cut in [whole.len() / 2, whole.len() - 10] {
        assert_eq!(
            import_xlsx(&whole[..cut]),
            Err(WorkbookError::InvalidArchive),
            "cut at {cut}"
        );
    }
    assert_eq!(
        WorkbookError::InvalidArchive.to_string(),
        "not a readable spreadsheet"
    );
}

#[test]
fn a_zip_without_the_workbook_parts_is_refused() {
    let rels = rels_xml("");
    let only_rels = archive(&[("xl/_rels/workbook.xml.rels", rels)]);
    assert_eq!(
        import_xlsx(&only_rels),
        Err(WorkbookError::MissingWorkbookParts)
    );
    let only_workbook = archive(&[("xl/workbook.xml", workbook_xml(""))]);
    assert_eq!(
        import_xlsx(&only_workbook),
        Err(WorkbookError::MissingWorkbookParts)
    );
}

#[test]
fn stored_and_deflated_parts_are_both_read() {
    let sheet = inline_sheet(MODE);
    let workbook = workbook_xml(r#"<sheet name="Driving" sheetId="1" r:id="rId1"/>"#);
    let rels = rels_xml(r#"<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>"#);
    for method in [CompressionMethod::Stored, CompressionMethod::Deflated] {
        let bytes = archive_with(
            method,
            &[
                ("xl/workbook.xml", workbook.as_bytes()),
                ("xl/_rels/workbook.xml.rels", rels.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            ],
        );
        assert_eq!(import(&bytes).csv, csv(MODE), "{method:?}");
    }
}

#[test]
fn xml_that_does_not_parse_or_is_not_utf8_is_invalid() {
    let broken = book(&[(
        "Driving",
        "<worksheet><sheetData><row></c></sheetData>".to_owned(),
    )]);
    assert_eq!(import_xlsx(&broken), Err(WorkbookError::InvalidXml));

    let mut latin1 = sheet_xml(&inline_row(1, &["Profile Name", "", "XX"])).into_bytes();
    let at = latin1.windows(2).position(|w| w == b"XX").unwrap();
    latin1[at] = 0xF1; // «ñ» in Latin-1, not UTF-8.
    let workbook = workbook_xml(r#"<sheet name="Driving" sheetId="1" r:id="rId1"/>"#);
    let rels = rels_xml(r#"<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>"#);
    let bytes = archive_with(
        CompressionMethod::Deflated,
        &[
            ("xl/workbook.xml", workbook.as_bytes()),
            ("xl/_rels/workbook.xml.rels", rels.as_bytes()),
            ("xl/worksheets/sheet1.xml", &latin1),
        ],
    );
    assert_eq!(import_xlsx(&bytes), Err(WorkbookError::InvalidXml));

    let bad_workbook = archive(&[
        ("xl/workbook.xml", "<workbook><sheets>".to_owned()),
        ("xl/_rels/workbook.xml.rels", rels_xml("")),
    ]);
    assert_eq!(import_xlsx(&bad_workbook), Err(WorkbookError::InvalidXml));
}

#[test]
fn a_document_type_declaration_is_refused_in_any_part() {
    let doctype = r#"<!DOCTYPE lol [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;"><!ENTITY e "&d;&d;&d;&d;&d;&d;&d;&d;&d;&d;"><!ENTITY f "&e;&e;&e;&e;&e;&e;&e;&e;&e;&e;"><!ENTITY g "&f;&f;&f;&f;&f;&f;&f;&f;&f;&f;"><!ENTITY h "&g;&g;&g;&g;&g;&g;&g;&g;&g;&g;"><!ENTITY i "&h;&h;&h;&h;&h;&h;&h;&h;&h;&h;">]>"#;
    let with_doctype = |xml: String| xml.replacen("?>", &format!("?>{doctype}"), 1);
    let start = Instant::now();

    // In a worksheet, with the entity used in a cell.
    let sheet = with_doctype(sheet_xml(
        r#"<row r="1"><c r="A1" t="inlineStr"><is><t>&i;</t></is></c></row>"#,
    ));
    let bytes = book(&[("Driving", sheet)]);
    assert_eq!(import_xlsx(&bytes), Err(WorkbookError::InvalidXml));

    // In the workbook, in the relationships and in the shared strings.
    let sheet = inline_sheet(MODE);
    let rels = rels_xml(r#"<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>"#);
    let workbook = workbook_xml(r#"<sheet name="Driving" sheetId="1" r:id="rId1"/>"#);
    for (w, r, s) in [
        (with_doctype(workbook.clone()), rels.clone(), None),
        (workbook.clone(), with_doctype(rels.clone()), None),
        (
            workbook.clone(),
            rels.clone(),
            Some(with_doctype(shared_xml("<si><t>&i;</t></si>"))),
        ),
    ] {
        let mut parts = vec![
            ("xl/workbook.xml", w),
            ("xl/_rels/workbook.xml.rels", r),
            ("xl/worksheets/sheet1.xml", sheet.clone()),
        ];
        if let Some(s) = s {
            parts.push(("xl/sharedStrings.xml", s));
        }
        assert_eq!(
            import_xlsx(&archive(&parts)),
            Err(WorkbookError::InvalidXml)
        );
    }
    assert!(start.elapsed().as_secs() < 5, "{:?}", start.elapsed());
}

#[test]
fn a_part_that_declares_more_than_32_mib_is_refused() {
    let big = vec![b' '; 33 * MIB];
    let workbook = workbook_xml("");
    let rels = rels_xml("");
    let bytes = archive_with(
        CompressionMethod::Deflated,
        &[
            ("xl/workbook.xml", workbook.as_bytes()),
            ("xl/_rels/workbook.xml.rels", rels.as_bytes()),
            ("xl/sharedStrings.xml", &big),
        ],
    );
    assert!(bytes.len() < MIB, "the test zip itself is small");
    let err = import_xlsx(&bytes).unwrap_err();
    assert_eq!(
        err,
        WorkbookError::PartTooLarge {
            limit: 32 * MIB,
            actual: 33 * MIB
        }
    );
    assert!(err.to_string().contains("33554432"), "{err}");
}

/// Sets the uncompressed size that the local header and the central directory declare for the part
/// `name` to `size`.
fn lie_about_size(bytes: &mut [u8], name: &str, size: u32) {
    let name = name.as_bytes();
    let mut patched = 0;
    for at in 0..bytes.len().saturating_sub(46) {
        if bytes[at..].starts_with(b"PK\x03\x04") {
            let len = usize::from(u16::from_le_bytes([bytes[at + 26], bytes[at + 27]]));
            if bytes[at + 30..].starts_with(name) && len == name.len() {
                bytes[at + 22..at + 26].copy_from_slice(&size.to_le_bytes());
                patched += 1;
            }
        } else if bytes[at..].starts_with(b"PK\x01\x02") {
            let len = usize::from(u16::from_le_bytes([bytes[at + 28], bytes[at + 29]]));
            if bytes[at + 46..].starts_with(name) && len == name.len() {
                bytes[at + 24..at + 28].copy_from_slice(&size.to_le_bytes());
                patched += 1;
            }
        }
    }
    assert_eq!(patched, 2, "local header and central directory");
}

#[test]
fn a_zip_bomb_that_hides_its_size_is_refused_without_reading_it_all() {
    // 64 MiB of spaces deflate to a few tens of KiB; the archive says the part is 100 bytes.
    let big = vec![b' '; 64 * MIB];
    let workbook = workbook_xml("");
    let rels = rels_xml("");
    let mut bytes = archive_with(
        CompressionMethod::Deflated,
        &[
            ("xl/workbook.xml", workbook.as_bytes()),
            ("xl/_rels/workbook.xml.rels", rels.as_bytes()),
            ("xl/sharedStrings.xml", &big),
        ],
    );
    drop(big);
    lie_about_size(&mut bytes, "xl/sharedStrings.xml", 100);
    let err = import_xlsx(&bytes).unwrap_err();
    assert!(
        matches!(
            err,
            WorkbookError::PartTooLarge { limit, actual } if limit == 32 * MIB && actual == 32 * MIB + 1
        ) || err == WorkbookError::InvalidArchive,
        "{err:?}"
    );
}

#[test]
fn shared_text_repeated_in_many_cells_cannot_fill_the_memory() {
    // One shared string of 1 MiB, used by 40 cells: 40 MiB of text from a tiny file.
    let long = "x".repeat(MIB);
    let shared = shared_xml(&format!("<si><t>{long}</t></si>"));
    let mut rows = inline_row(1, &["Profile Name", "", "Big"]);
    for row in 2..=41 {
        rows.push_str(&format!(
            r#"<row r="{row}"><c r="A{row}" t="s"><v>0</v></c></row>"#
        ));
    }
    let bytes = book_with(
        &[("Big", sheet_xml(&rows))],
        &[("xl/sharedStrings.xml", shared)],
    );
    let err = import_xlsx(&bytes).unwrap_err();
    assert!(matches!(err, WorkbookError::TooMuchText { .. }), "{err:?}");
    assert!(!err.to_string().is_empty());
}

// ---------------------------------------------------------------------------------------------
// Which tabs come in, and how

#[test]
fn a_keyword_tab_comes_in_as_it_is() {
    let got = import(&book(&[("Driving", inline_sheet(MODE))]));
    assert_eq!(got.csv, csv(MODE));
    assert!(got.csv.ends_with("\r\n"));
    assert!(got.skipped.is_empty());
    assert_eq!(got.limitation, None);
}

#[test]
fn a_flat_file_on_one_tab_is_a_profile_and_later_tabs_follow_after_one_empty_row() {
    let flat: &[&[&str]] = &[
        &["QuadStick Configuration", "Version 1.5", "", "Name"],
        &["Profile Name", "", "One"],
        &["f.csv"],
        &["XBox Outputs", "Function", "usb"],
        &["A", "normal", "lip"],
    ];
    let second: &[&[&str]] = &[
        &["Profile Name", "", "Two"],
        &[],
        &["XBox Outputs", "Function", "usb"],
        &["B", "normal", "lip"],
    ];
    let got = import(&book(&[
        ("Whatever", inline_sheet(flat)),
        ("Two", inline_sheet(second)),
    ]));
    let mut expected: Vec<&[&str]> = flat.to_vec();
    expected.push(&[]);
    expected.extend_from_slice(second);
    assert_eq!(got.csv, csv(&expected));
}

#[test]
fn tabs_come_in_the_order_of_the_workbook_not_of_the_parts() {
    let one = inline_sheet(&[&["Profile Name", "", "One"]]);
    let two = inline_sheet(&[&["Profile Name", "", "Two"]]);
    let workbook = workbook_xml(
        r#"<sheet name="Two" sheetId="2" r:id="rId2"/><sheet name="One" sheetId="1" r:id="rId1"/>"#,
    );
    let rels = rels_xml(
        r#"<Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/>"#,
    );
    let bytes = archive(&[
        ("xl/workbook.xml", workbook),
        ("xl/_rels/workbook.xml.rels", rels),
        ("xl/worksheets/sheet1.xml", one),
        ("xl/worksheets/sheet2.xml", two),
    ]);
    assert_eq!(
        import(&bytes).csv,
        csv(&[
            &["Profile Name", "", "Two"],
            &[],
            &["Profile Name", "", "One"]
        ])
    );
}

#[test]
fn relationships_targets_and_unknown_ids() {
    let sheet = |name: &str| inline_sheet(&[&["Profile Name", "", name]]);
    let workbook = workbook_xml(concat!(
        r#"<sheet name="Absolute" sheetId="1" r:id="rId1"/>"#,
        r#"<sheet name="Prefixed" sheetId="2" r:id="rId2"/>"#,
        r#"<sheet name="Relative" sheetId="3" r:id="rId3"/>"#,
        r#"<sheet name="Unknown" sheetId="4" r:id="rId9"/>"#,
        r#"<sheet name="NoId" sheetId="5"/>"#,
        r#"<sheet name="Escape" sheetId="6" r:id="rId6"/>"#,
        r#"<sheet name="First wins" sheetId="7" r:id="rId7"/>"#,
    ));
    let rels = rels_xml(concat!(
        r#"<Relationship Id="rId1" Target="/xl/worksheets/a.xml"/>"#,
        r#"<Relationship Id="rId2" Target="xl/worksheets/b.xml"/>"#,
        r#"<Relationship Id="rId3" Target="worksheets/c.xml"/>"#,
        r#"<Relationship Id="rId6" Target="../../outside.xml"/>"#,
        r#"<Relationship Id="rId7" Target="worksheets/d.xml"/>"#,
        r#"<Relationship Id="rId7" Target="worksheets/e.xml"/>"#,
        r#"<Relationship Id="" Target="worksheets/e.xml"/>"#,
        r#"<Relationship Id="rId8" Target=""/>"#,
    ));
    let bytes = archive(&[
        ("xl/workbook.xml", workbook),
        ("xl/_rels/workbook.xml.rels", rels),
        ("xl/worksheets/a.xml", sheet("A")),
        ("xl/worksheets/b.xml", sheet("B")),
        ("xl/worksheets/c.xml", sheet("C")),
        ("xl/worksheets/d.xml", sheet("D")),
        ("xl/worksheets/e.xml", sheet("E")),
        ("outside.xml", sheet("Out")),
    ]);
    let got = import(&bytes);
    assert_eq!(
        got.csv,
        csv(&[
            &["Profile Name", "", "A"],
            &[],
            &["Profile Name", "", "B"],
            &[],
            &["Profile Name", "", "C"],
            &[],
            &["Profile Name", "", "D"],
        ])
    );
    assert!(got.skipped.is_empty());
}

#[test]
fn a_part_listed_many_times_is_read_once_under_its_first_tab_name() {
    let workbook = workbook_xml(concat!(
        r#"<sheet name="Alpha" sheetId="1" r:id="rId1"/>"#,
        r#"<sheet name="Beta" sheetId="2" r:id="rId2"/>"#,
        r#"<sheet name="Gamma" sheetId="3" r:id="rId1"/>"#,
    ));
    let rels = rels_xml(concat!(
        r#"<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>"#,
        r#"<Relationship Id="rId2" Target="/xl/worksheets/sheet1.xml"/>"#,
    ));
    // C1 is generic, so the tab name replaces it: it shows which name the part came in under.
    let bytes = archive(&[
        ("xl/workbook.xml", workbook),
        ("xl/_rels/workbook.xml.rels", rels),
        (
            "xl/worksheets/sheet1.xml",
            inline_sheet(&[&["Profile Name", "", "Mode"]]),
        ),
    ]);
    assert_eq!(import(&bytes).csv, csv(&[&["Profile Name", "", "Alpha"]]));
}

#[test]
fn a_missing_part_reads_as_an_empty_tab() {
    let workbook = workbook_xml(concat!(
        r#"<sheet name="Inputs" sheetId="1" r:id="rId1"/>"#,
        r#"<sheet name="Gone" sheetId="2" r:id="rId2"/>"#,
        r#"<sheet name="Driving" sheetId="3" r:id="rId3"/>"#,
    ));
    let rels = rels_xml(concat!(
        r#"<Relationship Id="rId1" Target="worksheets/nothing1.xml"/>"#,
        r#"<Relationship Id="rId2" Target="worksheets/nothing2.xml"/>"#,
        r#"<Relationship Id="rId3" Target="worksheets/sheet3.xml"/>"#,
    ));
    let bytes = archive(&[
        ("xl/workbook.xml", workbook),
        ("xl/_rels/workbook.xml.rels", rels),
        ("xl/worksheets/sheet3.xml", inline_sheet(MODE)),
    ]);
    let got = import(&bytes);
    assert_eq!(got.csv, csv(MODE));
    assert_eq!(got.skipped, [skipped("Inputs", SkippedTabKind::Helper)]);
}

#[test]
fn element_and_attribute_prefixes_do_not_matter() {
    let workbook = format!(
        r#"<x:workbook xmlns:x="{MAIN_NS}" xmlns:rel="{DOC_REL_NS}"><x:sheets><x:sheet name="Driving" sheetId="1" rel:id="rId1"/></x:sheets></x:workbook>"#
    );
    let rels = format!(
        r#"<p:Relationships xmlns:p="{PKG_REL_NS}"><p:Relationship Id="rId1" Target="worksheets/sheet1.xml"/></p:Relationships>"#
    );
    let sheet = format!(
        r#"<x:worksheet xmlns:x="{MAIN_NS}"><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>Profile Name</x:t></x:is></x:c><x:c r="C1" t="inlineStr"><x:is><x:t>Driving</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>"#
    );
    let bytes = archive(&[
        ("xl/workbook.xml", workbook),
        ("xl/_rels/workbook.xml.rels", rels),
        ("xl/worksheets/sheet1.xml", sheet),
    ]);
    assert_eq!(import(&bytes).csv, csv(&[&["Profile Name", "", "Driving"]]));
}

#[test]
fn helper_tabs_are_skipped_unless_they_hold_a_profile() {
    let helper_rows: &[&[&str]] = &[&["Name", "Use"], &["lip", "normal"]];
    let got = import(&book(&[
        ("Inputs", inline_sheet(helper_rows)),
        (" reference card ", inline_sheet(&[&["anything"]])),
        ("VOICE", "<this is not xml".to_owned()),
        ("outputs", inline_sheet(MODE)),
    ]));
    assert_eq!(got.csv, csv(MODE));
    assert_eq!(
        got.skipped,
        [
            skipped("Inputs", SkippedTabKind::Helper),
            skipped(" reference card ", SkippedTabKind::Helper),
            skipped("VOICE", SkippedTabKind::Helper),
        ]
    );
}

#[test]
fn a_tab_that_looks_like_a_mode_without_its_keyword_is_reported_and_others_are_ignored() {
    let unreadable: &[&[&str]] = &[
        &["My driving", "", "Driving"],
        &["f.csv"],
        &["A", " toggle "],
    ];
    let wrong_case: &[&[&str]] = &[&["Notes"], &["A", "Toggle"]];
    let got = import(&book(&[
        ("Weird", inline_sheet(unreadable)),
        ("Notes", inline_sheet(wrong_case)),
        ("Driving", inline_sheet(MODE)),
    ]));
    assert_eq!(got.csv, csv(MODE));
    assert_eq!(
        got.skipped,
        [skipped("Weird", SkippedTabKind::UnreadableA1)]
    );
}

#[test]
fn the_keyword_may_be_anywhere_in_a1_and_any_case() {
    let rows: &[&[&str]] = &[&["  gta PROFILE x ", "", "Mode"], &["f.csv"]];
    let got = import(&book(&[("Cars", inline_sheet(rows))]));
    assert_eq!(
        got.csv,
        csv(&[&["  gta PROFILE x ", "", "Cars"], &["f.csv"]])
    );
}

// ---------------------------------------------------------------------------------------------
// Cells

#[test]
fn shared_strings_rich_runs_phonetic_runs_and_bad_indices() {
    let shared = shared_xml(concat!(
        "<si><t>Profile Name</t></si>",
        "<si><r><t>Dri</t></r><r><rPr><b/></rPr><t>ving</t></r></si>",
        "<si/>",
        "<si><t>\u{6f22}</t><rPh sb=\"0\" eb=\"1\"><t>\u{304b}\u{3093}</t></rPh></si>",
    ));
    let rows = concat!(
        r#"<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>"#,
        r#"<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>99</v></c><c r="D2" t="s"><v>x</v></c><c r="E2" t="s"><v>1</v></c></row>"#,
    );
    let bytes = book_with(
        &[("Driving", sheet_xml(rows))],
        &[("xl/sharedStrings.xml", shared)],
    );
    assert_eq!(
        import(&bytes).csv,
        csv(&[
            &["Profile Name", "", "Driving"],
            &["\u{6f22}\u{304b}\u{3093}", "", "", "", "Driving"],
        ])
    );
}

#[test]
fn values_by_cell_type() {
    let rows = concat!(
        r#"<row r="1"><c r="A1" t="inlineStr"><is><t>Profile Name</t></is></c></row>"#,
        r#"<row r="2">"#,
        r#"<c r="A2"><v>1.5</v></c>"#,
        r#"<c r="B2" t="n"><v>42</v></c>"#,
        r#"<c r="C2" t="str"><f>A1&amp;"x"</f><v>text</v></c>"#,
        r#"<c r="D2" t="e"><v>#N/A</v></c>"#,
        r#"<c r="E2" t="b"><v>1</v></c>"#,
        r#"<c r="F2" t="b"><v>0</v></c>"#,
        r#"<c r="G2" t="b"/>"#,
        r#"<c r="H2" t="b"><v> 1</v></c>"#,
        r#"<c r="I2"><f>SUM(A2:B2)</f><v>43.5</v></c>"#,
        r#"<c r="J2" t="inlineStr"><is><r><t>a</t></r><r><t xml:space="preserve"> b </t></r></is></c>"#,
        r#"</row>"#,
    );
    assert_eq!(
        import(&book(&[("Sheet1", sheet_xml(rows))])).csv,
        csv(&[
            &["Profile Name"],
            &[
                "1.5", "42", "text", "#N/A", "TRUE", "FALSE", "FALSE", "FALSE", "43.5", "a b "
            ],
        ])
    );
}

#[test]
fn empty_cells_gaps_and_trimming() {
    let rows = concat!(
        // C1 without B1: B1 is an empty cell.
        r#"<row r="1"><c r="A1" t="inlineStr"><is><t>Profile Name</t></is></c><c r="C1" t="inlineStr"><is><t>M</t></is></c></row>"#,
        // Row 2 is missing: an empty row. Row 3 ends with empty cells, which go.
        r#"<row r="3"><c r="A3" t="inlineStr"><is><t>x</t></is></c><c r="B3" t="inlineStr"><is><t></t></is></c><c r="C3"/></row>"#,
        // Rows and cells without a reference follow the one before them.
        r#"<row><c t="inlineStr"><is><t>r4a</t></is></c><c t="inlineStr"><is><t>r4b</t></is></c><c r="D4" t="inlineStr"><is><t>r4d</t></is></c><c t="inlineStr"><is><t>r4e</t></is></c></row>"#,
        // A row that only has empty cells is an empty row.
        r#"<row r="5"><c r="A5"/></row>"#,
        // A later row with the same number replaces the earlier one.
        r#"<row r="6"><c r="A6" t="inlineStr"><is><t>old</t></is></c><c r="B6" t="inlineStr"><is><t>old</t></is></c></row>"#,
        r#"<row r="6"><c r="A6" t="inlineStr"><is><t>new</t></is></c></row>"#,
        // A row whose reference is not a positive number follows the one before it.
        r#"<row r="0"><c r="A7" t="inlineStr"><is><t>seven</t></is></c></row>"#,
        r#"<row r="x"><c r="A8" t="inlineStr"><is><t>eight</t></is></c></row>"#,
        // Trailing empty rows go.
        r#"<row r="9"><c r="A9"/></row><row r="10"/>"#,
    );
    assert_eq!(
        import(&book(&[("Sheet1", sheet_xml(rows))])).csv,
        csv(&[
            &["Profile Name", "", "M"],
            &[],
            &["x"],
            &["r4a", "r4b", "", "r4d", "r4e"],
            &[],
            &["new"],
            &["seven"],
            &["eight"],
        ])
    );
}

#[test]
fn columns_beyond_z_and_the_last_column_kept() {
    let mut row = inline_row(2, &[]);
    row.truncate(row.len() - "</row>".len());
    for (r, text) in [
        ("AA2", "aa"),
        ("AZ2", "az"),
        ("BA2", "ba"),
        ("BL2", "bl"),
        ("BM2", "bm"),
        ("ZZZZZZZZZZZZZZZZZZZZ2", "far"),
    ] {
        row.push_str(&format!(
            r#"<c r="{r}" t="inlineStr"><is><t>{text}</t></is></c>"#
        ));
    }
    row.push_str("</row>");
    let rows = inline_row(1, &["Profile Name"]) + &row;
    let got = parse_csv(&import(&book(&[("Sheet1", sheet_xml(&rows))])).csv);
    assert_eq!(got.len(), 2);
    assert_eq!(got[1].len(), 64, "A to BL");
    assert_eq!(got[1][26], "aa");
    assert_eq!(got[1][51], "az");
    assert_eq!(got[1][52], "ba");
    assert_eq!(got[1][63], "bl");
}

#[test]
fn a_cell_without_a_reference_after_a_dropped_one_is_dropped_too() {
    let rows = concat!(
        r#"<row r="1"><c r="A1" t="inlineStr"><is><t>Profile Name</t></is></c></row>"#,
        r#"<row r="2"><c r="BL2" t="inlineStr"><is><t>bl</t></is></c><c t="inlineStr"><is><t>bm</t></is></c></row>"#,
    );
    let got = parse_csv(&import(&book(&[("Sheet1", sheet_xml(rows))])).csv);
    assert_eq!(got[1].len(), 64);
    assert_eq!(got[1][63], "bl");
}

#[test]
fn entity_and_character_references_are_decoded() {
    let shared = shared_xml(
        "<si><t>Grenade &amp; Gadget &lt;1&gt; &quot;q&quot; &apos;a&apos; &#65;&#x42;&#x1F600;</t></si>",
    );
    let rows = concat!(
        r#"<row r="1"><c r="A1" t="inlineStr"><is><t>Profile Name</t></is></c><c r="C1" t="inlineStr"><is><t>Mode</t></is></c></row>"#,
        r#"<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="inlineStr"><is><t>x &amp;&amp; y</t></is></c><c r="C2" t="str"><v>&lt;v&gt;</v></c></row>"#,
        r#"<row r="3"><c r="A3" t="inlineStr"><is><t><![CDATA[a<b&amp;]]></t></is></c></row>"#,
    );
    // The tab name is an attribute: its references are decoded too, and it names the mode.
    let bytes = book_with(
        &[("R&D \"x\"", sheet_xml(rows))],
        &[("xl/sharedStrings.xml", shared)],
    );
    assert_eq!(
        import(&bytes).csv,
        csv(&[
            &["Profile Name", "", "R&D \"x\""],
            &[
                "Grenade & Gadget <1> \"q\" 'a' AB\u{1F600}",
                "x && y",
                "<v>"
            ],
            &["a<b&amp;"],
        ])
    );
}

#[test]
fn an_undefined_entity_is_invalid_xml() {
    for text in ["&nbsp;", "&#0;", "&#xZZ;", "&"] {
        let sheet = sheet_xml(&format!(
            r#"<row r="1"><c r="A1" t="inlineStr"><is><t>Profile Name{text}</t></is></c></row>"#
        ));
        assert_eq!(
            import_xlsx(&book(&[("Sheet1", sheet)])),
            Err(WorkbookError::InvalidXml),
            "{text}"
        );
    }
}

#[test]
fn line_endings_are_normalized_but_a_written_carriage_return_stays() {
    let sheet = sheet_xml(
        "<row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>Profile Name</t></is></c></row>\
         <row r=\"2\"><c r=\"A2\" t=\"inlineStr\"><is><t>a\r\nb\rc\nd</t></is></c>\
         <c r=\"B2\" t=\"inlineStr\"><is><t>e&#13;&#10;f</t></is></c></row>",
    );
    let got = parse_csv(&import(&book(&[("Sheet1", sheet)])).csv);
    assert_eq!(got[1], ["a\nb\nc\nd", "e\r\nf"]);
}

// ---------------------------------------------------------------------------------------------
// Limits

#[test]
fn more_than_64_parts_keeps_the_first_64() {
    let tabs: Vec<(String, String)> = (1..=65)
        .map(|n| {
            (
                format!("T{n}"),
                inline_sheet(&[&["Profile Name", "", &format!("Mode {n}")]]),
            )
        })
        .collect();
    let tabs: Vec<(&str, String)> = tabs.iter().map(|(n, x)| (n.as_str(), x.clone())).collect();
    let got = import(&book(&tabs));
    assert_eq!(
        got.limitation,
        Some(WorkbookLimitation::SheetCount { max: 64 })
    );
    assert!(got.csv.contains("Mode 64\r\n"));
    assert!(!got.csv.contains("Mode 65"));
    assert_eq!(parse_csv(&got.csv).len(), 64 * 2 - 1);
}

#[test]
fn sixty_four_parts_listed_more_times_are_no_limitation() {
    let mut sheets = String::new();
    let mut rels = String::new();
    let mut parts = Vec::new();
    for n in 1..=64 {
        sheets.push_str(&format!(
            r#"<sheet name="T{n}" sheetId="{n}" r:id="rId{n}"/>"#
        ));
        rels.push_str(&format!(
            r#"<Relationship Id="rId{n}" Target="worksheets/s{n}.xml"/>"#
        ));
        parts.push((
            format!("xl/worksheets/s{n}.xml"),
            inline_sheet(&[&["Profile Name", "", &format!("Mode {n}")]]),
        ));
    }
    // The same part again, under another name.
    sheets.push_str(r#"<sheet name="Again" sheetId="65" r:id="rId1"/>"#);
    parts.push(("xl/workbook.xml".to_owned(), workbook_xml(&sheets)));
    parts.push(("xl/_rels/workbook.xml.rels".to_owned(), rels_xml(&rels)));
    let parts: Vec<(&str, String)> = parts.iter().map(|(n, x)| (n.as_str(), x.clone())).collect();
    let got = import(&archive(&parts));
    assert_eq!(got.limitation, None);
}

/// A worksheet whose A1 is `a1` and whose row `last` holds one cell: `last` rows once read.
fn tall_sheet(a1: &str, last: usize) -> String {
    sheet_xml(&format!(
        r#"{}<row r="{last}"><c r="A{last}" t="inlineStr"><is><t>end</t></is></c></row>"#,
        inline_row(1, &[a1])
    ))
}

#[test]
fn rows_past_20000_are_dropped_and_said() {
    let got = import(&book(&[
        ("Big", tall_sheet("Profile Name", 20_001)),
        ("Bigger", tall_sheet("Profile Name", 30_000)),
    ]));
    assert_eq!(
        got.limitation,
        Some(WorkbookLimitation::SheetRows {
            tab: "Big".to_owned(),
            max: 20_000
        })
    );
    assert_eq!(parse_csv(&got.csv).len(), 3);

    // Exactly 20000 rows is fine; empty rows past the end are not a loss.
    let sheet = sheet_xml(&format!(
        r#"{}<row r="20000"><c r="A20000" t="inlineStr"><is><t>end</t></is></c></row><row r="20001"><c r="A20001"/></row><row r="25000"/>"#,
        inline_row(1, &["Profile Name"])
    ));
    let got = import(&book(&[("Full", sheet)]));
    assert_eq!(got.limitation, None);
    let grid = parse_csv(&got.csv);
    assert_eq!(grid.len(), 20_000);
    assert_eq!(grid[19_999], ["end"]);
}

#[test]
fn the_workbook_row_cap_stops_between_tabs_and_says_what_it_left() {
    let got = import(&book(&[
        ("One", tall_sheet("Profile Name", 20_000)),
        ("Two", tall_sheet("Profile Name", 15_000)),
        ("Three", inline_sheet(&[&["Profile Name", "", "Three"]])),
        ("Four", inline_sheet(&[&["Profile Name", "", "Four"]])),
    ]));
    assert_eq!(
        got.limitation,
        Some(WorkbookLimitation::WorkbookRows {
            max: 30_000,
            remaining_tabs: Some(2)
        })
    );
    // Two comes in whole: tabs are never cut.
    assert_eq!(parse_csv(&got.csv).len(), 20_000 + 1 + 15_000);
    assert!(!got.csv.contains("Three"));
}

#[test]
fn the_workbook_row_cap_replaces_an_earlier_limitation_without_a_count() {
    // One has 20000 rows and text in row 20001, which is lost.
    let one = sheet_xml(&format!(
        r#"{}<row r="20000"><c r="A20000" t="inlineStr"><is><t>end</t></is></c></row><row r="20001"><c r="A20001" t="inlineStr"><is><t>lost</t></is></c></row>"#,
        inline_row(1, &["Profile Name"])
    ));
    let got = import(&book(&[
        ("One", one.clone()),
        ("Two", tall_sheet("Profile Name", 15_000)),
        ("Three", inline_sheet(&[&["Profile Name"]])),
    ]));
    assert_eq!(
        got.limitation,
        Some(WorkbookLimitation::WorkbookRows {
            max: 30_000,
            remaining_tabs: None
        })
    );
    // Without the row cap, the lost row is what is said.
    let got = import(&book(&[("One", one)]));
    assert_eq!(
        got.limitation,
        Some(WorkbookLimitation::SheetRows {
            tab: "One".to_owned(),
            max: 20_000
        })
    );
}

#[test]
fn the_row_cap_with_nothing_left_is_no_limitation() {
    let got = import(&book(&[
        ("One", tall_sheet("Profile Name", 20_000)),
        ("Two", tall_sheet("Profile Name", 15_000)),
    ]));
    assert_eq!(got.limitation, None);
}

#[test]
fn unreadable_tabs_count_against_the_row_cap_and_helpers_and_ignored_tabs_do_not() {
    let unreadable = sheet_xml(&format!(
        r#"{}{}<row r="20000"><c r="A20000" t="inlineStr"><is><t>end</t></is></c></row>"#,
        inline_row(1, &["notes"]),
        inline_row(2, &["A", "normal"])
    ));
    let got = import(&book(&[
        ("Helper", tall_sheet("x", 20_000)),
        ("Inputs", tall_sheet("x", 20_000)),
        ("Ignored", tall_sheet("x", 20_000)),
        ("Unreadable", unreadable),
        ("Kept", tall_sheet("Profile Name", 10_000)),
        ("Left", inline_sheet(&[&["Profile Name"]])),
    ]));
    assert_eq!(
        got.skipped,
        [
            skipped("Inputs", SkippedTabKind::Helper),
            skipped("Unreadable", SkippedTabKind::UnreadableA1),
        ]
    );
    assert_eq!(
        got.limitation,
        Some(WorkbookLimitation::WorkbookRows {
            max: 30_000,
            remaining_tabs: Some(1)
        })
    );
    assert_eq!(parse_csv(&got.csv).len(), 10_000);
}

// ---------------------------------------------------------------------------------------------
// Naming modes from tab names

/// The C1 each kept mode ends with, when the tabs are `tabs` (tab name, A1, C1).
fn mode_names(tabs: &[(&str, &str, &str)]) -> Vec<String> {
    let tabs: Vec<(&str, String)> = tabs
        .iter()
        .map(|(tab, a1, c1)| (*tab, inline_sheet(&[&[a1, "", c1]])))
        .collect();
    parse_csv(&import(&book(&tabs)).csv)
        .into_iter()
        .filter(|row| row.first().is_some_and(|a| !a.is_empty()))
        .map(|row| row.get(2).cloned().unwrap_or_default())
        .collect()
}

#[test]
fn a_generic_empty_or_shared_mode_name_takes_the_tab_name() {
    assert_eq!(
        mode_names(&[
            ("Driving", "Profile Name", "left joystick"),
            ("  Flying  ", "Profile Name", ""),
            ("One", "Profile Name", "Racing"),
            ("Two", "Profile Name", " RACING "),
            ("Air", "Profile Name", "Planes"),
            ("Boats", "Profile Name", "SHEET1"),
        ]),
        ["Driving", "Flying", "One", "Two", "Planes", "Boats"]
    );
}

#[test]
fn a_tab_name_that_says_nothing_does_not_replace_the_mode_name() {
    assert_eq!(
        mode_names(&[
            ("Sheet2", "Profile Name", "Mode"),
            ("tab 3", "Profile Name", "Solo"),
            ("PAGE", "Profile Name", "Profile"),
            ("Mouse Mode", "Profile Name", ""),
            ("  ", "Profile Name", "Profile Name"),
            ("right joystick", "Profile Name", "Right Joystick"),
        ]),
        [
            "Mode",
            "Solo",
            "Profile",
            "",
            "Profile Name",
            "Right Joystick"
        ]
    );
    // A shared name whose tab is the same name, ignoring case, stays.
    assert_eq!(
        mode_names(&[
            ("driving", "Profile Name", "Driving"),
            ("Driving 2", "Profile Name", "Driving"),
        ]),
        ["Driving", "Driving 2"]
    );
}

#[test]
fn only_mode_tabs_with_their_keyword_in_a1_are_renamed() {
    let flat: &[&[&str]] = &[
        &["QuadStick Configuration", "Version 1.5"],
        &["Profile Name", "", "Mode"],
    ];
    let got = import(&book(&[
        ("Driving", inline_sheet(flat)),
        ("Settings", inline_sheet(&[&["Preferences", "", "Mode"]])),
        ("Codes", inline_sheet(&[&["Infrared", "", ""]])),
    ]));
    assert_eq!(
        got.csv,
        csv(&[
            &["QuadStick Configuration", "Version 1.5"],
            &["Profile Name", "", "Mode"],
            &[],
            &["Preferences", "", "Mode"],
            &[],
            &["Infrared"],
        ])
    );
}

#[test]
fn a_keyword_row_without_c1_gets_the_cell() {
    let got = import(&book(&[("Driving", inline_sheet(&[&["Profile Name"]]))]));
    assert_eq!(got.csv, csv(&[&["Profile Name", "", "Driving"]]));
}

// ---------------------------------------------------------------------------------------------
// Export

/// The parts of a zip: name, compression and text.
fn parts_of(bytes: &[u8]) -> Vec<(String, CompressionMethod, String)> {
    let mut zip = ZipArchive::new(Cursor::new(bytes)).unwrap();
    (0..zip.len())
        .map(|i| {
            let mut file = zip.by_index(i).unwrap();
            let name = file.name().unwrap().into_owned();
            let method = file.compression();
            let mut text = String::new();
            file.read_to_string(&mut text).unwrap();
            (name, method, text)
        })
        .collect()
}

fn part(bytes: &[u8], name: &str) -> String {
    parts_of(bytes)
        .into_iter()
        .find(|(n, _, _)| n == name)
        .unwrap_or_else(|| panic!("no {name}"))
        .2
}

/// The tab names of an exported workbook, as written in its XML.
fn tab_names(bytes: &[u8]) -> Vec<String> {
    part(bytes, "xl/workbook.xml")
        .split("<sheet ")
        .skip(1)
        .map(|s| {
            let s = &s[s.find("name=\"").unwrap() + 6..];
            s[..s.find('"').unwrap()].to_owned()
        })
        .collect()
}

const NAMES: &str = "QuadStick Configuration,Version 1.5,,Names\r\n\
Profile Name,,Driving\r\nf.csv\r\nXBox Outputs,Function,usb\r\nA,normal,lip\r\n\r\n\
Preferences\r\n\r\nPreference,Value\r\nmouse_speed,100\r\n\r\n\
Infrared\r\n\r\nx,y\r\n\r\n\
Profile Name,,\r\n\r\nXBox Outputs,Function,usb\r\n\r\n\
Profile Name,,history\r\n\r\nXBox Outputs,Function,usb\r\n\r\n\
Profile Name,,a/b:c*d?[e]\\f\r\n\r\nXBox Outputs,Function,usb\r\n\r\n\
Profile Name,,'quoted'\r\n\r\nXBox Outputs,Function,usb\r\n\r\n\
Profile Name,,DRIVING\r\n\r\nXBox Outputs,Function,usb\r\n\r\n\
Profile Name,,0123456789012345678901234567890123456789\r\n\r\nXBox Outputs,Function,usb\r\n\r\n\
Profile Name,,0123456789012345678901234567890XYZ\r\n\r\nXBox Outputs,Function,usb\r\n\r\n\
Profile Name,,'' \u{1}\r\n\r\nXBox Outputs,Function,usb\r\n";

#[test]
fn export_names_each_tab_after_its_sheet() {
    let profile = ProfileFile::load(NAMES);
    assert_eq!(profile.document.sheets.len(), 11);
    let bytes = export_xlsx(&profile).unwrap();
    assert_eq!(
        tab_names(&bytes),
        [
            "Driving",
            "Preferences",
            "Infrared",
            "Mode 4",
            "Profile",
            "abcdef",
            "quoted",
            "DRIVING 2",
            "0123456789012345678901234567890",
            "01234567890123456789012345678 2",
            "Profile 2",
        ]
    );
}

#[test]
fn export_writes_the_package_parts_all_deflated() {
    let profile = ProfileFile::load(NAMES);
    let bytes = export_xlsx(&profile).unwrap();
    assert!(bytes.starts_with(b"PK"));
    let parts = parts_of(&bytes);
    let mut names: Vec<&str> = parts.iter().map(|(n, _, _)| n.as_str()).collect();
    names.sort_unstable();
    let mut expected = vec![
        "[Content_Types].xml".to_owned(),
        "_rels/.rels".to_owned(),
        "xl/_rels/workbook.xml.rels".to_owned(),
        "xl/workbook.xml".to_owned(),
    ];
    expected.extend((1..=11).map(|n| format!("xl/worksheets/sheet{n}.xml")));
    expected.sort_unstable();
    assert_eq!(names, expected);
    assert!(
        parts
            .iter()
            .all(|(_, m, _)| *m == CompressionMethod::Deflated)
    );
    let rels = part(&bytes, "xl/_rels/workbook.xml.rels");
    assert!(rels.contains(r#"Id="rId3""#) && rels.contains(r#"Target="worksheets/sheet3.xml""#));
    assert!(part(&bytes, "xl/workbook.xml").contains(r#"r:id="rId11""#));
}

#[test]
fn export_without_sheets_is_one_tab() {
    let profile = ProfileFile::load("hello,world\r\n\r\nmore\r\n");
    assert!(profile.document.sheets.is_empty());
    let bytes = export_xlsx(&profile).unwrap();
    assert_eq!(tab_names(&bytes), ["Profile 1"]);
    let sheet = part(&bytes, "xl/worksheets/sheet1.xml");
    assert!(
        sheet.contains(r#"<c r="B1" t="inlineStr"><is><t xml:space="preserve">world</t></is></c>"#)
    );
    assert!(sheet.contains(r#"<row r="3">"#));
    assert!(!sheet.contains(r#"<row r="2""#));
}

#[test]
fn export_keeps_the_preamble_and_trims_each_tab() {
    let text = "QuadStick Configuration,Version 1.5\r\njunk,row\r\n\r\nProfile Name,,One\r\nf.csv\r\nXBox Outputs,Function,usb\r\n\r\nA,normal,lip\r\n,,,\r\n\r\nProfile Name,,Two\r\n\r\nXBox Outputs,Function,usb\r\n";
    let bytes = export_xlsx(&ProfileFile::load(text)).unwrap();
    assert_eq!(tab_names(&bytes), ["One", "Two"]);
    let first = part(&bytes, "xl/worksheets/sheet1.xml");
    assert!(
        first.contains(r#"<c r="A2" t="inlineStr"><is><t xml:space="preserve">junk</t></is></c>"#)
    );
    // The empty row inside the sheet is a gap in the row numbers; the trailing empty rows go.
    assert!(first.contains(r#"<row r="8">"#), "{first}");
    assert!(!first.contains(r#"<row r="7""#));
    assert!(!first.contains(r#"<row r="9""#));
    assert!(!first.contains("Two"));
    let second = part(&bytes, "xl/worksheets/sheet2.xml");
    assert!(
        second.contains(r#"<c r="C1" t="inlineStr"><is><t xml:space="preserve">Two</t></is></c>"#)
    );
}

#[test]
fn export_cells_are_inline_text_escaped_and_never_formulas() {
    let mut row = vec![String::new(); 28];
    row[0] = "=SUM(A1:A2)".to_owned();
    row[1] = "a & b < c > d \" e ' f".to_owned();
    row[2] = "bell\u{7}\u{0}\u{1F}tab\tline\ncr\r".to_owned();
    row[27] = "ab".to_owned();
    let mut profile = ProfileFile::load("Profile Name,,M\r\n");
    profile.grid.push(row);
    let bytes = export_xlsx(&profile).unwrap();
    let sheet = part(&bytes, "xl/worksheets/sheet1.xml");
    assert!(sheet.contains(
        r#"<c r="A2" t="inlineStr"><is><t xml:space="preserve">=SUM(A1:A2)</t></is></c>"#
    ));
    assert!(sheet.contains("a &amp; b &lt; c &gt; d &quot; e &apos; f"));
    assert!(sheet.contains("belltab\tline\ncr&#13;"), "{sheet}");
    assert!(sheet.contains(r#"<c r="AB2""#));
    assert!(!sheet.contains("<f>"));
    assert!(!sheet.contains("<c r=\"D2\""));
}

#[test]
fn export_escapes_tab_names() {
    let profile = ProfileFile::load("Profile Name,,\"R&D <\"\"x\"\">\"\r\n");
    let bytes = export_xlsx(&profile).unwrap();
    assert_eq!(tab_names(&bytes), ["R&amp;D &lt;&quot;x&quot;&gt;"]);
}

// ---------------------------------------------------------------------------------------------
// Export, then import

const ROUND: &str = "QuadStick Configuration,Version 1.5,,Round trip\r\n\
Profile Name,,\"Driving, with \"\"quotes\"\" & <signs> 'too'\"\r\n\
round.csv\r\n\
XBox Outputs,Function,usb,,,,,,,,Notes,Action\r\n\
A,normal,lip,,,,,,,,\"a note, with a comma\",Jump\r\n\
B,toggle,mp_left_sip,mp_left_puff,,,,,,,\"two\nlines\",\u{d1}and\u{fa} \u{3a9}mega \u{65e5}\u{672c}\r\n\
X,normal,lip,,,,,,,,\"crlf\r\ninside\",  spaced  \r\n\
\r\n\
Profile Name,,Flying / high\r\n\
\r\n\
XBox Outputs,Function,usb\r\n\
Y,normal,mp_right_puff\r\n\
\r\n\
Preferences\r\n\
\r\n\
Preference,Value\r\n\
mouse_speed,=1+2\r\n";

#[test]
fn an_exported_profile_is_imported_back_the_same() {
    let profile = ProfileFile::load(ROUND);
    assert_eq!(profile.document.sheets.len(), 3);
    assert_eq!(write_csv(&profile.grid), ROUND);
    let bytes = export_xlsx(&profile).unwrap();
    let back = import(&bytes);
    assert_eq!(back.csv, ROUND);
    assert!(back.skipped.is_empty());
    assert_eq!(back.limitation, None);
}

#[test]
fn two_modes_with_the_same_name_come_back_numbered() {
    let text = "QuadStick Configuration,Version 1.5\r\nProfile Name,,Driving\r\nf.csv\r\nXBox Outputs,Function,usb\r\n\r\nProfile Name,,Driving\r\n\r\nXBox Outputs,Function,usb\r\n\r\nProfile Name,,driving\r\n\r\nXBox Outputs,Function,usb\r\n";
    let bytes = export_xlsx(&ProfileFile::load(text)).unwrap();
    assert_eq!(tab_names(&bytes), ["Driving", "Driving 2", "driving 3"]);
    let back = import(&bytes).csv;
    assert_eq!(
        back,
        text.replacen(
            "Profile Name,,Driving\r\n\r\n",
            "Profile Name,,Driving 2\r\n\r\n",
            1
        )
        .replacen(",,driving\r\n", ",,driving 3\r\n", 1)
    );
}

#[test]
fn import_does_not_panic_on_garbage() {
    let whole = export_xlsx(&ProfileFile::load(ROUND)).unwrap();
    let mut state = 0x2545_f491_u32;
    for i in 0..400 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let mut bytes = whole.clone();
        // Flip a few bytes, or cut the file.
        if i % 4 == 0 {
            bytes.truncate(usize::try_from(state).unwrap() % whole.len());
        } else {
            for _ in 0..(i % 7 + 1) {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let at = usize::try_from(state >> 8).unwrap() % bytes.len();
                bytes[at] ^= u8::try_from(state & 0xFF).unwrap() | 1;
            }
        }
        let _ = import_xlsx(&bytes);
    }
}
