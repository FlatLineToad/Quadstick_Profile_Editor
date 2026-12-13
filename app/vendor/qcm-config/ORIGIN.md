# Origin of `qcm-config`

An **unlinked** copy of the format library of the Quadstick Config Manager. It is copied instead of depending on the
repository because what is used is the draft of a PR that its author can rewrite or delete.

| | |
|---|---|
| Repository | https://github.com/Bbrizly/Quadstick-Config-Manager |
| Branch | `refs/pull/5/head` (PR no. 5, draft) |
| Commit | `4f7bc4d41604e358ff3f57cdd3c342924b546121` (“Take the controller bridge from main”, 2026-09-27) |
| What was copied | `crates/qcm-config/**`, and from `src/QuadStick.Format/` the three files that the library embeds with `include_str!`: `Data/preferences.json`, `Data/validation.json` and `Templates/default-template.csv` (now in `data/`) |
| Date of the copy | 2026-10-25 |
| License | MIT, © 2025 Brizly: `LICENSE` is the one from the original repository. The interface shows it in full in “Credits and licenses” (sidebar): `ui/src/components/CreditsDialog.tsx` reads it at build time (`?raw`, with this folder in `server.fs.allow` of `ui/vite.config.ts`); if it is moved or renamed, those two places change |
| CSV format | `docs/FORMAT.md` of the original repository (not copied; summarized in `CLAUDE.md` and in `PROTOCOL.md` §6) |

## What was changed

Only this. Everything else is byte for byte the original, except line endings (`app/**` is `eol=lf` in
`.gitattributes`; the original came with CRLF).

