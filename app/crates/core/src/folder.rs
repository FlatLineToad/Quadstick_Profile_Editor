//! The profiles folder: where it comes from, how it is changed and the settings file that remembers it.
//!
//! Order of decision (the first one present wins), see [`resolve_profiles_folder`]:
//!
//! 1. `--profiles <path>` on the command line ([`FolderOrigin::Argument`]);
//! 2. the environment variable `CONFIGURATOR_PROFILES` ([`FolderOrigin::Environment`]);
//! 3. what the user chose on the screen, stored in `settings.json` ([`FolderOrigin::Setting`]);
//! 4. `Documents\configurator\Profiles` ([`FolderOrigin::Default`]).
//!
//! The first two are for tests and for whoever launches the app from a shortcut: they override
//! what is chosen on the screen, and then the screen does not allow changing it ([`Core::profiles_folder`]).
//!
//! `settings.json` lives in the app's data folder, next to the backups:
//! `{"version":1,"profiles_folder":"<path>"|null}`. A file that cannot be read (broken, empty,
//! from another version) is ignored with a warning in the log and **is not touched** until the user
//! changes something: it is not overwritten with the default values.

use std::ffi::OsStr;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use profiles::{GamePlatform, ProfileStore, write_atomic};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::log::Level;
use crate::{Core, CoreError};

/// The name of the settings file inside the app's data folder.
pub const SETTINGS_FILE: &str = "settings.json";

/// The settings file as this app wrote it before its names went to English: `ajustes.json`, with the keys
/// `carpeta_perfiles` and `idioma` ([`LegacySettingsFile`]). It is only read, and only when there is no
/// `settings.json` next to it: [`read_settings`] then writes `settings.json` from it and leaves the old file where it
/// was. This constant and that struct are the only place where the old names are written.
pub const LEGACY_SETTINGS_FILE: &str = "ajustes.json";

/// What goes between the name and the date in the backup of a profile version that only the controller had
/// (`<name>.from-controller.<date>.csv`).
pub(crate) const CONTROLLER_BACKUP_ORIGIN: &str = "from-controller";

/// [`CONTROLLER_BACKUP_ORIGIN`] as it was written before the names went to English: it is recognised in the backups
/// that are already there, never written.
pub(crate) const LEGACY_CONTROLLER_BACKUP_ORIGIN: &str = "del-mando";

/// The version of the `settings.json` format that this app reads and writes.
pub const SETTINGS_VERSION: u32 = 1;

/// The largest `settings.json` can be for it to be read (with a single path, a few hundred
/// bytes): a larger file is not what the app wrote.
const MAX_SETTINGS: u64 = 64 * 1024;

/// Where the profiles folder in use comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FolderOrigin {
    /// `--profiles <path>` when opening the app.
    Argument,
    /// The environment variable `CONFIGURATOR_PROFILES`.
    Environment,
    /// The user chose it on the screen (it is in `settings.json`).
    Setting,
    /// `Documents\configurator\Profiles`.
    Default,
}

impl FolderOrigin {
    /// A line for the log: where the folder came from.
    pub(crate) fn text(self) -> &'static str {
        match self {
            Self::Argument => "set when opening the app with --profiles",
            Self::Environment => "set by the CONFIGURATOR_PROFILES variable",
            Self::Setting => "chosen in the app",
            Self::Default => "factory folder",
        }
    }

    /// The screen can change it: it is not fixed by the command line or the environment.
    pub fn can_change(self) -> bool {
        matches!(self, Self::Setting | Self::Default)
    }
}

/// The profiles folder as shown by the "Import and export" screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ProfilesFolderView {
    /// The full path, to show it whole.
    pub path: String,
    /// Where it comes from.
    pub origin: FolderOrigin,
    /// False if `--profiles` or `CONFIGURATOR_PROFILES` fix it: they override what is chosen.
    pub can_change: bool,
    /// Something the user has to know about their saved choice, as data (translations plan D-10, R6.5): that
    /// it could not be read, that it is invalid, or that it is not used now because `--profiles` or the variable
    /// override it. `None` if there is nothing to say.
    pub notice: Option<FolderNotice>,
}

/// What the folder section tells the user about their saved choice, as a code and its parameters: the
/// screen writes the sentence. In JSON, `{"code": "invalid", "path": …, "reason": {"code": …}, "default_used": true}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum FolderNotice {
    /// The saved choice could not be read (a broken settings file, or one from another version).
    /// `default_used`: the factory folder is used instead (nothing else fixes it).
    Unreadable { default_used: bool },
    /// The saved choice has a path that cannot be used, and why.
    Invalid {
        path: String,
        reason: FolderReason,
        default_used: bool,
    },
    /// The saved choice is valid but not used now: whoever installed the app fixed another folder.
    NotUsed { path: String },
}

/// Why a profiles folder cannot be used or changed, as data for the screen ([`crate::error::ErrorCause::Folder`],
/// translations plan D-10). The [`fmt::Display`] text, in English, is for the log (the saved-choice notice travels
/// as data, [`FolderNotice`]). In JSON, `{"code": "network_path"}`, with its parameters next to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "code", rename_all = "snake_case")]
#[ts(export)]
pub enum FolderReason {
    /// The path carries characters the app cannot save (not Unicode).
    BadChars,
    /// No folder was chosen (an empty path).
    NoneChosen,
    /// A network folder (`\\server\folder`): not supported yet.
    NetworkPath,
    /// Not a complete path from the drive letter.
    NotAbsolute,
    /// A `:` where it does not belong (it would write to an NTFS alternate stream).
    ColonMisplaced,
    /// There is something at that path and it is not a folder. `path` is the one the person chose.
    NotAFolder { path: String },
    /// The folder is inside the app's backups folder.
    InsideBackups,
    /// The folder cannot be written to. `detail` is the operating system's text, untranslated: not shown.
    NotWritable { detail: String },
    /// `--profiles` or `CONFIGURATOR_PROFILES` fix it: it cannot be changed from the screen.
    FixedByInstaller,
    /// A "Save" was interrupted and it is not yet known whether the controller did it.
    PendingSaveUnknown,
    /// The PC copy is stale and could not be written to the current folder. `file` is the profile's file (`None`: "what
    /// was saved last"); `detail`, the error's text without the PC's paths: for the log, not shown.
    PcCopyOutdated {
        #[ts(optional)]
        #[serde(skip_serializing_if = "Option::is_none")]
        file: Option<String>,
        detail: String,
    },
}

impl fmt::Display for FolderReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BadChars => f.write_str("the path has characters the app cannot save"),
            Self::NoneChosen => f.write_str("no folder has been chosen"),
            Self::NetworkPath => f.write_str(
                "network folders (\\\\server\\folder) are not supported yet: choose a folder on a PC disk",
            ),
            Self::NotAbsolute => f.write_str(
                "the path must be complete, starting at the drive letter (for example C:\\Profiles)",
            ),
            Self::ColonMisplaced => f.write_str(
                "the path has a \":\" where it cannot go (it is not used after the drive letter)",
            ),
            Self::NotAFolder { path } => write!(f, "{path} is not a folder"),
            Self::InsideBackups => f.write_str(
                "that folder cannot be inside the app's backups folder",
            ),
            Self::NotWritable { detail } => {
                write!(f, "cannot write to that folder: {detail}")
            }
            Self::FixedByInstaller => f.write_str(
                "the profiles folder was set by whoever installed the app: it cannot be changed from here",
            ),
            Self::PendingSaveUnknown => f.write_str(
                "a save was interrupted halfway and it is not yet known whether the controller completed it. To change the folder, connect the controller (that checks it) or close and reopen the app (which does not remember that interrupted save); otherwise the profile could end up in the new folder",
            ),
            Self::PcCopyOutdated { file, detail } => {
                let what = file.as_deref().unwrap_or("the last thing saved");
                write!(
                    f,
                    "the PC copy of {what} is out of date: the controller stores it but it could not be written to the current profiles folder ({detail}). Fix that folder and try again, or close and reopen the app (what the controller stores is kept, but the app forgets this copy); if the folder were changed now, the copy would end up in the new folder"
                )
            }
        }
    }
}

/// What a folder is called (its last component), for the log: never its full path, which carries the
/// Windows user name. A root with no name (`C:\`) is called "the profiles folder".
pub(crate) fn folder_name(folder: &Path) -> String {
    folder.file_name().map_or_else(
        || "the profiles folder".to_owned(),
        |n| n.to_string_lossy().into_owned(),
    )
}

