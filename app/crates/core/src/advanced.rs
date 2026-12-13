//! The advanced settings of the open profile: sensors, joystick and auto-zero.
//!
//! **They belong to the profile**, not to the controller: each game carries its own as `name,value` rows of the
//! `Preferences` sheet of its CSV (design change of 2026-10-26; `PROTOCOL.md` §6.1). There is no separate state in
//! the core: what is shown and changed is the `Preferences` sheet of the open profile's working copy
//! ([`profiles::Editing::advanced`] and [`profiles::Editing::edit_advanced`]), so "Live test",
//! "Save" and "Discard" are the profile's own, nothing more.
//!
//! - **No open profile**: there are no advanced settings to see or change: [`Core::advanced`] gives an empty view
//!   with `open_profile` false and the edit commands give [`CoreError::NoOpenProfile`]. Opening another
//!   profile changes the values shown.
//! - **Live test.** A change sends the controller the open profile (with its rows) and the preferences, like
//!   any other edit.
//! - **Save.** The controller first (`commit`) and, if it confirms, the PC copy: a single file, the profile.
//!   It is not saved with the thresholds out of order (effective values, with the general ones from `prefs.csv`).
//! - **What wins.** The own value (the profile's row), then the general one from `prefs.csv` and then the
//!   factory one ([`profiles::Origin`]).

use profiles::{AdvancedThresholds, Direction, GeneralPrefs, ResetScope};
use protocol::same_name;

use crate::controller::{Desired, ProfileToTry};
use crate::state::OpenProfile;
use crate::{AdvancedProblem, AdvancedView, Core, CoreError};

/// /// The thresholds of the preset for sensor 1's triggers (puff and sip): release 3, soft 6, hard 12 and max 60.
fn ps1_triggers() -> [(u8, Direction, AdvancedThresholds); 2] {
    let trigger = AdvancedThresholds {
        release: Some(3.0),
        soft: Some(6.0),
        hard: Some(12.0),
        max: Some(60.0),
    };
    [(1, Direction::Puff, trigger), (1, Direction::Sip, trigger)]
}

impl Core {
    // ------------------------------------------------------------------------- queries

    /// The general values that apply to the advanced settings: the **effective ones of the open profile** (the
    /// sensitivity of its `Preferences` sheet, which overrides the controller's `prefs.csv`; if the controller has no
    /// `prefs.csv` and nothing was touched, everything is factory). With no open profile, those of the controller's `prefs.csv`.
    pub(crate) fn general_prefs(&self) -> GeneralPrefs {
        match &self.open_profile {
            Some(a) => a.editing.general_prefs(),
            None => self
                .controller_prefs
                .as_deref()
                .map(GeneralPrefs::from_csv)
                .unwrap_or_default(),
        }
    }

    /// The open profile's advanced settings as they are in the app, with where each value comes from. It does not
    /// talk to the controller. With no open profile, an empty view with `open_profile` false.
    pub fn advanced(&self) -> AdvancedView {
        let Some(a) = &self.open_profile else {
            return AdvancedView {
                open_profile: false,
                groups: Vec::new(),
                has_own_values: false,
                saved: true,
                warnings: Vec::new(),
                problems: Vec::new(),
                trigger_preset_overwrites_values: false,
                pc_copy_stale: self.pc_copy_stale(),
            };
        };
        let general_prefs = self.general_prefs();
        let advanced = a.editing.advanced();
        AdvancedView {
            open_profile: true,
            groups: advanced.view(&general_prefs),
            has_own_values: advanced.defined() > 0,
            saved: !advanced.is_dirty(),
            // The sensitivity the controller cannot honour explains why the general values show as "factory" even though the
            // Editor shows other values; after that, the badly ordered advanced thresholds.
            warnings: a
                .editing
                .chain_reasons()
                .into_iter()
                .chain(advanced.order_reasons(&general_prefs))
                .collect(),
            problems: a
                .editing
                .advanced_report()
                .errors
                .iter()
                .map(|f| AdvancedProblem {
                    key: f.key.clone(),
                    reasons: f.reasons.clone(),
                })
                .collect(),
            trigger_preset_overwrites_values: advanced.would_overwrite_values(&ps1_triggers()),
            pc_copy_stale: self.pc_copy_stale(),
        }
    }

