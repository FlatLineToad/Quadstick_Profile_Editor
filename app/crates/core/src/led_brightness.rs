//! The controller's **general** LED brightness, from the "Controller" screen: the `brightness` of its `prefs.csv`, which
//! every game without a `brightness` row of its own uses (`PROTOCOL.md` §6.1). It works with no profile open.
//!
//! - While the slider moves, the controller shows it without saving: `prefs.csv` goes provisional (`stage_*`) with that
//!   row changed and every other row as it was ([`profiles::with_pref_value`]).
//! - When it stops, it is saved with a `commit`. A `commit` saves **everything** provisional (`PROTOCOL.md` §2): while a
//!   profile is being tested without saving nothing is done ([`BrightnessBlock::UnderTest`]).
//! - What is saved is the controller's `prefs.csv` in the app too, so the open profile, and what is saved with it
//!   afterwards, carries the new brightness instead of putting the old one back.

use link::LinkError;
use profiles::{
    PrefName, ProfileError, UnreadableReason, own_pref_value, pref_value, with_pref_value,
};
use protocol::{crc32, same_name};

use crate::controller::{Controller, PREFS};
use crate::log::Level;
use crate::save::is_busy;
use crate::{BrightnessBlock, Core, CoreError, LedBrightness};

/// A 0-100 preference as a percentage.
fn percent(v: i64) -> u8 {
    u8::try_from(v.clamp(0, 100)).unwrap_or(0)
}

impl Controller {
    /// The controller holds something provisional that a `commit` would save and that is not the LED brightness preview:
    /// a profile being tested (its file, a `slots.csv`, a `stage_rm`, or only its `prefs.csv`, which this app sent with
    /// it: `live`), or a slot the app activated without saving ([`Controller::slot_unsaved`]). A `prefs.csv` alone that
    /// no profile test sent is the brightness preview. `live` without anything provisional is a test that a "Save"
    /// already saved: nothing is under test. It looks at the last `status` read: [`Core::set_led_brightness`] checks it
    /// again on a fresh one before its `commit`.
    fn under_test(&self) -> bool {
        let other_than_prefs = self.staged.staged.iter().any(|f| !same_name(f, PREFS))
            || !self.staged.removed.is_empty();
        other_than_prefs || self.slot_unsaved || (self.live.is_some() && self.has_provisional())
    }
}

impl Core {
    /// What the "Controller" screen shows of the LED brightness of `m`, the connected controller.
    pub(crate) fn led_brightness_of(&self, m: &Controller) -> LedBrightness {
        let value = m.brightness_preview.unwrap_or_else(|| {
            percent(pref_value(
                self.controller_prefs.as_deref(),
                PrefName::Brightness,
            ))
        });
        let own = m.active_profile().and_then(|file| {
            m.saved_profile(&file)
                .and_then(|text| own_pref_value(text, PrefName::Brightness))
        });
        LedBrightness {
            value,
            own: own.map(percent),
            blocked: m.under_test().then_some(BrightnessBlock::UnderTest),
        }
    }