/// Are they the same folder? If both exist, what the system says is compared ([`fs::canonicalize`]:
/// it resolves case, `..`, trailing slashes, `/` and links); if either does not exist, the paths are
/// compared component by component ignoring case (Windows). This way "D:\Mine\" and "d:/mine" are not
/// two folders. It is the same comparison for "is it the folder already in use?" when changing it and for
/// "is the saved choice the one in use?" when warning.
pub(crate) fn same_folder(a: &Path, b: &Path) -> bool {
    if let (Ok(a), Ok(b)) = (fs::canonicalize(a), fs::canonicalize(b)) {
        return a == b;
    }
    let components = |p: &Path| -> Vec<String> {
        p.components()
            .map(|c| {
                let t = c.as_os_str().to_string_lossy();
                if cfg!(windows) {
                    t.to_lowercase()
                } else {
                    t.into_owned()
                }
            })
            .collect()
    };
    components(a) == components(b)
}

/// What is known about the folder the user chose on another occasion (`settings.json`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SavedChoice {
    /// There is none: there is no file, or no folder was chosen.
    NoChoice,
    /// There is one and it is usable ([`check_shape`]).
    Valid(PathBuf),
    /// There is a path and it is unusable (relative, a network one, with `:` where it does not belong…): it is ignored.
    Invalid { path: PathBuf, reason: FolderReason },
    /// `settings.json` could not be read (broken, empty, from another version): it is ignored entirely.
    Unreadable,
}

impl SavedChoice {
    /// What can be used from what reading `settings.json` gave: a saved path that does not pass
    /// [`check_shape`] is not used (a relative path would be interpreted from wherever the
    /// app is launched, and one with `:` would write to an NTFS alternate stream).
    pub fn from(reading: &SettingsRead) -> Self {
        match reading {
            SettingsRead::Absent => Self::NoChoice,
            SettingsRead::Ignored(_) => Self::Unreadable,
            SettingsRead::Loaded(a) => match &a.profiles_folder {
                None => Self::NoChoice,
                Some(path) => match check_shape(path) {
                    Ok(()) => Self::Valid(path.clone()),
                    Err(reason) => Self::Invalid {
                        path: path.clone(),
                        reason,
                    },
                },
            },
        }
    }

    /// The chosen folder, if usable.
    pub fn path(&self) -> Option<&Path> {
        match self {
            Self::Valid(path) => Some(path),
            _ => None,
        }
    }

    /// The log line when the saved choice has a path that cannot be used.
    /// `None` in the other cases (an unreadable `settings.json` is already reported by [`read_settings`]).
    pub fn log_notice(&self) -> Option<String> {
        match self {
            // Only the name: the window shows the log and it is copied when asking for help, and the path carries the
            // Windows user name. (The "Profiles folder" section, where it is chosen, does show the path.)
            Self::Invalid { path, reason } => Some(format!(
                "the folder chosen in the settings ({}) is not valid and is ignored: {reason}",
                folder_name(path)
            )),
            _ => None,
        }
    }

    /// What the folder section tells the user about their saved choice, given the folder
    /// actually in use (`in_use`, which comes from `origin`). `None` if there is nothing to say.
    pub fn notice(&self, origin: FolderOrigin, in_use: &Path) -> Option<FolderNotice> {
        let default_used = matches!(origin, FolderOrigin::Default);
        match self {
            Self::NoChoice => None,
            Self::Unreadable => Some(FolderNotice::Unreadable { default_used }),
            Self::Invalid { path, reason } => Some(FolderNotice::Invalid {
                path: path.display().to_string(),
                reason: reason.clone(),
                default_used,
            }),
            Self::Valid(path) => {
                // What the person sees does not name the argument or the environment variable: that is for whoever installs the
                // app and stays in the log and in the diagnostics report (`FolderOrigin::text`).
                match origin {
                    FolderOrigin::Argument | FolderOrigin::Environment => {}
                    FolderOrigin::Setting | FolderOrigin::Default => return None,
                }
                (!same_folder(path, in_use)).then(|| FolderNotice::NotUsed {
                    path: path.display().to_string(),
                })
            }
        }
    }
}

/// What the app remembers from one time to the next: the profiles folder, the interface language and the platform
/// chosen last.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Settings {
    /// The folder the user chose, or `None` if none was chosen.
    pub profiles_folder: Option<PathBuf>,
    /// The interface language the user chose (a code such as `es`), or `None` to follow the system's. The core does
    /// not check it against the app's languages (the interface does, translations plan §3.1): a code from a newer
    /// app is kept as it is, and writing the folder does not lose it.
    pub language: Option<String>,
    /// The platform chosen last on creating or importing a profile, or changed on editing its data, which the next
    /// one starts from; `None` if none was chosen yet, or if the file holds one this app does not know.
    pub last_platform: Option<GamePlatform>,
}

/// The longest language code that is saved: a BCP 47 tag fits with room (`zh-Hant-TW` is 10).
const MAX_LANGUAGE_CODE: usize = 35;

/// Whether `code` has the shape of a language code (`es`, `pt-BR`): ASCII letters, digits and `-`, from 1 to 35
/// characters. Whether the app has that language is decided by the interface.
pub fn is_language_code_shape(code: &str) -> bool {
    !code.is_empty()
        && code.len() <= MAX_LANGUAGE_CODE
        && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// The language the app starts in, as the interface needs it to choose (translations plan §3.1): what the launch
/// asked for (`--language`, otherwise `CONFIGURATOR_LANGUAGE`) and what `settings.json` holds. The interface applies the
/// order (argument, saved, system, `en`), because it is the one that knows which languages exist.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct InitialLanguage {
    /// `--language <code>`, otherwise `CONFIGURATOR_LANGUAGE`; `None` if neither (or only spaces).
    pub argument: Option<String>,
    /// The one saved in `settings.json`; `None` if none, or if the file cannot be read.
    pub saved: Option<String>,
}

/// What reading `settings.json` gave.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SettingsRead {
    /// There is no file: the app has not saved anything yet.
    Absent,
    /// It was read.
    Loaded(Settings),
    /// There is a file but it cannot be used (broken, empty, another version). The text, in English,
    /// goes to the log. The file is not touched.
    Ignored(String),
}

/// The content of `settings.json`.
#[derive(Serialize, Deserialize)]
struct SettingsFile {
    version: u32,
    profiles_folder: Option<String>,
    /// Optional within version 1 (an app from before it reads the file and ignores it). A `Value` and not a
    /// `String`: a value that is not text is ignored without throwing away the folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    language: Option<serde_json::Value>,
    /// Optional within version 1, like `language`, and a `Value` for the same reason: a platform this app does not
    /// know (one from a newer app) is ignored without throwing away the folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_platform: Option<serde_json::Value>,
}

/// The content of [`LEGACY_SETTINGS_FILE`]: the same as [`SettingsFile`] with the old keys.
#[derive(Deserialize)]
struct LegacySettingsFile {
    version: u32,
    #[serde(rename = "carpeta_perfiles")]
    profiles_folder: Option<String>,
    #[serde(default, rename = "idioma")]
    language: Option<serde_json::Value>,
}

impl From<LegacySettingsFile> for SettingsFile {
    fn from(old: LegacySettingsFile) -> Self {
        Self {
            version: old.version,
            profiles_folder: old.profiles_folder,
            language: old.language,
            // The old file is from before the platform existed.
            last_platform: None,
        }
    }
}

/// A path from the command line or the environment, ready to use: without extra spaces or surrounding
/// quotes (in `cmd`, `set X="C:\a folder"` keeps the quotes), or `None` if it is left empty.
/// A path that is not Unicode (possible on Windows) is accepted as is.
pub fn non_empty_value(value: &OsStr) -> Option<PathBuf> {
    let Some(text) = value.to_str() else {
        return Some(PathBuf::from(value));
    };
    let clean = text.trim().trim_matches('"').trim();
    (!clean.is_empty()).then(|| PathBuf::from(clean))
}

