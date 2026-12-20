//! The profiles folder: one CSV per profile and an index of the profiles.
//!
//! The root is `Documents\<app>\Profiles\` (visible, so the CSVs can be opened by hand) and the backups
//! go to the app's data folder. The caller supplies both paths: no system folder is
//! looked up here.
//!
//! Each profile's CSV is not touched to record which game it belongs to, its name, its platform or its cover: it has to
//! remain a valid QuadStick profile. That lives in `index.json`, next to it ([`crate::index`]).

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use games::{CoverKind, Game};
use protocol::{is_profile, reserved_name, same_name};
use sheetfile::ProfileFile;

use crate::covers::{self, cover_path};
use crate::index::{
    self, COVERS_DIR, GamePlatform, INDEX_FILE, LEGACY_INDEX_FILE, ProfileEntry, read_index,
    read_legacy_index,
};
use crate::text::{
    MAX_TEXT, name_for_controller, normalize, read_bounded, without_clash, without_csv,
};
use crate::{ProfileDataReason, ProfileError};

/// The longest a new profile's title can be (the CSV header), and the name a profile shows (its index entry), in
/// characters.
pub const MAX_TITLE: usize = 100;
/// How long [`write_atomic`] (and [`ProfileStore::save`]) retries a file that another program has open for a moment
/// without sharing it (OneDrive, the antivirus, the indexer, Excel): about five attempts in ~1 s. It is short on purpose: whoever
/// is saving holds the core lock meanwhile, and a lock that lasts longer (Excel with the CSV open) is not fixed by
/// waiting: the person has to be told.
pub const LOCK_WAIT: Duration = Duration::from_millis(1000);
/// How long it retries deleting its own temporary after a failure. If it cannot, it stays and is cleaned up when the folder is opened.
const TEMP_DELETE_WAIT: Duration = Duration::from_millis(250);
/// How long a `.tmp` must have gone untouched to be taken as the remains of a write that did not finish. A normal
/// write lasts milliseconds: another copy of the app writing right now is not trampled.
const OLD_TEMP_AGE: Duration = Duration::from_secs(60);
/// What goes between the name and the date in the backup of a deleted profile ([`ProfileStore::delete_profile`]):
/// `<name>.deleted.<stamp>.csv`, and its own cover next to it with the same name.
const DELETED_BACKUP_ORIGIN: &str = "deleted";

/// A profile as it is (or was) in the folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProfileOnDisk {
    /// File name inside the root, valid for the controller (§6 of `PROTOCOL.md`).
    pub file: String,
    /// The game it belongs to according to the index; `None` if it is a profile without a game.
    pub appid: Option<u32>,
    /// The CSV, already normalised to UTF-8 with commas ([`normalize`]).
    pub text: String,
    /// [`fingerprint_of`] of the bytes that were on disk when it was read, or those written with
    /// `text`. It is what [`ProfileStore::external_change`] uses to see that the file is no longer this one.
    pub fingerprint: u64,
    /// When the file was last modified as of the last read. Informational only.
    pub mtime: SystemTime,
}

impl ProfileOnDisk {
    /// The same profile with another text, with the fingerprint of what will be on disk once saved.
    #[must_use]
    pub fn with_text(&self, text: String) -> Self {
        Self {
            fingerprint: fingerprint_of(text.as_bytes()),
            text,
            ..self.clone()
        }
    }
}

