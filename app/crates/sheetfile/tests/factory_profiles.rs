// SPDX-License-Identifier: GPL-3.0-or-later
//! The catalogue against the factory profiles of the QuadStick, which are kept outside the repository.
//!
//! Ignored by default. Run it with `cargo test -p sheetfile --test factory_profiles -- --ignored
//! --nocapture`; the folder is `QUAD_FACTORY_PROFILES`, or `%LOCALAPPDATA%\quad-build\perfiles-qs\csv`.

use std::collections::BTreeMap;
use std::path::PathBuf;

use sheetfile::{IssueCode, ProfileFile, Severity};

fn folder() -> Option<PathBuf> {
    std::env::var_os("QUAD_FACTORY_PROFILES")
        .map(PathBuf::from)
        .or_else(|| {
            let local = std::env::var_os("LOCALAPPDATA")?;
            Some(
                PathBuf::from(local)
                    .join("quad-build")
                    .join("perfiles-qs")
                    .join("csv"),
            )
        })
        .filter(|p| p.is_dir())
}

#[test]
#[ignore = "needs the factory profiles, which are not in the repository"]
fn names_the_factory_profiles_use_and_the_catalogue_lacks() {
    let folder = folder().expect("set QUAD_FACTORY_PROFILES to the folder of factory profiles");
    let mut files = 0;
    let mut per_code: BTreeMap<String, usize> = BTreeMap::new();
    let mut lacking: BTreeMap<(String, String), usize> = BTreeMap::new();
    let mut with_errors = 0;
    for entry in std::fs::read_dir(&folder).unwrap() {
        let path = entry.unwrap().path();
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("csv"))
        {
            continue;
        }
        files += 1;
        let text = String::from_utf8_lossy(&std::fs::read(&path).unwrap()).into_owned();
        let profile = ProfileFile::load(&text);
        if profile.issues.iter().any(|i| i.severity == Severity::Error) {
            with_errors += 1;
        }
        for issue in &profile.issues {
            *per_code.entry(format!("{:?}", issue.code)).or_default() += 1;
            let kind = match issue.code {
                IssueCode::UnknownInput => "input",
                IssueCode::UnknownOutput => "output",
                IssueCode::UnknownSetting => "setting",
                _ => continue,
            };
            let col = usize::from(issue.cell.as_bytes()[0] - b'A');
            let row: usize = issue.cell[1..].parse().unwrap();
            let name = profile.get_cell(row, col).to_owned();
            *lacking.entry((kind.to_owned(), name)).or_default() += 1;
        }
    }
    println!("{files} profiles, {with_errors} with an error");
    println!("issues by code: {per_code:#?}");
    println!("names not in the catalogue ({}):", lacking.len());
    for ((kind, name), uses) in &lacking {
        println!("  {kind:8} {name:40} {uses}");
    }
    assert!(files > 0);
}
