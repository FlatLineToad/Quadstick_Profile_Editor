//! "Save": first the controller (`commit`, all or nothing) and, if it confirms, the PC.
//!
//! Saves at once what the app has unsaved: the open profile, with its preferences (`prefs.csv`) and
//! with its advanced settings, which are rows of the profile itself, and —with a controller with slots— the `slots.csv` that
//! puts it in its slot: a single `commit`.
//!
//! If the link is cut during the save it is not known whether the controller managed to save: what was
//! expected is noted (the name and text of each file, from which their CRCs come) and, on
//! reconnecting, it is compared with `ls` ([`crate::AfterReconnect`]). The disk is only written if the controller
//! confirms, now or on reconnecting.
//!
//! If the controller saves and the PC does not (disk full, file open in another program…), what the controller
//! already holds **is what is saved**: the working copy is left clean on top of it and the profile's state
//! relative to the controller is the true one. What is missing on the PC is remembered ([`Core::pc_copy_stale`]),
//! the log warns and it is retried on the next "Save", on reconnecting the controller and on
//! closing, or on request ([`Core::retry_pc_copy`]).
//!
//! Without a controller, "Save" writes nothing; "Save on the PC" ([`Core::save_on_pc`]) writes the profile alone to
//! the profiles folder, so the work is kept and the game shows it. The controller's default values changed here stay
//! unsaved: they only live on the controller.

use std::io;

use link::LinkError;
use profiles::ProfileError;
use protocol::{ControllerFile, SLOTS_NAME, crc32, reserved_name, same_name};

use crate::controller::{PREFS, SlotTarget};
use crate::folder::CONTROLLER_BACKUP_ORIGIN;
use crate::log::Level;
use crate::{
    AfterReconnect, ConfirmReason, Core, CoreError, Notification, PrefConflict, SaveOutcome,
};

/// The profile that a "Save" leaves in the flash, with its preferences. Its advanced settings are rows of the
/// profile itself: there is no other file.
#[derive(Clone)]
pub(crate) struct PendingSave {
    pub(crate) file: String,
    pub(crate) profile: String,
    pub(crate) prefs: String,
    /// With slots: its slot, the `slots.csv` that is written with it (if it changes) and the profiles that leave the controller.
    /// `None` without slots.
    pub(crate) slot: Option<SlotTarget>,
}

impl PendingSave {
    /// The flash is that of this save: the profile and `prefs.csv` with their CRCs and, without slots, no other profile; with
    /// slots, the `slots.csv` written (if one was written) and none of the profiles that were leaving.
    pub(crate) fn met_in(&self, flash: &[ControllerFile]) -> bool {
        let has = |name: &str, text: &str| {
            let crc = crc32(text.as_bytes());
            flash
                .iter()
                .any(|f| same_name(&f.name, name) && f.crc == crc)
        };
        let rest = match &self.slot {
            None => flash
                .iter()
                .all(|f| reserved_name(&f.name) || same_name(&f.name, &self.file)),
            Some(r) => {
                r.slots.as_deref().is_none_or(|t| has(SLOTS_NAME, t))
                    && !flash
                        .iter()
                        .any(|f| r.remove.iter().any(|q| same_name(q, &f.name)))
            }
        };
        has(&self.file, &self.profile) && has(PREFS, &self.prefs) && rest
    }

    /// What is saved, for the log: the profile's file.
    pub(crate) fn description(&self) -> String {
        self.file.clone()
    }
}

/// The `commit` said `busy`: nothing changed, neither the flash, nor the provisional content, nor the file in progress
/// (PROTOCOL.md §3). The app does not depend on the latter: it sends each whole file before the `commit`.
pub(crate) fn is_busy(e: &LinkError) -> bool {
    matches!(e, LinkError::Controller(m) if m.code == "busy")
}

/// Which of the controller's default values would be overwritten on saving, to say so in a sentence ("Hard threshold: 50 on the
/// controller, 45 here"). `None` if there are none.
pub(crate) fn conflicts_text(conflicts: &[profiles::PrefsConflict]) -> Option<String> {
    if conflicts.is_empty() {
        return None;
    }
    Some(
        conflicts
            .iter()
            .map(|c| {
                format!(
                    "\"{}\": {} on the controller, {} here",
                    c.label, c.controller_value, c.app_value
                )
            })
            .collect::<Vec<_>>()
            .join("; "),
    )
}