/// Fingerprint of some bytes: 64-bit FNV-1a. It is not cryptographic; it only serves to see whether a
/// file has changed.
pub fn fingerprint_of(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// The profiles folder and its index.
#[derive(Debug)]
pub struct ProfileStore {
    root: PathBuf,
    backups: PathBuf,
    entries: Vec<ProfileEntry>,
}

impl ProfileStore {
    /// Opens the profiles folder `root` (creating it if it does not exist) with its backups in
    /// `backups`, and reads the index.
    ///
    /// An `index.json` that cannot be read (broken JSON, a version newer than this app's, a file that would leave
    /// the folder) gives `InvalidData` and is not touched: what the user has written is not thrown away. One of version 1
    /// is read as is and is not rewritten here: it becomes version 2 with the first change.
    ///
    /// A folder from before the index was called `index.json` has an `indice.json` ([`LEGACY_INDEX_FILE`]): if there is
    /// no `index.json`, that one is read, `index.json` is written from it and the old file stays where it was.
    pub fn open(root: &Path, backups: &Path) -> io::Result<Self> {
        fs::create_dir_all(root)?;
        fs::create_dir_all(backups)?;
        // The temporaries left by a write that did not finish (the program closed midway, or they could not be deleted).
        clear_old_temps(root);
        clear_old_temps(backups);
        let (entries, from_legacy) = match fs::read(root.join(INDEX_FILE)) {
            Ok(bytes) => (read_index(&bytes)?, false),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                match fs::read(root.join(LEGACY_INDEX_FILE)) {
                    Ok(bytes) => (read_legacy_index(&bytes)?, true),
                    Err(e) if e.kind() == io::ErrorKind::NotFound => (Vec::new(), false),
                    Err(e) => return Err(e),
                }
            }
            Err(e) => return Err(e),
        };
        let mut store = Self {
            root: root.to_owned(),
            backups: backups.to_owned(),
            entries,
        };
        if from_legacy {
            // Best effort: if it cannot be written now, the old index is read again next time and the new one is written
            // with the first change.
            let _ = store.commit_entries(store.entries.clone());
        }
        Ok(store)
    }

    /// The profiles folder.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The profiles of the index, in its order: those of a game, and those without a game that were given a name, a
    /// platform or a cover. A profile without a game that is not in the index is not here
    /// ([`ProfileStore::profiles_without_game`] lists it).
    pub fn entries(&self) -> &[ProfileEntry] {
        &self.entries
    }

    /// The index entry of the profile `file` (ignoring case), if it has one.
    pub fn entry(&self, file: &str) -> Option<&ProfileEntry> {
        self.entries.iter().find(|e| same_name(&e.file, file))
    }

    /// Creates a profile without a game (for someone without Steam, or who wants a standalone one) with that name, from
    /// the QuadStick template.
    ///
    /// With a platform it enters the index with `name` as the name it shows, trimmed and checked like
    /// [`ProfileStore::set_profile_data`] before anything is written. Without one it stays out of the index, like a
    /// profile copied by hand, until its data is edited.
    pub fn create_standalone(
        &mut self,
        name: &str,
        platform: Option<GamePlatform>,
    ) -> Result<ProfileOnDisk, ProfileError> {
        let Some(platform) = platform else {
            let file = self.free_name(name);
            return Ok(self.write_new(&file, name, None)?);
        };
        let name = checked_name(name)?;
        let file = self.free_name(&name);
        let profile = self.write_new(&file, &name, None)?;
        let mut entries = self.entries.clone();
        entries.push(ProfileEntry {
            file: file.clone(),
            appid: None,
            name,
            platform: Some(platform),
            cover: None,
        });
        if let Err(e) = self.commit_entries(entries) {
            // It would be left without the data it was created with: what was done is undone.
            let _ = fs::remove_file(self.root.join(&file));
            return Err(e.into());
        }
        Ok(profile)
    }

    /// Changes the name the profile `file` shows and its platform, in the index: neither its CSV nor its file name changes.
    /// A profile without an entry (one without a game that was never given any data) gets one, without a game.
    ///
    /// The name is trimmed and has to keep from 1 to 100 characters (`EmptyName`, `NameTooLong`). A profile that has a
    /// platform cannot go back to none (`PlatformRemoved`); one that has none may stay without it. `InvalidName` if
    /// `file` is not a valid profile name, and `Io` with `NotFound` if it is not a file of the folder. If anything fails,
    /// the index stays as it was, on disk and here.
    pub fn set_profile_data(
        &mut self,
        file: &str,
        name: &str,
        platform: Option<GamePlatform>,
    ) -> Result<(), ProfileError> {
        let (file, position) = self.profile_in_folder(file)?;
        let name = checked_name(name)?;
        let mut entries = self.entries.clone();
        match position {
            Some(i) => {
                let entry = &mut entries[i];
                if entry.platform.is_some() && platform.is_none() {
                    return Err(ProfileError::ProfileData(
                        ProfileDataReason::PlatformRemoved,
                    ));
                }
                entry.name = name;
                entry.platform = platform;
            }
            None => entries.push(ProfileEntry {
                file,
                appid: None,
                name,
                platform,
                cover: None,
            }),
        }
        Ok(self.commit_entries(entries)?)
    }

    /// Gives the profile `file` the image at `source` as its own cover ([`covers::read_cover_source`] and
    /// [`ProfileStore::set_cover_bytes`]). If the image is refused or cannot be read, nothing changes.
    pub fn set_cover(&mut self, file: &str, source: &Path) -> Result<(), ProfileError> {
        let (bytes, kind) = covers::read_cover_source(source)?;
        self.set_cover_bytes(file, &bytes, kind)
    }

    /// Gives the profile `file` an own cover with these bytes, of `kind`: they are written to `covers/<file without
    /// .csv>.<jpg|png>` ([`write_atomic`]), recorded in its entry (a profile without one gets one, without a game, with the
    /// name it showed until now) and the copy of the other kind, if there was one, is removed.
    ///
    /// `CoverTooLarge` or `CoverNotImage` if the bytes cannot be a cover or are not of `kind`, `InvalidName` if `file` is
    /// not a valid profile name and `Io` with `NotFound` if it is not a file of the folder. If anything fails, the cover it
    /// had stays, and so does the index.
    pub fn set_cover_bytes(
        &mut self,
        file: &str,
        bytes: &[u8],
        kind: CoverKind,
    ) -> Result<(), ProfileError> {
        let (file, position) = self.profile_in_folder(file)?;
        if covers::kind_of(bytes)? != kind {
            return Err(ProfileError::ProfileData(ProfileDataReason::CoverNotImage));
        }
        let cover = cover_path(&file, kind);
        let previous = position.and_then(|i| self.entries[i].cover.clone());
        let copy = self.root.join(&cover);
        fs::create_dir_all(self.root.join(COVERS_DIR))?;
        write_atomic(&copy, bytes)?;
        if previous.as_deref() != Some(cover.as_str()) {
            let mut entries = self.entries.clone();
            match position {
                Some(i) => entries[i].cover = Some(cover.clone()),
                None => entries.push(ProfileEntry {
                    name: shown_name(&file),
                    file: file.clone(),
                    appid: None,
                    platform: None,
                    cover: Some(cover.clone()),
                }),
            }
            if let Err(e) = self.commit_entries(entries) {
                // The index still says what it said: the copy it does not record is taken away, unless it is the one it
                // records under another case (the same file on Windows).
                if !previous.is_some_and(|p| p.eq_ignore_ascii_case(&cover)) {
                    remove_if_there(&copy);
                }
                return Err(e.into());
            }
        }
        // A copy of the other kind is no longer its cover.
        let other = match kind {
            CoverKind::Jpeg => CoverKind::Png,
            CoverKind::Png => CoverKind::Jpeg,
        };
        remove_if_there(&self.root.join(cover_path(&file, other)));
        Ok(())
    }

    /// Takes the own cover away from the profile `file`: its entry no longer has one (the index is written only if it had
    /// one) and the copies named after it in `covers/` are removed. `InvalidName` if `file` is not a valid profile name
    /// and `Io` with `NotFound` if it is not a file of the folder; if the index cannot be written, nothing changes.
    pub fn remove_cover(&mut self, file: &str) -> Result<(), ProfileError> {
        let (file, position) = self.profile_in_folder(file)?;
        if let Some(i) = position.filter(|&i| self.entries[i].cover.is_some()) {
            let mut entries = self.entries.clone();
            entries[i].cover = None;
            self.commit_entries(entries)?;
        }
        for kind in [CoverKind::Jpeg, CoverKind::Png] {
            remove_if_there(&self.root.join(cover_path(&file, kind)));
        }
        Ok(())
    }

    /// Deletes the profile `file` (ignoring case): its CSV, its entry in the index and its own cover. A copy of the CSV is
    /// left first in the backups folder, `<name>.deleted.<stamp>.csv`, with one of its own cover next to it: if a copy cannot
    /// be written, or the index, or the file cannot be removed (another program has it open), nothing is deleted.
    ///
    /// Gives the path of the CSV's copy, or `None` if the CSV was already gone: a game's profile deleted by hand, whose
    /// entry is kept for [`ProfileStore::recreate_game_profile`]; then only the entry and the cover go. `InvalidName` if
    /// `file` is not a valid profile name and `Io` with `NotFound` if there is neither a file nor an entry.
    pub fn delete_profile(&mut self, file: &str) -> Result<Option<PathBuf>, ProfileError> {
        let (file, position) = match self.profile_in_folder(file) {
            Err(ProfileError::Io(e)) if e.kind() == io::ErrorKind::NotFound => {
                match self.entries.iter().position(|x| same_name(&x.file, file)) {
                    Some(i) => (self.entries[i].file.clone(), Some(i)),
                    None => return Err(e.into()),
                }
            }
            found => found?,
        };
        let path = self.root.join(&file);
        let backup = if is_gone(&path) {
            None
        } else {
            fs::create_dir_all(&self.backups)?;
            let backup = self.backup_path_of(&file, Some(DELETED_BACKUP_ORIGIN));
            retrying(LOCK_WAIT, || fs::copy(&path, &backup))?;
            let cover = self.entry(&file).and_then(|e| e.cover.clone());
            if let (Some(cover), Some(bytes)) = (cover, self.own_cover(&file))
                && let Some(kind) = Path::new(&cover).extension()
            {
                write_atomic(&backup.with_extension(kind), &bytes)?;
            }
            Some(backup)
        };
        let previous = self.entries.clone();
        if let Some(i) = position {
            let mut entries = previous.clone();
            entries.remove(i);
            self.commit_entries(entries)?;
        }
        let removed = retrying(LOCK_WAIT, || match fs::remove_file(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            other => other,
        });
        if let Err(e) = removed {
            // The profile is still there: so is its entry.
            if position.is_some() {
                self.commit_entries(previous)?;
            }
            return Err(e.into());
        }
        for kind in [CoverKind::Jpeg, CoverKind::Png] {
            remove_if_there(&self.root.join(cover_path(&file, kind)));
        }
        Ok(backup)
    }

    /// The bytes of the own cover of the profile `file` (ignoring case), or `None` if it has none, or if the copy is gone
    /// or is no longer a cover (deleted or overwritten by hand, over the cap): then it is as if it had none.
    pub fn own_cover(&self, file: &str) -> Option<Vec<u8>> {
        let cover = self.entry(file)?.cover.as_deref()?;
        covers::read_own_cover(&self.root, cover)
    }

    /// The profiles in the folder that belong to no game of the index (those from
    /// [`ProfileStore::create_standalone`], those someone copied by hand, and those the index lists without a game): the
    /// `*.csv` files with a name that is valid for the controller, without `prefs.csv` (the controller's reserved name,
    /// which belongs to no game), sorted ignoring case.
    pub fn profiles_without_game(&self) -> io::Result<Vec<String>> {
        let mut v: Vec<String> = fs::read_dir(&self.root)?
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| validate_file(n).is_ok() && self.appid_of(n).is_none())
            .collect();
        v.sort_by_cached_key(|n| (n.to_ascii_lowercase(), n.clone()));
        Ok(v)
    }

    /// Recreates from the template the profile of an index game whose file no longer exists
    /// (deleted outside the app): the same file and the same index entry.
    ///
    /// Gives `NotFound` if the game has no profile in the index and `AlreadyExists` if its file
    /// is still there: an existing file is never overwritten.
    pub fn recreate_game_profile(&self, appid: u32) -> io::Result<ProfileOnDisk> {
        let e = self.game_profile(appid).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                format!("game {appid} has no profile in the index"),
            )
        })?;
        if fs::symlink_metadata(self.root.join(&e.file)).is_ok() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                format!("{} exists: it is not created again", e.file),
            ));
        }
        self.write_new(&e.file, &e.name, e.appid)
    }

    /// The profile of game `appid`, if there is one.
    pub fn game_profile(&self, appid: u32) -> Option<ProfileEntry> {
        self.entries
            .iter()
            .find(|e| e.appid == Some(appid))
            .cloned()
    }

    /// Creates a game's profile from the QuadStick template (`default-template.csv`) and
    /// records it in the index, with the game's name, for PC and without its own cover. Gives `AlreadyExists` if the game
    /// already has a profile.
    pub fn create_for_game(&mut self, j: &Game) -> io::Result<ProfileOnDisk> {
        if self.game_profile(j.appid).is_some() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                format!("game {} already has a profile", j.appid),
            ));
        }
        let file = self.free_name(&j.name);
        let profile = self.write_new(&file, &j.name, Some(j.appid))?;
        let mut entries = self.entries.clone();
        entries.push(ProfileEntry {
            file: file.clone(),
            appid: Some(j.appid),
            name: j.name.clone(),
            platform: Some(GamePlatform::Pc),
            cover: None,
        });
        if let Err(e) = self.commit_entries(entries) {
            // Without an index entry there is nobody it could belong to: what was done is undone.
            let _ = fs::remove_file(self.root.join(&file));
            return Err(e);
        }
        Ok(profile)
    }

    /// Reads a profile from the folder. The text comes out normalised ([`normalize`]): a CSV saved by
    /// Spanish-locale Excel is read the same as one from this app.
    pub fn load(&self, file: &str) -> Result<ProfileOnDisk, ProfileError> {
        validate_file(file)?;
        let path = self.root.join(file);
        let bytes = read_bounded(&path, MAX_TEXT)?;
        let mtime = fs::metadata(&path)
            .and_then(|m| m.modified())
            .unwrap_or(UNIX_EPOCH);
        Ok(ProfileOnDisk {
            file: file.to_owned(),
            appid: self.appid_of(file),
            text: normalize(&bytes)?,
            fingerprint: fingerprint_of(&bytes),
            mtime,
        })
    }

    /// The profile `file` as if it were in the folder but with no file behind it: with the index game
    /// if it belongs to one, and without text. It is used to write again with [`ProfileOnDisk::with_text`] a
    /// profile whose file was deleted outside the app and whose text is known (the one the controller stores). It neither
    /// reads nor writes anything; gives `InvalidName` if the name is not valid for the controller.
    pub fn without_file(&self, file: &str) -> Result<ProfileOnDisk, ProfileError> {
        validate_file(file)?;
        Ok(ProfileOnDisk {
            file: file.to_owned(),
            appid: self.appid_of(file),
            text: String::new(),
            fingerprint: fingerprint_of(b""),
            mtime: UNIX_EPOCH,
        })
    }

    /// Saves the profile: copies the existing file to the backups folder, writes the new one to a
    /// `.tmp` in the same folder, reads it back to check it and renames it over the original.
    /// Whoever looks at any moment sees the previous file whole or the new one whole. A short lock by another
    /// program is waited out ([`LOCK_WAIT`]).
    ///
    /// It does not check whether the file changed from outside ([`ProfileStore::external_change`]): if it did, what was
    /// there stays in the backup.
    pub fn save(&self, p: &ProfileOnDisk) -> io::Result<()> {
        validate_file(&p.file)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e.to_string()))?;
        fs::create_dir_all(&self.root)?;
        fs::create_dir_all(&self.backups)?;
        let target = self.root.join(&p.file);
        if target.exists() {
            if !target.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    format!("{} is not a file", p.file),
                ));
            }
            let backup = self.backup_path(&p.file);
            retrying(LOCK_WAIT, || fs::copy(&target, &backup))?;
        }
        write_atomic(&target, p.text.as_bytes())
    }

    /// Leaves `text` in the backups folder as a version of `file` that is about to cease to exist in the
    /// only place where it was (the one the controller stores and the PC does not have): `backups/<name>.<origin>.<stamp>.csv`,
    /// with `origin` = `from-controller`, for example. Gives the path of the copy. If it cannot be written, it gives the error: the caller
    /// must not go on with what would have lost that version.
    pub fn save_backup_of(&self, file: &str, origin: &str, text: &str) -> io::Result<PathBuf> {
        validate_file(file)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e.to_string()))?;
        fs::create_dir_all(&self.backups)?;
        let path = self.backup_path_of(file, Some(origin));
        write_atomic(&path, text.as_bytes())?;
        Ok(path)
    }

    /// The file is no longer the one that was read (or saved): another program rewrote it, or it
    /// was deleted. It looks at the content, not just the date: an equal date with other content counts,
    /// and a file touched without changing it does not.
    pub fn external_change(&self, p: &ProfileOnDisk) -> bool {
        if validate_file(&p.file).is_err() {
            return false;
        }
        match read_bounded(&self.root.join(&p.file), MAX_TEXT) {
            Ok(bytes) => fingerprint_of(&bytes) != p.fingerprint,
            Err(ProfileError::Io(e)) => e.kind() == io::ErrorKind::NotFound,
            Err(_) => true,
        }
    }

    /// The file name for a profile of that name ([`name_for_controller`]) that does not clash
    /// (ignoring case) with any index profile, any file already in the
    /// folder or a reserved controller name (`prefs.csv`): `Okami_HD.csv`,
    /// `Okami_HD_2.csv`...
    pub fn free_name(&self, name: &str) -> String {
        let in_folder: Vec<String> = fs::read_dir(&self.root)
            .map(|d| {
                d.filter_map(Result::ok)
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        without_clash(name_for_controller(name), |candidate| {
            reserved_name(candidate)
                || self.entries.iter().any(|e| same_name(&e.file, candidate))
                || in_folder.iter().any(|f| same_name(f, candidate))
        })
    }

    fn appid_of(&self, file: &str) -> Option<u32> {
        self.entry(file).and_then(|e| e.appid)
    }

    /// The profile `file` as the folder has it: its name (the index's if it has an entry, else the one on disk) and the
    /// position of its entry. `InvalidName` if the name is not valid for the controller; `Io` with `NotFound` if it is
    /// but there is no such file in the folder (ignoring case): deleted by hand, a game's whose entry is kept for
    /// [`ProfileStore::recreate_game_profile`].
    fn profile_in_folder(&self, file: &str) -> Result<(String, Option<usize>), ProfileError> {
        validate_file(file)?;
        let on_disk = fs::read_dir(&self.root)?
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
            .filter_map(|e| e.file_name().into_string().ok())
            .find(|n| same_name(n, file))
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::NotFound,
                    format!("{file} is not in the profiles folder"),
                )
            })?;
        let position = self.entries.iter().position(|e| same_name(&e.file, file));
        let name = position.map_or(on_disk, |i| self.entries[i].file.clone());
        Ok((name, position))
    }

    /// Writes the new profile `file`, with `title` in the header, and returns it.
    fn write_new(&self, file: &str, title: &str, appid: Option<u32>) -> io::Result<ProfileOnDisk> {
        let text = new_text(file, title);
        let path = self.root.join(file);
        write_atomic(&path, text.as_bytes())?;
        Ok(ProfileOnDisk {
            file: file.to_owned(),
            appid,
            fingerprint: fingerprint_of(text.as_bytes()),
            text,
            mtime: fs::metadata(&path)
                .and_then(|m| m.modified())
                .unwrap_or_else(|_| SystemTime::now()),
        })
    }

    /// Writes `entries` as the index (version 2) and makes them the store's, only once written: if the write fails, the
    /// store keeps the entries it had, the same as the index on disk. An entry without a game whose file is no longer in
    /// the folder is dropped: there is nothing left to show it for. One of a game stays:
    /// [`ProfileStore::recreate_game_profile`] still needs it.
    fn commit_entries(&mut self, mut entries: Vec<ProfileEntry>) -> io::Result<()> {
        entries.retain(|e| e.appid.is_some() || !is_gone(&self.root.join(&e.file)));
        index::write_index(&self.root, &entries)?;
        self.entries = entries;
        Ok(())
    }

    /// `backups/<name>.<YYYYMMDDTHHMMSSZ>.csv`, with `-2`, `-3`... if it already exists.
    fn backup_path(&self, file: &str) -> PathBuf {
        self.backup_path_of(file, None)
    }

    /// Like [`ProfileStore::backup_path`], with `origin` between the name and the date when the copy is not from the PC
    /// (`new.from-controller.YYYYMMDDTHHMMSSZ.csv`).
    fn backup_path_of(&self, file: &str, origin: Option<&str>) -> PathBuf {
        let name = file.rsplit_once('.').map_or(file, |(base, _)| base);
        let name = match origin {
            Some(o) => format!("{name}.{o}"),
            None => name.to_owned(),
        };
        let stamp = timestamp(SystemTime::now());
        let mut path = self.backups.join(format!("{name}.{stamp}.csv"));
        let mut n = 2;
        while path.exists() {
            path = self.backups.join(format!("{name}.{stamp}-{n}.csv"));
            n += 1;
        }
        path
    }
}

