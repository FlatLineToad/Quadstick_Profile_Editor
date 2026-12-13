//! Giving the controller its profiles back after a firmware update
//! (`docs/superpowers/specs/2026-11-27-cargador-a-registro-reparto-diseno.md`, «Pasar un mando al reparto nuevo»), and
//! saying where they stand.
//!
//! Every update first copies the controller's files to the backups folder (`firmware.rs`). On the rev05b the store
//! survived the move to the layout of the loader A (bench, 2026-11-28), but a controller may come back from any update
//! with its store **empty** (a move that lost it, a new firmware B that cannot read it). Then, if the copy its last
//! update made is there, the app **offers** to send it back ([`Core::restore_offer`]), says so in its log, and sends it
//! only when asked ([`Core::restore_profiles`]). Never on its own.
//!
//! The copy belongs to **the controller it was made from**, not to its board: the owner has three rev05b. A controller is
//! its board and its port's USB serial number, the chip's unique id, which the firmware B and A's rescue both give (and
//! a 0.2.x before them: `usb_descriptors.c`). The BOOTSEL drive gives none, but an update from BOOTSEL has no session and
//! so makes no copy. When the system does not say the serial number, a copy and a controller of the same board match.
//!
//! What each controller's last copy is lives in [`OFFERS_FILE`], in the backups folder, so that it survives closing the
//! app: an update that made a copy and got the bootrom to take a file replaces that controller's entry; one that made
//! none keeps it (a later rescue rewrite, or the retry of a move whose store was already empty, still offers the copy
//! made before the store was lost).

use std::fs;
use std::io;
use std::path::Path;

use protocol::{PREFS_NAME, SLOTS_NAME, crc32, same_name, valid_name};
use serde::{Deserialize, Serialize};

use crate::controller::Connection;
use crate::log::Level;
use crate::save::is_busy;
use crate::{Core, CoreError, ProfilesAfterUpdate, RestoreOffer};

/// The largest file of a backup that is sent back: the controller holds files of up to 64 KiB.
const MAX_FILE: u64 = 64 * 1024;

/// The file, in the backups folder, with each controller's last copy.
pub(crate) const OFFERS_FILE: &str = "restore-offers.json";

/// The copy the last update of a controller made: which controller (its board and USB serial number, `None` when the
/// system did not say it) and the copy's folder (its name, inside the backups folder).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ControllerCopy {
    pub(crate) board: String,
    pub(crate) serial: Option<String>,
    pub(crate) dir: String,
}

impl ControllerCopy {
    /// It is the copy of the controller `board` with `serial`: the same board, and the same serial number unless one of
    /// the two is not known.
    fn is_of(&self, board: &str, serial: Option<&str>) -> bool {
        self.board == board
            && match (self.serial.as_deref(), serial) {
                (Some(a), Some(b)) => a == b,
                _ => true,
            }
    }
}

