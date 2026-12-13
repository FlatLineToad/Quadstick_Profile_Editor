//! The controller's profile slots (`slots.csv`, PROTOCOL.md §3 and §6): which profile goes in each of the 5,
//! its colour and the side-tube gesture that switches slot.
//!
//! There are **two different things** and they are not mixed:
//! - what **the controller holds** ([`crate::controller::Controller::slots`]): it appears in [`crate::ControllerState::Connected`] and
//!   only changes on connecting, with the controller's `status` and on saving;
//! - what **the app** has ([`AppSlots`]): a copy of the controller's plus the unsaved changes (assigning a
//!   game to a slot, the colour, the gesture). This is what [`Core::slots`] gives.
//!
//! The app's changes reach the controller in two ways: with "Save" of the open profile ([`Core::save`], which
//! writes the profile and `slots.csv` in the same `commit`) or with [`Core::save_slots`], which writes only
//! `slots.csv`. In both, a slot that names a profile the controller does not have (an assigned game whose profile
//! has not been saved yet) is written the way the controller holds it: the controller would count it as empty and warn in red.
//! That assignment stays pending in the app until that profile is saved.
//!
//! With a controller **without slots** (earlier firmware: no `hello.slots`) none of this exists: [`Core::slots`]
//! is `None`, this module's commands give [`CoreError::NoSlots`] and "Save" follows the single-
//! profile flow.

use profiles::{GestureDirection, N_SLOTS, Slots};
use protocol::{ControllerFile, SLOTS_NAME, crc32, is_profile, reserved_name, same_name};

use link::LinkError;

use crate::controller::{Controller, SlotTarget};
use crate::folder::{CONTROLLER_BACKUP_ORIGIN, LEGACY_CONTROLLER_BACKUP_ORIGIN};
use crate::log::Level;
use crate::{AssignOutcome, Core, CoreError, InternalReason, SaveOutcome, SlotsReason, SlotsView};

/// The longest a profile name can be in a slot, **in bytes** (`V1_NAME_MAX` of the firmware).
const MAX_NAME_BYTES: usize = 31;

/// The app's slots: what the controller held when changes started (`base`) and how they are now
/// (`current`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AppSlots {
    pub(crate) base: Slots,
    pub(crate) current: Slots,
    /// What a [`Core::save_slots`] cut off midway (no answer from the controller) tried to write: on
    /// reconnecting it is compared with what the controller holds to know whether it arrived.
    pub(crate) pending: Option<Slots>,
}

impl AppSlots {
    fn from(r: Slots) -> Self {
        Self {
            base: r.clone(),
            current: r,
            pending: None,
        }
    }

    /// There are unsaved slot changes.
    pub(crate) fn unsaved(&self) -> bool {
        without_color(&self.current) != without_color(&self.base)
    }
}

/// The slots with every colour set to the app's yellow: the colour is not chosen, so a `slots.csv` with
/// another colour (from an earlier firmware or version) does not count as a change, although it is normalised on writing.
fn without_color(r: &Slots) -> Slots {
    let mut r = r.clone();
    for s in &mut r.slots {
        s.color = profiles::SLOT_COLOR;
    }
    r
}

/// What can be written to the controller from `current`, starting from what it holds (`base`): a slot that names a
/// file that is not in the flash (nor is `own`, the profile being saved with it) stays as the
/// controller holds it. The gesture is that of `current` and the colour of all slots, the app's yellow (normalised on saving).
pub(crate) fn writable(
    current: &Slots,
    base: &Slots,
    flash: &[ControllerFile],
    own: Option<&str>,
) -> Slots {
    let is_present = |f: &str| {
        own.is_some_and(|p| same_name(p, f)) || flash.iter().any(|g| same_name(&g.name, f))
    };
    let mut r = base.clone();
    r.hold_ms = current.hold_ms;
    r.direction = current.direction;
    for s in &mut r.slots {
        s.color = profiles::SLOT_COLOR;
    }
    for (i, s) in current.slots.iter().enumerate() {
        if s.file.as_deref().is_none_or(is_present) {
            r.assign(i as u8 + 1, s.file.clone());
        }
    }
    r
}

