//! Detector of the Steam games installed on this PC.
//!
//! The app lists these games so the user can pick which one to create a controller profile for. It relies
//! on [`steamlocate`] only to locate Steam (Windows registry); `libraryfolders.vdf` and the
//! `appmanifest_*.acf` files are read here, **with a cap on size and on brace nesting levels** (see below), and
//! parsed with `keyvalues-parser` from the text that has already been checked. After that, whatever is not a
//! game is filtered out, the list is sorted and the cover art is looked up.
//!
//! None of this panics on odd data: a library that does not exist or has no path, a broken manifest,
//! one with no name or that is too large, or a cover that disappeared are all skipped.
//!
//! A game's cover can also be found by its title (`store.rs`): among the installed games, or on the Steam store **over
//! the network**, the one network request of the app, made only when a new profile is created with no image.
//!
//! ## Why the file is not handed to `steamlocate` unchecked
//!
//! Those files can be written by any user of the PC. `keyvalues-parser` 0.2.4 converts them to a
//! tree with recursive functions that, **only in `--release`** and with between ~1,200 and ~2,700 brace nesting levels
//! (6-13 KB files), exhaust the 1 MiB stack of Windows' main thread, where the app reads them
//! at startup; a stack overflow aborts the process. Steam does not go beyond 4-5 levels. That is why
//! each file is read with a cap ([`MAX_LIBRARYFOLDERS`], [`MAX_MANIFEST`]), the levels are counted
//! ([`MAX_LEVELS`]) **before** parsing, and the very same string that was checked is the one parsed (otherwise another
//! user could rewrite the file between the check and the read).

use std::fmt;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use keyvalues_parser::Vdf;
use steamlocate::SteamDir;

mod store;
#[cfg(windows)]
mod winhttp;

pub use store::{
    CoverOrigin, Fetch, FoundCover, IMAGE_HOST, MAX_SEARCH, Match, SEARCH_HOST, STORE_IMAGES,
    installed_cover, same_game, search_path, store_appid, store_cover, title_key,
};
#[cfg(windows)]
pub use winhttp::{TIMEOUT_MS, WinHttp};

/// Appids that Steam installs as if they were apps but are not games: redistributables, Linux
/// runtimes and compatibility tools (Proton).
///
/// 228980 Steamworks Common Redistributables · 1070560 Steam Linux Runtime 1.0 (scout) ·
/// 1391110 Steam Linux Runtime 2.0 (soldier) · 1628350 Steam Linux Runtime 3.0 (sniper) ·
/// 1493710 Proton Experimental · 2180100 Proton Hotfix.
pub const NOT_GAMES: &[u32] = &[228980, 1070560, 1391110, 1628350, 1493710, 2180100];

/// Besides the appid, anything with these names is not a game: Proton and the runtimes come out in new
/// versions with new appids, and the name is the only stable thing. "Proton " carries a space on purpose
/// so as not to swallow a game that starts with "Protonic".
const NON_GAME_PREFIXES: &[&str] = &["Proton ", "Steam Linux Runtime", "Steamworks"];

/// The images in the Steam library cache that qualify as cover art, from best to worst: the portrait
/// (600x900, the one seen in the library), the capsule, the header and the hero. Steam only downloads the portrait for
/// games it has actually shown with it, so for a demo or a recent game it falls back to the
/// next one. `library_hero_blur.jpg` (the blurred version of the hero) is **not** included: it is no good as a cover. The
/// UI crops the image at the centre to fill the vertical card.
pub const COVER_IMAGES: &[&str] = &[
    "library_600x900.jpg",
    "library_capsule.jpg",
    "library_header.jpg",
    "header.jpg",
    "library_hero.jpg",
];

/// Read cap for a cover: 8 MiB. The image is passed to base64 and to the window, so a huge
/// file (a 40 MiB hero, something that is not an image) must not eat the memory; it is treated as a
/// bad image and the search carries on with the next one in the list.
pub const MAX_COVER: u64 = 8 * 1024 * 1024;

/// The first bytes of a JPEG and of a PNG: the only thing checked to consider an image good (a cut-off
/// download leaves a 0-byte file, and Steam sometimes stores something else with an image extension).
const JPEG_SIGNATURE: &[u8] = &[0xff, 0xd8, 0xff];
const PNG_SIGNATURE: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/// The two kinds of image a cover can be, told apart by their first bytes ([`cover_kind`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoverKind {
    Jpeg,
    Png,
}