/// What [`OFFERS_FILE`] holds. A file that cannot be read or parsed counts as empty: it only loses offers.
fn read_copies(backups: &Path) -> Vec<ControllerCopy> {
    fs::read(backups.join(OFFERS_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// Writes [`OFFERS_FILE`] whole: to a temporary file first, then renamed over it.
fn write_copies(backups: &Path, copies: &[ControllerCopy]) -> io::Result<()> {
    fs::create_dir_all(backups)?;
    let tmp = backups.join(format!("{OFFERS_FILE}.tmp"));
    let text = serde_json::to_vec_pretty(copies).map_err(io::Error::other)?;
    fs::write(&tmp, text)?;
    fs::rename(&tmp, backups.join(OFFERS_FILE))
}

/// The files of a backup folder that can go back to a controller: valid names, at most 64 KiB, in order of name.
fn backup_files(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .map(|d| {
            d.filter_map(Result::ok)
                .filter(|e| {
                    e.metadata()
                        .is_ok_and(|m| m.is_file() && m.len() <= MAX_FILE)
                })
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| valid_name(n))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

impl Core {
    /// The copy the last update of the controller `board` with `serial` made, if its folder still has files.
    fn copy_of(&self, board: &str, serial: Option<&str>) -> Option<(ControllerCopy, Vec<String>)> {
        let copy = read_copies(&self.paths.backups)
            .into_iter()
            .rev()
            .find(|c| c.is_of(board, serial))?;
        let files = backup_files(&self.paths.backups.join(&copy.dir));
        (!files.is_empty()).then_some((copy, files))
    }

    /// An update of the controller `board` with `serial` made the copy `dir` and got the bootrom to take a file: it is
    /// now that controller's copy, on disk ([`OFFERS_FILE`]), in place of the one before. The offer is read from that
    /// file only, so if it cannot be written the copy is not offered: the log says so, and where the copy is, for the
    /// user to put the files back by hand.
    pub(crate) fn remember_copy(&mut self, board: String, serial: Option<String>, dir: String) {
        let copy = ControllerCopy { board, serial, dir };
        let mut copies = read_copies(&self.paths.backups);
        copies.retain(|c| !(c.board == copy.board && c.serial == copy.serial));
        copies.push(copy.clone());
        if let Err(e) = write_copies(&self.paths.backups, &copies) {
            self.record(
                Level::Warn,
                format!(
                    "could not write {OFFERS_FILE}, which says which backup belongs to each controller ({e}): the app will not offer to send this backup back to the controller; it is in the backups folder, in {}",
                    copy.dir
                ),
            );
        }
        self.last_update_copy = Some(copy);
    }

    /// What the app can say of the connected controller's profiles after its last update that made a copy:
    ///
    /// - [`ProfilesAfterUpdate::Kept`]: it runs its firmware B and holds exactly the files of that copy (names, sizes
    ///   and contents). With or without the loader A: a B that A did not launch (the 0.2.x layout, or one the bootrom
    ///   booted itself) reads its store the same way;
    /// - [`ProfilesAfterUpdate::Offer`]: it runs its firmware B launched by A, and its store is empty: the copy is
    ///   offered back ([`Core::restore_offer`]);
    /// - [`ProfilesAfterUpdate::Copied`]: the app has that controller's copy, and it cannot read its store now (A's
    ///   rescue, BOOTSEL, an update running), or its store is empty and it has no A: a move to the layout of the loader
    ///   A that is not finished, and "Update the firmware" finishes it first. It is offered once its firmware B starts
    ///   from A, if its store is empty. Also with no open session (no controller, one the app does not configure, an
    ///   update running): nothing says which controller it is, so it is the one of the last update of this run of the
    ///   app, if that update made a copy that is still there;
    /// - [`ProfilesAfterUpdate::Unknown`]: no update of this controller made a copy, or it holds other files (saved
    ///   since), or, with no session, no update of this run of the app made a copy that is still there.
    pub fn profiles_after_update(&self) -> ProfilesAfterUpdate {
        match &self.connection {
            Connection::Connected(m) => {
                let Some((copy, files)) = self.copy_of(&m.hello.board, m.usb_serial.as_deref())
                else {
                    return ProfilesAfterUpdate::Unknown;
                };
                if m.flash.is_empty() {
                    if m.hello.loader.is_none() {
                        return ProfilesAfterUpdate::Copied;
                    }
                    return ProfilesAfterUpdate::Offer {
                        offer: RestoreOffer {
                            backup_dir: copy.dir,
                            files,
                        },
                    };
                }
                let folder = self.paths.backups.join(&copy.dir);
                let same = m.flash.len() == files.len()
                    && files.iter().all(|name| {
                        fs::read(folder.join(name)).is_ok_and(|data| {
                            m.flash.iter().any(|f| {
                                same_name(&f.name, name)
                                    && f.size as usize == data.len()
                                    && f.crc == crc32(&data)
                            })
                        })
                    });
                if same {
                    ProfilesAfterUpdate::Kept
                } else {
                    ProfilesAfterUpdate::Unknown
                }
            }
            Connection::Rescue(r) => match self.copy_of(&r.hello.board, r.usb_serial.as_deref()) {
                Some(_) => ProfilesAfterUpdate::Copied,
                None => ProfilesAfterUpdate::Unknown,
            },
            // No session says which controller it is: the one of the last update of this run of the app, if it made a
            // copy that is still there.
            _ => match &self.last_update_copy {
                Some(c) if self.copy_of(&c.board, c.serial.as_deref()).is_some() => {
                    ProfilesAfterUpdate::Copied
                }
                _ => ProfilesAfterUpdate::Unknown,
            },
        }
    }

    /// The copy the app can send back to the connected controller, if there is one to offer: the controller runs its
    /// firmware B launched by A with its store empty, and the copy its last update made (see the module) still has
    /// files. `None` otherwise (also once the controller holds files again, or it is another controller).
    pub fn restore_offer(&self) -> Option<RestoreOffer> {
        match self.profiles_after_update() {
            ProfilesAfterUpdate::Offer { offer } => Some(offer),
            _ => None,
        }
    }

    /// On connecting: with a copy of this controller to offer, says in the log that it can be restored.
    pub(crate) fn note_restore_offer(&mut self) {
        if let Some(offer) = self.restore_offer() {
            self.record(
                Level::Info,
                format!(
                    "the controller came back from its last firmware update with its store empty: the {} files of its backup ({}) can be restored",
                    offer.files.len(),
                    offer.backup_dir
                ),
            );
        }
    }

    /// Sends the backup `backup_dir` back to the controller (`stage_*` of each file and one `commit`), **only** if it is
    /// the one [`Core::restore_offer`] offers; otherwise it does nothing and gives 0. Gives how many files were saved.
    /// Afterwards the controller is read again (the next poll connects it with its files), and with the copy's files on it
    /// its profiles are kept ([`Core::profiles_after_update`]).
    ///
    /// If the controller cannot save (`busy`, a `commit` that changes nothing: `PROTOCOL.md` §3), or any other request
    /// fails, what was staged is thrown away, the error is given and the offer stays: it can be tried again. A `commit`
    /// that answers without holding every file sent, with its size and CRC, is [`CoreError::NotConfirmed`]: it may have
    /// saved part of it, so the controller is read again too, and the offer stays while its store is empty.
    pub fn restore_profiles(&mut self, backup_dir: &str) -> Result<usize, CoreError> {
        let Some(offer) = self.restore_offer().filter(|o| o.backup_dir == backup_dir) else {
            return Ok(0);
        };
        let folder = self.paths.backups.join(&offer.backup_dir);
        let mut files = Vec::with_capacity(offer.files.len());
        for name in &offer.files {
            files.push((
                name.clone(),
                fs::read(folder.join(name)).map_err(CoreError::Io)?,
            ));
        }
        // `prefs.csv` first and `slots.csv` last: the profiles in between, so the slots name what is there.
        files.sort_by_key(|(n, _)| (!same_name(n, PREFS_NAME), same_name(n, SLOTS_NAME)));
        let Some(m) = self.controller() else {
            return Err(CoreError::NoController);
        };
        let sent = (|| {
            m.session.revert()?;
            for (name, data) in &files {
                m.session.stage(name, data)?;
            }
            m.session.commit()
        })();
        let sent = sent.map(|flash| {
            // What the controller says it holds now: every file sent, as it was sent.
            let missing: Vec<&str> = files
                .iter()
                .filter(|(name, data)| {
                    !flash.iter().any(|f| {
                        same_name(&f.name, name)
                            && f.size as usize == data.len()
                            && f.crc == crc32(data)
                    })
                })
                .map(|(name, _)| name.as_str())
                .collect();
            missing.join(", ")
        });
        match sent {
            Ok(missing) if !missing.is_empty() => {
                self.record(
                    Level::Error,
                    format!(
                        "the controller answered the commit of the restored files, but it does not hold {missing} as sent: it is read again, and the backup is still offered while its store is empty"
                    ),
                );
                let _ = self.revert_controller();
                self.read_controller_again();
                Err(CoreError::NotConfirmed)
            }
            Ok(_) => {
                self.record(
                    Level::Info,
                    format!(
                        "the {} files of the backup ({}) were saved on the controller again: it is read again",
                        files.len(),
                        offer.backup_dir
                    ),
                );
                self.read_controller_again();
                Ok(files.len())
            }
            Err(e) => {
                if is_busy(&e) {
                    self.record(
                        Level::Warn,
                        "the controller could not save the restored files (busy): nothing was saved, it can be tried again",
                    );
                } else {
                    self.record(
                        Level::Error,
                        format!("could not restore the profiles on the controller: {e}"),
                    );
                }
                // What was staged would run on the controller unsaved: away with it (unplugged, it already is).
                let _ = self.revert_controller();
                Err(e.into())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn copy(board: &str, serial: Option<&str>, dir: &str) -> ControllerCopy {
        ControllerCopy {
            board: board.into(),
            serial: serial.map(str::to_owned),
            dir: dir.into(),
        }
    }

    /// A copy is its controller's: the same board, and the same serial number unless one is not known.
    #[test]
    fn a_copy_belongs_to_its_controller() {
        let c = copy("rev05b", Some("E1"), "d");
        assert!(c.is_of("rev05b", Some("E1")));
        assert!(!c.is_of("rev05b", Some("E2")), "another unit");
        assert!(!c.is_of("rev04b", Some("E1")), "another board");
        assert!(c.is_of("rev05b", None), "a system that does not say it");
        assert!(copy("rev05b", None, "d").is_of("rev05b", Some("E2")));
    }

    /// The file keeps one copy per controller, and a damaged one only loses the offers.
    #[test]
    fn the_copies_file_round_trips_and_a_bad_one_is_empty() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("backups");
        assert!(read_copies(&dir).is_empty());
        let copies = [copy("rev05b", Some("E1"), "a"), copy("rev05b", None, "b")];
        write_copies(&dir, &copies).unwrap();
        assert_eq!(read_copies(&dir), copies);
        assert!(!dir.join(format!("{OFFERS_FILE}.tmp")).exists());
        fs::write(dir.join(OFFERS_FILE), b"{not json").unwrap();
        assert!(read_copies(&dir).is_empty());
    }
}