impl Core {
    /// Saves the working copy: on the controller (`commit` of what was live-tested, sending it first if
    /// needed) and, if the controller confirms, in the profiles folder. The open profile is saved, with its
    /// advanced settings, and its preferences, in a single `commit`. With no open profile there is nothing to
    /// save ([`CoreError::NoOpenProfile`]), except retrying the PC copy that was left behind.
    ///
    /// - Without a configurable controller: [`SaveOutcome::NoController`]; nothing is written, not even on the PC
    ///   ([`Core::save_on_pc`] does that).
    /// - If the flash holds another game's profile and it was not confirmed: [`SaveOutcome::NeedsConfirmation`].
    ///   With confirmation, that profile is removed in the same `commit`.
    /// - If what would be replaced is another version **of this same profile**: the same question, with
    ///   `replaces` = the file and `reason` = who has it (`version_on_controller` if another PC or an earlier session
    ///   saved it; `changed_on_pc` if the file changed outside the app). With confirmation, the controller's version is
    ///   first left in `backups/` (`<name>.from-controller.<date>.csv`; if that cannot be done, nothing is saved).
    /// - If a default value (`prefs.csv`) changed here differs from the one the connected controller
    ///   then holds: `NeedsConfirmation` with `replaces` = `prefs.csv` and `reason` = the values that would be overwritten.
    ///   Without a conflict nothing is asked.
    /// - If the controller's `prefs.csv` cannot be used: the same question with an empty `name`; it is replaced
    ///   entirely by the app's.
    /// - With both at once (another profile and a `prefs.csv` conflict) there are **two questions in a row**:
    ///   `save(false)` asks about the profile, `save(true)` about `prefs.csv` and only the next
    ///   `save(true)` saves. A `save(true)` with no previous question confirms everything.
    /// - A profile that the controller would discard because of its **format** ([`profiles::Editing::format_problems`]),
    ///   with a sensitivity it cannot honour ([`profiles::Editing::chain_problems`]) or with
    ///   badly ordered advanced thresholds, is not saved; the error says which row or value and what to do.
    /// - If the controller says `busy`, nothing changes and it can be retried. If the link is cut, it will be known on
    ///   reconnecting whether it did save.
    /// - If the controller answers the `commit` but does not hold what was sent: [`CoreError::NotConfirmed`], nothing is
    ///   noted as saved and the connection is dropped, so that everything is read again on reconnecting.
    /// - A confirmation answers the question that was asked: if by then the question is another one (another
    ///   controller, another profile in the way), that one is asked instead.
    /// - With slots and the app's slot table stale (the controller holds another table than the app's changes started
    ///   from), only this profile's slot is written, on top of the controller's table; if that slot holds another
    ///   profile on the controller, it asks ([`ConfirmReason::OtherProfile`]). The app's other slot changes stay pending.
    /// - If the controller saves and the PC copy cannot be written:
    ///   [`SaveOutcome::SavedWithoutPcCopy`] (not an error); the copy is left stale and is
    ///   retried (see the module's `//!`).
    pub fn save(&mut self, confirm_replace: bool) -> Result<SaveOutcome, CoreError> {
        // A confirmation answers the last thing asked (only looked at if `confirm_replace`); each save
        // starts with no questions asked.
        let profile_asked = std::mem::take(&mut self.profile_asked);
        // What an earlier save left unwritten on the PC is tried first.
        let was_outdated = self.pending_pc_copy.is_some();
        let outdated = self.retry_pending_copy();
        let p = match self.open_profile.as_ref() {
            Some(a) => {
                // With a format the controller does not recognise (it would discard the whole profile and run the factory one), with
                // a sensitivity it cannot honour (it would throw it all away and load the factory one) or with badly ordered
                // advanced thresholds (it would discard those preferences): it is not saved.
                a.editing.check_format()?;
                a.editing.check_chain()?;
                a.editing
                    .advanced()
                    .check_order(&a.editing.general_prefs())?;
                PendingSave {
                    file: a.disk.file.clone(),
                    profile: a.editing.profile_csv(),
                    prefs: a.editing.prefs_csv(),
                    slot: None,
                }
            }
            // Nothing new to save: only, perhaps, the PC copy that was left behind.
            None => {
                return match (was_outdated, outdated) {
                    (true, Ok(())) => Ok(SaveOutcome::Done),
                    (true, Err(e)) => Ok(self.saved_without_pc_copy(&e)),
                    (false, _) => Err(CoreError::NoOpenProfile),
                };
            }
        };
        // With slots: its slot (its own or the first free one). With all 5 taken by others, it asks which one is
        // replaced and nothing else is done until the interface assigns one and saves again.
        let mut p = p;
        if self.controller().is_some_and(|m| m.has_slots) {
            crate::slots::name_for_slot(&p.file)?;
        }
        match self.slot_target(&p.file) {
            None => {}
            Some(Some(d)) => p.slot = Some(d),
            Some(None) => {
                return Ok(SaveOutcome::NeedsSlot {
                    occupied: self.occupied_slots(),
                });
            }
        }
        // The PC could not be brought up to date and this is another profile: it would replace the one still to be copied.
        if let (Err(e), Some(before)) = (&outdated, self.pending_pc_copy.as_ref())
            && !same_name(&before.file, &p.file)
        {
            return Err(CoreError::PcCopyOutdated {
                file: before.file.clone(),
                detail: self.without_pc_paths(&e.to_string()),
            });
        }
        let local_changes = self
            .open_profile
            .as_ref()
            .is_some_and(crate::state::OpenProfile::local_changes);
        // Controller default values that were changed here and that the controller has different: saving would overwrite them.
        let prefs_conflict = self
            .open_profile
            .as_ref()
            .map(|a| PrefConflict::from(a.editing.conflicts_with_controller()))
            .filter(|c| !c.is_empty());
        // The `prefs.csv` the controller has cannot be used as it is (the controller does not read it, not like the app, or the app does not
        // understand it): the app starts from the factory values and saves its own in its place, but it is someone else's file and it is first
        // asked about. An empty one is like having none: there is nothing to overwrite.
        let prefs_to_replace = self
            .controller()
            .is_some_and(|m| m.flash.iter().any(|f| same_name(&f.name, PREFS)))
            && self
                .controller_prefs
                .as_deref()
                .is_none_or(|t| profiles::usable_prefs(t).is_err());
        // Another version of this same profile that would be lost on saving (the controller's, or the PC's).
        let foreign_version = self.foreign_version_on_controller(&p);
        // The controller already holds exactly this and nothing is being tested: nothing is written, neither on the controller nor on the PC.
        let already_saved = !local_changes
            && self
                .controller()
                .is_some_and(|m| !m.has_staged() && p.met_in(&m.flash));
        let pc_changed_outside = !already_saved && self.pc_changed_outside();
        let desired = self.desired(true);
        let before = self.controller_state();
        // Without slots, the other game's profile that gets replaced (it asks); with slots, those that lose their slot
        // (already asked about when assigning it) are only counted in the log.
        let Some(replaces) = self.controller().map(|m| m.other_profiles(&p.file)) else {
            return Ok(SaveOutcome::NoController);
        };
        let substitutes = p
            .slot
            .as_ref()
            .map_or_else(|| replaces.clone(), |r| r.remove.clone());
        // Without slots, the other game's profile; with slots and the app's table stale, the different profile the
        // controller holds in the target slot (an assignment against an up-to-date table was asked when it was made).
        let other_profile = replaces
            .first()
            .or_else(|| p.slot.as_ref().and_then(|r| r.replaces.as_ref()));
        let question = if let Some(other) = other_profile {
            Some((
                other.clone(),
                ConfirmReason::OtherProfile {
                    name: self.profile_name(other),
                },
            ))
        } else if foreign_version.is_some() {
            Some((p.file.clone(), ConfirmReason::VersionOnController))
        } else if pc_changed_outside {
            Some((p.file.clone(), ConfirmReason::ChangedOnPc))
        } else {
            None
        };
        // A confirmation answers the question that was asked: if the question now is another one (the controller
        // changed while the dialog was open), it is asked again. With nothing asked before it confirms everything.
        if let Some(q) = question {
            let answered =
                confirm_replace && profile_asked.as_ref().is_none_or(|before| *before == q);
            if !answered {
                self.profile_asked = Some(q.clone());
                let (replaces, reason) = q;
                return Ok(SaveOutcome::NeedsConfirmation { replaces, reason });
            }
        }
        // The same with the controller's default sensitivity: `replaces` is `prefs.csv` and `reason`, which values are
        // overwritten. It comes **after** the profile-replacement one: confirming one does not cover the other,
        // because one dialog says nothing about the other. A `save(true)` with no question before it confirms
        // everything, as always.
        // With a controller `prefs.csv` that cannot be used, the same question without values to name: it is replaced entirely.
        let prefs_question = if prefs_to_replace {
            Some(ConfirmReason::UnusableControllerPrefs)
        } else {
            prefs_conflict.map(|conflicts| ConfirmReason::ControllerPrefs { conflicts })
        };
        if let Some(reason) = prefs_question
            && (!confirm_replace || profile_asked.is_some())
        {
            return Ok(SaveOutcome::NeedsConfirmation {
                replaces: "prefs.csv".to_owned(),
                reason,
            });
        }
        if already_saved {
            // The controller already holds exactly this: the flash is not written for nothing.
            return Ok(match outdated {
                Ok(()) => SaveOutcome::Done,
                Err(e) => self.saved_without_pc_copy(&e),
            });
        }
        // The controller version that is going to be replaced is first left in `backups/`: if that cannot be done, it is not replaced.
        if let Some(text) = &foreign_version {
            self.back_up_controller_version(&p.file, text)?;
        }
        // The profiles leaving the controller (with slots, those that lose their slot; without them, the other game's that
        // is replaced): if the PC does not have them, they are first left in `backups/`; if that cannot be done, none leaves.
        match &p.slot {
            Some(r) => self.ensure_on_pc(&r.remove)?,
            None => self.ensure_on_pc(&replaces)?,
        }
        let Some(m) = self.controller_mut() else {
            return Ok(SaveOutcome::NoController);
        };
        let (r, in_commit) = match m.sync(&desired) {
            Ok(()) => (m.session.commit(), true),
            Err(e) => (Err(e), false),
        };
        match r {
            Ok(flash) => {
                if let Some(m) = self.controller_mut() {
                    m.flash.clone_from(&flash);
                    m.staged.staged.clear();
                    m.staged.removed.clear();
                    // The `commit` also saved the active slot.
                    m.slot_unsaved = false;
                    // Saving does not change what the controller runs, except with no active profile: then
                    // it runs the factory one if what is saved has no profile either (`PROTOCOL.md` §6).
                    if m.staged.profile.is_none() {
                        m.staged.factory = m.profile_in_flash().is_none();
                    }
                }
                self.pending = None;
                if !p.met_in(&flash) {
                    // The controller says it saved, but it does not hold what was sent: what it holds is no longer
                    // known, so nothing is noted as saved. The connection is dropped and everything is read again on
                    // reconnecting; the changes stay unsaved in the app.
                    self.record(Level::Error, CoreError::NotConfirmed.to_string());
                    self.disconnect();
                    return Err(CoreError::NotConfirmed);
                }
                if let Some(m) = self.controller_mut() {
                    m.note_saved(&p.file, &p.profile);
                    if let Some(r) = &p.slot {
                        m.saved_profiles
                            .retain(|(n, _)| !r.remove.iter().any(|q| same_name(q, n)));
                        if let Some(t) = &r.slots {
                            m.slots = Some(m.slots_from_text(Some(t)));
                        }
                        // The `commit` also saves the active slot, and may change it: it is asked.
                        if let Ok(st) = m.session.status() {
                            m.adopt_state(st);
                        }
                    }
                }
                if let Some(r) = &p.slot {
                    self.slots_after_save(Some((&p.file, r.n)), r.from_controller_table);
                }
                let r = self.after_confirm(&p, &substitutes);
                self.notify_if_changed(&before);
                r
            }
            Err(e) if in_commit && is_busy(&e) => {
                // The controller could not write: it has not touched the flash or the provisional content (§3), so
                // what is being tested keeps being tested. It can be retried.
                self.record(Level::Error, format!("not saved: {e}"));
                // The synchronisation before the `commit` may have changed what the controller runs (the profile
                // instead of the factory one): the interface has to find out even though the `commit` failed.
                self.notify_if_changed(&before);
                Err(e.into())
            }
            Err(e @ LinkError::Controller(_)) => {
                // The controller said no: nothing has changed, and it can be retried.
                self.controller_failure("not saved", &e);
                self.notify_if_changed(&before);
                Err(e.into())
            }
            Err(e) => {
                // It is not known whether the controller managed to save (the link was cut, it did not answer in time or it answered
                // something unreadable). The connection is dropped: on reopening it (the next polling pass, if the
                // controller is still there) the flash is read and compared with what was expected.
                self.pending = Some(p);
                self.record(
                    Level::Error,
                    format!(
                        "the save was cut off ({e}): when the controller is connected again it will be seen whether it was saved"
                    ),
                );
                self.disconnect();
                Err(e.into())
            }
        }
    }

