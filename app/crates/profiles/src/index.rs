//! The profiles folder's index, `index.json`: one entry per profile, with or without a game, with the name it shows,
//! its platform and its own cover.
//!
//! It is version 2. Version 1 only listed the games (`games`, each with its `appid`, `name` and `file`): it is still read,
//! each game as a PC profile without its own cover, and it is written as version 2 with the first change. A newer version
//! is refused: an older app would rewrite it without what it does not know.
//!
//! For the same reason version 2 is read strictly: a field or a platform code this app does not know makes the whole
//! index unreadable (`InvalidData`, the file left as it is) instead of being dropped on the next write. **Any new field of
//! an entry or of the file, and any new [`GamePlatform`] code, has to raise [`INDEX_VERSION`]**, so that the apps that do
//! not know it refuse the folder rather than lose what it holds.

use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::store::{validate_file, write_atomic};

/// Name of the index inside the root.
pub(crate) const INDEX_FILE: &str = "index.json";
/// The index as this app wrote it before its names went to English: `indice.json`, with the keys `juegos`, `nombre` and
/// `fichero` ([`LegacyIndex`]), always version 1. It is only read, and only when there is no `index.json` yet: the first time
/// the folder is opened its content is written to `index.json` and the old file is left where it was. This constant and
/// the two `Legacy*` structs are the only place where the old names are written.
pub(crate) const LEGACY_INDEX_FILE: &str = "indice.json";
/// Version of the `index.json` format this app writes. Raised with any new field or [`GamePlatform`] code (module docs).
const INDEX_VERSION: u32 = 2;
/// The version that only listed the games, which is still read.
const GAMES_ONLY_VERSION: u32 = 1;
/// Folder of the profiles' own covers, inside the root.
pub(crate) const COVERS_DIR: &str = "covers";

/// The platform a profile is for. In JSON, `"pc"`, `"ps5"`, `"switch"` or `"xbox"`; the interface writes its name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum GamePlatform {
    /// A computer: a Steam game is this one, and so is one from another store or a profile without a game.
    Pc,
    Ps5,
    Switch,
    Xbox,
}

/// A profile of the index. Read strictly: an entry with a field not listed here is refused (a new one raises
/// [`INDEX_VERSION`], see the module's documentation).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProfileEntry {
    /// File name inside the root, valid for the controller (§6 of `PROTOCOL.md`).
    pub file: String,
    /// The Steam game it belongs to; `None` for a profile without a game.
    pub appid: Option<u32>,
    /// The name it shows (with its accents, which the file name does not have).
    pub name: String,
    /// The platform it is for; `None` if it was never given one (a profile without a game from before version 2).
    pub platform: Option<GamePlatform>,
    /// Its own cover, relative to the root and always directly inside `covers/` (`covers/Okami_HD.png`); `None` = the
    /// Steam one if it has a game, or none.
    pub cover: Option<String>,
}

/// The version alone, read first to know how to read the rest.
#[derive(Deserialize)]
struct Version {
    version: u32,
}

/// Version 2 as it is read, strictly like its entries: a field next to `profiles` that is not listed here is refused.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Index {
    /// Already read ([`Version`]); listed so that it does not count as unknown.
    #[serde(rename = "version")]
    _version: u32,
    profiles: Vec<ProfileEntry>,
}

/// Version 2 as it is written.
#[derive(Serialize)]
struct IndexOut<'a> {
    version: u32,
    profiles: &'a [ProfileEntry],
}

/// Version 1: only the games.
#[derive(Deserialize)]
struct GamesOnlyIndex {
    games: Vec<GameOnlyEntry>,
}

/// An entry of [`GamesOnlyIndex`].
#[derive(Deserialize)]
struct GameOnlyEntry {
    appid: u32,
    name: String,
    file: String,
}

/// [`LEGACY_INDEX_FILE`] as it was written: version 1 with the old keys.
#[derive(Deserialize)]
struct LegacyIndex {
    version: u32,
    #[serde(rename = "juegos")]
    games: Vec<LegacyIndexEntry>,
}

/// An entry of [`LegacyIndex`].
#[derive(Deserialize)]
struct LegacyIndexEntry {
    appid: u32,
    #[serde(rename = "nombre")]
    name: String,
    #[serde(rename = "fichero")]
    file: String,
}

impl From<LegacyIndexEntry> for GameOnlyEntry {
    fn from(old: LegacyIndexEntry) -> Self {
        Self {
            appid: old.appid,
            name: old.name,
            file: old.file,
        }
    }
}

