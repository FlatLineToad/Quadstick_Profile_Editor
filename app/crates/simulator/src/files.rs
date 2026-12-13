//! The controller's files: the flash, what is staged and the file in progress (PROTOCOL.md §2 and §6).
//!
//! ```text
//! boot, revert, DTR, unplug:         flash --copy--> active
//! stage_end, stage_rm:                change the active set at once and note it as staged
//! commit:                             active --copy, all or nothing--> flash
//! ```
//!
//! What is **active** is the flash plus the staged changes: `written` (already active, pending
//! `commit`) and `deleted` (flash files that stop being active). `ls` and `read` look only
//! at the flash.
//!
//! With slots (the current firmware), also the **active slot** and the **saved** one, as in
//! `firmware/core/v1.c`: every time the active set changes the active `slots.csv` is re-read and the active slot
//! stays where it was if it still has a profile; if not, it moves to the first slot with a profile (0 if
//! there is none). Each change of the active slot leaves a pending `slot` event ([`Files::take_events`]).

use std::collections::BTreeMap;

use protocol::{
    ControllerFile, PREFS_NAME, SlotDto, crc32, reserved, reserved_name, same_name, valid_name,
};

use crate::messages;
use crate::slots::{self, N_SLOTS, Slot};
use crate::{ProtoFailure, Staged};

/// Total capacity across all active files: 64 KiB (§6).
pub(crate) const CAPABILITY: usize = 65_536;
/// The slots file: reserved like `prefs.csv`, only on a controller with slots.
pub(crate) const SLOTS_NAME: &str = "slots.csv";

fn is_prefs(name: &str) -> bool {
    same_name(name, PREFS_NAME)
}

/// `ls` and `status` sort by the lower-case name, comparing bytes (§3).
fn command_key(name: &str) -> String {
    name.to_ascii_lowercase()
}

/// The file opened with `stage_begin` that has not yet been closed with `stage_end`.
#[derive(Debug)]
struct InProgress {
    name: String,
    size: u32,
    crc: u32,
    data: Vec<u8>,
}

#[derive(Debug, Default)]
pub(crate) struct Files {
    /// The controller has slots: `slots.csv` is reserved and there are up to 5 profiles. Without them, the previous firmware:
    /// a single profile and `slots.csv` is a profile like any other.
    has_slots: bool,
    /// What the active `slots.csv` says, without the slots whose file is not there (empty).
    table: [Slot; N_SLOTS],
    /// The active slot, 1 to 5; 0 = none.
    slot: u8,
    /// The saved slot (the one that survives unplugging); 0 = none.
    saved: u8,
    /// `slot` events pending to be emitted, with the new slot.
    events: Vec<u8>,
    /// What is saved, with the name as it was written.
    flash: BTreeMap<String, Vec<u8>>,
    /// Files written provisionally (`status.staged`).
    written: BTreeMap<String, Vec<u8>>,
    /// Flash files removed provisionally, with their flash name
    /// (`status.removed`).
    deleted: Vec<String>,
    in_progress: Option<InProgress>,
    /// The next `commit` that has something to write fails with `busy`.
    fail_commit: bool,
    /// The next `commit` that has something to write answers `ok` without writing anything.
    fake_commit: bool,
}

impl Files {
    pub(crate) fn new(has_slots: bool) -> Self {
        Self {
            has_slots,
            ..Self::default()
        }
    }

    /// Reserved controller name: `prefs.csv` and, with slots, `slots.csv`. It never counts as a profile.
    fn is_reserved(&self, name: &str) -> bool {
        reserved_name(name) || (self.has_slots && same_name(name, SLOTS_NAME))
    }

    /// The reserved ones, in any combination of upper and lower case, are always stored in lower case; the
    /// rest of the names keep their own case (§6).
    fn canonical(&self, name: &str) -> String {
        if self.has_slots && same_name(name, SLOTS_NAME) {
            return SLOTS_NAME.to_owned();
        }
        reserved(name).unwrap_or(name).to_owned()
    }

    pub(crate) fn flash(&self) -> &BTreeMap<String, Vec<u8>> {
        &self.flash
    }

    pub(crate) fn fail_next_commit(&mut self) {
        self.fail_commit = true;
    }

    pub(crate) fn fake_next_commit(&mut self) {
        self.fake_commit = true;
    }

    /// The active files, sorted like `ls`: the flash minus what is removed or replaced, plus what is
    /// written.
    fn active(&self) -> Vec<(&str, &[u8])> {
        let mut v: Vec<(&str, &[u8])> = self
            .flash
            .iter()
            .filter(|(n, _)| {
                !self.deleted.contains(n) && !self.written.keys().any(|e| same_name(e, n))
            })
            .chain(self.written.iter())
            .map(|(n, d)| (n.as_str(), d.as_slice()))
            .collect();
        v.sort_by_key(|(n, _)| command_key(n));
        v
    }