    /// "Save on the PC": writes the open profile **to the profiles folder alone**, without the controller: its rows, the
    /// game's sensitivity and its advanced settings (rows of the profile). It is the way out of a "Save" with no
    /// controller ([`SaveOutcome::NoController`]): the work is kept, and the game shows the profile as it is now.
    ///
    /// - With a configurable controller connected it is [`Core::save`]: with the controller, a profile is always saved on
    ///   both (whatever it returns).
    /// - The controller's default values changed here (`prefs.csv`) are not saved: they live on the controller and stay
    ///   unsaved, so [`Core::has_changes`] can still be true afterwards.
    /// - The same refusals as [`Core::save`]: a profile the controller would discard because of its format, with a
    ///   sensitivity it cannot honour or with badly ordered advanced thresholds is not written; the error says why.
    /// - If the file changed in the profiles folder outside the app: [`SaveOutcome::NeedsConfirmation`] with
    ///   [`ConfirmReason::ChangedOnPc`]. With `confirm_replace` (answering that question) it is overwritten; what was
    ///   there stays in `backups/`, as with every save.
    /// - The PC copy an earlier save left behind is tried first. If it is another profile's and still cannot be written,
    ///   nothing is saved ([`CoreError::PcCopyOutdated`]); if it is this profile's, what is written now replaces it.
    /// - With nothing of the profile unsaved, nothing is written.
    /// - Written: [`SaveOutcome::SavedOnPc`]. The undo history starts again, as after any save.
    pub fn save_on_pc(&mut self, confirm_replace: bool) -> Result<SaveOutcome, CoreError> {
        if self.controller().is_some() {
            return self.save(confirm_replace);
        }
        let profile_asked = std::mem::take(&mut self.profile_asked);
        let outdated = self.retry_pending_copy();
        let a = self.open_profile.as_ref().ok_or(CoreError::NoOpenProfile)?;
        a.editing.check_format()?;
        a.editing.check_chain()?;
        a.editing
            .advanced()
            .check_order(&a.editing.general_prefs())?;
        let p = PendingSave {
            file: a.disk.file.clone(),
            profile: a.editing.profile_csv(),
            prefs: a.editing.prefs_csv(),
            slot: None,
        };
        let profile_changes = a.imported || a.editing.profile_dirty();
        // The PC copy left behind is of the profile now being saved, which replaces it once written.
        let replaces_pending = self
            .pending_pc_copy
            .as_ref()
            .is_some_and(|c| same_name(&c.file, &p.file));
        if let Err(e) = &outdated
            && !replaces_pending
        {
            let file = self
                .pending_pc_copy
                .as_ref()
                .map_or_else(String::new, |c| c.file.clone());
            return Err(CoreError::PcCopyOutdated {
                file,
                detail: self.without_pc_paths(&e.to_string()),
            });
        }
        if !profile_changes && !replaces_pending {
            return Ok(SaveOutcome::SavedOnPc);
        }
        // The file changed outside the app since it was read: overwriting it is asked first, as in "Save".
        if self.pc_changed_outside() {
            let q = (p.file.clone(), ConfirmReason::ChangedOnPc);
            let answered =
                confirm_replace && profile_asked.as_ref().is_none_or(|before| *before == q);
            if !answered {
                self.profile_asked = Some(q.clone());
                let (replaces, reason) = q;
                return Ok(SaveOutcome::NeedsConfirmation { replaces, reason });
            }
        }
        self.write_profile_to_disk(&p)?;
        if replaces_pending {
            self.pending_pc_copy = None;
        }
        let controller_values = match self.open_profile.as_mut() {
            Some(a) => {
                a.editing.mark_profile_saved();
                a.imported = false;
                a.history.clear();
                a.editing.controller_dirty()
            }
            None => false,
        };
        let text = if controller_values {
            format!(
                "saved {} on the PC only, without the controller; the controller's default values changed here stay unsaved",
                p.description()
            )
        } else {
            format!(
                "saved {} on the PC only, without the controller",
                p.description()
            )
        };
        self.record(Level::Info, text);
        Ok(SaveOutcome::SavedOnPc)
    }