/// The flash profiles that remain in no slot of `new_ones` (nor are `own`, the one being saved with them):
/// they leave the controller in the same `commit`. They are those that lose their slot and also those the controller held without a slot
/// (without `slots.csv`, or with one that does not name them): if they stayed, they would take up room in the controller's limit of 5
/// profiles without being usable, and saving a new one would give `space`. Before removing them, the app makes sure the PC has them
/// ([`Core::ensure_on_pc`]): in the profiles folder or, failing that, in the backups one.
pub(crate) fn outside_slots(
    flash: &[ControllerFile],
    new_ones: &Slots,
    own: Option<&str>,
) -> Vec<String> {
    flash
        .iter()
        .map(|f| &f.name)
        .filter(|f| {
            !reserved_name(f)
                && new_ones.slot_of(f).is_none()
                && !own.is_some_and(|p| same_name(p, f))
        })
        .cloned()
        .collect()
}

/// The name can go in a slot: it is valid for the controller ([`is_profile`]) and is at most 31 **bytes**.
pub(crate) fn name_for_slot(file: &str) -> Result<(), CoreError> {
    if is_profile(file) && file.len() <= MAX_NAME_BYTES {
        Ok(())
    } else {
        Err(CoreError::Slots(SlotsReason::FileNotSlotName {
            file: file.to_owned(),
            max: MAX_NAME_BYTES as u32,
        }))
    }
}

fn valid_number(n: u8) -> Result<(), CoreError> {
    if (1..=N_SLOTS as u8).contains(&n) {
        Ok(())
    } else {
        Err(CoreError::Slots(SlotsReason::SlotOutOfRange {
            n: u32::from(n),
            max: N_SLOTS as u32,
        }))
    }
}

impl Core {
    /// The connected controller, if it has slots. With no controller, [`CoreError::NoController`]; with one without slots,
    /// [`CoreError::NoSlots`].
    fn controller_with_slots(&self) -> Result<&Controller, CoreError> {
        let m = self.controller().ok_or(CoreError::NoController)?;
        if m.has_slots {
            Ok(m)
        } else {
            Err(CoreError::NoSlots)
        }
    }

    /// On connecting: the app's slots become the controller's, unless there are unsaved changes (they are
    /// kept, and on saving them the app asks whether the controller holds others). A controller without slots removes them.
    pub(crate) fn adopt_controller_slots(&mut self) {
        let controller_value = self
            .controller()
            .filter(|m| m.has_slots)
            .map(|m| m.slots.clone().unwrap_or_else(Slots::with_defaults));
        // A save of the slots that was cut off: if the controller holds what was sent to it, it arrived.
        if let (Some(r), Some(app)) = (&controller_value, self.app_slots.as_mut())
            && let Some(p) = app.pending.take()
        {
            let arrived = p == *r;
            if arrived {
                app.base = r.clone();
            }
            self.record(
                if arrived { Level::Info } else { Level::Warn },
                if arrived {
                    "the interrupted save of the slots did complete"
                } else {
                    "the interrupted save of the slots did not complete: the changes stay unsaved in the app"
                },
            );
        }
        // A cut-off "Save" into a slot that did reach the controller: the difference is the app's own save, which
        // `resolve_pending` (right after) takes as saved. It is not "slots from elsewhere".
        let own_cut_off_save = self.pending.as_ref().is_some_and(|p| {
            p.slot.is_some() && self.controller().is_some_and(|m| p.met_in(&m.flash))
        });
        match controller_value {
            None => self.app_slots = None,
            Some(r) => match &self.app_slots {
                Some(app) if app.unsaved() => {
                    if app.base != r && !own_cut_off_save {
                        self.record(
                            Level::Warn,
                            "the controller's slots are not what they were when they were changed in the app: confirmation will be asked before saving",
                        );
                    }
                }
                _ => self.app_slots = Some(AppSlots::from(r)),
            },
        }
    }

    /// The **app's** slots (the controller's with the unsaved changes). `None` with no controller or with a controller without
    /// slots: then the interface does not show them. What the controller holds is in
    /// [`crate::ControllerState::Connected`].
    pub fn slots(&self) -> Option<&Slots> {
        self.controller().filter(|m| m.has_slots)?;
        self.app_slots.as_ref().map(|a| &a.current)
    }