impl CoverKind {
    /// The extension a file of this kind is saved with, without the dot: `jpg` or `png`.
    pub fn extension(self) -> &'static str {
        match self {
            Self::Jpeg => "jpg",
            Self::Png => "png",
        }
    }
}

/// The kind of image `bytes` start with: the signature of a JPEG or of a PNG, whatever name the file had. `None` for
/// anything else, an empty file or one cut short before its signature ends.
pub fn cover_kind(bytes: &[u8]) -> Option<CoverKind> {
    if bytes.starts_with(JPEG_SIGNATURE) {
        Some(CoverKind::Jpeg)
    } else if bytes.starts_with(PNG_SIGNATURE) {
        Some(CoverKind::Png)
    } else {
        None
    }
}

/// Cap for `libraryfolders.vdf`: 256 KiB. A normal Steam one weighs less than 2 KiB; one over this is not
/// from Steam and is not read whole into memory.
pub const MAX_LIBRARYFOLDERS: u64 = 256 * 1024;

/// Cap for an `appmanifest_*.acf`: 64 KiB. Steam's weigh 1-4 KiB (up to a few dozen with many depots).
pub const MAX_MANIFEST: u64 = 64 * 1024;

/// Brace (`{`) nesting levels accepted in a Steam file. Steam does not go beyond 4-5; the
/// `keyvalues-parser` parser converts the text to a tree with recursive functions that at ~1,200-2,700 levels exhaust
/// the 1 MiB stack of Windows' main thread (only in `--release`) and **abort the process**.
pub const MAX_LEVELS: usize = 16;

/// An installed game.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Game {
    pub appid: u32,
    /// Name as Steam writes it in the manifest (with its capitals and accents).
    pub name: String,
    /// Installation folder (`<library>/steamapps/common/<installdir>`). It is not checked that
    /// it exists: it is what the manifest says.
    pub folder: PathBuf,
    /// Cover image in the Steam cache, if there is one.
    pub cover: Option<PathBuf>,
}

/// Why the games could not be listed.
#[derive(Debug)]
pub enum SteamError {
    /// There is no Steam installation at that path (or the path does not exist).
    NotFound,
    /// There is an installation but `libraryfolders.vdf` could not be read; it carries the reason.
    Unreadable(String),
}

impl fmt::Display for SteamError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound => f.write_str("no Steam installation found"),
            Self::Unreadable(reason) => {
                write!(f, "could not read the Steam library list: {reason}")
            }
        }
    }
}

impl std::error::Error for SteamError {}

/// Steam installation folder on this PC (the one in the Windows registry), or `None` if it is not
/// found. Never panics.
pub fn steam_root() -> Option<PathBuf> {
    SteamDir::locate()
        .ok()
        .map(|steam| steam.path().to_path_buf())
}

/// The games installed in all the libraries of the Steam installation `root`, without
/// redistributables or tools ([`NOT_GAMES`] and name prefixes) and sorted by name
/// case-insensitively.
///
/// A library that does not exist (a disconnected drive) or has no `path`, and a manifest that is broken, has no `name`,
/// or is too large or deep (see [`MAX_MANIFEST`] and [`MAX_LEVELS`]) are skipped without error. If `libraryfolders.vdf`
/// itself is too large or deep, or cannot be parsed, it is [`SteamError::Unreadable`].
pub fn installed_games(root: &Path) -> Result<Vec<Game>, SteamError> {
    let steam = SteamDir::from_dir(root).map_err(|_| SteamError::NotFound)?;
    let libraryfolders = root.join("steamapps").join("libraryfolders.vdf");
    if !libraryfolders.is_file() {
        return Err(SteamError::NotFound);
    }
    let libraries = read_vdf(&libraryfolders, MAX_LIBRARYFOLDERS)
        .and_then(|text| library_paths(&text))
        .map_err(SteamError::Unreadable)?;

    let mut games = Vec::new();
    for library in libraries {
        for path in manifests_of(&library) {
            let Some(app) = read_manifest(&path) else {
                continue;
            };
            if app.name.trim().is_empty() || !is_game(app.appid, &app.name) {
                continue;
            }
            games.push(Game {
                appid: app.appid,
                folder: library
                    .join("steamapps")
                    .join("common")
                    .join(&app.installdir),
                cover: find_cover(steam.path(), app.appid),
                name: app.name,
            });
        }
    }
    // The same name with different capitalisation must not flip from one run to another: ties are broken by appid.
    games.sort_by_cached_key(|j| (j.name.to_lowercase(), j.appid));
    Ok(games)
}