/// `name` as a profile shows it: trimmed, from 1 to [`MAX_TITLE`] characters, any of them.
fn checked_name(name: &str) -> Result<String, ProfileError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(ProfileError::ProfileData(ProfileDataReason::EmptyName));
    }
    if name.chars().count() > MAX_TITLE {
        return Err(ProfileError::ProfileData(ProfileDataReason::NameTooLong {
            max: MAX_TITLE,
        }));
    }
    Ok(name.to_owned())
}

/// The name a profile without an entry shows: its file's, without `.csv` and with spaces for `_` (`Hand Copied` for
/// `Hand_Copied.csv`). The interface shows the same until the profile has an entry.
fn shown_name(file: &str) -> String {
    without_csv(file).replace('_', " ")
}

/// Removes `path` if it is there, waiting out a short lock ([`LOCK_WAIT`]). If it cannot, it stays: it is only a copy
/// that nothing records any more, which the next cover of the same profile overwrites.
fn remove_if_there(path: &Path) {
    let _ = retrying(LOCK_WAIT, || match fs::remove_file(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    });
}

/// The file is known not to be there any more. Any other answer (it is there, or it cannot be told: no permission, a
/// network folder that does not answer) is not "gone".
fn is_gone(path: &Path) -> bool {
    matches!(fs::symlink_metadata(path), Err(e) if e.kind() == io::ErrorKind::NotFound)
}