    /// Changes the controller's **general** LED brightness (`brightness` of its `prefs.csv`, 0 to 100 %), with or without
    /// an open profile. The other rows of `prefs.csv` stay as they are; a controller without one gets the factory one
    /// with that brightness.
    ///
    /// - It is sent provisionally (`stage_*` of `prefs.csv`): the controller shows it at once and
    ///   `led_brightness.value` of [`crate::ControllerState::Connected`] says it. With `save` it is also saved (`commit`):
    ///   then it is the controller's `prefs.csv` in the app too, and the open profile takes it (its changes, if it has
    ///   any, are kept).
    /// - [`CoreError::NoController`] without a configurable controller. [`CoreError::UnderTest`] while a profile is being
    ///   tested without saving, or a slot activated from the app is not saved: the `commit` would save them too. A value
    ///   out of 0..=100 gives the [`CoreError::Profile`] error, and so does a controller `prefs.csv` the app cannot use,
    ///   which is not replaced from here. In those cases nothing is sent.
    /// - With `save`, the `status` read after sending is looked at again before the `commit`: if it shows something
    ///   provisional the app did not know of (a live test that did not answer in time), [`CoreError::UnderTest`] without
    ///   saving, and the brightness stays shown, unsaved.
    /// - If the `commit` says `busy` (the controller was not at rest for 5 s) or another "no", the error is given and the
    ///   brightness stays provisional, shown on the controller, until a save or until a `revert` throws it away: closing
    ///   the app or any reconnection (a DTR edge, `PROTOCOL.md` §1), trying a profile, "Save slots", "Discard", or
    ///   unplugging. If the link is cut or the reply cannot be read, it is not known whether it was saved: the connection
    ///   is dropped, as in "Save", and `prefs.csv` is read again on reconnecting. If the controller answers without
    ///   holding what was sent, [`CoreError::NotConfirmed`] and the connection is dropped too.
    pub fn set_led_brightness(&mut self, value: i64, save: bool) -> Result<(), CoreError> {
        let m = self.controller().ok_or(CoreError::NoController)?;
        if m.under_test() {
            return Err(CoreError::UnderTest);
        }
        // The controller has a `prefs.csv` that the app could not read, or stopped using when it opened a profile (the
        // log said why): it is someone else's file, and it is not replaced from here.
        let has_prefs = m
            .flash
            .iter()
            .any(|f| same_name(&f.name, PREFS) && f.size > 0);
        if has_prefs && self.controller_prefs.is_none() {
            return Err(
                ProfileError::UnreadableProfile(UnreadableReason::PrefsNotQuadstick).into(),
            );
        }
        let prefs = with_pref_value(
            self.controller_prefs.as_deref(),
            PrefName::Brightness,
            value,
        )?;
        let shown = percent(value);
        let before = self.controller_state();
        let Some(m) = self.controller_mut() else {
            return Err(CoreError::NoController);
        };
        match m
            .session
            .stage(PREFS, prefs.as_bytes())
            .and_then(|()| m.session.status())
        {
            Ok(st) => {
                m.adopt_state(st);
                // If this app had sent a profile to test, that test was already saved (otherwise `under_test`): the
                // provisional `prefs.csv` is now the brightness, not that profile's.
                m.live = None;
                m.brightness_preview = Some(shown);
            }
            Err(e) => {
                self.controller_failure("could not show the LED brightness on the controller", &e);
                self.notify_if_changed(&before);
                return Err(e.into());
            }
        }
        // What the app knew of the controller's provisional content may be older than this `status`: a live test that did not
        // answer in time is not asked about again, and may have left a `stage_rm` or a profile behind. The `commit` would
        // save them, so the fresh `status` decides.
        let stale = save && m.under_test();
        let r = if stale {
            self.record(
                Level::Warn,
                "LED brightness shown but not saved: the controller has something else provisional (a profile test that did not answer in time)",
            );
            Err(CoreError::UnderTest)
        } else if save {
            self.commit_led_brightness(&prefs, shown)
        } else {
            Ok(())
        };
        self.notify_if_changed(&before);
        r
    }

    /// Saves the LED brightness that is already provisional on the controller: `prefs` is the whole `prefs.csv` sent.
    fn commit_led_brightness(&mut self, prefs: &str, shown: u8) -> Result<(), CoreError> {
        let Some(m) = self.controller_mut() else {
            return Err(CoreError::NoController);
        };
        match m.session.commit() {
            Ok(flash) => {
                let crc = crc32(prefs.as_bytes());
                if !flash
                    .iter()
                    .any(|f| same_name(&f.name, PREFS) && f.crc == crc)
                {
                    // The controller says it saved, but it does not hold what was sent: what it holds is no longer known.
                    // As in "Save", the connection is dropped and everything is read again on reconnecting.
                    self.record(Level::Error, CoreError::NotConfirmed.to_string());
                    self.disconnect();
                    return Err(CoreError::NotConfirmed);
                }
                m.flash.clone_from(&flash);
                m.staged.staged.clear();
                m.staged.removed.clear();
                m.brightness_preview = None;
                // As in "Save": what the controller runs only changes with no active profile, and with slots the
                // `commit` also saves the active slot, so it is asked.
                if m.staged.profile.is_none() {
                    m.staged.factory = m.profile_in_flash().is_none();
                }
                if m.has_slots
                    && let Ok(st) = m.session.status()
                {
                    m.adopt_state(st);
                }
                let changed = self.controller_prefs.as_deref() != Some(prefs);
                self.controller_prefs = Some(prefs.to_owned());
                if changed {
                    self.controller_prefs_changed(false);
                }
                self.record(
                    Level::Info,
                    format!("LED brightness saved on the controller (prefs.csv): {shown} %"),
                );
                Ok(())
            }
            Err(e) if is_busy(&e) => {
                // It changed nothing (§3): the brightness is still shown on the controller, unsaved.
                self.record(
                    Level::Error,
                    format!(
                        "LED brightness not saved: {e}; the controller shows it, unsaved, until the app closes or the controller is unplugged (trying a profile, saving the slots or discarding drop it too)"
                    ),
                );
                Err(e.into())
            }
            Err(e @ LinkError::Controller(_)) => {
                self.controller_failure("LED brightness not saved", &e);
                Err(e.into())
            }
            Err(e) => {
                self.record(
                    Level::Error,
                    format!(
                        "the save of the LED brightness was cut off ({e}): its prefs.csv is read again when the controller is connected again"
                    ),
                );
                self.disconnect();
                Err(e.into())
            }
        }
    }
}
