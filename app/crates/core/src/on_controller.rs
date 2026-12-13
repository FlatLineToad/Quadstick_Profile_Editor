//! Where the open profile stands relative to the controller, and "Test on the controller".
//!
//! Opening a profile sends nothing to the controller (spec §3: "Looking at a profile changes nothing"), so the
//! controller may be running something other than what the editor shows: another game's profile, another
//! version of the same one, or the factory one. [`OnController`] says so, and [`Core::try_on_controller`] sends the
//! open profile to the controller without saving it so that the drawing and the controller match.
//!
//! The state **asks the controller nothing**: it comes from what the core already knows, which is the flash
//! list (`ls` on connecting and the `commit` of each save), what it itself has sent for testing
//! (`Live`: file and CRC of the last one sent), the provisional content reported by the
//! last `status`, and the CRC of the text the editor has now.

use profiles::{OnController, ProfileView};
use protocol::{crc32, same_name};

use crate::log::Level;
use crate::state::OpenProfile;
use crate::{Core, CoreError};

/// The name of a profile file, to display it when the game's name is not known: without `.csv` and with
/// spaces instead of `_` (`Okami_HD.csv` → `Okami HD`).
pub(crate) fn plain_name(file: &str) -> String {
    let without_extension = file
        .len()
        .checked_sub(".csv".len())
        .filter(|&cut| file.is_char_boundary(cut))
        .filter(|&cut| file[cut..].eq_ignore_ascii_case(".csv"))
        .map_or(file, |cut| &file[..cut]);
    without_extension.replace('_', " ")
}

impl Core {
    /// The name to display for the profile of that file: the index's if it has an entry there, with a game or without
    /// one (the name it was given, with the accents and apostrophes the file does not have: `Baldurs_Gate_3.csv` is
    /// "Baldur's Gate 3") and, if not, the file's name without `.csv` or `_` ([`plain_name`]).
    pub(crate) fn profile_name(&self, file: &str) -> String {
        self.store
            .as_ref()
            .and_then(|a| a.entry(file))
            .map_or_else(|| plain_name(file), |e| e.name.clone())
    }

    /// Where the open profile stands relative to the controller. Does not talk to the controller.
    ///
    /// In order:
    /// 1. without a configurable controller → [`OnController::NoController`];
    /// 2. the controller is testing (unsaved) exactly this profile (with its advanced settings, which
    ///    are its rows) and these preferences → [`OnController::Trying`];
    /// 3. otherwise, what the flash **holds** rules (`prefs.csv` and `slots.csv` are not profiles). With a controller **with
    ///    slots**, what counts is this profile's slot (among those the controller holds, not those of the app):
    ///    - it is in none → [`OnController::NoSlot`] (the controller holding other profiles does not prevent saving this one);
    ///    - it is in one → [`OnController::Saved`] or [`OnController::OtherVersion`], as below, with that slot's file.
    ///
    ///    Without slots (earlier firmware, a single profile):
    ///    - no profile → [`OnController::NoProfile`] (it uses the factory one);
    ///    - a file with another name → [`OnController::Other`];
    ///    - this same file with the same CRC as the app's text, **nothing provisional** and no unsaved change
    ///      in the profile or the preferences (a change whose live test failed has not
    ///      reached the controller) → [`OnController::Saved`];
    ///    - this same file with another CRC, with something provisional that is not this copy or with local
    ///      changes that the controller does not have → [`OnController::OtherVersion`].
    ///
    ///    Advanced settings are rows of the profile: a change to one is a change to the profile.
    pub(crate) fn on_controller_of(&self, a: &OpenProfile) -> OnController {
        let Some(m) = self.controller() else {
            return OnController::NoController;
        };
        let file = &a.disk.file;
        let profile_crc = crc32(a.editing.profile_csv().as_bytes());
        let is_being_tried = m.has_staged()
            && m.live.as_ref().is_some_and(|v| {
                v.profile.as_ref().is_some_and(|p| {
                    same_name(&p.file, file)
                        && p.profile_crc == profile_crc
                        && p.prefs_crc == crc32(a.editing.prefs_csv().as_bytes())
                })
            });
        if is_being_tried {
            return OnController::Trying;
        }
        let saved = if m.has_slots {
            let in_its_slot = m
                .slots
                .as_ref()
                .and_then(|r| r.slot_of(file))
                .and_then(|_| m.flash.iter().find(|f| same_name(&f.name, file)));
            match in_its_slot {
                Some(f) => Some(f),
                None => return OnController::NoSlot,
            }
        } else {
            m.profile_in_flash()
        };
        match saved {
            None => OnController::NoProfile,
            Some(f) if same_name(&f.name, file) => {
                // The cheap conditions first: while editing, the canonical comparison (it parses and rewrites the
                // saved CSV) would otherwise run on every view.
                let same = !m.has_staged()
                    && !a.local_changes()
                    && (f.crc == profile_crc || m.saves_like_app(&f.name, profile_crc));
                if same {
                    OnController::Saved
                } else {
                    OnController::OtherVersion {
                        file: f.name.clone(),
                        name: self.profile_name(&f.name),
                    }
                }
            }
            Some(f) => OnController::Other {
                file: f.name.clone(),
                name: self.profile_name(&f.name),
            },
        }
    }