    /// The profile that runs, with its active name: with an active `slots.csv`, that of the active slot
    /// (none if there is no active slot); without it, the first active file that is not reserved.
    pub(crate) fn profile(&self) -> Option<(&str, &[u8])> {
        let active = self.active();
        if self.active_slots().is_some() {
            let r = self.table.get(usize::from(self.slot).checked_sub(1)?)?;
            return active
                .into_iter()
                .find(|(n, _)| !r.file.is_empty() && n.as_bytes().eq_ignore_ascii_case(&r.file));
        }
        active.into_iter().find(|(n, _)| !self.is_reserved(n))
    }

    /// The controller runs the **factory profile** (§6): there is no profile to run **and**, either there is an
    /// active `slots.csv` (no slot has a profile), or the flash holds none (new controller, or
    /// the deletion of the profile was saved). Without `slots.csv`, with a saved profile that is removed with
    /// `stage_rm` without saving, it is not so: the controller stays idle.
    pub(crate) fn at_factory(&self) -> bool {
        self.profile().is_none()
            && (self.active_slots().is_some() || !self.flash.keys().any(|n| !self.is_reserved(n)))
    }

    /// The active `slots.csv` (only on a controller with slots).
    fn active_slots(&self) -> Option<&[u8]> {
        if !self.has_slots {
            return None;
        }
        self.active()
            .into_iter()
            .find(|(n, _)| same_name(n, SLOTS_NAME))
            .map(|(_, d)| d)
    }

    /// The slots that have a profile.
    fn with_profile(&self) -> [bool; N_SLOTS] {
        std::array::from_fn(|i| !self.table[i].file.is_empty())
    }

    /// Changes the active one; if it changes and `warn`, leaves its event (with 0 = no active slot).
    fn change_slot(&mut self, n: u8, warn: bool) {
        if n == self.slot {
            return;
        }
        self.slot = n;
        if warn {
            self.events.push(n);
        }
    }

    /// Re-reads the active `slots.csv` and leaves `wanted` as the active one if it has a profile; if not, the first
    /// slot with a profile; 0 if there is none or there is no `slots.csv` (`slots_refresh`).
    fn refresh(&mut self, wanted: u8, warn: bool) {
        let table = self.active_slots().map(|text| {
            let mut table = slots::read(text);
            let active = self.active();
            for r in &mut table {
                // Only valid names (which are ASCII), not reserved and active.
                let valid = std::str::from_utf8(&r.file).is_ok_and(|n| {
                    valid_name(n)
                        && !self.is_reserved(n)
                        && active.iter().any(|(a, _)| same_name(a, n))
                });
                if !valid {
                    r.file.clear();
                }
            }
            table
        });
        let Some(table) = table else {
            self.table = Default::default();
            self.change_slot(0, warn);
            return;
        };
        self.table = table;
        let with = self.with_profile();
        let n = if (1..=N_SLOTS as u8).contains(&wanted) && with[usize::from(wanted) - 1] {
            wanted
        } else {
            slots::next(0, &with)
        };
        self.change_slot(n, warn);
    }

    /// Activates slot `n` (1 to 5) if it has a profile, and with `save` saves it. `false` if it is not valid.
    pub(crate) fn set_slot(&mut self, n: u8, save: bool) -> bool {
        if !(1..=N_SLOTS as u8).contains(&n)
            || self.active_slots().is_none()
            || self.table[usize::from(n) - 1].file.is_empty()
        {
            return false;
        }
        self.change_slot(n, true);
        if save {
            self.saved = self.slot;
        }
        true
    }

    /// What the side tube gesture does: moves to the next slot with a profile, wrapping around, and
    /// saves it. `false` if there is no other.
    pub(crate) fn advance_slot(&mut self) -> bool {
        if self.active_slots().is_none() {
            return false;
        }
        let n = slots::next(self.slot, &self.with_profile());
        n != 0 && n != self.slot && self.set_slot(n, true)
    }

    /// The active slot (`status.slot`): `Some(None)` if there is none, `None` without slots.
    pub(crate) fn active_slot(&self) -> Option<Option<u8>> {
        self.has_slots
            .then_some((self.slot != 0).then_some(self.slot))
    }