/// A profile name inside the root: the one the controller accepts, and not a reserved one (`prefs.csv`). With
/// this a name cannot carry paths (`..\`, `C:`...) nor leave the
/// folder.
pub(crate) fn validate_file(file: &str) -> Result<(), ProfileError> {
    if is_profile(file) {
        Ok(())
    } else {
        Err(ProfileError::InvalidName(file.to_owned()))
    }
}

/// The CSV of a new profile: the template ([`sheetfile::vocab::default_template`]), with the file name in cell A2
/// and the title (without accents, nor anything that is not ASCII) in the version header.
///
/// The template already has the Xbox names (with the "XBox Outputs" label) and only outputs this controller runs, so it
/// is neither converted ([`crate::xbox::convert`]) nor pruned: the test `the_template_needs_no_conversion` checks it.
fn new_text(file: &str, title: &str) -> String {
    let mut profile = ProfileFile::load(sheetfile::vocab::default_template());
    write_internal_name(&mut profile, file);
    profile.normalize_for_device_csv();
    let title: String = deunicode::deunicode(title)
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_TITLE)
        .collect();
    profile.set_cell(1, 3, title.trim().to_owned());
    profile.to_csv_text()
}

/// Puts `file` in cell A2 of a profile: the file name the CSV carries inside
/// (the first sheet; it is not read in the others). With no sheets, it does nothing.
fn write_internal_name(profile: &mut ProfileFile, file: &str) {
    if !profile.document.sheets.is_empty() {
        let row = profile.document.file_name_cell_row();
        profile.set_cell(row, 0, file.to_owned());
    }
}

