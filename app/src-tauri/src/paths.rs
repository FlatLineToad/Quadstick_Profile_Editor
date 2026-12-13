//! Where the app keeps its files and how that is changed with the command line and the environment.
//!
//! - The profiles, by default in `<Documents>\configurator\Profiles`: it belongs to the user, who opens it with
//!   Excel (an install from before the names went to English keeps its `<Documents>\configurador\Perfiles`: see
//!   [`default_profiles_folder`]). But **the folder is a setting** (`settings.json`, changed in «Import and export»), and
//!   `--profiles <path>` or the `CONFIGURATOR_PROFILES` variable override it: the order is in
//!   `core::resolve_profiles_folder`.
//! - The backups and `settings.json`, inside the app's data folder
//!   (Tauri's `app_data_dir`), which `--data <path>` or `CONFIGURATOR_DATA` change (the smoke test
//!   uses it so as never to touch the user's files).
//!
//! The Documents folder is not written by hand: it may be called «Documentos», be redirected to
//! OneDrive or to another disk. Whatever the system gives is used.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use app_core::{
    FolderOrigin, Paths, SETTINGS_FILE, SavedChoice, SettingsRead, non_empty_value, read_settings,
    resolve_profiles_folder,
};

/// The app's folder inside Documents. Provisional until the product has a name.
const APP_FOLDER: &str = "configurator";
const PROFILES_FOLDER: &str = "Profiles";
const BACKUPS_FOLDER: &str = "backups";

/// The names this app gave its folders before they went to English. They are only looked for, so that an existing
/// install loses nothing; nothing is created with them. This module is the only place of the crate where they are written.
mod legacy {
    /// [`super::APP_FOLDER`]: the default profiles folder was `<Documents>\configurador\Perfiles`.
    pub(super) const APP_FOLDER: &str = "configurador";
    /// [`super::PROFILES_FOLDER`].
    pub(super) const PROFILES_FOLDER: &str = "Perfiles";
    /// [`super::BACKUPS_FOLDER`], inside the app's data folder.
    pub(super) const BACKUPS_FOLDER: &str = "copias";
    /// The last part of the bundle identifier, which names the data folder the system gives
    /// (`io.gitlab.kermitlab.configurador` before, `io.gitlab.kermitlab.configurator` now).
    pub(super) const IDENTIFIER_SUFFIX: &str = "configurador";
}

/// The last part of the bundle identifier (`tauri.conf.json`), which names the data folder the system gives.
const IDENTIFIER_SUFFIX: &str = "configurator";

/// The environment variable that sets the profiles folder.
pub const ENV_PROFILES: &str = "CONFIGURATOR_PROFILES";
/// The environment variable that sets the app's data folder.
pub const ENV_DATA: &str = "CONFIGURATOR_DATA";
/// The environment variable that sets the interface language (translations plan N-1): `--language` wins over it.
pub const ENV_LANGUAGE: &str = "CONFIGURATOR_LANGUAGE";

/// What the command line and the environment ask about the folders, before having looked at them on
/// disk.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Launch {
    /// `--profiles <path>`.
    pub profiles_arg: Option<OsString>,
    /// `CONFIGURATOR_PROFILES`.
    pub profiles_env: Option<OsString>,
    /// `--data <path>`.
    pub data_arg: Option<OsString>,
    /// `CONFIGURATOR_DATA`.
    pub data_env: Option<OsString>,
    /// `--language <code>`.
    pub language_arg: Option<OsString>,
    /// `CONFIGURATOR_LANGUAGE`.
    pub language_env: Option<OsString>,
    /// `--board <name>`: the board of the simulated controller (`--simulated`).
    pub board_arg: Option<OsString>,
    /// What did not fit on the command line (an option with no path), for the log.
    pub notices: Vec<String>,
}