    /// [`Core::slots`] and whether they have unsaved changes, for the interface.
    pub fn slots_view(&self) -> Option<SlotsView> {
        let r = self.slots()?.clone();
        Some(SlotsView {
            slots: r,
            unsaved: self.unsaved_slots(),
        })
    }

    /// There are unsaved slot changes in the app.
    pub fn unsaved_slots(&self) -> bool {
        self.slots().is_some() && self.app_slots.as_ref().is_some_and(AppSlots::unsaved)
    }

    fn app_slots_mut(&mut self) -> Result<&mut AppSlots, CoreError> {
        self.controller_with_slots()?;
        if self.app_slots.is_none() {
            self.adopt_controller_slots();
        }
        self.app_slots
            .as_mut()
            .ok_or(CoreError::Internal(InternalReason::SlotsNotRead))
    }

    /// Puts the profile `file` in slot `n` (1 to 5), **in the app**: it reaches the controller on saving that profile or with
    /// [`Core::save_slots`]. If it was in another slot, it leaves it.
    ///
    /// If the slot is occupied by another profile and it is not confirmed: [`AssignOutcome::NeedsConfirmation`], changing nothing.
    /// With `confirm`, that profile loses its slot and, on saving, **leaves the controller** in the same `commit` (it stays in
    /// the PC's profiles folder).
    ///
    /// Errors: [`CoreError::NoController`], [`CoreError::NoSlots`] (controller without slots) and
    /// [`CoreError::Slots`] with a number outside 1 to 5 or a name that is invalid for the controller (at most
    /// 31 bytes, `[A-Za-z0-9_.-]`, ending in `.csv`, not `prefs.csv` or `slots.csv`).
    pub fn assign_slot(
        &mut self,
        file: &str,
        n: u8,
        confirm: bool,
    ) -> Result<AssignOutcome, CoreError> {
        self.controller_with_slots()?;
        valid_number(n)?;
        name_for_slot(file)?;
        let app = self.app_slots_mut()?;
        let taken = app.current.slots[usize::from(n) - 1]
            .file
            .clone()
            .filter(|o| !same_name(o, file));
        if let Some(occupied_by) = taken.clone()
            && !confirm
        {
            return Ok(AssignOutcome::NeedsConfirmation { occupied_by });
        }
        app.current.assign(n, Some(file.to_owned()));
        let text = match taken {
            Some(o) => format!(
                "{file} goes to slot {n} instead of {o} (unsaved: when saving, {o} leaves the controller and stays on the PC)"
            ),
            None => format!("{file} goes to slot {n} (unsaved)"),
        };
        self.record(Level::Info, text);
        Ok(AssignOutcome::Done)
    }

    /// Changes the side-tube gesture: how long it is held (500 to 5000 ms) and whether puff or sip counts. In
    /// the app (saved with the slots).
    pub fn set_gesture(&mut self, hold_ms: u16, d: GestureDirection) -> Result<(), CoreError> {
        self.app_slots_mut()?
            .current
            .set_gesture(hold_ms, d)
            .map_err(|e| CoreError::Slots(e.into()))
    }

    /// Throws away the unsaved slot changes: they go back to what the controller holds.
    pub fn discard_slots(&mut self) -> Result<(), CoreError> {
        let base = self
            .controller_with_slots()?
            .slots
            .clone()
            .unwrap_or_else(Slots::with_defaults);
        self.app_slots = Some(AppSlots::from(base));
        Ok(())
    }