/// The same CSV with `file` as the internal name (cell A2 of the first sheet), which is what
/// the validator checks: it must be the name the profile is saved under in the folder
/// ([`ProfileStore::free_name`]). The profiles [`ProfileStore`] creates already carry it; this is for those
/// that come from outside (`import_profile`), whose A2 may be a name longer than 31 characters
/// or with spaces. The rest of the file stays as it was, except what
/// `ProfileFile::to_csv_text` always does (trim the A..J cells and join into one line those that have
/// line breaks). A text with no sheets is returned unchanged.
pub fn set_internal_name(csv: &str, file: &str) -> String {
    let mut profile = ProfileFile::load(csv);
    if profile.document.sheets.is_empty() {
        return csv.to_owned();
    }
    write_internal_name(&mut profile, file);
    profile.to_csv_text()
}

/// Writes `bytes` to `target` without it ever being seen half-written: to a `.tmp` next to it, it is
/// read back to check it and renamed over the target. If something fails, the `.tmp` is not left behind
/// (and if it could not be deleted, [`ProfileStore::open`] cleans it up).
///
/// The `.tmp` is named `.<name>.<pid>.<n>.tmp`, different on each write: a foreign or old one, open by another
/// program, does not prevent saving. Re-reading and renaming retry ([`LOCK_WAIT`]) if the file is busy
/// (`ERROR_ACCESS_DENIED`, `ERROR_SHARING_VIOLATION`, `ERROR_LOCK_VIOLATION`); any other error is returned immediately.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = temp_of(target);
    let done = (|| {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        if retrying(LOCK_WAIT, || fs::read(&tmp))? != bytes {
            return Err(io::Error::other(
                "what was written does not match what was meant to be written",
            ));
        }
        retrying(LOCK_WAIT, || fs::rename(&tmp, target))
    })();
    if done.is_err() {
        let _ = retrying(TEMP_DELETE_WAIT, || fs::remove_file(&tmp));
    }
    done
}