impl Launch {
    /// Reads `--profiles`, `--data`, `--language` and `--board` from the arguments (without the program name), in both
    /// forms `--profiles <path>` and `--profiles=<path>` (if repeated, the last one counts), and the
    /// environment variables with `environment`. An option with no path is ignored and reported: it does not take
    /// the next option as if it were a path.
    pub fn read<I, S>(args: I, environment: impl Fn(&str) -> Option<OsString>) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        let mut l = Self {
            profiles_env: environment(ENV_PROFILES),
            data_env: environment(ENV_DATA),
            language_env: environment(ENV_LANGUAGE),
            ..Self::default()
        };
        let mut args = args.into_iter().peekable();
        while let Some(a) = args.next() {
            let a = a.as_ref();
            let Some(text) = a.to_str() else { continue };
            for (option, what, target) in [
                ("--profiles", "a path", &mut l.profiles_arg),
                ("--data", "a path", &mut l.data_arg),
                ("--language", "a language code", &mut l.language_arg),
                ("--board", "a board name", &mut l.board_arg),
            ] {
                if let Some(value) = text.strip_prefix(option).and_then(|r| r.strip_prefix('=')) {
                    *target = Some(OsString::from(value));
                } else if text == option {
                    match args.peek() {
                        Some(v) if !v.as_ref().to_str().is_some_and(|t| t.starts_with("--")) => {
                            *target = args.next().map(|v| v.as_ref().to_owned());
                        }
                        _ => l
                            .notices
                            .push(format!("{option} needs {what} after it: it is ignored")),
                    }
                }
            }
        }
        l
    }
}

/// The interface language the launch asks for: `--language`, otherwise `CONFIGURATOR_LANGUAGE` (translations plan
/// §3.1, step 1). An empty value, or one of only spaces, falls through to the next. A value that is not Unicode is
/// ignored. Whether the app has that language is decided by the interface.
pub fn requested_language(l: &Launch) -> Option<String> {
    [&l.language_arg, &l.language_env]
        .into_iter()
        .flatten()
        .find_map(|v| {
            let t = v.to_str()?.trim().trim_matches('"').trim();
            (!t.is_empty()).then(|| t.to_owned())
        })
}

/// The app's data folder: `--data`, otherwise `CONFIGURATOR_DATA`, otherwise the one Tauri gives
/// (`app_data`). An empty value is ignored. A relative path is understood from where the app was launched.
pub fn resolve_data(l: &Launch, app_data: &Path) -> PathBuf {
    [&l.data_arg, &l.data_env]
        .into_iter()
        .flatten()
        .find_map(|v| non_empty_value(v))
        .map_or_else(|| app_data.to_path_buf(), |p| absolute(&p))
}

