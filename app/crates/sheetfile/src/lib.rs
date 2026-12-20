// SPDX-License-Identifier: GPL-3.0-or-later
//! The QuadStick profile sheet format, as this app reads and writes it.
//!
//! A profile is a CSV file made of sheets (modes, preferences, infrared codes). This crate holds the text
//! form ([`parse_csv`], [`write_csv`]), the reading of the raw grid into sheets and rows
//! ([`ProfileDocument`]), the editable profile ([`ProfileFile`]), the catalogue of names
//! ([`load_validation`], [`load_preferences`]), the template of a new profile
//! ([`vocab::default_template`]) and the validator ([`parse_and_validate`]).
//!
//! The names in the catalogue come from public sources and from our own firmware; `data/SOURCES.md`
//! says where each list comes from.

mod csv;
mod document;
mod issue;
mod keywords;
mod profile;
mod settings;
mod validate;
pub mod vocab;
mod xlsx_read;
mod xlsx_write;

pub use csv::{Grid, parse as parse_csv, write as write_csv};
pub use document::{Binding, ModeSheet, ProfileDocument, SheetType, is_blank_line};
pub use issue::{Issue, IssueCode, Severity};
pub use profile::{NOTE_COLUMN, ProfileFile};
pub use settings::{PreferenceDefinition, PreferenceEditor, load_preferences};
pub use validate::parse_and_validate;
pub use vocab::{Platform, ValidationCatalog, load_validation};
pub use xlsx_read::{
    SkippedTab, SkippedTabKind, WorkbookError, WorkbookImport, WorkbookLimitation,
    XLSX_MAX_WORKBOOK_BYTES, import_xlsx,
};
pub use xlsx_write::{WorkbookExportError, export_xlsx};