/// Which profiles folder is used: the `--profiles` argument's, otherwise the variable
/// `CONFIGURATOR_PROFILES`'s, otherwise the one saved in the settings, and otherwise `default_value`. An empty value or
/// one of only spaces is ignored and falls through to the next.
pub fn resolve_profiles_folder(
    arg: Option<&OsStr>,
    env: Option<&OsStr>,
    setting: Option<&Path>,
    default_value: &Path,
) -> (PathBuf, FolderOrigin) {
    if let Some(path) = arg.and_then(non_empty_value) {
        return (path, FolderOrigin::Argument);
    }
    if let Some(path) = env.and_then(non_empty_value) {
        return (path, FolderOrigin::Environment);
    }
    if let Some(path) = setting.and_then(|p| non_empty_value(p.as_os_str())) {
        return (path, FolderOrigin::Setting);
    }
    (default_value.to_owned(), FolderOrigin::Default)
}

/// Reads `settings.json`. A file that cannot be used is not touched.
///
/// If `path` does not exist and there is an `ajustes.json` next to it ([`LEGACY_SETTINGS_FILE`], what this app wrote
/// before), that one is read instead; when it can be used, `path` is written from it (best effort) and the old file
/// stays where it was. That is the only thing this function writes.
pub fn read_settings(path: &Path) -> SettingsRead {
    match read_settings_file(path, SETTINGS_FILE, |bytes| {
        serde_json::from_slice::<SettingsFile>(bytes)
    }) {
        SettingsRead::Absent => {}
        read => return read,
    }
    let legacy = path.with_file_name(LEGACY_SETTINGS_FILE);
    if legacy == path {
        return SettingsRead::Absent;
    }
    let read = read_settings_file(&legacy, LEGACY_SETTINGS_FILE, |bytes| {
        serde_json::from_slice::<LegacySettingsFile>(bytes).map(SettingsFile::from)
    });
    if let SettingsRead::Loaded(settings) = &read {
        // Best effort: if it cannot be written now, the old file is read again next time.
        let _ = write_settings(path, settings);
    }
    read
}

/// Reads the settings file at `path`, which is called `name` in the notices and is parsed with `parse`.
fn read_settings_file(
    path: &Path,
    name: &str,
    parse: impl FnOnce(&[u8]) -> serde_json::Result<SettingsFile>,
) -> SettingsRead {
    let not_read = |reason: String| {
        SettingsRead::Ignored(format!(
            "the saved settings ({name}) cannot be used and are ignored: {reason}"
        ))
    };
    match fs::metadata(path) {
        Ok(m) if m.len() > MAX_SETTINGS => {
            return not_read("the file is too big".into());
        }
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => return SettingsRead::Absent,
        Err(e) => return not_read(e.to_string()),
    }
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return SettingsRead::Absent,
        Err(e) => return not_read(e.to_string()),
    };
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return not_read("the file is empty".into());
    }
    let file: SettingsFile = match parse(bytes) {
        Ok(f) => f,
        Err(e) => return not_read(format!("not valid JSON ({e})")),
    };
    if file.version != SETTINGS_VERSION {
        return not_read(format!(
            "it is version {} and this app reads {SETTINGS_VERSION}",
            file.version
        ));
    }
    SettingsRead::Loaded(Settings {
        profiles_folder: file
            .profiles_folder
            .as_deref()
            .and_then(|t| non_empty_value(OsStr::new(t))),
        language: file
            .language
            .as_ref()
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_owned),
        last_platform: file
            .last_platform
            .and_then(|v| serde_json::from_value::<GamePlatform>(v).ok()),
    })
}

/// Changes one thing in `settings.json` and keeps the rest as it was: what the file holds is read, `change` is
/// applied and it is written. A file that is missing or cannot be read starts from nothing (as writing the folder did
/// before the language existed).
pub fn update_settings(path: &Path, change: impl FnOnce(&mut Settings)) -> io::Result<()> {
    let mut settings = match read_settings(path) {
        SettingsRead::Loaded(a) => a,
        SettingsRead::Absent | SettingsRead::Ignored(_) => Settings::default(),
    };
    change(&mut settings);
    write_settings(path, &settings)
}

/// Writes `settings.json` so that it is never seen half-written (a `.tmp` next to it, which is checked and
/// renamed over it). Creates the data folder if it does not exist.
pub fn write_settings(path: &Path, settings: &Settings) -> io::Result<()> {
    let profiles_folder = match &settings.profiles_folder {
        None => None,
        Some(p) => Some(
            p.to_str()
                .ok_or_else(|| {
                    io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "the path has characters that cannot be saved in the settings",
                    )
                })?
                .to_owned(),
        ),
    };
    let last_platform = settings
        .last_platform
        .map(serde_json::to_value)
        .transpose()
        .map_err(io::Error::other)?;
    let mut text = serde_json::to_string_pretty(&SettingsFile {
        version: SETTINGS_VERSION,
        profiles_folder,
        language: settings.language.clone().map(serde_json::Value::String),
        last_platform,
    })
    .map_err(io::Error::other)?;
    text.push('\n');
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    write_atomic(path, text.as_bytes())
}

/// The path rules that do not need to look at the disk: complete, on a PC drive and without `:`
/// where it does not belong. `Err` carries the reason. (v1: Windows, which is where it is used.)
pub fn check_shape(path: &Path) -> Result<(), FolderReason> {
    let Some(text) = path.to_str() else {
        return Err(FolderReason::BadChars);
    };
    if text.trim().is_empty() {
        return Err(FolderReason::NoneChosen);
    }
    if text.starts_with("\\\\") || text.starts_with("//") {
        return Err(FolderReason::NetworkPath);
    }
    if !path.is_absolute() {
        return Err(FolderReason::NotAbsolute);
    }
    // `C:\folder` carries a `:` and is fine; another one (`C:\file:stream`) would write to an NTFS alternate
    // stream, not to a folder.
    let b = text.as_bytes();
    let rest = if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        &text[2..]
    } else {
        text
    };
    if rest.contains(':') {
        return Err(FolderReason::ColonMisplaced);
    }
    Ok(())
}

/// Leaves the folder ready to save profiles, or says why it is not valid: it creates it if it does not exist,
/// checks that it is a folder and that it can be written to (creating and deleting a test
/// file), and that it is not inside the backups folder.
fn prepare_folder(new_one: &Path, backups: &Path) -> Result<(), CoreError> {
    check_shape(new_one).map_err(CoreError::Folder)?;
    if new_one.exists() && !new_one.is_dir() {
        return Err(CoreError::Folder(FolderReason::NotAFolder {
            path: new_one.display().to_string(),
        }));
    }
    fs::create_dir_all(new_one)?;
    fs::create_dir_all(backups)?;
    if fs::canonicalize(new_one)?.starts_with(fs::canonicalize(backups)?) {
        return Err(CoreError::Folder(FolderReason::InsideBackups));
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let test = new_one.join(format!(
        ".configurator-probe-{}-{stamp}.tmp",
        std::process::id()
    ));
    let not_written = |e: io::Error| {
        CoreError::Folder(FolderReason::NotWritable {
            detail: e.to_string(),
        })
    };
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&test)
        .map_err(not_written)?;
    let written = f.write_all(b"probe").and_then(|()| f.sync_all());
    drop(f);
    let deleted = fs::remove_file(&test);
    written.map_err(not_written)?;
    deleted.map_err(not_written)
}

impl Core {
    /// The profiles folder in use, where it comes from and whether the screen can change it.
    pub fn profiles_folder(&self) -> ProfilesFolderView {
        ProfilesFolderView {
            path: self.paths.profiles.to_string_lossy().into_owned(),
            origin: self.paths.profiles_origin,
            can_change: self.paths.profiles_origin.can_change(),
            notice: self.paths.folder_notice.clone(),
        }
    }