/// The full path: a relative one gets the folder the app was launched from put in front. If that cannot
/// be known, it is left as is (the core will reject it with its notice).
fn absolute(path: &Path) -> PathBuf {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

/// The core's folders from the Documents folder, the app's data folder (already
/// decided with [`resolve_data`]), the Steam installation (if any) and what the
/// launch asked for. Reads `settings.json` from the data folder; if it cannot be read, or the folder it
/// holds is not valid (relative, a network one, with an extra `:`), it is reported in the log **and on screen**
/// ([`Paths::folder_notice`]) and the rest goes on (the file is not touched). If `--profiles` or the
/// variable override a saved choice that is valid, the screen says which one it was.
pub fn paths_from(documents: &Path, app_data: &Path, steam: Option<PathBuf>, l: &Launch) -> Paths {
    let settings = app_data.join(SETTINGS_FILE);
    let mut notices = l.notices.clone();
    let reading = read_settings(&settings);
    if let SettingsRead::Ignored(notice) = &reading {
        notices.push(notice.clone());
    }
    let chosen = SavedChoice::from(&reading);
    notices.extend(chosen.log_notice());
    let default_value = default_profiles_folder(documents);
    let (profiles, origin) = resolve_profiles_folder(
        l.profiles_arg.as_deref(),
        l.profiles_env.as_deref(),
        chosen.path(),
        &default_value,
    );
    let profiles = match origin {
        FolderOrigin::Argument | FolderOrigin::Environment => absolute(&profiles),
        FolderOrigin::Setting | FolderOrigin::Default => profiles,
    };
    let folder_notice = chosen.notice(origin, &profiles);
    Paths {
        profiles,
        profiles_origin: origin,
        backups: backups_folder(app_data),
        steam,
        settings: Some(settings),
        notices,
        folder_notice,
    }
}

/// The default profiles folder: `<Documents>\configurator\Profiles`. An install from before the names went to English
/// has its profiles in `<Documents>\configurador\Perfiles`: if that folder exists and the new one does not, the old one
/// keeps being the default. The user's profiles are never moved.
pub fn default_profiles_folder(documents: &Path) -> PathBuf {
    let new = documents.join(APP_FOLDER).join(PROFILES_FOLDER);
    let old = documents
        .join(legacy::APP_FOLDER)
        .join(legacy::PROFILES_FOLDER);
    if !new.exists() && old.is_dir() {
        old
    } else {
        new
    }
}

/// The backups folder inside the app's data folder: `backups`. If it does not exist and the `copias` of before does,
/// that one is renamed once; if it cannot be renamed (something has it open), it keeps being used as it is.
pub fn backups_folder(app_data: &Path) -> PathBuf {
    let new = app_data.join(BACKUPS_FOLDER);
    let old = app_data.join(legacy::BACKUPS_FOLDER);
    if !new.exists() && old.is_dir() && std::fs::rename(&old, &new).is_err() {
        return old;
    }
    new
}

/// The data folder the system gave this app before its bundle identifier changed
/// (`…\io.gitlab.kermitlab.configurador`), from the one it gives now; `None` if the new one does not end as expected.
pub fn legacy_app_data(app_data: &Path) -> Option<PathBuf> {
    let name = app_data.file_name()?.to_str()?;
    let stem = name.strip_suffix(IDENTIFIER_SUFFIX)?;
    Some(app_data.with_file_name(format!("{stem}{}", legacy::IDENTIFIER_SUFFIX)))
}

/// Brings what the app kept in its data folder under the old bundle identifier: if `app_data` (the folder the system
/// gives now) does not exist and the old one does, its files are copied across (the old folder is left as it was).
/// Returns a line for the log when something was copied or could not be. It is only for the folder the system gives:
/// one chosen with `--data` or `CONFIGURATOR_DATA` is the caller's.
pub fn migrate_app_data(app_data: &Path) -> Option<String> {
    let old = legacy_app_data(app_data)?;
    if app_data.exists() || !old.is_dir() {
        return None;
    }
    Some(match copy_folder(&old, app_data) {
        Ok(n) => format!(
            "the app's data folder has a new name: {n} file(s) were copied from the one used before"
        ),
        Err(e) => format!(
            "the app's data folder has a new name and what the one used before held could not be copied: {e}"
        ),
    })
}

/// Copies the files of `from` (and of its folders) to `to`. Returns how many files it copied.
fn copy_folder(from: &Path, to: &Path) -> std::io::Result<usize> {
    std::fs::create_dir_all(to)?;
    let mut copied = 0;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copied += copy_folder(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), &target)?;
            copied += 1;
        }
    }
    Ok(copied)
}