/// What is used from an `appmanifest_*.acf`.
struct Manifest {
    appid: u32,
    installdir: String,
    name: String,
}

/// Reads `path` as text with a cap of `cap` bytes (no more than `cap + 1` are read, even if the file
/// grows in the meantime) and of [`MAX_LEVELS`] brace levels. `Err` carries the reason, short.
fn read_vdf(path: &Path, cap: u64) -> Result<String, String> {
    let file = fs::File::open(path).map_err(|e| format!("could not open: {e}"))?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("not a file".to_string());
    }
    let mut bytes = Vec::new();
    file.take(cap + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("could not read: {e}"))?;
    if bytes.len() as u64 > cap {
        return Err(format!("longer than {cap} bytes"));
    }
    let text = String::from_utf8(bytes).map_err(|_| "not UTF-8 text".to_string())?;
    if brace_levels(&text) > MAX_LEVELS {
        return Err(format!("more than {MAX_LEVELS} levels of braces"));
    }
    Ok(text)
}

/// Parses `text` with `keyvalues-parser` (the form its 0.2.3 recommends instead of `Vdf::parse`, which is
/// marked as deprecated). The error is the first line, shortened, of the one the parser gives: `pest`'s
/// quotes the whole line of the file, which here can be 256 KiB (and the `keyvalues-parser` error weighs
/// more than 128 bytes, which `clippy::result_large_err` does not let be returned as is).
fn parse(text: &str) -> Result<Vdf<'_>, String> {
    keyvalues_parser::parse(text).map(Vdf::from).map_err(|e| {
        let reason = e.to_string();
        let first = reason.lines().next().unwrap_or_default();
        first.chars().take(160).collect()
    })
}

/// The library paths declared by `libraryfolders.vdf` (`text`, already checked): the entries
/// with a numeric key and an absolute `path`. An entry without `path` (or with an empty or relative one, which
/// would point at the app's working folder) is skipped, and the others remain valid.
fn library_paths(text: &str) -> Result<Vec<PathBuf>, String> {
    let vdf = parse(text).map_err(|reason| format!("could not parse: {reason}"))?;
    let root = vdf
        .value
        .get_obj()
        .ok_or_else(|| "the content is not an object".to_string())?;
    Ok(root
        .iter()
        .filter(|(key, _)| key.parse::<u32>().is_ok())
        .filter_map(|(_, values)| {
            let path = values.first()?.get_obj()?.get("path")?.first()?.get_str()?;
            let path = PathBuf::from(path);
            path.is_absolute().then_some(path)
        })
        .collect())
}

/// The `appmanifest_<appid>.acf` files of `<library>/steamapps`. A folder that does not exist gives an empty list.
fn manifests_of(library: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(library.join("steamapps")) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_str()
                .and_then(|n| n.strip_prefix("appmanifest_"))
                .and_then(|n| n.strip_suffix(".acf"))
                .is_some_and(|id| id.parse::<u32>().is_ok())
        })
        .map(|e| e.path())
        .collect()
}

/// What matters in a manifest: `appid`, `installdir` and `name`, all three mandatory. A manifest that is
/// unreadable, too large or deep, or that is missing any of them, is `None`.
fn read_manifest(path: &Path) -> Option<Manifest> {
    let text = read_vdf(path, MAX_MANIFEST).ok()?;
    let vdf = parse(&text).ok()?;
    let app = vdf.value.get_obj()?;
    let field = |key: &str| app.get(key)?.first()?.get_str();
    Some(Manifest {
        appid: field("appid")?.parse().ok()?,
        installdir: field("installdir")?.to_string(),
        name: field("name")?.to_string(),
    })
}