    /// "Test on the controller": sends the open profile (and the preferences) to the controller **without saving it**,
    /// like the first edit, so that the controller runs what is shown. Afterwards
    /// [`Core::has_changes`] is true (the controller holds something provisional): the bar says "unsaved
    /// changes", closing or switching profile asks, and [`Core::discard`] returns the controller to what
    /// it had.
    ///
    /// It is the same path as each edit's live test: it returns to what is saved (`revert`), provisionally
    /// removes another game's profile that the controller holds, and sends `prefs.csv` and the
    /// profile (with its advanced settings). It does nothing if it is already being tested
    /// ([`OnController::Trying`]). **With the profile already saved ([`OnController::Saved`]) it does send it
    /// again**: the interface does not offer the button in that case, but the command does not trust the view. If the
    /// controller does not answer, the failure is recorded in the log and returned.
    ///
    /// Gives [`CoreError::NoOpenProfile`] with no open profile and [`CoreError::NoController`] without a
    /// configurable controller (nothing is written to a firmware that is not understood). With a profile that the controller
    /// would discard entirely to run the factory one ([`profiles::Editing::format_problems`]) it gives the error of
    /// [`profiles::Editing::check_format`] without sending anything, like "Save".
    pub fn try_on_controller(&mut self) -> Result<ProfileView, CoreError> {
        let a = self.open_profile.as_ref().ok_or(CoreError::NoOpenProfile)?;
        if self.controller().is_none() {
            return Err(CoreError::NoController);
        }
        a.editing.check_format()?;
        // With all 5 slots taken by other profiles there is nowhere to test it.
        if matches!(self.slot_target(&a.disk.file), Some(None)) {
            return Err(CoreError::NoFreeSlot);
        }
        if !matches!(self.on_controller_of(a), OnController::Trying) {
            let file = a.disk.file.clone();
            // From scratch: whatever was believed to be under test is no longer taken as good.
            if let Some(m) = self.controller_mut() {
                m.live = None;
            }
            match self.sync_desired(true) {
                Some(Ok(())) => self.record(
                    Level::Info,
                    format!("{file} is being tested on the controller, unsaved"),
                ),
                Some(Err(e)) => {
                    self.controller_failure("could not test the profile on the controller", &e);
                    return Err(e.into());
                }
                None => return Err(CoreError::NoController),
            }
        }
        self.view().ok_or(CoreError::NoOpenProfile)
    }
}

#[cfg(test)]
mod tests {
    use super::plain_name;

    #[test]
    fn the_plain_name_drops_the_extension_and_the_underscores() {
        assert_eq!(plain_name("Okami_HD.csv"), "Okami HD");
        assert_eq!(plain_name("old.csv"), "old");
        assert_eq!(plain_name("UPPER.CSV"), "UPPER");
        assert_eq!(plain_name("a.b_c.csv"), "a.b c");
    }

    #[test]
    fn the_plain_name_does_not_panic_on_odd_input() {
        assert_eq!(plain_name(""), "");
        assert_eq!(plain_name(".csv"), "");
        assert_eq!(plain_name("no_extension"), "no extension");
        // A cut in the middle of a multi-byte character: the whole name is kept.
        assert_eq!(plain_name("añ"), "añ");
        assert_eq!(plain_name("ñññ"), "ñññ");
    }
}