    /// Where `file` would go on the controller: `None` if there is no controller or it has no slots (the single-profile flow);
    /// `Some(None)` if it is in no slot and all 5 are taken; otherwise, its slot (the one it has in the app or
    /// the first free one), the `slots.csv` that puts it there with the app's other changes that can be written, and
    /// the profiles that leave the controller.
    pub(crate) fn slot_target(&self, file: &str) -> Option<Option<SlotTarget>> {
        let m = self.controller().filter(|m| m.has_slots)?;
        // A name the controller does not accept in a slot goes to none ("Save" gives the error).
        if name_for_slot(file).is_err() {
            return Some(None);
        }
        let base = m.slots.clone().unwrap_or_else(Slots::with_defaults);
        let (mut new_ones, n, replaces, from_controller_table) =
            match self.app_slots.as_ref().filter(|a| a.base != base) {
                // The app's table is stale: the controller holds another one than the app's changes started from (another
                // PC saved, or this is another controller). Writing the app's table would undo what is on the controller
                // without asking. It starts from the controller's table and applies only this profile's slot: the one the
                // user chose in the app, else its slot on the controller, else the controller's first free one. The
                // app's other slot changes stay pending for "Save slots", which asks.
                Some(app) => {
                    let chosen = app
                        .current
                        .slot_of(file)
                        .filter(|&n| app.base.slot_of(file) != Some(n));
                    let Some(n) = chosen
                        .or_else(|| base.slot_of(file))
                        .or_else(|| base.first_free())
                    else {
                        return Some(None);
                    };
                    let replaces = base.slots[usize::from(n) - 1]
                        .file
                        .clone()
                        .filter(|o| !same_name(o, file));
                    (base.clone(), n, replaces, true)
                }
                None => {
                    let new_ones = self
                        .app_slots
                        .as_ref()
                        .map_or_else(|| base.clone(), |a| a.current.clone());
                    let Some(n) = new_ones.slot_of(file).or_else(|| new_ones.first_free()) else {
                        return Some(None);
                    };
                    (new_ones, n, None, false)
                }
            };
        new_ones.assign(n, Some(file.to_owned()));
        let write = writable(&new_ones, &base, &m.flash, Some(file));
        let remove = outside_slots(&m.flash, &write, Some(file));
        let slots = (write != base).then(|| write.to_text());
        Some(Some(SlotTarget {
            n,
            slots,
            remove,
            replaces,
            from_controller_table,
        }))
    }

    /// The app's slot table is stale: there are app slot changes that started from another table than the one the
    /// connected controller holds.
    fn app_slots_stale(&self) -> bool {
        let Some(base) = self
            .controller()
            .filter(|m| m.has_slots)
            .map(|m| m.slots.clone().unwrap_or_else(Slots::with_defaults))
        else {
            return false;
        };
        self.app_slots.as_ref().is_some_and(|a| a.base != base)
    }