    /// The text of the version of `p.file` that the controller holds and that **nobody else has**: neither the one about to be saved, nor
    /// the PC file as it was read, nor the one pending copy to the PC. It is what "Save"
    /// would replace without leaving a trace: it was saved on another PC with the same controller, or here with the PC copy stale and the
    /// app closed before bringing it up to date. `None` if the controller holds this same one (or does not hold this profile).
    fn foreign_version_on_controller(&self, p: &PendingSave) -> Option<String> {
        let m = self.controller()?;
        let text = m.saved_profile(&p.file)?;
        let controller_value = profiles::canonical_profile(text);
        let from_pc = self
            .open_profile
            .as_ref()
            .filter(|a| same_name(&a.disk.file, &p.file))
            .map(|a| a.disk.text.as_str());
        let pending = self
            .pending_pc_copy
            .as_ref()
            .filter(|c| same_name(&c.file, &p.file))
            .map(|c| c.profile.as_str());
        let known = [Some(p.profile.as_str()), from_pc, pending]
            .into_iter()
            .flatten()
            .any(|t| profiles::canonical_profile(t) == controller_value);
        (!known).then(|| text.to_owned())
    }

    /// The open profile's file changed in the profiles folder since it was read (Excel, another PC through OneDrive) and what
    /// is there now says something else: writing over it would lose track of it (it stays in `backups/`, but the app does not
    /// show it). A deleted, unreadable file or one rewritten with the same content (Excel saves it with `;`) does not count.
    fn pc_changed_outside(&self) -> bool {
        let (Some(a), Some(store)) = (self.open_profile.as_ref(), self.store.as_ref()) else {
            return false;
        };
        if !store.external_change(&a.disk) {
            return false;
        }
        store.load(&a.disk.file).is_ok_and(|now| {
            profiles::canonical_profile(&now.text) != profiles::canonical_profile(&a.disk.text)
        })
    }