    /// Starts saving profiles in another folder, and remembers it for next time
    /// (`settings.json`). The profiles in the previous folder **are neither moved nor deleted**: each
    /// folder has its own index.
    ///
    /// - With an interrupted "Save" not yet resolved (it is resolved on reconnecting the controller,
    ///   and it would be written to the folder of that moment): [`CoreError::Folder`]; nothing is changed.
    /// - With a stale PC copy (the controller holds something that could not be written to the current
    ///   folder: [`Core::pc_copy_stale`]): writing it is tried **first** and, if it still cannot
    ///   be done, [`CoreError::Folder`]; nothing is changed. If it were changed, the retry would
    ///   write it to the new folder (or never could) and saving another profile would get stuck.
    /// - With unsaved changes: [`CoreError::PendingChanges`]; nothing is changed.
    /// - If `--profiles` or `CONFIGURATOR_PROFILES` fix it: [`CoreError::Folder`].
    /// - A folder that is not valid (not a folder, cannot be written to, is inside the
    ///   backups, is a network one…) or an `index.json` that cannot be read: error, and everything stays as it was
    ///   (the open profile too).
    /// - If it goes well, the open profile is closed (with no changes, so the controller has nothing to
    ///   return) and the log records it. Choosing the folder already in use just leaves it as chosen.
    pub fn change_profiles_folder(
        &mut self,
        new_one: &Path,
    ) -> Result<ProfilesFolderView, CoreError> {
        if !self.paths.profiles_origin.can_change() {
            // The person sees this: without the argument or the environment variable, which stay in the log.
            return Err(CoreError::Folder(FolderReason::FixedByInstaller));
        }
        if self.pending.is_some() {
            return Err(CoreError::Folder(FolderReason::PendingSaveUnknown));
        }
        // What the controller holds and the PC does not have is written to the current folder, before leaving it.
        if let Err(e) = self.retry_pending_copy() {
            let file = self.pending_pc_copy.as_ref().map(|p| p.description());
            // No paths: the text goes to the log, which is copied when asking for help, and must not carry the Windows
            // user name.
            let detail = self.without_pc_paths(&e.to_string());
            return Err(CoreError::Folder(FolderReason::PcCopyOutdated {
                file,
                detail,
            }));
        }
        if self.has_changes() {
            return Err(CoreError::PendingChanges);
        }
        prepare_folder(new_one, &self.paths.backups)?;
        // If the current folder no longer exists (a disk that is not there), it cannot be the same one (the new one
        // has just been created): it is left.
        let the_same = same_folder(new_one, &self.paths.profiles);
        // Open the store before touching anything: a broken `index.json` does not leave the change half done.
        let store = if the_same {
            None
        } else {
            Some(ProfileStore::open(new_one, &self.paths.backups)?)
        };
        // The only thing left to do that can fail is remembering the choice: if it fails, nothing has been
        // touched. From there on only memory is changed, all at once and with nothing that can
        // fail, so what is saved on disk and what is in memory cannot drift apart.
        // The rest of the file (the language) stays as it was.
        if let Some(settings) = &self.paths.settings {
            update_settings(settings, |a| a.profiles_folder = Some(new_one.to_owned()))?;
        }
        if let Some(store) = store {
            // The open profile is closed. `close()` is not called: there are no changes here (it was
            // checked above), so there is nothing to do with the controller and it cannot fail.
            debug_assert!(!self.has_changes());
            self.open_profile = None;
            self.store = Some(store);
            new_one.clone_into(&mut self.paths.profiles);
        }
        self.paths.profiles_origin = FolderOrigin::Setting;
        // What was said about the earlier choice (unreadable, invalid) no longer counts: another one has just been chosen
        // and saved.
        self.paths.folder_notice = None;
        self.record(
            Level::Info,
            format!("profiles folder: {}", folder_name(new_one)),
        );
        Ok(self.profiles_folder())
    }

    /// The interface language saved in `settings.json`, read now (so a [`Core::set_language`] is seen at once).
    /// `None` if none is saved, if the file cannot be read (that is already in the log at startup) or if no settings
    /// are saved (the tests).
    pub fn saved_language(&self) -> Option<String> {
        match read_settings(self.paths.settings.as_ref()?) {
            SettingsRead::Loaded(a) => a.language,
            SettingsRead::Absent | SettingsRead::Ignored(_) => None,
        }
    }

    /// The platform chosen last ([`Settings::last_platform`]), read now from `settings.json`, for the profile data
    /// dialog to start from it. `None` if none is saved, if the file cannot be read or if no settings are saved (the
    /// tests).
    pub fn last_platform(&self) -> Option<GamePlatform> {
        match read_settings(self.paths.settings.as_ref()?) {
            SettingsRead::Loaded(a) => a.last_platform,
            SettingsRead::Absent | SettingsRead::Ignored(_) => None,
        }
    }

    /// Remembers the interface language for next time (`None`: follow the system's). The rest of `settings.json`
    /// (the folder) stays as it was. A code without the shape of one ([`is_language_code_shape`]) is rejected
    /// and nothing is written. With no settings saved (the tests), it only goes to the log.
    pub fn set_language(&mut self, code: Option<&str>) -> Result<(), CoreError> {
        let code = code.map(str::trim).filter(|c| !c.is_empty());
        if let Some(c) = code
            && !is_language_code_shape(c)
        {
            return Err(CoreError::Io(io::Error::new(
                io::ErrorKind::InvalidInput,
                "the interface language code is not valid",
            )));
        }
        if let Some(settings) = &self.paths.settings {
            update_settings(settings, |a| a.language = code.map(str::to_owned))?;
        }
        self.record(
            Level::Info,
            match code {
                Some(c) => format!("interface language: {c}"),
                None => "interface language: the system's".to_owned(),
            },
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;

    use super::*;

    fn os(t: &str) -> OsString {
        OsString::from(t)
    }

    // ------------------------------------------------------------------ non_empty_value

    #[test]
    fn an_empty_or_blank_value_is_not_a_path() {
        for v in ["", " ", "   ", "\t", " \t \r\n", "\"\"", " \" \" "] {
            assert_eq!(non_empty_value(OsStr::new(v)), None, "{v:?}");
        }
    }

    #[test]
    fn a_value_is_cleaned_of_spaces_and_quotes() {
        assert_eq!(
            non_empty_value(OsStr::new("  C:\\My profiles  ")),
            Some(PathBuf::from("C:\\My profiles"))
        );
        // `set X="C:\a folder"` in cmd keeps the quotes.
        assert_eq!(
            non_empty_value(OsStr::new("\"C:\\a folder\"")),
            Some(PathBuf::from("C:\\a folder"))
        );
        assert_eq!(
            non_empty_value(OsStr::new("C:\\a")),
            Some(PathBuf::from("C:\\a"))
        );
    }

    /// A path that is not Unicode (possible on Windows) is neither discarded nor panics.
    #[test]
    fn a_non_unicode_path_is_accepted_as_is() {
        #[cfg(windows)]
        let odd = {
            use std::os::windows::ffi::OsStringExt;
            OsString::from_wide(&[0x43, 0x3A, 0x5C, 0xD800, 0x62])
        };
        #[cfg(not(windows))]
        let odd = {
            use std::os::unix::ffi::OsStringExt;
            OsString::from_vec(vec![0x2F, 0xFF, 0x62])
        };
        assert_eq!(non_empty_value(&odd), Some(PathBuf::from(&odd)));
    }

    // ------------------------------------------------------ resolve_profiles_folder

    const DEFAULT_FOLDER: &str = "C:\\Docs\\configurator\\Profiles";

    fn resolve(
        arg: Option<&str>,
        env: Option<&str>,
        setting: Option<&str>,
    ) -> (PathBuf, FolderOrigin) {
        let (arg, env) = (arg.map(os), env.map(os));
        resolve_profiles_folder(
            arg.as_deref(),
            env.as_deref(),
            setting.map(Path::new),
            Path::new(DEFAULT_FOLDER),
        )
    }

    #[test]
    fn with_nothing_set_the_default_folder_is_used() {
        assert_eq!(
            resolve(None, None, None),
            (PathBuf::from(DEFAULT_FOLDER), FolderOrigin::Default)
        );
    }

    #[test]
    fn the_setting_wins_over_the_default() {
        assert_eq!(
            resolve(None, None, Some("D:\\Mine")),
            (PathBuf::from("D:\\Mine"), FolderOrigin::Setting)
        );
    }

    #[test]
    fn the_environment_wins_over_the_setting() {
        assert_eq!(
            resolve(None, Some("E:\\Environment"), Some("D:\\Mine")),
            (PathBuf::from("E:\\Environment"), FolderOrigin::Environment)
        );
    }

    #[test]
    fn the_argument_wins_over_everything() {
        assert_eq!(
            resolve(Some("F:\\Arg"), Some("E:\\Environment"), Some("D:\\Mine")),
            (PathBuf::from("F:\\Arg"), FolderOrigin::Argument)
        );
        assert_eq!(
            resolve(Some("F:\\Arg"), None, None),
            (PathBuf::from("F:\\Arg"), FolderOrigin::Argument)
        );
    }

    #[test]
    fn an_empty_value_is_ignored_and_falls_through_to_the_next() {
        for empty in ["", "  ", "\t", "\"\""] {
            assert_eq!(
                resolve(Some(empty), Some("E:\\Environment"), Some("D:\\Mine")),
                (PathBuf::from("E:\\Environment"), FolderOrigin::Environment),
                "argument {empty:?}"
            );
            assert_eq!(
                resolve(Some(empty), Some(empty), Some("D:\\Mine")),
                (PathBuf::from("D:\\Mine"), FolderOrigin::Setting),
                "argument and environment {empty:?}"
            );
            assert_eq!(
                resolve(Some(empty), Some(empty), Some(empty)),
                (PathBuf::from(DEFAULT_FOLDER), FolderOrigin::Default),
                "everything {empty:?}"
            );
        }
    }

    #[test]
    fn the_resolved_path_has_no_spaces_or_quotes() {
        assert_eq!(
            resolve(Some(" \"F:\\Arg with spaces\" "), None, None),
            (PathBuf::from("F:\\Arg with spaces"), FolderOrigin::Argument)
        );
    }

    #[test]
    fn only_the_setting_and_the_default_can_be_changed_from_the_screen() {
        assert!(FolderOrigin::Setting.can_change());
        assert!(FolderOrigin::Default.can_change());
        assert!(!FolderOrigin::Argument.can_change());
        assert!(!FolderOrigin::Environment.can_change());
    }

    #[test]
    fn the_origin_reaches_the_ui_with_its_name() {
        let v = ProfilesFolderView {
            path: "C:\\x".into(),
            origin: FolderOrigin::Environment,
            can_change: false,
            notice: None,
        };
        assert_eq!(
            serde_json::to_value(&v).unwrap(),
            serde_json::json!({"path": "C:\\x", "origin": "environment", "can_change": false, "notice": null})
        );
        let v = ProfilesFolderView {
            notice: Some(FolderNotice::Invalid {
                path: "Profiles".into(),
                reason: FolderReason::NotAbsolute,
                default_used: true,
            }),
            ..v
        };
        assert_eq!(
            serde_json::to_value(&v).unwrap()["notice"],
            serde_json::json!({"code": "invalid", "path": "Profiles", "reason": {"code": "not_absolute"}, "default_used": true})
        );
    }

    // ------------------------------------------------------------------ settings.json

    fn read(tmp: &tempfile::TempDir, bytes: &[u8]) -> SettingsRead {
        let path = tmp.path().join(SETTINGS_FILE);
        fs::write(&path, bytes).unwrap();
        read_settings(&path)
    }

    fn reason(l: SettingsRead) -> String {
        match l {
            SettingsRead::Ignored(t) => t,
            other => panic!("it should have been ignored: {other:?}"),
        }
    }

    #[test]
    fn without_a_file_there_are_no_settings() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            read_settings(&tmp.path().join(SETTINGS_FILE)),
            SettingsRead::Absent
        );
    }