/// The `.tmp` of this write: `.<name>.<pid>.<n>.tmp` next to `target`.
fn temp_of(target: &Path) -> PathBuf {
    static WRITES: AtomicU64 = AtomicU64::new(0);
    let name = target
        .file_name()
        .map_or_else(|| "file".to_owned(), |n| n.to_string_lossy().into_owned());
    let n = WRITES.fetch_add(1, Ordering::Relaxed);
    target.with_file_name(format!(".{name}.{}.{n}.tmp", std::process::id()))
}

/// Another program has the file open without sharing it (or the folder is syncing): it goes away on its own within milliseconds.
fn is_busy(e: &io::Error) -> bool {
    // ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION.
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

/// Repeats `operation` while it fails because the file is busy, with ever longer pauses, up to `wait` in
/// total; returns the last error. Any other error is returned immediately.
fn retrying<T>(wait: Duration, mut operation: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let limit = Instant::now() + wait;
    let mut pause = Duration::from_millis(50);
    loop {
        match operation() {
            Err(e) if is_busy(&e) => {
                let remaining = limit.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return Err(e);
                }
                thread::sleep(pause.min(remaining));
                pause = (pause * 2).min(Duration::from_millis(400));
            }
            other => return other,
        }
    }
}

/// A `.tmp` of [`write_atomic`]: the per-write own name (`.<name>.<pid>.<n>.tmp`) or the fixed one from before
/// (`<name>.csv.tmp`, `index.json.tmp`, or `indice.json.tmp` from before the index was renamed).
fn is_write_temp(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    let Some(stem) = n.strip_suffix(".tmp") else {
        return false;
    };
    if stem.ends_with(".csv") || stem == INDEX_FILE || stem == LEGACY_INDEX_FILE {
        return true;
    }
    // `.<name>.<pid>.<n>`: two numbers at the end, each after a dot.
    let Some(rest) = stem.strip_prefix('.') else {
        return false;
    };
    let mut chunks = rest.rsplitn(3, '.');
    let number =
        |t: Option<&str>| t.is_some_and(|t| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()));
    number(chunks.next()) && number(chunks.next()) && chunks.next().is_some_and(|t| !t.is_empty())
}