    /// Leaves in `backups/` what the controller held of `file` before replacing it.
    pub(crate) fn back_up_controller_version(
        &mut self,
        file: &str,
        text: &str,
    ) -> Result<(), CoreError> {
        let path = self
            .store_mut()?
            .save_backup_of(file, CONTROLLER_BACKUP_ORIGIN, text)?;
        let copy = path
            .file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
        self.record(
            Level::Info,
            format!(
                "{file}: the version the controller held is kept in the backups folder ({copy}) before being replaced"
            ),
        );
        Ok(())
    }

    /// The `commit` went well and the flash is the expected one (checked by the caller): the controller already holds
    /// what was saved and it is written to the PC.
    fn after_confirm(
        &mut self,
        p: &PendingSave,
        replaces: &[String],
    ) -> Result<SaveOutcome, CoreError> {
        self.mark_saved_on_controller(p);
        // What was left behind by an earlier save was of this same profile (otherwise, `save` would already
        // have refused): the current one replaces it.
        self.pending_pc_copy = None;
        if let Err(e) = self.copy_to_pc(p.clone()) {
            // The controller already holds it: it is not a "Save" error but a save that is missing the PC.
            return Ok(self.saved_without_pc_copy(&e));
        }
        let text = if replaces.is_empty() {
            format!("saved {} on the controller and on the PC", p.description())
        } else {
            format!(
                "saved {} on the controller and on the PC; it replaces {}",
                p.description(),
                replaces.join(", ")
            )
        };
        self.record(Level::Info, text);
        Ok(SaveOutcome::Done)
    }