/// How many brace (`{`) levels `text` has at most, **read the way the
/// `keyvalues-parser` parser reads it** (`escaped` grammar): what the parser does not see as a brace has to be skipped.
/// Inside quotes (with `\"` and `\\` as escapes) there are no braces; a `//` at the start of an element is a
/// comment until the end of the line, but inside an unquoted string (`http://x`) it is not; and an
/// unquoted string ends at a quote, a brace or whitespace. Getting any of the three wrong lets a
/// deep file through: if a `}` inside a comment subtracted levels, a repeated `{{{{ // }}}}` would give a huge
/// real depth with an apparent maximum of 4. The test
/// `the_prefilter_agrees_with_the_parser` checks it against the real parser.
///
/// `#base` (an include directive that Steam does not use in these files) reads its path **without escapes**,
/// so it changes what is a string and what is a brace: `usize::MAX` is returned and the file is rejected.
fn brace_levels(text: &str) -> usize {
    let b = text.as_bytes();
    let (mut i, mut level, mut maximum) = (0usize, 0usize, 0usize);
    while i < b.len() {
        match b[i] {
            b' ' | b'\t' | b'\r' | b'\n' => i += 1,
            b'/' if b.get(i + 1) == Some(&b'/') => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'"' => {
                i += 1;
                while i < b.len() && b[i] != b'"' {
                    i += if b[i] == b'\\' { 2 } else { 1 };
                }
                i += 1;
            }
            b'{' => {
                level += 1;
                maximum = maximum.max(level);
                i += 1;
            }
            b'}' => {
                level = level.saturating_sub(1);
                i += 1;
            }
            _ => {
                let start = i;
                while i < b.len()
                    && !matches!(b[i], b'"' | b'{' | b'}' | b' ' | b'\t' | b'\r' | b'\n')
                {
                    i += 1;
                }
                if b[start..i].starts_with(b"#base") {
                    return usize::MAX;
                }
            }
        }
    }
    maximum
}

/// The bytes of the cover of `j`, or `None` if it has none, the file can no longer be read or it exceeds
/// [`MAX_COVER`] (even if it grew after being chosen: no more than `MAX_COVER + 1` bytes are read).
pub fn read_cover(j: &Game) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    fs::File::open(j.cover.as_ref()?)
        .ok()?
        .take(MAX_COVER + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= MAX_COVER).then_some(bytes)
}

/// Whether `p` is a file that can be used as a cover: it is not empty, does not exceed [`MAX_COVER`] and starts
/// with the signature of a JPEG or a PNG ([`cover_kind`]).
fn is_usable_image(p: &Path) -> bool {
    let Ok(mut f) = fs::File::open(p) else {
        return false;
    };
    match f.metadata() {
        Ok(m) if m.is_file() && m.len() > 0 && m.len() <= MAX_COVER => {}
        _ => return false,
    }
    let mut header = [0u8; 8];
    let mut read_items = 0;
    while read_items < header.len() {
        match f.read(&mut header[read_items..]) {
            Ok(0) => break,
            Ok(n) => read_items += n,
            Err(_) => return false,
        }
    }
    cover_kind(&header[..read_items]).is_some()
}

fn is_game(appid: u32, name: &str) -> bool {
    !NOT_GAMES.contains(&appid) && !NON_GAME_PREFIXES.iter().any(|p| name.starts_with(p))
}