    /// The 5 slots (`status.slots`), or `None` without slots.
    pub(crate) fn slot_table(&self) -> Option<Vec<SlotDto>> {
        self.has_slots.then(|| {
            self.table
                .iter()
                .zip(1u8..)
                .map(|(r, n)| SlotDto {
                    n,
                    file: (!r.file.is_empty())
                        .then(|| String::from_utf8_lossy(&r.file).into_owned()),
                    color: format!("{:02X}{:02X}{:02X}", r.color[0], r.color[1], r.color[2]),
                })
                .collect()
        })
    }

    /// The pending `slot` events, with the new slot, in order.
    pub(crate) fn take_events(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.events)
    }

    /// The active `prefs.csv`.
    pub(crate) fn prefs(&self) -> Option<&[u8]> {
        self.active()
            .into_iter()
            .find(|(n, _)| is_prefs(n))
            .map(|(_, d)| d)
    }

    fn file_entry(name: &str, data: &[u8]) -> ControllerFile {
        ControllerFile {
            name: name.to_owned(),
            // It fits: the total capacity is 64 KiB.
            size: u32::try_from(data.len()).unwrap_or(u32::MAX),
            crc: crc32(data),
        }
    }

    /// `ls`: what is saved, sorted by the lower-case name.
    pub(crate) fn list(&self) -> Vec<ControllerFile> {
        let mut v: Vec<ControllerFile> = self
            .flash
            .iter()
            .map(|(n, d)| Self::file_entry(n, d))
            .collect();
        v.sort_by_key(|f| command_key(&f.name));
        v
    }

    /// What is staged, as `status` reports it: active names sorted like `ls`.
    pub(crate) fn staged(&self) -> Staged {
        let sorted = |mut v: Vec<String>| {
            v.sort_by_key(|n| command_key(n));
            v
        };
        Staged {
            written: sorted(self.written.keys().cloned().collect()),
            deleted: sorted(self.deleted.clone()),
        }
    }

    /// `read`: up to `len` bytes of the **flash** from `off`, and whether the end was reached.
    pub(crate) fn read(
        &self,
        name: &str,
        off: u32,
        len: u32,
    ) -> Result<(Vec<u8>, bool), ProtoFailure> {
        let Some((_, data)) = self.flash.iter().find(|(n, _)| same_name(n, name)) else {
            return Err(ProtoFailure::nofile(
                if self.written.keys().any(|n| same_name(n, name)) {
                    messages::staged_only(name)
                } else {
                    messages::no_such_file(name)
                },
            ));
        };
        let off = off as usize;
        if off > data.len() {
            return Err(ProtoFailure::args(messages::off_past_end(off, data.len())));
        }
        let end = data.len().min(off + len as usize);
        Ok((data[off..end].to_vec(), end == data.len()))
    }

    /// `stage_begin`: opens the file in progress, discarding any that was there. If it gives `space` it
    /// changes nothing (not the one in progress either).
    pub(crate) fn begin(&mut self, name: &str, size: u32, crc: u32) -> Result<(), ProtoFailure> {
        let name = self.canonical(name);
        // The active set once the file of the same name is replaced or removed (§6, «Capacidad»).
        let rest: Vec<(&str, &[u8])> = self
            .active()
            .into_iter()
            .filter(|(n, _)| !same_name(n, &name))
            .collect();
        if self.has_slots {
            let profiles = usize::from(!self.is_reserved(&name))
                + rest.iter().filter(|(n, _)| !self.is_reserved(n)).count();
            if profiles > N_SLOTS {
                return Err(ProtoFailure::space(messages::too_many_profiles()));
            }
        } else if !self.is_reserved(&name)
            && let Some((other, _)) = rest.iter().find(|(n, _)| !self.is_reserved(n))
        {
            return Err(ProtoFailure::space(messages::only_one_profile(other)));
        }
        let total: usize = rest.iter().map(|(_, d)| d.len()).sum();
        if total + size as usize > CAPABILITY {
            return Err(ProtoFailure::space(messages::no_room(
                size, CAPABILITY, total,
            )));
        }
        self.in_progress = Some(InProgress {
            name,
            size,
            crc,
            data: Vec::new(),
        });
        Ok(())
    }

    /// `stage_data`: one more chunk of the file in progress. An error consumes nothing and does not abort it.
    pub(crate) fn chunk(&mut self, name: &str, off: u32, data: &[u8]) -> Result<(), ProtoFailure> {
        let Some(c) = self
            .in_progress
            .as_mut()
            .filter(|c| same_name(&c.name, name))
        else {
            return Err(ProtoFailure::nofile(messages::without_stage_begin(name)));
        };
        if off as usize != c.data.len() {
            return Err(ProtoFailure::args(messages::expected_off(c.data.len())));
        }
        if c.data.len() + data.len() > c.size as usize {
            return Err(ProtoFailure::size(messages::chunk_past_size(c.size)));
        }
        c.data.extend_from_slice(data);
        Ok(())
    }

    /// `stage_end`: checks `size` and `crc` and activates the file. If it fails on `size` or `crc` the
    /// file in progress is discarded.
    pub(crate) fn finish(&mut self, name: &str) -> Result<(), ProtoFailure> {
        let Some(c) = self.in_progress.take_if(|c| same_name(&c.name, name)) else {
            return Err(ProtoFailure::nofile(messages::without_stage_begin(name)));
        };
        if c.data.len() != c.size as usize {
            return Err(ProtoFailure::size(messages::size_mismatch(
                c.data.len(),
                c.size,
            )));
        }
        if crc32(&c.data) != c.crc {
            return Err(ProtoFailure::crc(messages::CRC_MISMATCH));
        }
        // It replaces any written file of the same name (the capitalisation, that of the last
        // `stage_begin`) and, if it was removed, it no longer is: it stays only in `staged`.
        self.written.retain(|n, _| !same_name(n, &c.name));
        self.deleted.retain(|n| !same_name(n, &c.name));
        self.written.insert(c.name, c.data);
        self.refresh(self.slot, true);
        Ok(())
    }

    /// `stage_rm`: the file stops being active.
    pub(crate) fn remove(&mut self, name: &str) -> Result<(), ProtoFailure> {
        let written = self.written.keys().find(|n| same_name(n, name)).cloned();
        let saved = self.flash.keys().find(|n| same_name(n, name)).cloned();
        match (written, saved) {
            // There was a provisional version (perhaps replacing one in flash): it is lost and,
            // if the flash has one, it will be deleted on save. If it only existed in RAM, there is
            // nothing to delete.
            (Some(e), flash) => {
                self.written.remove(&e);
                if let Some(f) = flash
                    && !self.deleted.contains(&f)
                {
                    self.deleted.push(f);
                }
                self.refresh(self.slot, true);
                Ok(())
            }
            (None, Some(f)) if !self.deleted.contains(&f) => {
                self.deleted.push(f);
                self.refresh(self.slot, true);
                Ok(())
            }
            _ => Err(ProtoFailure::nofile(messages::not_active(name))),
        }
    }

    /// `commit`: persists everything staged or nothing. Returns the resulting flash.
    pub(crate) fn commit(&mut self) -> Result<Vec<ControllerFile>, ProtoFailure> {
        if self.written.is_empty() && self.deleted.is_empty() {
            // Nothing to write: it answers at once, cannot give `busy` and discards the file in
            // progress unfinished (§3). And it saves the active slot: that of a `slot` command stops being
            // provisional.
            self.in_progress = None;
            self.save_slot();
            return Ok(self.list());
        }
        if std::mem::take(&mut self.fail_commit) {
            // `busy` changes NOTHING: not the flash, not what is staged, not the file in progress (§3). The
            // app can retry the `commit` without resending the chunks.
            return Err(ProtoFailure::busy(messages::COULD_NOT_WRITE));
        }
        if std::mem::take(&mut self.fake_commit) {
            // Answers `ok` with the previous flash: it writes nothing, and what is staged and the file in progress stay as they were.
            return Ok(self.list());
        }
        // A `commit` that saves also discards the file in progress (as `revert` does).
        // All or nothing: the whole new flash is built and swapped in at once.
        let new_one: BTreeMap<String, Vec<u8>> = self
            .active()
            .into_iter()
            .map(|(n, d)| (n.to_owned(), d.to_vec()))
            .collect();
        self.flash = new_one;
        self.discard();
        self.refresh(self.slot, true);
        self.save_slot();
        Ok(self.list())
    }

    /// The active one becomes the saved one (if there is an active one).
    fn save_slot(&mut self) {
        if self.slot != 0 {
            self.saved = self.slot;
        }
    }

    /// Discards what is staged and the file in progress.
    fn discard(&mut self) {
        self.written.clear();
        self.deleted.clear();
        self.in_progress = None;
    }

    /// `revert` (and a DTR edge): discards what is staged and the file in progress, and the slot goes back to the
    /// saved one, with its event if it changes.
    pub(crate) fn revert(&mut self) {
        self.discard();
        self.refresh(self.saved, true);
    }

    /// What remains at boot: the flash, with nothing staged, and the saved slot if it has a profile
    /// (if not, the first with a profile; 0 if there is none). At boot there is no notification: nobody is listening yet.
    pub(crate) fn start(&mut self) {
        self.discard();
        self.refresh(self.saved, false);
        self.events.clear();
    }
}