/// The Documents folder in use: the one the system gives; if it does not give one, the user's; and if
/// not that either, the app's data folder (which Tauri can always give), so as not to be left without a place
/// to write.
pub fn choose_documents(
    documents: Option<PathBuf>,
    start: Option<PathBuf>,
    app_data: &Path,
) -> PathBuf {
    documents
        .or(start)
        .unwrap_or_else(|| app_data.to_path_buf())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use app_core::{Settings, write_settings};

    use super::*;

    fn without_environment(_: &str) -> Option<OsString> {
        None
    }

    fn with_environment(
        profiles: Option<&str>,
        data: Option<&str>,
    ) -> impl Fn(&str) -> Option<OsString> {
        let (profiles, data) = (profiles.map(OsString::from), data.map(OsString::from));
        move |name| match name {
            ENV_PROFILES => profiles.clone(),
            ENV_DATA => data.clone(),
            ENV_LANGUAGE => None,
            other => panic!("unexpected variable: {other}"),
        }
    }

    fn read(args: &[&str]) -> Launch {
        Launch::read(args, without_environment)
    }

    // ------------------------------------------------------------- the command line

    #[test]
    fn without_options_nothing_is_requested() {
        assert_eq!(read(&[]), Launch::default());
        assert_eq!(read(&["--simulated"]), Launch::default());
    }

    #[test]
    fn profiles_and_data_are_read_with_a_space_or_with_equals() {
        let l = read(&["--profiles", "C:\\P", "--data", "C:\\D"]);
        assert_eq!(l.profiles_arg, Some(OsString::from("C:\\P")));
        assert_eq!(l.data_arg, Some(OsString::from("C:\\D")));
        assert!(l.notices.is_empty());

        let l = read(&[
            "--simulated",
            "--profiles=C:\\P with spaces",
            "--data=C:\\D",
        ]);
        assert_eq!(l.profiles_arg, Some(OsString::from("C:\\P with spaces")));
        assert_eq!(l.data_arg, Some(OsString::from("C:\\D")));
        assert!(l.notices.is_empty());
    }

    // ----------------------------------------------- the simulated board (`--board`, with `--simulated`)

    #[test]
    fn the_board_is_read_with_a_space_or_with_equals() {
        assert_eq!(
            read(&["--simulated", "--board", "rev05b"]).board_arg,
            Some(OsString::from("rev05b"))
        );
        assert_eq!(
            read(&["--board=rev04b", "--simulated"]).board_arg,
            Some(OsString::from("rev04b"))
        );
        let l = read(&["--board", "--simulated"]);
        assert_eq!(l.board_arg, None);
        assert_eq!(
            l.notices,
            ["--board needs a board name after it: it is ignored"]
        );
    }

    // ----------------------------------------------- the language (translations plan P2, N-1)

    #[test]
    fn the_language_is_read_with_a_space_or_with_equals() {
        assert_eq!(
            read(&["--language", "es"]).language_arg,
            Some(OsString::from("es"))
        );
        assert_eq!(
            read(&["--simulated", "--language=en"]).language_arg,
            Some(OsString::from("en"))
        );
        let l = read(&["--language"]);
        assert_eq!(l.language_arg, None);
        assert_eq!(
            l.notices,
            ["--language needs a language code after it: it is ignored"]
        );
        // It does not take the next option as its value.
        let l = read(&["--language", "--simulated"]);
        assert_eq!(l.language_arg, None);
        assert_eq!(l.notices.len(), 1);
    }

    #[test]
    fn the_language_argument_beats_the_variable_and_an_empty_value_does_not_count() {
        let l = |arg: Option<&str>, env: Option<&str>| Launch {
            language_arg: arg.map(OsString::from),
            language_env: env.map(OsString::from),
            ..Launch::default()
        };
        assert_eq!(
            requested_language(&l(Some("es"), Some("en"))).as_deref(),
            Some("es")
        );
        assert_eq!(
            requested_language(&l(None, Some("en"))).as_deref(),
            Some("en")
        );
        assert_eq!(
            requested_language(&l(Some("  "), Some("en"))).as_deref(),
            Some("en")
        );
        assert_eq!(
            requested_language(&l(Some(" \"es\" "), None)).as_deref(),
            Some("es")
        );
        assert_eq!(requested_language(&l(None, None)), None);
        assert_eq!(requested_language(&l(Some(""), Some(""))), None);
        // A code this app does not have still goes up: the interface ignores it and says so in the log.
        assert_eq!(
            requested_language(&l(Some("tlh"), None)).as_deref(),
            Some("tlh")
        );
    }

    #[test]
    fn the_language_variable_is_read_from_the_environment() {
        let l = Launch::read(Vec::<String>::new(), |name| {
            (name == ENV_LANGUAGE).then(|| OsString::from("es"))
        });
        assert_eq!(l.language_env, Some(OsString::from("es")));
        assert_eq!(requested_language(&l).as_deref(), Some("es"));
    }

    #[test]
    fn if_repeated_the_last_one_wins() {
        let l = read(&[
            "--profiles",
            "C:\\One",
            "--profiles=C:\\Two",
            "--profiles",
            "C:\\Three",
        ]);
        assert_eq!(l.profiles_arg, Some(OsString::from("C:\\Three")));
    }

    #[test]
    fn an_option_without_a_path_is_ignored_and_reported() {
        let l = read(&["--profiles"]);
        assert_eq!(l.profiles_arg, None);
        assert_eq!(
            l.notices,
            ["--profiles needs a path after it: it is ignored"]
        );

        // The next option is not a path, and remains an option.
        let l = read(&["--profiles", "--simulated", "--data"]);
        assert_eq!(l.profiles_arg, None);
        assert_eq!(l.data_arg, None);
        assert_eq!(l.notices.len(), 2, "{:?}", l.notices);
        assert!(l.notices[0].contains("--profiles") && l.notices[1].contains("--data"));
    }

    #[test]
    fn other_things_are_not_these_options() {
        let l = read(&[
            "--profilesX",
            "C:\\P",
            "profiles",
            "--dat",
            "--data-x=1",
            "-profiles",
        ]);
        assert_eq!(l, Launch::default());
    }

    #[test]
    fn a_non_unicode_argument_does_not_panic() {
        #[cfg(windows)]
        let odd = {
            use std::os::windows::ffi::OsStringExt;
            OsString::from_wide(&[0x61, 0xD800, 0x62])
        };
        #[cfg(not(windows))]
        let odd = {
            use std::os::unix::ffi::OsStringExt;
            OsString::from_vec(vec![0x61, 0xFF, 0x62])
        };
        let l = Launch::read(
            [odd, OsString::from("--profiles=C:\\P")],
            without_environment,
        );
        assert_eq!(l.profiles_arg, Some(OsString::from("C:\\P")));
    }

    #[test]
    fn the_environment_is_read_by_its_name() {
        let l = Launch::read(
            Vec::<String>::new(),
            with_environment(Some("C:\\EP"), Some("C:\\ED")),
        );
        assert_eq!(l.profiles_env, Some(OsString::from("C:\\EP")));
        assert_eq!(l.data_env, Some(OsString::from("C:\\ED")));
        assert_eq!(ENV_PROFILES, "CONFIGURATOR_PROFILES");
        assert_eq!(ENV_DATA, "CONFIGURATOR_DATA");
    }

    // ------------------------------------------------------------------ the data folder

    #[test]
    fn the_data_folder_comes_from_the_argument_the_environment_or_tauri() {
        let tauri = Path::new("C:\\AppData\\io.gitlab");
        let l = |arg: Option<&str>, env: Option<&str>| Launch {
            data_arg: arg.map(OsString::from),
            data_env: env.map(OsString::from),
            ..Launch::default()
        };
        assert_eq!(resolve_data(&l(None, None), tauri), tauri);
        assert_eq!(
            resolve_data(&l(None, Some("D:\\Environment")), tauri),
            Path::new("D:\\Environment")
        );
        assert_eq!(
            resolve_data(&l(Some("E:\\Arg"), Some("D:\\Environment")), tauri),
            Path::new("E:\\Arg")
        );
        // An empty value does not count.
        assert_eq!(
            resolve_data(&l(Some("  "), Some("D:\\Environment")), tauri),
            Path::new("D:\\Environment")
        );
        assert_eq!(resolve_data(&l(Some(""), Some("\"\"")), tauri), tauri);
    }

    #[test]
    fn a_relative_data_folder_is_made_absolute() {
        let l = Launch {
            data_arg: Some(OsString::from("test_data")),
            ..Launch::default()
        };
        let d = resolve_data(&l, Path::new("C:\\AppData"));
        assert!(d.is_absolute(), "{}", d.display());
        assert!(d.ends_with("test_data"));
    }

    // -------------------------------------------------------------------------- the paths

    fn tmp_with_folders() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let documents = tmp.path().join("Documents");
        let data = tmp
            .path()
            .join("AppData")
            .join("io.gitlab.kermitlab.configurator");
        (tmp, documents, data)
    }

    #[test]
    fn default_paths() {
        let (tmp, documents, data) = tmp_with_folders();
        let steam = tmp.path().join("Steam");

        let r = paths_from(&documents, &data, Some(steam.clone()), &Launch::default());

        assert_eq!(
            r.profiles,
            documents.join("configurator").join("Profiles"),
            "the profiles go in Documents/configurator/Profiles"
        );
        assert_eq!(r.profiles_origin, FolderOrigin::Default);
        assert!(
            r.backups.starts_with(&data),
            "the backups land inside the app's data folder: {}",
            r.backups.display()
        );
        assert_eq!(r.settings, Some(data.join("settings.json")));
        assert_eq!(r.steam, Some(steam));
        assert!(r.notices.is_empty());
    }

    #[test]
    fn without_steam_no_path_is_invented() {
        let tmp = tempfile::tempdir().unwrap();
        let r = paths_from(tmp.path(), tmp.path(), None, &Launch::default());
        assert_eq!(r.steam, None);
    }

    /// The name of the Documents folder is not «Documents» on every system: the one the system
    /// reports is used, with its accents and spaces and even if it hangs from OneDrive.
    #[test]
    fn respects_the_localised_name_and_the_redirection() {
        let tmp = tempfile::tempdir().unwrap();
        let documents = tmp
            .path()
            .join("OneDrive - Mi empresa")
            .join("Documentos de Ñandú");
        let r = paths_from(
            &documents,
            &tmp.path().join("data"),
            None,
            &Launch::default(),
        );
        assert_eq!(r.profiles, documents.join("configurator").join("Profiles"));
        assert!(r.profiles.starts_with(&documents));
    }

    #[test]
    fn the_folder_chosen_in_settings_wins_over_documents() {
        let (tmp, documents, data) = tmp_with_folders();
        let chosen = tmp.path().join("Quad").join("Profiles");
        write_settings(
            &data.join("settings.json"),
            &Settings {
                profiles_folder: Some(chosen.clone()),
                language: None,
                last_platform: None,
            },
        )
        .unwrap();

        let r = paths_from(&documents, &data, None, &Launch::default());
        assert_eq!(r.profiles, chosen);
        assert_eq!(r.profiles_origin, FolderOrigin::Setting);
        assert!(r.notices.is_empty());
        // The backups stay in the data folder, not with the profiles.
        assert!(r.backups.starts_with(&data));
    }

    #[test]
    fn the_environment_and_the_argument_win_over_the_setting() {
        let (tmp, documents, data) = tmp_with_folders();
        let chosen = tmp.path().join("Chosen");
        write_settings(
            &data.join("settings.json"),
            &Settings {
                profiles_folder: Some(chosen),
                language: None,
                last_platform: None,
            },
        )
        .unwrap();
        let from_environment = tmp.path().join("environment");
        let from_arg = tmp.path().join("Arg");

        let l = Launch {
            profiles_env: Some(from_environment.clone().into_os_string()),
            ..Launch::default()
        };
        let r = paths_from(&documents, &data, None, &l);
        assert_eq!(
            (r.profiles, r.profiles_origin),
            (from_environment.clone(), FolderOrigin::Environment)
        );

        let l = Launch {
            profiles_arg: Some(from_arg.clone().into_os_string()),
            profiles_env: Some(from_environment.into_os_string()),
            ..Launch::default()
        };
        let r = paths_from(&documents, &data, None, &l);
        assert_eq!(
            (r.profiles, r.profiles_origin),
            (from_arg, FolderOrigin::Argument)
        );
    }

    #[test]
    fn a_relative_folder_from_the_argument_is_made_absolute() {
        let (_tmp, documents, data) = tmp_with_folders();
        let l = Launch {
            profiles_arg: Some(OsString::from("test_profiles")),
            ..Launch::default()
        };
        let r = paths_from(&documents, &data, None, &l);
        assert!(r.profiles.is_absolute(), "{}", r.profiles.display());
        assert!(r.profiles.ends_with("test_profiles"));
    }

    #[test]
    fn broken_settings_are_ignored_with_a_notice_and_left_untouched() {
        let (_tmp, documents, data) = tmp_with_folders();
        fs::create_dir_all(&data).unwrap();
        let file = data.join("settings.json");
        fs::write(&file, b"{ broken").unwrap();

        let l = Launch {
            notices: vec!["--data needs a path after it: it is ignored".into()],
            ..Launch::default()
        };
        let r = paths_from(&documents, &data, None, &l);
        assert_eq!(r.profiles, documents.join("configurator").join("Profiles"));
        assert_eq!(r.profiles_origin, FolderOrigin::Default);
        assert_eq!(r.notices.len(), 2, "{:?}", r.notices);
        assert!(r.notices[0].contains("--data"));
        assert!(r.notices[1].contains("settings.json") && r.notices[1].contains("are ignored"));
        assert_eq!(fs::read(&file).unwrap(), b"{ broken");
    }

    fn with_setting(data: &Path, path: &str) {
        fs::create_dir_all(data).unwrap();
        fs::write(
            data.join("settings.json"),
            serde_json::json!({"version": 1, "profiles_folder": path}).to_string(),
        )
        .unwrap();
    }

    /// A saved path that is not complete (it would be interpreted from wherever the app is launched), a network one or
    /// with an extra `:` (an NTFS alternate stream) is not used: it falls back to the default, with the
    /// reason in the log and a notice the screen shows.
    #[test]
    fn a_saved_folder_that_is_not_valid_is_not_used_and_is_reported() {
        for bad in [
            "Profiles",
            "..\\..\\Profiles",
            "C:Profiles",
            "\\\\server\\share\\Profiles",
            "C:\\Profiles:stream",
        ] {
            let (_tmp, documents, data) = tmp_with_folders();
            with_setting(&data, bad);

            let r = paths_from(&documents, &data, None, &Launch::default());
            assert_eq!(
                (r.profiles.clone(), r.profiles_origin),
                (
                    documents.join("configurator").join("Profiles"),
                    FolderOrigin::Default
                ),
                "{bad}"
            );
            assert_eq!(r.notices.len(), 1, "{bad}: {:?}", r.notices);
            // The log says what the folder is called, not its path; the
            // «Profiles folder» section, where it is chosen, does show it in full (below).
            let name = std::path::Path::new(bad)
                .file_name()
                .unwrap()
                .to_string_lossy();
            assert!(
                r.notices[0].contains(&format!("({name})"))
                    && (name == bad || !r.notices[0].contains(bad))
                    && r.notices[0].contains("is ignored"),
                "{:?}",
                r.notices
            );
            let notice = r.folder_notice.expect(bad);
            assert!(
                matches!(
                    &notice,
                    app_core::FolderNotice::Invalid { path, default_used: true, .. } if path == bad
                ),
                "{notice:?}"
            );
            // The file is not touched.
            assert!(
                fs::read_to_string(data.join("settings.json"))
                    .unwrap()
                    .contains("profiles_folder")
            );
        }
    }

    #[test]
    fn broken_settings_are_reported_to_the_screen_as_well_as_to_the_log() {
        let (_tmp, documents, data) = tmp_with_folders();
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("settings.json"), b"{ broken").unwrap();
        let r = paths_from(&documents, &data, None, &Launch::default());
        let notice = r.folder_notice.expect("the screen has to know");
        assert_eq!(
            notice,
            app_core::FolderNotice::Unreadable { default_used: true }
        );
        assert_eq!(r.notices.len(), 1, "the log still has its line");
    }

    #[test]
    fn without_problems_with_the_choice_there_is_no_notice_for_the_screen() {
        let (tmp, documents, data) = tmp_with_folders();
        // No file.
        let r = paths_from(&documents, &data, None, &Launch::default());
        assert_eq!(r.folder_notice, None);
        // With a choice that is valid and is used.
        let chosen = tmp.path().join("Quad").join("Profiles");
        with_setting(&data, chosen.to_str().unwrap());
        let r = paths_from(&documents, &data, None, &Launch::default());
        assert_eq!(r.profiles_origin, FolderOrigin::Setting);
        assert_eq!(r.folder_notice, None);
    }

    /// `--profiles` and the variable override what was chosen: the screen also shows what had been
    /// chosen and why it is not used now.
    #[test]
    fn the_choice_overridden_by_the_argument_or_the_environment_is_shown() {
        let (tmp, documents, data) = tmp_with_folders();
        let chosen = tmp.path().join("Chosen");
        with_setting(&data, chosen.to_str().unwrap());
        let from_arg = tmp.path().join("Arg");
        let from_environment = tmp.path().join("environment");

        let l = Launch {
            profiles_arg: Some(from_arg.clone().into_os_string()),
            ..Launch::default()
        };
        let r = paths_from(&documents, &data, None, &l);
        let notice = r.folder_notice.expect("the notice is missing");
        assert_eq!(r.profiles, from_arg);
        assert_eq!(
            notice,
            app_core::FolderNotice::NotUsed {
                path: chosen.display().to_string()
            }
        );

        let l = Launch {
            profiles_env: Some(from_environment.into_os_string()),
            ..Launch::default()
        };
        let r = paths_from(&documents, &data, None, &l);
        let notice = r.folder_notice.expect("the notice is missing");
        assert_eq!(
            notice,
            app_core::FolderNotice::NotUsed {
                path: chosen.display().to_string()
            }
        );

        // If they set exactly the same one, there is nothing to report.
        let l = Launch {
            profiles_arg: Some(chosen.into_os_string()),
            ..Launch::default()
        };
        assert_eq!(paths_from(&documents, &data, None, &l).folder_notice, None);
    }

    #[test]
    fn documents_falls_back_to_home_and_then_to_the_app_data() {
        let data = Path::new("data");
        let docs = Some(PathBuf::from("docs"));
        let start = Some(PathBuf::from("home"));
        assert_eq!(
            choose_documents(docs.clone(), start.clone(), data),
            Path::new("docs")
        );
        assert_eq!(choose_documents(None, start, data), Path::new("home"));
        assert_eq!(choose_documents(None, None, data), Path::new("data"));
        // With both, Documents rules.
        assert_eq!(
            choose_documents(docs, Some(PathBuf::from("home")), data),
            Path::new("docs")
        );
    }

    // ------------------------------------------- the folders of before the names went to English

    /// An install from before has its profiles in `<Documents>\configurador\Perfiles`: it keeps being the default while
    /// the new one does not exist. The profiles are not moved.
    #[test]
    fn the_legacy_default_profiles_folder_keeps_being_used_if_it_is_the_one_there() {
        let (_tmp, documents, data) = tmp_with_folders();
        let old = documents.join("configurador").join("Perfiles");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("game.csv"), b"x").unwrap();

        assert_eq!(default_profiles_folder(&documents), old);
        let r = paths_from(&documents, &data, None, &Launch::default());
        assert_eq!(
            (r.profiles, r.profiles_origin),
            (old.clone(), FolderOrigin::Default)
        );
        assert!(old.join("game.csv").is_file(), "nothing is moved");
        assert!(
            !documents.join("configurator").exists(),
            "nothing is created"
        );

        // Once the new one exists (the user made it, or a new install did), it is the default.
        let new = documents.join("configurator").join("Profiles");
        fs::create_dir_all(&new).unwrap();
        assert_eq!(default_profiles_folder(&documents), new);
    }

    /// With neither folder, the default is the new name.
    #[test]
    fn a_new_install_gets_the_new_default_profiles_folder() {
        let (_tmp, documents, _data) = tmp_with_folders();
        assert_eq!(
            default_profiles_folder(&documents),
            documents.join("configurator").join("Profiles")
        );
    }

    /// The `copias` folder of before is renamed to `backups` once, with what it held.
    #[test]
    fn the_legacy_backups_folder_is_renamed_once() {
        let (_tmp, _documents, data) = tmp_with_folders();
        let old = data.join("copias");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("a.20260101T000000Z.csv"), b"x").unwrap();

        let new = backups_folder(&data);
        assert_eq!(new, data.join("backups"));
        assert!(!old.exists());
        assert_eq!(fs::read(new.join("a.20260101T000000Z.csv")).unwrap(), b"x");
        // Again: nothing to do.
        assert_eq!(backups_folder(&data), new);
    }

    /// If `backups` is already there, a `copias` next to it is left alone.
    #[test]
    fn with_a_backups_folder_the_legacy_one_is_left_alone() {
        let (_tmp, _documents, data) = tmp_with_folders();
        fs::create_dir_all(data.join("backups")).unwrap();
        fs::create_dir_all(data.join("copias")).unwrap();
        fs::write(data.join("copias").join("a.csv"), b"x").unwrap();
        assert_eq!(backups_folder(&data), data.join("backups"));
        assert!(data.join("copias").join("a.csv").is_file());
    }

    /// The bundle identifier changed, and with it the data folder the system gives: what the old one held is copied to
    /// the new one the first time, and the old one is left as it was.
    #[test]
    fn the_app_data_of_the_legacy_identifier_is_copied_across_once() {
        let tmp = tempfile::tempdir().unwrap();
        let old = tmp.path().join("io.gitlab.kermitlab.configurador");
        let new = tmp.path().join("io.gitlab.kermitlab.configurator");
        assert_eq!(legacy_app_data(&new), Some(old.clone()));
        fs::create_dir_all(old.join("copias")).unwrap();
        fs::write(old.join("ajustes.json"), b"{}").unwrap();
        fs::write(old.join("copias").join("a.csv"), b"x").unwrap();

        let line = migrate_app_data(&new).expect("it says so in the log");
        assert!(line.contains("2 file(s)"), "{line}");
        assert_eq!(fs::read(new.join("ajustes.json")).unwrap(), b"{}");
        assert_eq!(fs::read(new.join("copias").join("a.csv")).unwrap(), b"x");
        assert!(
            old.join("ajustes.json").is_file(),
            "the old folder is left as it was"
        );

        // The new folder exists now: nothing is copied again, not even if the old one changes.
        fs::write(old.join("ajustes.json"), b"{\"version\":1}").unwrap();
        assert_eq!(migrate_app_data(&new), None);
        assert_eq!(fs::read(new.join("ajustes.json")).unwrap(), b"{}");
    }

    /// Without an old data folder, or with a data folder that is not the system's, there is nothing to bring.
    #[test]
    fn without_a_legacy_app_data_nothing_is_copied() {
        let tmp = tempfile::tempdir().unwrap();
        let new = tmp.path().join("io.gitlab.kermitlab.configurator");
        assert_eq!(migrate_app_data(&new), None);
        assert!(!new.exists());
        assert_eq!(legacy_app_data(&tmp.path().join("my data")), None);
    }
}