/// Looks for the cover in `<root>/appcache/librarycache/`: the first of [`COVER_IMAGES`] that exists **and
/// is usable** (see [`is_usable_image`]: an empty image or one that is neither JPEG nor PNG is skipped and the
/// next one is tried), even if a worse one is in an easier place (the order of the images rules over the layout
/// of the folders).
/// Each image can be in one of Steam's three layouts:
///
/// 1. `<appid>/<image>` (the current one, the majority);
/// 2. `<appid>/<hash>/<image>` (the current one for some games);
/// 3. `<appid>_<image>` (the old one).
fn find_cover(root: &Path, appid: u32) -> Option<PathBuf> {
    let cache = root.join("appcache").join("librarycache");
    let from_game = cache.join(appid.to_string());
    // The subfolders are walked in sorted order so that, if there were two, the choice is stable.
    let mut subfolders: Vec<PathBuf> = fs::read_dir(&from_game)
        .map(|entries| entries.flatten().map(|e| e.path()).collect())
        .unwrap_or_default();
    subfolders.sort();

    COVER_IMAGES.iter().find_map(|image| {
        let direct = from_game.join(image);
        if is_usable_image(&direct) {
            return Some(direct);
        }
        let with_hash = subfolders
            .iter()
            .map(|c| c.join(image))
            .find(|p| is_usable_image(p));
        if with_hash.is_some() {
            return with_hash;
        }
        let old = cache.join(format!("{appid}_{image}"));
        is_usable_image(&old).then_some(old)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use keyvalues_parser::Value;

    #[test]
    fn the_prefilter_counts_the_levels() {
        assert_eq!(brace_levels(""), 0);
        assert_eq!(brace_levels("\"a\" \"b\""), 0);
        assert_eq!(brace_levels("\"a\" { \"b\" \"c\" }"), 1);
        assert_eq!(brace_levels("\"a\" { \"b\" { \"c\" { } } \"d\" { } }"), 3);
    }

    /// `"x" {"a" {"a" ... "v" } ... }` with `n` levels.
    fn nested(n: usize) -> String {
        format!("\"x\"\n{}\"v\"{}", "{\"a\"".repeat(n), "}".repeat(n))
    }

    /// The cap is at 16: 16 levels pass and 17 do not (Steam uses 4-5).
    #[test]
    fn seventeen_levels_are_rejected_and_four_or_sixteen_are_not() {
        assert_eq!(brace_levels(&nested(4)), 4);
        assert_eq!(brace_levels(&nested(MAX_LEVELS)), MAX_LEVELS);
        assert_eq!(brace_levels(&nested(MAX_LEVELS + 1)), MAX_LEVELS + 1);
        let dir = tempfile::tempdir().unwrap();
        let ok = dir.path().join("ok.vdf");
        let deep = dir.path().join("deep.vdf");
        fs::write(&ok, nested(4)).unwrap();
        fs::write(&deep, nested(MAX_LEVELS + 1)).unwrap();
        assert!(read_vdf(&ok, 1 << 20).is_ok());
        let limit = dir.path().join("limit.vdf");
        fs::write(&limit, nested(MAX_LEVELS)).unwrap();
        assert!(read_vdf(&limit, 1 << 20).is_ok());
        let reason = read_vdf(&deep, 1 << 20).unwrap_err();
        assert!(reason.contains("levels"), "{reason}");
    }

    #[test]
    fn braces_inside_quotes_and_escapes_do_not_count() {
        // Braces inside a string.
        assert_eq!(brace_levels("\"a\" \"{{{{{{{{{{{{{{{{{{{{\""), 0);
        // `\"` does not close the string: the braces stay inside.
        assert_eq!(brace_levels("\"a\" \"x\\\"{{{{{{{{{{{{{{{{{{{{\""), 0);
        // `\\` does allow closing: the next quote closes and the brace after it counts.
        assert_eq!(brace_levels("\"a\" \"x\\\\\" {"), 1);
    }

    /// A `}` inside a comment does not subtract levels: a repeated `{{{{ // }}}}` would reach thousands of
    /// real levels with an apparent maximum of 4 (the way to slip a deep file past a prefilter
    /// that counts comments as code).
    #[test]
    fn a_comment_does_not_subtract_levels() {
        let cycle = "{ { { { // } } } }\n";
        let text = format!("\"x\" {}", cycle.repeat(500));
        assert_eq!(brace_levels(&text), 2000);
        // And the braces in a comment do not add.
        assert_eq!(brace_levels("\"a\" { // {{{{{{{{{{{{{{{{{{{{\n}"), 1);
    }

    /// `//` inside an unquoted string is NOT a comment: what comes after it is real braces.
    #[test]
    fn two_slashes_inside_an_unquoted_string_are_not_a_comment() {
        assert_eq!(brace_levels("\"a\" http://x { { { {"), 4);
        // But at the start of an element it is.
        assert_eq!(brace_levels("\"a\" { //{{{{\n}"), 1);
    }

    /// `#base` reads its path without escapes: the prefilter cannot trust where the quotes end.
    #[test]
    fn base_is_rejected() {
        assert_eq!(brace_levels("#base \"a\\\" \"k\" { }"), usize::MAX);
        assert_eq!(brace_levels("#basefoo \"k\" { }"), usize::MAX);
    }

    // -------------------------------------------------------------------------------------------
    // Differential test against the real parser: the prefilter cannot count FEWER levels than
    // the parser builds (that would be a hole), and it has to match exactly.
    // -------------------------------------------------------------------------------------------

    /// xorshift64*: dependency-free and reproducible.
    struct Random(u64);
    impl Random {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 >> 12;
            self.0 ^= self.0 << 25;
            self.0 ^= self.0 >> 27;
            self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
        }
        fn until(&mut self, n: usize) -> usize {
            (self.next() >> 33) as usize % n
        }
        fn chooses<'a>(&mut self, options: &[&'a str]) -> &'a str {
            options[self.until(options.len())]
        }
    }

    /// Brace levels of the tree the parser built.
    fn real_depth(v: &Value) -> usize {
        match v {
            Value::Str(_) => 0,
            Value::Obj(o) => {
                1 + o
                    .values()
                    .flat_map(|vs| vs.iter().map(real_depth))
                    .max()
                    .unwrap_or(0)
            }
        }
    }

    /// What goes between two elements: whitespace, comments with braces and quotes inside, or nothing.
    fn separator(a: &mut Random, may_be_empty: bool) -> &'static str {
        const WITH: &[&str] = &[
            " ",
            "\n",
            "\t",
            "\r\n",
            " // {{{ } \" \\ \n",
            "\n// }}}}}\n",
            "//\n",
            "  // x\n  // y\n",
        ];
        if may_be_empty && a.until(3) == 0 {
            ""
        } else {
            a.chooses(WITH)
        }
    }

    /// A string: quoted (with braces, escapes and `//` inside) or unquoted (with `//` inside).
    fn random_string(a: &mut Random) -> &'static str {
        const WITH_QUOTES: &[&str] = &[
            "\"a\"",
            "\"\"",
            "\"{\"",
            "\"}}}{{{\"",
            "\"x\\\"y\"",
            "\"x\\\\\"",
            "\"a\\n\\t\\r\"",
            "\"http://x\"",
            "\"// no\"",
            "\"{ // }\"",
        ];
        const WITHOUT_QUOTES: &[&str] = &["abc", "http://x", "a//b", "x/y", "#no", "1"];
        if a.until(3) == 0 {
            a.chooses(WITHOUT_QUOTES)
        } else {
            a.chooses(WITH_QUOTES)
        }
    }

    fn generate_object(a: &mut Random, depth: usize, output: &mut String) {
        output.push('{');
        output.push_str(separator(a, true));
        for _ in 0..a.until(4) {
            output.push_str(random_string(a));
            output.push_str(separator(a, false));
            if depth < 6 && a.until(3) == 0 {
                generate_object(a, depth + 1, output);
            } else {
                output.push_str(random_string(a));
            }
            output.push_str(separator(a, true));
        }
        output.push('}');
    }

    fn generate_document(a: &mut Random) -> String {
        let mut s = String::new();
        s.push_str(separator(a, true));
        s.push_str("\"root\"");
        s.push_str(separator(a, true));
        generate_object(a, 0, &mut s);
        s.push_str(separator(a, true));
        s
    }

    /// Changes 1-3 random characters to other "dangerous" ones.
    fn mutate(a: &mut Random, text: &str) -> String {
        let mut c: Vec<char> = text.chars().collect();
        for _ in 0..1 + a.until(3) {
            if c.is_empty() {
                break;
            }
            let i = a.until(c.len());
            let new_value = a
                .chooses(&["{", "}", "\"", "\\", "/", "#", "\n", " ", "a"])
                .chars()
                .next()
                .unwrap();
            match a.until(3) {
                0 => c[i] = new_value,
                1 => c.insert(i, new_value),
                _ => {
                    c.remove(i);
                }
            }
        }
        c.into_iter().collect()
    }

    /// If the parser accepts the text, the prefilter has to count EXACTLY the levels of the tree
    /// (or reject it as `#base`). Returns whether it accepted it, to count the useful cases.
    fn check(text: &str) -> bool {
        let Ok(vdf) = parse(text) else {
            return false;
        };
        let real = real_depth(&vdf.value);
        let seen = brace_levels(text);
        assert!(
            seen == real || seen == usize::MAX,
            "the prefilter sees {seen} levels and the parser builds {real}:\n{text:?}"
        );
        true
    }

    #[test]
    fn the_prefilter_agrees_with_the_parser() {
        let mut random = Random(0x9E37_79B9_7F4A_7C15);
        let (mut valid, mut deep) = (0, 0);
        for _ in 0..4000 {
            let doc = generate_document(&mut random);
            if check(&doc) {
                valid += 1;
                if brace_levels(&doc) >= 3 {
                    deep += 1;
                }
            }
            // And broken versions: almost all are rejected, but the ones that are not have to match all the same.
            for _ in 0..4 {
                check(&mutate(&mut random, &doc));
            }
        }
        // So the test is not empty: the generator has to produce many valid, deep documents.
        assert!(valid > 3000, "only {valid} valid");
        assert!(deep > 500, "only {deep} with 3 or more levels");
    }

    /// A soup of symbols with no structure: the parser almost always says no; the few times it says
    /// yes, the prefilter has to agree.
    #[test]
    fn the_prefilter_agrees_with_the_parser_on_symbol_soup() {
        const PIECES: &[&str] = &[
            "{", "}", "\"", "\\", "//", "\n", " ", "a", "\"k\"", "#base", "/", "\\\"", "\t",
        ];
        let mut random = Random(0xD1B5_4A32_D192_ED03);
        for _ in 0..200_000 {
            let mut text = String::from("\"r\" ");
            for _ in 0..random.until(18) {
                text.push_str(random.chooses(PIECES));
            }
            check(&text);
        }
    }
}