    #[test]
    fn settings_are_written_and_read() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("data").join(SETTINGS_FILE);
        let a = Settings {
            profiles_folder: Some(PathBuf::from("D:\\My profiles")),
            language: None,
            last_platform: None,
        };
        // Creates the data folder if it does not exist.
        write_settings(&path, &a).unwrap();
        assert_eq!(read_settings(&path), SettingsRead::Loaded(a));
        // And with no folder chosen.
        write_settings(&path, &Settings::default()).unwrap();
        assert_eq!(
            read_settings(&path),
            SettingsRead::Loaded(Settings::default())
        );
    }

    #[test]
    fn the_file_has_the_documented_shape() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        write_settings(
            &path,
            &Settings {
                profiles_folder: Some(PathBuf::from("D:\\P")),
                language: None,
                last_platform: None,
            },
        )
        .unwrap();
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"version": 1, "profiles_folder": "D:\\P"})
        );
        write_settings(&path, &Settings::default()).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"version": 1, "profiles_folder": null})
        );
    }

    #[test]
    fn a_path_with_accents_and_unicode_comes_back_the_same() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        let a = Settings {
            profiles_folder: Some(PathBuf::from("D:\\Música y Ñandú ✓ 日本\\Perfiles")),
            language: None,
            last_platform: None,
        };
        write_settings(&path, &a).unwrap();
        assert_eq!(read_settings(&path), SettingsRead::Loaded(a));
        // And it is in UTF-8 unescaped: it can be opened with an editor.
        assert!(
            fs::read_to_string(&path)
                .unwrap()
                .contains("Música y Ñandú ✓ 日本")
        );
    }

    #[test]
    fn writing_leaves_no_temporary_files() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        write_settings(&path, &Settings::default()).unwrap();
        write_settings(&path, &Settings::default()).unwrap();
        let names: Vec<String> = fs::read_dir(tmp.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, [SETTINGS_FILE]);
    }

    #[test]
    fn writing_to_an_impossible_place_fails_and_leaves_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        // The data "directory" is a file.
        let file = tmp.path().join("not_a_folder");
        fs::write(&file, b"x").unwrap();
        assert!(write_settings(&file.join(SETTINGS_FILE), &Settings::default()).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"x");
    }

    // ------------------------------------------------------- the language (translations plan P1)

    #[test]
    fn the_language_is_written_and_read() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        let a = Settings {
            profiles_folder: Some(PathBuf::from("D:\\P")),
            language: Some("es".into()),
            last_platform: None,
        };
        write_settings(&path, &a).unwrap();
        assert_eq!(read_settings(&path), SettingsRead::Loaded(a));
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"version": 1, "profiles_folder": "D:\\P", "language": "es"})
        );
    }

    #[test]
    fn without_a_language_the_file_has_no_field_and_stays_at_version_1() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        write_settings(&path, &Settings::default()).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"version": 1, "profiles_folder": null})
        );
        // A file from before the language: it is read with no language.
        assert_eq!(
            read(&tmp, br#"{"version":1,"profiles_folder":"D:\\P"}"#),
            SettingsRead::Loaded(Settings {
                profiles_folder: Some(PathBuf::from("D:\\P")),
                language: None,
                last_platform: None,
            })
        );
    }

    /// An app from before the language reads its `SettingsFile` (without `language` and without
    /// `deny_unknown_fields`): the new file has to keep being read by it, folder included.
    #[test]
    fn an_earlier_app_reads_the_file_with_a_language() {
        #[derive(Deserialize)]
        struct PreviousFile {
            version: u32,
            profiles_folder: Option<String>,
        }
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        write_settings(
            &path,
            &Settings {
                profiles_folder: Some(PathBuf::from("D:\\P")),
                language: Some("es".into()),
                last_platform: None,
            },
        )
        .unwrap();
        let old: PreviousFile = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(old.version, SETTINGS_VERSION);
        assert_eq!(old.profiles_folder.as_deref(), Some("D:\\P"));
    }

    #[test]
    fn a_language_that_is_not_text_or_is_empty_is_ignored_and_the_folder_stays() {
        let tmp = tempfile::tempdir().unwrap();
        for language in ["5", "null", "\"\"", "\"   \"", "[\"es\"]", "{\"a\":1}"] {
            let text =
                format!(r#"{{"version":1,"profiles_folder":"D:\\P","language":{language}}}"#);
            assert_eq!(
                read(&tmp, text.as_bytes()),
                SettingsRead::Loaded(Settings {
                    profiles_folder: Some(PathBuf::from("D:\\P")),
                    language: None,
                    last_platform: None,
                }),
                "{language}"
            );
        }
        // With spaces around, it is read clean.
        assert_eq!(
            read(
                &tmp,
                br#"{"version":1,"profiles_folder":null,"language":" es "}"#
            ),
            SettingsRead::Loaded(Settings {
                profiles_folder: None,
                language: Some("es".into()),
                last_platform: None,
            })
        );
    }

    /// The core does not know the app's languages: a code that this app does not have (one from a newer app) is
    /// read as it is, and writing something else does not touch it. The interface is the one that ignores it.
    #[test]
    fn an_unknown_code_is_read_as_is_and_left_alone_when_the_folder_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        fs::write(
            &path,
            br#"{"version":1,"profiles_folder":null,"language":"tlh"}"#,
        )
        .unwrap();
        let SettingsRead::Loaded(a) = read_settings(&path) else {
            panic!("it has to be read")
        };
        assert_eq!(a.language.as_deref(), Some("tlh"));
        update_settings(&path, |a| a.profiles_folder = Some(PathBuf::from("D:\\Q"))).unwrap();
        assert_eq!(
            read_settings(&path),
            SettingsRead::Loaded(Settings {
                profiles_folder: Some(PathBuf::from("D:\\Q")),
                language: Some("tlh".into()),
                last_platform: None,
            })
        );
    }

    #[test]
    fn update_keeps_the_rest_and_starts_from_scratch_if_it_cannot_be_read() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("data").join(SETTINGS_FILE);
        // No file: it is created.
        update_settings(&path, |a| a.language = Some("en".into())).unwrap();
        assert_eq!(
            read_settings(&path),
            SettingsRead::Loaded(Settings {
                profiles_folder: None,
                language: Some("en".into()),
                last_platform: None,
            })
        );
        // The folder is kept when the language changes, and the other way round.
        update_settings(&path, |a| a.profiles_folder = Some(PathBuf::from("D:\\P"))).unwrap();
        update_settings(&path, |a| a.language = None).unwrap();
        assert_eq!(
            read_settings(&path),
            SettingsRead::Loaded(Settings {
                profiles_folder: Some(PathBuf::from("D:\\P")),
                language: None,
                last_platform: None,
            })
        );
        // A broken file starts from nothing (as writing the folder always did).
        fs::write(&path, b"{broken").unwrap();
        update_settings(&path, |a| a.language = Some("es".into())).unwrap();
        assert_eq!(
            read_settings(&path),
            SettingsRead::Loaded(Settings {
                profiles_folder: None,
                language: Some("es".into()),
                last_platform: None,
            })
        );
    }

    #[test]
    fn the_shape_of_a_language_code() {
        for good in ["es", "en", "pt-BR", "zh-Hant-TW", "tlh", "a"] {
            assert!(is_language_code_shape(good), "{good}");
        }
        for bad in [
            "",
            " es",
            "es_ES",
            "es/../x",
            "\u{f1}",
            "es\n",
            &"a".repeat(36),
        ] {
            assert!(!is_language_code_shape(bad), "{bad:?}");
        }
    }

    #[test]
    fn an_empty_file_is_ignored_with_a_notice() {
        let tmp = tempfile::tempdir().unwrap();
        for empty in [&b""[..], b"  \r\n"] {
            let t = reason(read(&tmp, empty));
            assert!(t.contains("empty"), "{t}");
            assert!(t.contains(SETTINGS_FILE), "{t}");
        }
    }

    #[test]
    fn a_broken_file_is_ignored_with_a_notice() {
        let tmp = tempfile::tempdir().unwrap();
        for broken in [
            &b"{"[..],
            b"this is not json",
            b"[1,2,3]",
            b"{\"version\":1,\"profiles_folder\":42}",
            b"{\"version\":\"one\",\"profiles_folder\":null}",
            b"\xFF\xFE\x00",
        ] {
            let t = reason(read(&tmp, broken));
            assert!(t.contains("are ignored"), "{t}");
        }
    }

    #[test]
    fn another_version_is_ignored_with_a_notice() {
        let tmp = tempfile::tempdir().unwrap();
        for v in [0, 2, 99] {
            let t = reason(read(
                &tmp,
                format!("{{\"version\":{v},\"profiles_folder\":\"D:\\\\x\"}}").as_bytes(),
            ));
            assert!(t.contains(&format!("version {v}")), "{t}");
            assert!(t.contains("reads 1"), "{t}");
        }
    }

    #[test]
    fn reading_an_unusable_file_does_not_touch_it() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        let broken = b"{\"version\":7,\"profiles_folder\":\"D:\\\\future\",\"other\":true}";
        fs::write(&path, broken).unwrap();
        let before = fs::metadata(&path).unwrap().modified().unwrap();
        assert!(matches!(read_settings(&path), SettingsRead::Ignored(_)));
        assert_eq!(fs::read(&path).unwrap(), broken);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), before);
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn the_byte_order_mark_and_extra_fields_are_accepted() {
        let tmp = tempfile::tempdir().unwrap();
        let mut bytes = b"\xEF\xBB\xBF".to_vec();
        bytes.extend_from_slice(
            b"{\"version\":1,\"profiles_folder\":\"D:\\\\P\",\"future\":{\"a\":1}}",
        );
        assert_eq!(
            read(&tmp, &bytes),
            SettingsRead::Loaded(Settings {
                profiles_folder: Some(PathBuf::from("D:\\P")),
                language: None,
                last_platform: None,
            })
        );
    }

    /// A hand-made file without the folder key is valid: it is "none chosen".
    #[test]
    fn without_the_folder_key_there_is_no_chosen_folder() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            read(&tmp, b"{\"version\":1}"),
            SettingsRead::Loaded(Settings::default())
        );
    }

    #[test]
    fn a_blank_folder_counts_as_none() {
        let tmp = tempfile::tempdir().unwrap();
        for blank in ["\"\"", "\"   \"", "null"] {
            assert_eq!(
                read(
                    &tmp,
                    format!("{{\"version\":1,\"profiles_folder\":{blank}}}").as_bytes()
                ),
                SettingsRead::Loaded(Settings::default()),
                "{blank}"
            );
        }
    }

    #[test]
    fn a_huge_file_is_ignored_without_reading_it() {
        let tmp = tempfile::tempdir().unwrap();
        let t = reason(read(&tmp, &vec![b' '; 70_000]));
        assert!(t.contains("too big"), "{t}");
    }

    #[test]
    fn a_non_unicode_path_cannot_be_saved() {
        #[cfg(windows)]
        let odd = {
            use std::os::windows::ffi::OsStringExt;
            PathBuf::from(OsString::from_wide(&[0x43, 0x3A, 0x5C, 0xD800]))
        };
        #[cfg(not(windows))]
        let odd = {
            use std::os::unix::ffi::OsStringExt;
            PathBuf::from(OsString::from_vec(vec![0x2F, 0xFF]))
        };
        let tmp = tempfile::tempdir().unwrap();
        let e = write_settings(
            &tmp.path().join(SETTINGS_FILE),
            &Settings {
                profiles_folder: Some(odd),
                language: None,
                last_platform: None,
            },
        )
        .unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::InvalidInput);
        assert!(!tmp.path().join(SETTINGS_FILE).exists());
    }

    // ------------------------------------------------------------------ check_shape

    fn invalid(path: &str) -> FolderReason {
        check_shape(Path::new(path)).expect_err(path)
    }

    #[test]
    fn full_paths_on_a_drive_are_valid() {
        for path in [
            "C:\\Profiles",
            "D:\\Música\\Mis perfiles",
            "C:\\Users\\ana\\OneDrive\\Documentos\\Juegos\\Mando\\Perfiles",
            "c:\\x",
        ] {
            assert_eq!(check_shape(Path::new(path)), Ok(()), "{path}");
        }
    }

    #[test]
    fn an_empty_path_is_not_valid() {
        assert_eq!(invalid(""), FolderReason::NoneChosen);
        assert_eq!(invalid("   "), FolderReason::NoneChosen);
    }

    #[test]
    fn a_relative_path_is_not_valid() {
        for path in [
            "Profiles",
            ".\\Profiles",
            "..\\Profiles",
            "C:Profiles",
            "\\Profiles",
        ] {
            assert_eq!(invalid(path), FolderReason::NotAbsolute, "{path}");
        }
    }

    #[test]
    fn a_network_folder_is_not_valid_yet() {
        for path in [
            "\\\\server\\share\\Profiles",
            "\\\\?\\C:\\Profiles",
            "\\\\.\\C:\\Profiles",
            "//server/share",
        ] {
            assert_eq!(invalid(path), FolderReason::NetworkPath, "{path}");
        }
    }

    #[test]
    fn a_colon_out_of_place_is_not_valid_alternate_streams() {
        for path in [
            "C:\\Profiles:stream",
            "C:\\file.txt:hidden",
            "C:\\a:b\\c",
            "C:\\Profiles::$DATA",
        ] {
            assert_eq!(invalid(path), FolderReason::ColonMisplaced, "{path}");
        }
    }

    // ------------------------------------------------------------- SavedChoice

    fn read_items(path: Option<&str>) -> SettingsRead {
        SettingsRead::Loaded(Settings {
            profiles_folder: path.map(PathBuf::from),
            language: None,
            last_platform: None,
        })
    }

    fn choice(path: &str) -> SavedChoice {
        SavedChoice::from(&read_items(Some(path)))
    }

    #[test]
    fn the_saved_choice_is_classified() {
        assert_eq!(
            SavedChoice::from(&SettingsRead::Absent),
            SavedChoice::NoChoice
        );
        assert_eq!(SavedChoice::from(&read_items(None)), SavedChoice::NoChoice);
        assert_eq!(
            choice("D:\\Mine"),
            SavedChoice::Valid(PathBuf::from("D:\\Mine"))
        );
        assert_eq!(
            SavedChoice::from(&SettingsRead::Ignored("broken".into())),
            SavedChoice::Unreadable
        );
    }

    /// A saved path that does not pass `check_shape` is not used: relative, a network one, with an extra `:`.
    #[test]
    fn a_saved_choice_that_is_not_valid_is_discarded_with_its_reason() {
        for bad in [
            "Profiles",
            "..\\..\\Profiles",
            "\\\\server\\share\\Profiles",
            "C:\\Profiles:stream",
            "C:Profiles",
        ] {
            let reason = check_shape(Path::new(bad)).unwrap_err();
            assert_eq!(
                choice(bad),
                SavedChoice::Invalid {
                    path: PathBuf::from(bad),
                    reason: reason.clone()
                },
                "{bad}"
            );
            assert_eq!(choice(bad).path(), None, "{bad}");
            let line = choice(bad).log_notice().unwrap();
            assert!(line.contains(&reason.to_string()), "{line}");
            // It says what the folder is called, not where it is.
            let name = Path::new(bad).file_name().unwrap().to_string_lossy();
            assert!(line.contains(&format!("({name})")), "{line}");
            assert!(name == bad || !line.contains(bad), "{line}");
        }
        let with_user = choice("\\\\server\\share\\user_ana\\Profiles");
        let line = with_user.log_notice().unwrap();
        assert!(
            line.contains("(Profiles)") && !line.contains("share") && !line.contains("user_ana"),
            "{line}"
        );
    }

    #[test]
    fn only_a_valid_choice_gives_a_folder() {
        assert_eq!(choice("D:\\Mine").path(), Some(Path::new("D:\\Mine")));
        assert_eq!(SavedChoice::NoChoice.path(), None);
        assert_eq!(SavedChoice::Unreadable.path(), None);
        // And there is no extra log line when it is usable, there is none, or the file already reported it.
        assert_eq!(choice("D:\\Mine").log_notice(), None);
        assert_eq!(SavedChoice::NoChoice.log_notice(), None);
        assert_eq!(SavedChoice::Unreadable.log_notice(), None);
    }

    /// The folder that ships with the app is called "factory", like the values the controller ships with; neither in the warning nor in the log does
    /// "default" appear.
    #[test]
    fn the_folder_the_app_ships_with_is_called_factory() {
        assert_eq!(FolderOrigin::Default.text(), "factory folder");
        for o in [
            FolderOrigin::Argument,
            FolderOrigin::Environment,
            FolderOrigin::Setting,
            FolderOrigin::Default,
        ] {
            assert!(!o.text().contains("default"), "{}", o.text());
        }
    }

    #[test]
    fn unreadable_settings_are_reported_to_the_view_with_the_factory_folder() {
        assert_eq!(
            SavedChoice::Unreadable.notice(FolderOrigin::Default, Path::new(DEFAULT_FOLDER)),
            Some(FolderNotice::Unreadable { default_used: true })
        );
        // If something else fixes the folder, it is not said that the factory one is used.
        assert_eq!(
            SavedChoice::Unreadable.notice(FolderOrigin::Argument, Path::new("F:\\Arg")),
            Some(FolderNotice::Unreadable {
                default_used: false
            })
        );
    }

    #[test]
    fn a_choice_that_is_not_valid_is_reported_with_its_path_and_reason() {
        assert_eq!(
            choice("Profiles").notice(FolderOrigin::Default, Path::new(DEFAULT_FOLDER)),
            Some(FolderNotice::Invalid {
                path: "Profiles".into(),
                reason: FolderReason::NotAbsolute,
                default_used: true,
            })
        );
        assert_eq!(
            choice("Profiles").notice(FolderOrigin::Environment, Path::new("E:\\Environment")),
            Some(FolderNotice::Invalid {
                path: "Profiles".into(),
                reason: FolderReason::NotAbsolute,
                default_used: false,
            })
        );
    }

    #[test]
    fn a_valid_choice_overridden_by_the_argument_or_the_environment_is_shown() {
        for (origin, locked) in [
            (FolderOrigin::Argument, "F:\\Arg"),
            (FolderOrigin::Environment, "E:\\Environment"),
        ] {
            assert_eq!(
                choice("D:\\Mine").notice(origin, Path::new(locked)),
                Some(FolderNotice::NotUsed {
                    path: "D:\\Mine".into()
                })
            );
        }
    }

    /// The warning the person sees does not show the command-line argument or the environment variable (that stays in the
    /// log and in the diagnostics report, which do name them: `FolderOrigin::text`).
    #[test]
    fn the_overridden_choice_notice_shows_no_arguments_or_variables() {
        for origin in [FolderOrigin::Argument, FolderOrigin::Environment] {
            let a = choice("D:\\Mine")
                .notice(origin, Path::new("F:\\Locked"))
                .unwrap();
            let a = serde_json::to_string(&a).unwrap();
            assert!(!a.contains("--profiles"), "{a}");
            assert!(!a.contains("CONFIGURATOR_PROFILES"), "{a}");
        }
        assert!(FolderOrigin::Argument.text().contains("--profiles"));
        assert!(
            FolderOrigin::Environment
                .text()
                .contains("CONFIGURATOR_PROFILES")
        );
    }

    /// The same folder written differently (case, trailing slash, `/`, an extra `.`) is not
    /// another folder: it is not warned that it "is not used".
    #[cfg(windows)]
    #[test]
    fn the_same_folder_written_another_way_gives_no_notice() {
        for another in [
            "d:\\mine",
            "D:\\MINE\\",
            "D:/Mine",
            "D:\\Mine\\.",
            "D:\\Mine\\\\",
        ] {
            for origin in [FolderOrigin::Argument, FolderOrigin::Environment] {
                assert_eq!(
                    choice("D:\\Mine").notice(origin, Path::new(another)),
                    None,
                    "{another}"
                );
            }
        }
        // And a truly different folder, yes.
        assert!(
            choice("D:\\Mine")
                .notice(FolderOrigin::Argument, Path::new("D:\\Mine2"))
                .is_some()
        );
        assert!(
            choice("D:\\Mine")
                .notice(FolderOrigin::Argument, Path::new("D:\\Mine\\Profiles"))
                .is_some()
        );
    }

    /// With the folder already created, what the system says is compared, not the text.
    #[cfg(windows)]
    #[test]
    fn the_same_existing_folder_is_recognised_even_if_written_differently() {
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("Profiles");
        fs::create_dir_all(&real).unwrap();
        let saved = tmp.path().join("PROFILES").join("");
        assert_eq!(
            SavedChoice::Valid(saved).notice(FolderOrigin::Argument, &real),
            None
        );
        // Also through a path with `..`.
        let with_dots = tmp.path().join("other").join("..").join("Profiles");
        fs::create_dir_all(tmp.path().join("other")).unwrap();
        assert!(same_folder(&with_dots, &real));
        assert!(!same_folder(&tmp.path().join("other"), &real));
    }

    #[test]
    fn if_the_choice_is_the_one_in_use_there_is_nothing_to_report() {
        assert_eq!(
            choice("D:\\Mine").notice(FolderOrigin::Argument, Path::new("D:\\Mine")),
            None
        );
        assert_eq!(
            choice("D:\\Mine").notice(FolderOrigin::Setting, Path::new("D:\\Mine")),
            None
        );
        assert_eq!(
            SavedChoice::NoChoice.notice(FolderOrigin::Default, Path::new(DEFAULT_FOLDER)),
            None
        );
        assert_eq!(
            SavedChoice::NoChoice.notice(FolderOrigin::Argument, Path::new("F:\\Arg")),
            None
        );
    }

    // ------------------------------------------------------------------ prepare_folder

    /// The kind of error and, if it is the folder's, its reason.
    fn kind_of(e: CoreError) -> (crate::CoreErrorKind, Option<FolderReason>) {
        let kind = e.kind();
        match e {
            CoreError::Folder(m) => (kind, Some(m)),
            _ => (kind, None),
        }
    }

    #[test]
    fn a_new_folder_is_created_and_leaves_no_probe_files() {
        let tmp = tempfile::tempdir().unwrap();
        let backups = tmp.path().join("backups");
        let new_one = tmp.path().join("a").join("b").join("Profiles");
        prepare_folder(&new_one, &backups).unwrap();
        assert!(new_one.is_dir());
        assert_eq!(fs::read_dir(&new_one).unwrap().count(), 0);
        // And one that already exists, with its stuff, stays the same.
        fs::write(new_one.join("a.csv"), b"x").unwrap();
        prepare_folder(&new_one, &backups).unwrap();
        assert_eq!(fs::read_dir(&new_one).unwrap().count(), 1);
    }

    #[test]
    fn a_file_is_not_a_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("profiles.txt");
        fs::write(&file, b"x").unwrap();
        let (kind, reason) =
            kind_of(prepare_folder(&file, &tmp.path().join("backups")).unwrap_err());
        assert_eq!(kind, crate::CoreErrorKind::Folder);
        assert_eq!(
            reason,
            Some(FolderReason::NotAFolder {
                path: file.display().to_string()
            })
        );
    }

    #[test]
    fn nothing_can_be_created_under_a_file() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("profiles.txt");
        fs::write(&file, b"x").unwrap();
        let e = prepare_folder(&file.join("inside"), &tmp.path().join("backups")).unwrap_err();
        assert_eq!(e.kind(), crate::CoreErrorKind::Io);
    }

    #[test]
    fn inside_the_backups_is_not_valid() {
        let tmp = tempfile::tempdir().unwrap();
        let backups = tmp.path().join("data").join("backups");
        for inside in [
            backups.clone(),
            backups.join("sub"),
            backups.join("a").join("..").join("b"),
        ] {
            let (kind, reason) = kind_of(prepare_folder(&inside, &backups).unwrap_err());
            assert_eq!(kind, crate::CoreErrorKind::Folder, "{}", inside.display());
            assert_eq!(reason, Some(FolderReason::InsideBackups));
        }
        // A sibling with a similar name is valid.
        prepare_folder(&tmp.path().join("data").join("backups-not"), &backups).unwrap();
    }

    #[test]
    fn the_shape_is_checked_before_touching_the_disk() {
        let tmp = tempfile::tempdir().unwrap();
        let e = prepare_folder(Path::new("relative"), &tmp.path().join("backups")).unwrap_err();
        assert_eq!(e.kind(), crate::CoreErrorKind::Folder);
        assert!(!Path::new("relative").exists());
    }

    // ------------------------------------------------------ the platform chosen last

    /// The platform chosen last is one more optional key of version 1: a file without it reads `None`, and remembering
    /// it keeps the folder and the language (and they keep it).
    #[test]
    fn last_platform_round_trips_and_keeps_the_rest() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        fs::write(
            &path,
            br#"{"version":1,"profiles_folder":"D:\\P","language":"es"}"#,
        )
        .unwrap();
        let SettingsRead::Loaded(a) = read_settings(&path) else {
            panic!("it has to be read")
        };
        assert_eq!(a.last_platform, None);

        update_settings(&path, |a| a.last_platform = Some(GamePlatform::Ps5)).unwrap();
        let expected = Settings {
            profiles_folder: Some(PathBuf::from("D:\\P")),
            language: Some("es".into()),
            last_platform: Some(GamePlatform::Ps5),
        };
        assert_eq!(read_settings(&path), SettingsRead::Loaded(expected));
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"version": 1, "profiles_folder": "D:\\P", "language": "es", "last_platform": "ps5"})
        );

        // Changing the language or the folder leaves it alone.
        update_settings(&path, |a| a.language = None).unwrap();
        update_settings(&path, |a| a.profiles_folder = Some(PathBuf::from("E:\\Q"))).unwrap();
        assert_eq!(
            read_settings(&path),
            SettingsRead::Loaded(Settings {
                profiles_folder: Some(PathBuf::from("E:\\Q")),
                language: None,
                last_platform: Some(GamePlatform::Ps5),
            })
        );
        // Without one, the key is not written.
        update_settings(&path, |a| a.last_platform = None).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"version": 1, "profiles_folder": "E:\\Q"})
        );
    }

    /// A platform this app does not know (one from a newer app) or a value that is not one is ignored, and the rest of
    /// the file is still read.
    #[test]
    fn a_platform_this_app_does_not_know_is_ignored_and_the_folder_stays() {
        let tmp = tempfile::tempdir().unwrap();
        for platform in ["\"ps6\"", "\"PS5\"", "5", "null", "[\"pc\"]"] {
            let text = format!(
                r#"{{"version":1,"profiles_folder":"D:\\P","language":"es","last_platform":{platform}}}"#
            );
            assert_eq!(
                read(&tmp, text.as_bytes()),
                SettingsRead::Loaded(Settings {
                    profiles_folder: Some(PathBuf::from("D:\\P")),
                    language: Some("es".into()),
                    last_platform: None,
                }),
                "{platform}"
            );
        }
        for (code, platform) in [
            ("pc", GamePlatform::Pc),
            ("ps5", GamePlatform::Ps5),
            ("switch", GamePlatform::Switch),
            ("xbox", GamePlatform::Xbox),
        ] {
            let text =
                format!(r#"{{"version":1,"profiles_folder":null,"last_platform":"{code}"}}"#);
            let SettingsRead::Loaded(a) = read(&tmp, text.as_bytes()) else {
                panic!("{code}")
            };
            assert_eq!(a.last_platform, Some(platform), "{code}");
        }
    }

    // ------------------------------------------- the settings file of before the names went to English

    /// An install from before has `ajustes.json` with the keys `carpeta_perfiles` and `idioma`: it is read, `settings.json`
    /// is written from it with the new keys, and the old file stays as it was.
    #[test]
    fn legacy_settings_are_read_once_and_written_with_the_new_names() {
        let tmp = tempfile::tempdir().unwrap();
        let old = tmp.path().join(LEGACY_SETTINGS_FILE);
        let old_bytes = br#"{"version":1,"carpeta_perfiles":"D:\\P","idioma":"es"}"#;
        fs::write(&old, old_bytes).unwrap();
        let path = tmp.path().join(SETTINGS_FILE);

        let expected = Settings {
            profiles_folder: Some(PathBuf::from("D:\\P")),
            language: Some("es".into()),
            last_platform: None,
        };
        assert_eq!(read_settings(&path), SettingsRead::Loaded(expected.clone()));
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"version": 1, "profiles_folder": "D:\\P", "language": "es"})
        );
        assert_eq!(
            fs::read(&old).unwrap(),
            old_bytes,
            "the old file is left in place"
        );

        // From then on the new file is the one that counts: the old one is not read again.
        fs::write(&old, br#"{"version":1,"carpeta_perfiles":"E:\\Other"}"#).unwrap();
        assert_eq!(read_settings(&path), SettingsRead::Loaded(expected));
    }

    /// The old file without a language (from before the language existed) migrates too.
    #[test]
    fn legacy_settings_without_language_are_read() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(
            tmp.path().join(LEGACY_SETTINGS_FILE),
            br#"{"version":1,"carpeta_perfiles":null}"#,
        )
        .unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        assert_eq!(
            read_settings(&path),
            SettingsRead::Loaded(Settings::default())
        );
        assert!(path.is_file());
    }

    /// An old file that cannot be used is reported (with its own name) and nothing is written.
    #[test]
    fn broken_legacy_settings_are_ignored_and_nothing_is_written() {
        let tmp = tempfile::tempdir().unwrap();
        let old = tmp.path().join(LEGACY_SETTINGS_FILE);
        fs::write(&old, b"{ broken").unwrap();
        let path = tmp.path().join(SETTINGS_FILE);
        let t = reason(read_settings(&path));
        assert!(
            t.contains(LEGACY_SETTINGS_FILE) && t.contains("are ignored"),
            "{t}"
        );
        assert!(!path.exists());
        assert_eq!(fs::read(&old).unwrap(), b"{ broken");
    }

    /// The new file does not take the old keys: they are only read from the old file.
    #[test]
    fn the_new_settings_file_does_not_read_the_old_keys() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            read(
                &tmp,
                br#"{"version":1,"carpeta_perfiles":"D:\\P","idioma":"es"}"#
            ),
            SettingsRead::Loaded(Settings::default())
        );
    }
}