    /// What the controller has just confirmed is now what the controller holds: the working copies that are
    /// that same thing become the saved state, **whether or not the PC could be written**. If they have already changed, the
    /// changes stay.
    ///
    /// - The controller's preferences are the ones that were saved.
    /// - The profile's working copy (with its advanced settings) is left clean if it is still what was
    ///   saved, and becomes the saved state if it had no changes (it was discarded in the meantime: otherwise,
    ///   it would show the earlier one). The new copy's preferences are the controller's. If it had new changes,
    ///   they stay, and the saved preferences become the basis of their "unsaved" (not a conflict).
    fn mark_saved_on_controller(&mut self, p: &PendingSave) {
        self.controller_prefs = Some(p.prefs.clone());
        let equal = self.open_profile.as_ref().is_some_and(|a| {
            a.disk.file == p.file
                && a.editing.profile_csv() == p.profile
                && a.editing.prefs_csv() == p.prefs
        });
        if equal {
            if let Some(a) = self.open_profile.as_mut() {
                a.editing.clear();
                a.imported = false;
                a.history.clear();
            }
        } else if self
            .open_profile
            .as_ref()
            .is_some_and(|a| a.disk.file == p.file && !a.local_changes())
        {
            match self.editing_of(&p.profile) {
                Ok(editing) => {
                    if let Some(a) = self.open_profile.as_mut() {
                        a.editing = editing;
                        a.history.clear();
                    }
                }
                Err(e) => self.record(Level::Error, e.to_string()),
            }
        } else if let Some(a) = self.open_profile.as_mut().filter(|a| a.disk.file == p.file) {
            // Something was changed after saving (an interrupted save that did arrive): the changes stay, but what
            // the controller holds of `prefs.csv` is now the basis, not a controller value to overwrite.
            a.editing.mark_prefs_saved(&p.prefs);
            a.history.clear();
        }
    }