1. **`Cargo.toml`**: the fields `edition`, `rust-version`, `license` and `repository` are no longer
   `.workspace = true` (this copy is not a member of the original's workspace): `edition = "2024"`,
   `rust-version = "1.98"`, `license = "MIT"`, `repository` with the URL above and `publish = false`.
   `[lints] workspace = true` is replaced by the same rules written here
   (`unsafe_code = "forbid"` and `clippy::all = "warn"`). The dependencies are the same, with the same
   pinned versions (`quick-xml = "=0.42.0"`, `zip = "=8.6.0"`, `proptest = "=1.11.0"`).
2. **`include_str!` paths** (3): `src/preferences.rs` and `src/vocab.rs` read from
   `../../../src/QuadStick.Format/...`; now they read from `../data/preferences.json`, `../data/validation.json`
   and `../data/default-template.csv`. The three lines were rearranged as `rustfmt` leaves them.
3. **Tests that need third-party data** (8 files in `tests/`): each one had its `repo()`
   pointing to `fixtures/` of the original repository. Now `repo()` calls `tests/common/mod.rs`
   (new file), which reads from the environment variable `QCM_TERCEROS` or, if it is not set, from
   `%LOCALAPPDATA%\quad-build\perfiles-terceros\`; and the 9 tests that use that data carry `#[ignore]`
   with the reason. See below.
4. **`src/bin/qsf.rs`** (the original's command-line tool) is left as it is: it is not used.
5. **`cargo fmt`** was run over the folder: it only moved the lines of points 2 and 3.

No `#![allow(...)]` was needed: `cargo clippy --workspace --all-targets -- -D warnings` passes with the
original's code.

## Tests

`cargo test -p qcm-config` → **58 pass and 9 are ignored** (67 in total, the “67 own tests” of the
design): 40 module tests, 7 property tests, 8 for the `.xlsx` reader, 2 for modes, 1 for the catalog.

The 9 ignored ones need profiles and the oracle of the C# version (`fixtures/` of the original and
`tests/QuadStick.Format.Tests/corpus/`). **They are third-party content: they are read, not redistributed
(CLAUDE.md), and they are not in git.** To run them you must have those folders in
`%LOCALAPPDATA%\quad-build\perfiles-terceros\` (with `fixtures/` and `tests/QuadStick.Format.Tests/corpus/`
inside; they come from `git archive 4f7bc4d fixtures tests/QuadStick.Format.Tests/corpus` in a clone of the
original) and run `cargo test -p qcm-config -- --ignored`. On 2026-10-25 this was done and **all 9 pass**:
the copy still gives the same results as the C# version.

| File | Ignored test |
|---|---|
| `tests/catalog_parity.rs` | `catalog_matches_csharp_oracle` (without the data it passed empty, checking nothing) |
| `tests/csv_parity.rs` | `checked_in_csv_edge_fixtures_have_expected_grids_and_roundtrip`, `csharp_csv_oracle_matches_every_edge_fixture` |
| `tests/editor_parity.rs` | `typed_editor_sequence_matches_csharp_oracle` |
| `tests/editor_state_parity.rs` | `undo_dirty_revision_sequence_matches_csharp_oracle` |
| `tests/normalization_parity.rs` | `normalized_grid_and_serialized_bytes_match_csharp_oracle` |
| `tests/parser_parity.rs` | `profile_projection_matches_csharp_oracle` |
| `tests/property.rs` | `malformed_and_edge_fixture_seeds_stay_panic_free` |
| `tests/validation_parity.rs` | `validation_issues_match_csharp_oracle` |

## Prior reading (Step 1b, §15 of the design)

`lib.rs`, `csv.rs`, `parser.rs`, `validation.rs` and `editor_op.rs` were read, and along the way `profile.rs`,
`model.rs`, `issue.rs`, `preferences.rs`, `vocab.rs`, and the signatures and limits of `workbook.rs` and
`workbook_export.rs`. What was found and what is done about it:

1. **Panics with odd inputs: none reachable.** There is no `unsafe` (`forbid`), `unwrap` or `expect`
   on user data in the library's code. The `expect`s that exist are on the embedded JSON files (`Resources::load`;
   the test `embedded_catalog_sources_are_valid` validates them) and in `cell_ref`, whose column is always less
   than 10 (`KEYWORD_COLUMNS`). The byte slicing of `normalize_for_device_csv` (`trimmed[HEADER_KEYWORD.len()..]`)
   is only reached when `is_file_header` has already checked that those first 23 bytes are ASCII.
   `counted[MAX_BINDINGS]` and `grid[row - 2]` are guarded. **Covered in `perfiles`** with pseudo-random texts and
   bytes against `normalizar`, `Edicion::new`, `importar` (`.csv` and `.xlsx`) and all the
   operations of `Edicion`, and with a version header in lowercase and with multi-byte letters.
2. **Limits.** The CSV reader (`csv::parse`) does not limit the size and passes the text to `Vec<char>` (4
   bytes per character). Any `.csv` of 1 GB would be 4 GB. **`perfiles` bounds it before reading it**
   (`MAX_TEXTO`, 1 MiB; the controller stores 64 KiB in total). The `.xlsx` reader is bounded (32 MiB, 64
   sheets, 20,000 rows per sheet, 30,000 in total, 63 columns, no DTD, no formula evaluation) and receives
   bytes, not a path.
3. **Cost.** `validate()` loads and parses `validation.json` and `preferences.json` on every call, and each
   edit parses and validates the whole file again. Measured in a debug build: about 2.7
   ms per `Edicion::asignar` and 4.7 ms per `Edicion::new`. It does not matter; it is not worth touching the copy.
4. **Messages in English only.** The `Issue`s (`message`, `fix`) are in English. `perfiles` exposes them as they are
   in `InformeImportacion::problemas`; a later wrapper will translate them. The warnings that `perfiles` adds when
   reading an `.xlsx` are in Spanish.
5. **`to_csv_text()` is not the identity.** It trims cells A..J, joins cells with line breaks into one line and
   writes CRLF. It is what the controller wants, and `perfiles` uses it for everything it
   saves. It does not add the version header; that is done by `normalize_for_device_csv()`, which `perfiles` calls
   when importing and when creating a profile.
6. **`set_output` returns `false` both for a no-op and for an action-name conflict**, and
   `set_cell` marks the file dirty even if the value does not change (on purpose, to reproduce the original). `Edicion`
   checks beforehand what it is going to do, works on a copy and only keeps it if everything went well, so
   asking for what is already there does not make it dirty and a failure leaves nothing half done.
7. **`add_binding_row`** inserts the new row after the last row of the sheet (before the line
   break that separates it from the next one), and `delete_row` touches nothing else. Both keep the raw
   grid intact: the notes in column K, the other modes and the columns beyond L
   are not lost when editing (test `el_perfil_conserva_lo_que_no_edita`).
8. **Preferences.** In a `Preferences` sheet the value goes in column B, and the unit that we write in
   C is read by the parser as an “input”; it does not generate warnings as long as B has a value. The validator
   requires **2 points of separation** between soft, hard and maximum (`ORDERED_PAIRS`, `SIP_PUFF_TRIOS`, with the
   effective values, and an own 0 means “use the general one”): it is the rule that
   `Edicion::fijar_pref` applies.
9. **The template (`default-template.csv`) uses the PlayStation output names** (`left_1`, `x`,
   `circle`…) and its label says “PlayStation Outputs”. The v1 controller's capabilities use the Xbox names
   (`left_bumper`, `A`, `B`…). The copy is not touched: `perfiles` converts to Xbox the twelve names that
   have an exact equivalent (explicit table in `perfiles/src/xbox.rs`; the two lists of
   `validation.json` are only aligned by position up to index 28) when creating a profile, and on
   request with `Edicion::convertir_a_xbox`. What remains is `touch`, `increment_mode`, `decrement_mode` and the
   combinations of two tubes, which the v1 controller does not do. When a profile is created, the `touch` row is also
   removed (`drop_rows_not_run` in `crates/profiles/src/store.rs`, 2026-12-11): with it, every new profile started with a
   serious finding.
10. **Preferences in the outputs column.** The output lists of `validation.json` include 45 of
    the 57 “mode” preference names (`modeOverride`: `sip_puff_threshold`, `mouse_speed`…) and the
    validator first checks whether the name is one of them. `perfiles` does the same to say “profile setting
    not supported in this version” instead of “output not supported”.