/// The entries of an `index.json`, of version 1 or 2.
///
/// A file that cannot be read, of another version, with a field or a platform code this app does not know (version 2) or
/// with a profile name that would leave the folder gives `InvalidData`. A cover that is not directly inside `covers/` is
/// dropped ([`is_cover_path`]), not fatal.
pub(crate) fn read_index(bytes: &[u8]) -> io::Result<Vec<ProfileEntry>> {
    let bytes = without_bom(bytes);
    let unreadable =
        |e: serde_json::Error| invalid_index(format!("{INDEX_FILE} cannot be read: {e}"));
    let Version { version } = serde_json::from_slice(bytes).map_err(unreadable)?;
    let entries = match version {
        GAMES_ONLY_VERSION => {
            let index: GamesOnlyIndex = serde_json::from_slice(bytes).map_err(unreadable)?;
            from_games(index.games)
        }
        INDEX_VERSION => {
            let index: Index = serde_json::from_slice(bytes).map_err(unreadable)?;
            index.profiles
        }
        other => {
            return Err(invalid_index(format!(
                "{INDEX_FILE} is version {other}, and this app reads versions {GAMES_ONLY_VERSION} and {INDEX_VERSION}"
            )));
        }
    };
    checked(entries, INDEX_FILE)
}

/// The entries of an index written with the old names ([`LEGACY_INDEX_FILE`]), which is version 1, with the same checks as
/// [`read_index`].
pub(crate) fn read_legacy_index(bytes: &[u8]) -> io::Result<Vec<ProfileEntry>> {
    let index: LegacyIndex = serde_json::from_slice(without_bom(bytes))
        .map_err(|e| invalid_index(format!("{LEGACY_INDEX_FILE} cannot be read: {e}")))?;
    if index.version != GAMES_ONLY_VERSION {
        return Err(invalid_index(format!(
            "{LEGACY_INDEX_FILE} is version {}, and this app reads it only as version {GAMES_ONLY_VERSION}",
            index.version
        )));
    }
    checked(
        from_games(index.games.into_iter().map(GameOnlyEntry::from).collect()),
        LEGACY_INDEX_FILE,
    )
}

/// Writes `entries` to `root/index.json`, always as version 2 ([`write_atomic`]).
pub(crate) fn write_index(root: &Path, entries: &[ProfileEntry]) -> io::Result<()> {
    let index = IndexOut {
        version: INDEX_VERSION,
        profiles: entries,
    };
    let mut text = serde_json::to_string_pretty(&index).map_err(io::Error::other)?;
    text.push('\n');
    write_atomic(&root.join(INDEX_FILE), text.as_bytes())
}

/// The games of a version 1 index as version 2 entries: each one a PC profile with its name, without its own cover.
fn from_games(games: Vec<GameOnlyEntry>) -> Vec<ProfileEntry> {
    games
        .into_iter()
        .map(|g| ProfileEntry {
            file: g.file,
            appid: Some(g.appid),
            name: g.name,
            platform: Some(GamePlatform::Pc),
            cover: None,
        })
        .collect()
}

/// The entries of an index read from `file_name` if every one names a profile of the folder, with the covers that are not
/// the profile's own dropped.
fn checked(entries: Vec<ProfileEntry>, file_name: &str) -> io::Result<Vec<ProfileEntry>> {
    entries
        .into_iter()
        .map(|e| {
            if validate_file(&e.file).is_err() {
                return Err(invalid_index(format!(
                    "{file_name}: \"{}\" is not a valid profile name",
                    e.file
                )));
            }
            Ok(ProfileEntry {
                cover: e.cover.filter(|c| is_cover_path(c)),
                ..e
            })
        })
        .collect()
}

/// A cover path the index may hold: exactly `covers/<name>`, with `<name>` a single path component (no `/`, `\` or `:`,
/// which would leave the folder or name a drive or a stream) ending in `.jpg` or `.png` after something. An index edited
/// by hand cannot point a cover anywhere else.
pub(crate) fn is_cover_path(cover: &str) -> bool {
    let Some(name) = cover
        .strip_prefix(COVERS_DIR)
        .and_then(|rest| rest.strip_prefix('/'))
    else {
        return false;
    };
    let Some(stem) = name
        .strip_suffix(".jpg")
        .or_else(|| name.strip_suffix(".png"))
    else {
        return false;
    };
    !stem.is_empty()
        && !name
            .chars()
            .any(|c| matches!(c, '/' | '\\' | ':') || c.is_control())
}

fn without_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}

fn invalid_index(reason: String) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason)
}