    /// Writes to the PC what the controller already holds. If that cannot be done, the PC copy is left **stale**:
    /// what is missing is remembered, the log warns and it is retried ([`Core::save`], on
    /// reconnecting the controller, on closing and [`Core::retry_pc_copy`]). Gives the error.
    fn copy_to_pc(&mut self, p: PendingSave) -> Result<(), CoreError> {
        match self.write_profile_to_disk(&p) {
            Ok(()) => Ok(()),
            Err(e) => {
                let reason = self.without_pc_paths(&e.to_string());
                self.record(
                    Level::Error,
                    format!(
                        "{} is saved on the controller, but not on the PC: {reason}",
                        p.description()
                    ),
                );
                self.record(
                    Level::Warn,
                    format!(
                        "the PC copy of {} is out of date: the controller has the latest version; it will be retried when saving, when the controller is connected again and when the app is closed",
                        p.description()
                    ),
                );
                self.pending_pc_copy = Some(p);
                Err(e)
            }
        }
    }

    /// The result of a "Save" in which the controller saved and the PC copy could not be written: it says
    /// what was saved on the controller, why it is not on the PC and that it will be retried. With `new_value` false nothing was
    /// saved on the controller just now (it was only a retry of the copy left behind): it says so.
    ///
    /// The reason and the text do not carry the user's folder path: only the file name.
    fn saved_without_pc_copy(&self, e: &CoreError) -> SaveOutcome {
        SaveOutcome::SavedWithoutPcCopy {
            cause: self.cause_without_paths(e),
        }
    }

    /// The cause of an error for the screen, with the PC's paths taken out of the operating system's text (`detail`
    /// travels to the interface and to the diagnostics report: the paths carry the Windows user name).
    pub(crate) fn cause_without_paths(&self, e: &CoreError) -> Option<crate::error::ErrorCause> {
        use crate::error::ErrorCause;
        let mut c = e.cause()?;
        match &mut c {
            ErrorCause::Io { detail, .. } | ErrorCause::PcCopyOutdated { detail, .. } => {
                *detail = self.without_pc_paths(detail);
            }
            _ => {}
        }
        Some(c)
    }

    /// The text of an error without the path of the profiles folder, the backups one, Steam's or the
    /// settings' (which carry the Windows user name): `C:\Users\ana\...\Profiles\new.csv` becomes
    /// `new.csv`. It is for what is shown on screen, what the save errors say and the whole
    /// diagnostics report.
    pub(crate) fn without_pc_paths(&self, text: &str) -> String {
        let mut t = text.to_owned();
        let mut places = vec![
            (&self.paths.profiles, "the profiles folder"),
            (&self.paths.backups, "the backups folder"),
        ];
        if let Some(steam) = &self.paths.steam {
            places.push((steam, "the Steam folder"));
        }
        if let Some(settings) = &self.paths.settings {
            places.push((settings, crate::folder::SETTINGS_FILE));
        }
        for (dir, name) in places {
            // A relative path (`profiles`) would look like a word in any text: only the complete ones are removed,
            // which are the ones that carry the user name.
            if !dir.is_absolute() {
                continue;
            }
            let d = dir.display().to_string();
            for separator in ['\\', '/'] {
                t = t.replace(&format!("{d}{separator}"), "");
            }
            t = t.replace(&d, name);
        }
        t
    }

    /// There is something the controller holds that the PC's profiles folder does not yet (a save in which the
    /// PC failed). It is retried on every "Save", on reconnecting the controller and on closing.
    pub fn pc_copy_stale(&self) -> bool {
        self.pending_pc_copy.is_some()
    }

    /// Retries **only** the PC copy that was left behind: it saves nothing on the controller, does not touch the
    /// unsaved changes or what is live-tested, and does not need an open profile or a controller.
    ///
    /// - With nothing pending, or if it is written now: [`SaveOutcome::Done`].
    /// - If it still cannot be written: [`SaveOutcome::SavedWithoutPcCopy`] (not an error), with the
    ///   usual reason and text; the copy stays stale.
    pub fn retry_pc_copy(&mut self) -> Result<SaveOutcome, CoreError> {
        Ok(match self.retry_pending_copy() {
            Ok(()) => SaveOutcome::Done,
            Err(e) => self.saved_without_pc_copy(&e),
        })
    }