    // ----------------------------------------------------------------------------- edit

    /// Sets the own value of an advanced setting of the open profile and live-tests it. The value is a
    /// number: a `NaN` or an infinity (what reaches here from the interface as `null`) gives an error and **resets
    /// nothing**; to go back to the general or factory value use [`Core::reset_advanced`].
    ///
    /// Gives [`CoreError::NoOpenProfile`] with no open profile and, changing nothing, an error if the key is not
    /// one of the app's, the value is invalid or it leaves the thresholds out of order, **using the effective values**
    /// ([`profiles::AdvancedEditing::set`]).
    pub fn set_advanced(&mut self, key: &str, value: f64) -> Result<AdvancedView, CoreError> {
        self.edit(|e| e.edit_advanced(|a, g| a.set(key, Some(value), g)))?;
        self.try_live();
        Ok(self.advanced())
    }

    /// Changes the thresholds (release, soft, hard and max) of one sensor (1 to 4) and one direction of the open
    /// profile **at once**: the ones given, and the rest is left alone. It is all or nothing over the **effective**
    /// chain ([`profiles::AdvancedEditing::set_thresholds`]), and is tested on the controller with a single
    /// synchronisation. Useful to reorder a chain that could not be changed value by value.
    pub fn set_advanced_thresholds(
        &mut self,
        sensor: u8,
        direction: Direction,
        values: AdvancedThresholds,
    ) -> Result<AdvancedView, CoreError> {
        self.edit(|e| e.edit_advanced(|a, g| a.set_thresholds(sensor, direction, &values, g)))?;
        self.try_live();
        Ok(self.advanced())
    }

    /// The preset for sensor 1's proportional triggers (puff and sip), with the values the controller was tuned
    /// with: release 3, soft 6, hard 12 and max 60. Applied like
    /// [`Core::set_advanced_thresholds`] (all or nothing, a single synchronisation with the controller).
    ///
    /// Overrides the own values sensor 1 already has for those thresholds; the view warns whether it would
    /// ([`AdvancedView::trigger_preset_overwrites_values`]) so the interface asks first.
    pub fn ps1_trigger_preset(&mut self) -> Result<AdvancedView, CoreError> {
        self.edit(|e| e.edit_advanced(|a, g| a.set_chains(&ps1_triggers(), g)))?;
        self.try_live();
        Ok(self.advanced())
    }

    /// Resets what `scope` says (one value, a group or everything) of the open profile and live-tests it:
    /// the general value from `prefs.csv` or the factory one applies again ([`profiles::AdvancedEditing::reset`]).
    /// Rows left without a value are removed from the profile, and so is the `Preferences` sheet if it is left with no
    /// rows.
    pub fn reset_advanced(&mut self, scope: ResetScope) -> Result<AdvancedView, CoreError> {
        self.edit(|e| e.edit_advanced(|a, g| a.reset(&scope, g)))?;
        self.try_live();
        Ok(self.advanced())
    }

    // ------------------------------------------------------------ what is tested and saved

    /// What is to be left active on the controller provisionally: the open profile (with its
    /// preferences, and with it its advanced settings) if it has changes, was already being tested or is `forced`.
    pub(crate) fn desired(&self, force_profile: bool) -> Desired {
        let profile = self
            .open_profile
            .as_ref()
            .filter(|a| force_profile || a.local_changes() || self.is_tried_live(a))
            .map(|a| ProfileToTry {
                file: a.disk.file.clone(),
                profile: a.editing.profile_csv(),
                prefs: a.editing.prefs_csv(),
            });
        // With slots, the profile is tested in its own (or in the first free one); with none free it cannot be tested.
        let slot = match profile.as_ref().and_then(|p| self.slot_target(&p.file)) {
            None => None,
            Some(Some(d)) => Some(d),
            Some(None) => return Desired::default(),
        };
        Desired { profile, slot }
    }

    /// The controller already has this profile sent provisionally by this app.
    pub(crate) fn is_tried_live(&self, a: &OpenProfile) -> bool {
        self.controller()
            .and_then(|m| m.live.as_ref())
            .and_then(|v| v.profile.as_ref())
            .is_some_and(|p| same_name(&p.file, &a.disk.file))
    }
}