    /// The 5 slots with each one's profile, for [`SaveOutcome::NeedsSlot`]: the app's, or the controller's when the
    /// app's table is stale (it is the one "Save" writes into then).
    pub(crate) fn occupied_slots(&self) -> Vec<(u8, String)> {
        let table = if self.app_slots_stale() {
            self.controller().and_then(|m| m.slots.as_ref())
        } else {
            self.app_slots.as_ref().map(|a| &a.current)
        };
        table
            .map(|r| {
                r.slots
                    .iter()
                    .enumerate()
                    .filter_map(|(i, s)| s.file.clone().map(|f| (i as u8 + 1, f)))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// After a `commit` that saved `file` in slot `n`: the app takes what was written as saved.
    ///
    /// With `from_controller_table` (the save started from the controller's table because the app's was stale), only
    /// that slot is taken as saved, in the app's table and in its base: the base stays the stale one, so the app's
    /// other slot changes are still pending and "Save slots" still asks before writing them.
    pub(crate) fn slots_after_save(
        &mut self,
        file: Option<(&str, u8)>,
        from_controller_table: bool,
    ) {
        let Some(base) = self.controller().and_then(|m| m.slots.clone()) else {
            return;
        };
        if from_controller_table && let Some(app) = self.app_slots.as_mut() {
            if let Some((f, n)) = file {
                app.current.assign(n, Some(f.to_owned()));
                app.base.assign(n, Some(f.to_owned()));
            }
            return;
        }
        let app = self
            .app_slots
            .get_or_insert_with(|| AppSlots::from(base.clone()));
        if let Some((f, n)) = file {
            app.current.assign(n, Some(f.to_owned()));
        }
        app.base = base;
    }

    /// Writes to the controller **only** `slots.csv` with the app's slots (assignments and gesture, with the usual yellow colour), in one
    /// `commit`. What cannot be written (a profile the controller does not have) stays pending in the app; the
    /// profiles that lose their slot leave the controller in the same `commit`.
    ///
    /// - With no controller: [`SaveOutcome::NoController`]; with one without slots, [`CoreError::NoSlots`].
    /// - If the controller holds other slots than there were when changes started (they were saved from another PC,
    ///   or on reconnecting) and it is not confirmed: [`SaveOutcome::NeedsConfirmation`] with `replaces` = `slots.csv` and
    ///   `reason` = `slots_from_another_pc`, writing nothing.
    /// - If there is nothing to write: [`SaveOutcome::Done`] without talking to the controller.
    /// - If a profile is being tested (unsaved), testing stops before the `commit` (otherwise the `commit` would
    ///   save it) and it is tested again afterwards.
    pub fn save_slots(&mut self, confirm: bool) -> Result<SaveOutcome, CoreError> {
        let m = match self.controller_with_slots() {
            Ok(m) => m,
            Err(CoreError::NoController) => return Ok(SaveOutcome::NoController),
            Err(e) => return Err(e),
        };
        let base = m.slots.clone().unwrap_or_else(Slots::with_defaults);
        let app = self
            .app_slots
            .clone()
            .unwrap_or_else(|| AppSlots::from(base.clone()));
        if !confirm && app.base != base {
            return Ok(SaveOutcome::NeedsConfirmation {
                replaces: SLOTS_NAME.to_owned(),
                reason: crate::ConfirmReason::SlotsFromAnotherPc,
            });
        }
        let write = writable(&app.current, &base, &m.flash, None);
        if without_color(&write) == without_color(&base) {
            self.slots_after_save(None, false);
            return Ok(SaveOutcome::Done);
        }
        let remove = outside_slots(&m.flash, &write, None);
        let text = write.to_text();
        let had_test = m.has_staged();
        // A `revert` first also with only the LED brightness preview: the `commit` would save it with the slots, behind
        // the app's back.
        let revert_first = m.has_provisional();
        // A "Test on the controller" without edits: the `commit` below ends it and only a forced sync starts it again.
        let forced_test = self
            .open_profile
            .as_ref()
            .is_some_and(|a| self.is_tried_live(a) && !a.local_changes());
        // What leaves the controller: if the PC does not have it, it is first kept in `backups/`; if that cannot be done, nothing is saved.
        self.ensure_on_pc(&remove)?;
        let before = self.controller_state();
        let Some(m) = self.controller_mut() else {
            return Ok(SaveOutcome::NoController);
        };
        let r = (|| {
            if revert_first {
                m.session.revert()?;
            }
            for q in &remove {
                m.session.stage_remove(q)?;
            }
            m.session.stage(SLOTS_NAME, text.as_bytes())?;
            m.session.commit()
        })();
        m.live = None;
        let flash = match r {
            Ok(flash) => {
                // The `revert` before it and the `commit` itself: no slot is left activated without saving.
                m.slot_unsaved = false;
                flash
            }
            // The controller said no (`busy`, `space`…): the link is fine. Whatever got sent (a
            // `stage_rm`, the `slots.csv`) is thrown away with a `revert`; if a profile was being tested, testing it again also
            // starts with a `revert`.
            Err(e @ LinkError::Controller(_)) => {
                if !had_test
                    && let Some(m) = self.controller_mut()
                    && m.session.revert().is_ok()
                {
                    m.slot_unsaved = false;
                    if let Ok(st) = m.session.status() {
                        m.adopt_state(st);
                    }
                }
                self.controller_failure("slots not saved", &e);
                if had_test {
                    self.test_again(forced_test);
                }
                self.notify_if_changed(&before);
                return Err(e.into());
            }
            // It is not known whether the controller managed to save (it did not answer in time, answered something unreadable or the link was cut): as
            // in "Save", the connection is dropped. On reopening it, the controller's flash and slots are read, and compared
            // with what was sent.
            Err(e) => {
                self.app_slots.get_or_insert_with(|| app.clone()).pending = Some(write);
                self.record(
                    Level::Error,
                    format!(
                        "the save of the slots was cut off ({e}): when the controller is connected again it will be seen whether it was saved"
                    ),
                );
                self.disconnect();
                return Err(e.into());
            }
        };
        let crc = crc32(text.as_bytes());
        let met = flash
            .iter()
            .any(|f| same_name(&f.name, SLOTS_NAME) && f.crc == crc)
            && !flash
                .iter()
                .any(|f| remove.iter().any(|q| same_name(q, &f.name)));
        m.flash.clone_from(&flash);
        if !met {
            // The controller says it saved, but it does not hold what was sent: what it holds is no longer known. The
            // connection is dropped and everything (flash, profiles, slots) is read again on reconnecting; the app's
            // slot changes stay unsaved.
            self.record(Level::Error, CoreError::NotConfirmed.to_string());
            self.disconnect();
            return Err(CoreError::NotConfirmed);
        }
        m.saved_profiles
            .retain(|(n, _)| !remove.iter().any(|q| same_name(q, n)));
        m.slots = Some(m.slots_from_text(Some(&text)));
        match m.session.status() {
            Ok(st) => m.adopt_state(st),
            Err(_) => {
                m.staged.staged.clear();
                m.staged.removed.clear();
            }
        }
        self.slots_after_save(None, false);
        let text = if remove.is_empty() {
            "slots saved on the controller".to_owned()
        } else {
            format!(
                "slots saved on the controller; {} leaves the controller (it stays on the PC)",
                remove.join(", ")
            )
        };
        self.record(Level::Info, text);
        if had_test {
            self.test_again(forced_test);
        }
        self.notify_if_changed(&before);
        Ok(SaveOutcome::Done)
    }

    /// Before the profiles in `remove` leave the controller: each one the PC does not have (no file in the
    /// profiles folder says the same as the controller's version) is left in the backups folder
    /// (`<name>.from-controller.<date>.csv`). If that cannot be done, it gives the error and the caller must not remove anything: that version
    /// exists only on the controller.
    pub(crate) fn ensure_on_pc(&mut self, remove: &[String]) -> Result<(), CoreError> {
        for q in remove {
            let (text, without_slot) = {
                let m = self.controller().ok_or(CoreError::NoController)?;
                let text = m.saved_profile(q).map(str::to_owned).ok_or_else(|| {
                    CoreError::Slots(SlotsReason::UnknownOnController { file: q.clone() })
                })?;
                // Only meaningful with slots: on a controller without them every profile is "without a slot".
                let without_slot =
                    m.has_slots && m.slots.as_ref().is_none_or(|r| r.slot_of(q).is_none());
                (text, without_slot)
            };
            if without_slot {
                self.record(
                    Level::Info,
                    format!(
                        "{q} was on the controller without a slot: it leaves the controller to make room for the slot profiles"
                    ),
                );
            }
            if !self.pc_has(q, &text)? && !self.backup_already_left(q, &text) {
                self.back_up_controller_version(q, &text)?;
            }
        }
        Ok(())
    }

    /// A save that failed at the `commit` is retried: the copy the earlier attempt left in `backups/` (same
    /// canonical form as what the controller holds) is valid, and another identical one is not left.
    fn backup_already_left(&self, file: &str, text: &str) -> bool {
        let base = file.rsplit_once('.').map_or(file, |(b, _)| b);
        // Both the suffix written now and the one written before the names went to English: a backup left by an
        // earlier version of the app is as good.
        let prefixes = [CONTROLLER_BACKUP_ORIGIN, LEGACY_CONTROLLER_BACKUP_ORIGIN]
            .map(|origin| format!("{base}.{origin}."));
        let controller_value = profiles::canonical_profile(text);
        std::fs::read_dir(&self.paths.backups).is_ok_and(|d| {
            d.filter_map(Result::ok)
                .filter(|e| {
                    let n = e.file_name().to_string_lossy().into_owned();
                    prefixes.iter().any(|p| n.starts_with(p)) && n.ends_with(".csv")
                })
                .any(|e| {
                    std::fs::read_to_string(e.path())
                        .is_ok_and(|t| profiles::canonical_profile(&t) == controller_value)
                })
        })
    }

    /// Some file in the profiles folder says the same as `text` (what the controller holds of `file`): its
    /// own, or any other (the canonical form is compared, not the bytes).
    fn pc_has(&mut self, file: &str, text: &str) -> Result<bool, CoreError> {
        let controller_value = profiles::canonical_profile(text);
        let store = self.store_mut()?;
        let equal = |name: &str| {
            store
                .load(name)
                .is_ok_and(|p| profiles::canonical_profile(&p.text) == controller_value)
        };
        if equal(file) {
            return Ok(true);
        }
        // The games' profiles from the index, and the rest from the folder (which already has those the index lists without
        // a game).
        let others = store
            .entries()
            .iter()
            .filter(|e| e.appid.is_some())
            .map(|e| e.file.clone())
            .chain(store.profiles_without_game().unwrap_or_default());
        Ok(others.filter(|n| !same_name(n, file)).any(|n| equal(&n)))
    }

    /// Makes slot `n` (1 to 5) the active one on the controller (`slot` command), to test it: it is provisional, and on
    /// unplugging, closing or discarding the controller goes back to the saved one. The controller says no if the slot is empty.
    /// Until then the LED brightness cannot be saved ([`Core::set_led_brightness`]): its `commit` would save the slot too.
    pub fn activate_slot(&mut self, n: u8) -> Result<(), CoreError> {
        self.controller_with_slots()?;
        valid_number(n)?;
        let before = self.controller_state();
        let Some(m) = self.controller_mut() else {
            return Err(CoreError::NoController);
        };
        let r = m.session.activate_slot(n);
        // A slot activated without saving, which a `commit` would save. If it is not known whether the controller did it (it
        // did not answer in time, or the reply could not be read), it is taken as done: only a "no" leaves it as it was.
        if !matches!(r, Err(LinkError::Controller(_))) {
            m.slot_unsaved = true;
        }
        match r {
            Ok(()) => {
                m.active_slot = Some(n);
                self.record(
                    Level::Info,
                    format!(
                        "the controller switches to slot {n}, unsaved: when unplugged it goes back to the saved one"
                    ),
                );
                self.notify_if_changed(&before);
                Ok(())
            }
            Err(e) => {
                self.controller_failure("the controller did not change slot", &e);
                self.notify_if_changed(&before);
                Err(e.into())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(n: &str) -> ControllerFile {
        ControllerFile {
            name: n.into(),
            size: 1,
            crc: 0,
        }
    }

    #[test]
    fn writable_leaves_alone_the_slot_of_a_profile_the_controller_lacks() {
        let mut base = Slots::with_defaults();
        base.assign(1, Some("a.csv".into()));
        let mut current = base.clone();
        current.assign(2, Some("z.csv".into()));
        base.slots[1].color = [1, 2, 3];
        let flash = [file("a.csv")];
        let r = writable(&current, &base, &flash, None);
        assert_eq!(r.slots[1].file, None, "z.csv is not on the controller");
        assert_eq!(
            r.slots[1].color,
            profiles::SLOT_COLOR,
            "the colour is normalised to yellow"
        );
        // If it is the profile being saved with it, yes.
        let r = writable(&current, &base, &flash, Some("Z.csv"));
        assert_eq!(r.slots[1].file.as_deref(), Some("z.csv"));
    }

    #[test]
    fn outside_slots_are_the_flash_files_without_a_slot() {
        let mut new_ones = Slots::with_defaults();
        new_ones.assign(1, Some("a.csv".into()));
        new_ones.assign(2, Some("c.csv".into()));
        let flash = [
            file("a.csv"),
            file("b.csv"),
            file("orphan.csv"),
            file("prefs.csv"),
            file("slots.csv"),
        ];
        assert_eq!(
            outside_slots(&flash, &new_ones, None),
            ["b.csv", "orphan.csv"]
        );
        assert_eq!(
            outside_slots(&flash, &new_ones, Some("B.csv")),
            ["orphan.csv"]
        );
        // Changing slot is not losing it.
        let mut moved = new_ones.clone();
        moved.assign(4, Some("b.csv".into()));
        moved.assign(5, Some("orphan.csv".into()));
        assert!(outside_slots(&flash, &moved, None).is_empty());
    }

    #[test]
    fn slot_number_from_1_to_5() {
        assert!(valid_number(0).is_err());
        assert!(valid_number(6).is_err());
        assert!((1..=5).all(|n| valid_number(n).is_ok()));
    }
}