    /// Writes again to the PC what was left behind. `Ok` if there was nothing. If it fails it stays
    /// pending, and the log says so.
    pub(crate) fn retry_pending_copy(&mut self) -> Result<(), CoreError> {
        self.retry_copy(true)
    }

    /// [`Core::retry_pending_copy`]; with `warn_on_failure` false it does not leave in the log that it is still stale
    /// (for closing, which retries several times and says it just once, at the end).
    pub(crate) fn retry_copy(&mut self, warn_on_failure: bool) -> Result<(), CoreError> {
        let Some(p) = self.pending_pc_copy.take() else {
            return Ok(());
        };
        match self.write_profile_to_disk(&p) {
            Ok(()) => {
                self.record(
                    Level::Info,
                    format!(
                        "the PC copy of {} is up to date with the controller again",
                        p.description()
                    ),
                );
                Ok(())
            }
            Err(e) => {
                if warn_on_failure {
                    let reason = self.without_pc_paths(&e.to_string());
                    self.record(
                        Level::Warn,
                        format!(
                            "the PC copy of {} is still out of date: {reason}",
                            p.description()
                        ),
                    );
                }
                self.pending_pc_copy = Some(p);
                Err(e)
            }
        }
    }

    fn write_profile_to_disk(&mut self, p: &PendingSave) -> Result<(), CoreError> {
        let base = match &self.open_profile {
            Some(a) if a.disk.file == p.file => a.disk.clone(),
            _ => match self.store_mut()?.load(&p.file) {
                Ok(disk) => disk,
                // The profile the controller already holds is no longer on the PC (deleted by hand in the meantime): without
                // this case the pending copy would fail forever and block any other save. It is
                // created again with the text the controller holds.
                Err(ProfileError::Io(e)) if e.kind() == io::ErrorKind::NotFound => {
                    self.record(
                        Level::Warn,
                        format!(
                            "{}: the file was no longer in the profiles folder; it is created again from what the controller holds",
                            p.file
                        ),
                    );
                    self.store_mut()?.without_file(&p.file)?
                }
                Err(e) => return Err(e.into()),
            },
        };
        let new_value = base.with_text(p.profile.clone());
        self.store_mut()?.save(&new_value)?;
        if let Some(a) = self.open_profile.as_mut()
            && a.disk.file == p.file
        {
            // With the fingerprint of what was written: the app does not see its own save as an outside change.
            a.disk = new_value;
            a.external_notice = false;
        }
        Ok(())
    }

    /// On connecting: if there was an interrupted save, it looks in the flash to see whether it was completed.
    pub(crate) fn resolve_pending(&mut self) {
        let Some(p) = self.pending.take() else {
            return;
        };
        let Some(m) = self.controller() else {
            self.pending = Some(p);
            return;
        };
        if p.met_in(&m.flash) {
            self.mark_saved_on_controller(&p);
            // The slots too, as in a save that was not cut off: otherwise the app's base would stay the table from
            // before its own save, and "Save slots" would ask about "slots from another PC".
            if let Some(r) = &p.slot {
                self.slots_after_save(Some((&p.file, r.n)), r.from_controller_table);
            }
            self.pending_pc_copy = None;
            let description = p.description();
            match self.copy_to_pc(p) {
                Ok(()) => self.record(
                    Level::Info,
                    format!(
                        "the interrupted save did complete: {description} is saved on the controller and on the PC"
                    ),
                ),
                Err(e) => {
                    let reason = self.without_pc_paths(&e.to_string());
                    self.record(
                        Level::Error,
                        format!(
                            "the interrupted save reached the controller, but {description} could not be written to the PC: {reason}"
                        ),
                    );
                }
            }
            self.notices
                .push(Notification::AfterReconnect(AfterReconnect::DidSave));
        } else {
            let still_present = self
                .open_profile
                .as_ref()
                .is_some_and(|a| a.local_changes() && a.disk.file == p.file);
            let text = if still_present {
                format!(
                    "the interrupted save of {} did not complete: the controller keeps what it had and the changes stay unsaved",
                    p.description()
                )
            } else {
                format!(
                    "the interrupted save of {} did not complete: the controller keeps what it had",
                    p.description()
                )
            };
            self.record(Level::Warn, text);
            self.notices
                .push(Notification::AfterReconnect(AfterReconnect::DidNotSave));
        }
    }
}