/// Deletes from `dir` the [`write_atomic`] temporaries older than [`OLD_TEMP_AGE`]. It warns of nothing: if it
/// cannot, they stay and it is tried again on the next open.
fn clear_old_temps(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        if !is_write_temp(&e.file_name().to_string_lossy()) {
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        let old = meta
            .modified()
            .ok()
            .and_then(|m| SystemTime::now().duration_since(m).ok())
            .is_some_and(|age| age >= OLD_TEMP_AGE);
        if meta.is_file() && old {
            let _ = fs::remove_file(e.path());
        }
    }
}

/// `YYYYMMDDTHHMMSSZ` in UTC, for the name of a backup.
fn timestamp(t: SystemTime) -> String {
    let seconds = t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let (y, month, d) = civil_date(i64::try_from(seconds / 86_400).unwrap_or(0));
    let rest = seconds % 86_400;
    format!(
        "{y:04}{month:02}{d:02}T{:02}{:02}{:02}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}

/// Year, month and day of a day counted from 1970-01-01 (Howard Hinnant's algorithm).
fn civil_date(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn the_timestamp_is_the_date_in_utc() {
        let t = |s| UNIX_EPOCH + Duration::from_secs(s);
        assert_eq!(timestamp(t(0)), "19700101T000000Z");
        assert_eq!(timestamp(t(951_782_400)), "20000229T000000Z");
        assert_eq!(timestamp(t(1_700_000_000)), "20231114T221320Z");
        assert_eq!(timestamp(t(4_102_444_799)), "20991231T235959Z");
    }

    #[test]
    fn the_fingerprint_tells_apart_and_is_stable() {
        assert_eq!(fingerprint_of(b""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(fingerprint_of(b"a"), 0xaf63_dc4c_8601_ec8c);
        assert_ne!(fingerprint_of(b"ab"), fingerprint_of(b"ba"));
    }

    #[test]
    fn the_new_text_is_a_profile_with_header_and_name() {
        let t = new_text("Okami_HD.csv", "Ōkami HD");
        assert!(
            t.starts_with("QuadStick Configuration,Version 1.5,,Okami HD\r\n"),
            "{t}"
        );
        let p = ProfileFile::load(&t);
        assert_eq!(p.document.csv_file_name(), Some("Okami_HD.csv"));
        assert_eq!(p.document.title(), "Okami HD");
        assert_eq!(p.document.sheets.len(), 1);
    }

    /// The template is used as it is: it has the Xbox names and only outputs this controller runs. A PlayStation name
    /// would have to be converted ([`crate::xbox::convert`]), and an output the controller does not run would open every
    /// new profile with a finding the user had not caused and a gesture that looks taken (the owner, 2026-12-11: the
    /// old template's `touch` row).
    #[test]
    fn the_template_needs_no_conversion() {
        let p = ProfileFile::load(sheetfile::vocab::default_template());
        let caps = protocol::Capabilities::v1_ref();
        assert_eq!(p.document.sheets.len(), 1);
        let sheet = &p.document.sheets[0];
        assert_eq!(sheet.header_label, "XBox Outputs");
        assert!(!sheet.bindings.is_empty());
        for b in &sheet.bindings {
            assert_ne!(
                sheetfile::vocab::output_platform(&b.output),
                Some(sheetfile::Platform::Playstation),
                "{}",
                b.output
            );
            assert!(
                caps.runs_output(&crate::format::controller_cell(&b.output)),
                "{}",
                b.output
            );
        }
        // So converting it changes nothing.
        let mut converted = p.clone();
        crate::xbox::convert(&mut converted);
        assert_eq!(converted.to_csv_text(), p.to_csv_text());
    }
}
