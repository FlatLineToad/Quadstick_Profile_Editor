//! The editing model of a profile and of the controller preferences.
//!
//! Editing is **lossless**: it works on the `sheetfile` document (the raw grid of
//! the CSV), so the notes in column K, the rows this controller does not run and everything
//! the editor does not edit stay as they were. Every edit command says which mode it is about
//! (counting from 1, as the app shows them: the N-th `Profile Name` sheet), and in it only the
//! output (column A), the function (column B), the note (column K) and the action name (column L) of
//! a gesture's rows change; whole modes can also be added, duplicated, renamed and removed. The view
//! shows every mode, each with its editable rows (every row that carries a controller input alone,
//! with its CSV row number) built the same way, and the row commands address a row by that number.

use std::collections::{BTreeMap, HashSet};

use crate::format::CONTROLLER_WHITESPACE;
use protocol::{Capabilities, Fitted, MODE_CHANGE_OUTPUTS};
use serde::Serialize;
use sheetfile::{Binding, NOTE_COLUMN, ProfileFile, SheetType};

use crate::advanced::{
    AdvancedEditing, AdvancedReport, AdvancedRow, GeneralPrefs, GroupView, app_only_sheet,
    normalize_rows, preferences_rows,
};
use crate::format;
use crate::grid::{INPUT_COLUMNS, as_u32, has_no_text, last_row};
use crate::importer::{
    DEFAULT_FUNCTION, RowReason, Verdict, first_mode, first_word, fitting_reason, inputs_of,
    is_assignment,
};
use crate::mode_settings::{self, ModeSettingView, ModeValue, VALUE_COLUMN};
use crate::modes::{MAX_MODES, ModeState, ModeVerdict, walk};
use crate::prefs::{self, Def, PrefOrigin, PrefProblem, PrefScope};
use crate::review::{Finding, review};
use crate::sensitivity;
use crate::sheet::{self, GridOp, SheetView};
use crate::xbox;
use crate::{
    ActionReason, FunctionReason, GridReason, Layout, ModeReason, NoteReason, ProfileError,
};

/// The longest a mode name can be, in characters.
pub const MAX_MODE_NAME: usize = 40;

/// What a profile's editor shows: every mode with its rows, and the sensitivity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ProfileView {
    /// Every mode in the file, in order (`modes[i].n == i + 1`), with what the controller does with each and with each
    /// of its rows. The edit commands take the mode number, so any of them can be edited.
    pub modes: Vec<ModeView>,
    /// What the controller will not do as the profile says ([`Finding`]), ordered by severity, mode and row. It
    /// never blocks saving; what does ([`Editing::format_problems`]) is not repeated here.
    pub findings: Vec<Finding>,
    /// With this profile as it would be sent, the controller discards it and runs the factory profile
    /// ([`crate::ImportReport::uses_factory_profile`]).
    pub uses_factory_profile: bool,
    /// The preferences v1 edits.
    pub prefs: Vec<PrefView>,
    /// Which profile the controller runs relative to this one. Whoever talks to the controller knows
    /// ([`Editing::view`] leaves it at [`OnController::NoController`]; the core sets it with
    /// [`ProfileView::with_on_controller`]).
    pub on_controller: OnController,
    /// The controller is running the built-in **factory profile** instead of a profile (the
    /// `factory` of the last `status`, `PROTOCOL.md` §6): the flash holds none, or the stored one
    /// cannot be used. It is a controller datum, not of this profile: it is the same for any open profile.
    /// Set by whoever talks to the controller ([`ProfileView::with_controller_runs_factory_profile`]); with no controller, `false`.
    pub controller_runs_factory_profile: bool,
    /// The controller holds something the PC profiles folder does not have yet: a save in which the
    /// controller did write and the PC failed (`SaveOutcome::SavedWithoutPcCopy` in the core). It is
    /// retried on save, on reconnecting the controller and on closing. It is a global app datum, not
    /// of this profile. Set by the core ([`ProfileView::with_pc_copy_stale`]).
    pub pc_copy_stale: bool,
    /// What **`save` would write to the profile** differs from what was opened or last saved: its rows, the
    /// game's sensitivity (the rows of its `Preferences` sheet) and its advanced settings; also a freshly
    /// imported profile, which is not saved even if it has not been edited, and a profile the controller is testing with
    /// nothing extra to save. Changing something and putting it back does not count. Computed by the core
    /// (which knows what `save` would write); the interface uses it to say **what** is not saved and compares with
    /// no copy of its own.
    pub profile_dirty: bool,
    /// What `save` would write to **`prefs.csv`** (the controller's default values) differs from what the
    /// controller has or from what was last saved. The `prefs.csv` of a controller that connects later does **not** count: it is
    /// adopted as the base, and only what was changed here (what was kept and the conflicts) dirties it.
    pub controller_dirty: bool,
    /// The profile as a spreadsheet: every sheet of the CSV with its rows, cell by cell, every row in exactly one sheet.
    /// Edited with [`Editing::edit_sheet`].
    pub sheets: Vec<SheetView>,
    /// Which state of the working copy this view shows: it grows with every change to the open profile, and a later view
    /// never has a lower one. The edits that name a row or a mode by its number carry the revision of the view they were
    /// computed from, and the core refuses them ([`crate::GridReason::Stale`]) if rows or modes changed their numbers
    /// since. [`Editing::view`] leaves it at 0; the core sets it with [`ProfileView::with_revision`].
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub revision: u64,
}

/// Where the open profile stands relative to the controller: which profile the controller is running now. The interface
/// shows it because the controller drawing lights up with what **the controller** runs, which is not always
/// the profile being looked at (opening a profile sends nothing to the controller).
///
/// In JSON the variant goes in `kind`, in lower case with `_`: `{"kind":"other","file":"..."}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum OnController {
    /// There is no connected controller that can be configured: there is nothing to compare.
    NoController,
    /// This profile (and the preferences) is being tested on the controller, unsaved: the controller runs
    /// exactly this now.
    Trying,
    /// The controller flash holds this profile exactly as it is in the app and nothing is being tested: the
    /// controller runs this.
    Saved,
    /// The controller flash holds a file with the same name as this profile but different from the
    /// app's copy, and this one is not being tested: the controller runs that version.
    OtherVersion {
        /// The file the controller has (the name it carries in its flash).
        file: String,
        /// The name to show: the game's if the file belongs to a game, and otherwise the
        /// file name without `.csv` and with spaces instead of `_`.
        name: String,
    },
    /// The controller flash holds the profile of **another** file and this one is not being tested: the controller
    /// runs that one.
    Other {
        /// The file the controller has.
        file: String,
        /// The name to show, as in [`OnController::OtherVersion`].
        name: String,
    },
    /// The controller flash holds no profile: it runs the factory one. Only with a controller without slots.
    NoProfile,
    /// The controller has slots and this profile is in none of those it holds: saving it puts it in the first
    /// free one (or it asks which one to replace). The controller holding other profiles does not prevent saving this one.
    NoSlot,
}

impl ProfileView {
    /// The same view stating where the profile stands relative to the controller.
    #[must_use]
    pub fn with_on_controller(mut self, on_controller: OnController) -> Self {
        self.on_controller = on_controller;
        self
    }

    /// The same view stating whether the PC copy is behind what the controller holds.
    #[must_use]
    pub fn with_pc_copy_stale(mut self, pc_copy_stale: bool) -> Self {
        self.pc_copy_stale = pc_copy_stale;
        self
    }

    /// The same view stating which state of the working copy it shows.
    #[must_use]
    pub fn with_revision(mut self, revision: u64) -> Self {
        self.revision = revision;
        self
    }

    /// The same view stating whether the controller runs the factory profile.
    #[must_use]
    pub fn with_controller_runs_factory_profile(mut self, at_factory: bool) -> Self {
        self.controller_runs_factory_profile = at_factory;
        self
    }

    /// The same view counting as an unsaved profile what [`Editing`] does not know: an imported profile not yet
    /// saved, or what the controller is testing with no changes of its own (what is seen is not saved in the
    /// flash). It only turns `profile_dirty` on, never off.
    #[must_use]
    pub fn with_unsaved_profile(mut self, unsaved: bool) -> Self {
        self.profile_dirty |= unsaved;
        self
    }
}

/// A mode as the editor shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ModeView {
    /// The mode's number (from 1; the screen calls an unnamed one "Mode N" in its language).
    pub n: u32,
    pub name: Option<String>,
    /// What the controller does with the mode.
    pub state: ModeState,
    /// For each input in the controller capabilities, in their order, then for each tube combination
    /// (`Capabilities::combination_inputs`): every row of the mode that carries that input alone with an output, in file
    /// order, or one with no row (`row == None`) if it has none. Then the rows that cannot be edited in v1
    /// (`editable == false`), in file order. The mode settings are not here: they are in `settings`.
    pub rows: Vec<RowView>,
    /// The preferences the mode changes while it is active (`mouse_speed,,200`): one per preference, its last row
    /// ([`Editing::set_mode_setting`]).
    pub settings: Vec<ModeSettingView>,
}

/// A row of a mode view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct RowView {
    /// The row's number in the CSV (from 1), which the row commands take ([`Editing::set_output_at`]...); `None` for a
    /// gesture with no row in the mode.
    pub row: Option<u32>,
    /// The row's inputs (`["mp_left_sip"]`, `["lip"]`...): one in the editable rows (the controller input it shows), and in
    /// the non-editable ones those of the file row, in order (several in a sequence). The interface joins a sequence in its
    /// language; there is no separator in the data.
    pub inputs: Vec<String>,
    /// The assigned output (column A), or `None` if the input does nothing.
    pub output: Option<String>,
    /// The action name of the row (column L), to show "-> A (jump)".
    pub action: Option<String>,
    /// The note of the row (column K), as written and trimmed; `None` if it is empty or the input has no row.
    pub note: Option<String>,
    /// The output function of the row (column B): its first word as written in the profile
    /// (`pulse 300` is `pulse`), and `normal` if the cell is empty -- and for inputs with no row, which do
    /// nothing. The v1 controller only runs `normal`; the others come out with `supported` false and their reason, and this
    /// lets the map and the table tell them apart without reading the reason text.
    pub function: String,
    /// The function parameters as written after its name (`pulse 100 3` is `100 3`), with whitespace
    /// collapsed to one space; empty if it carries none.
    pub params: String,
    /// The row's sensors are mounted on this controller. If not, it is shown as "not available
    /// on this controller", without hiding it from the profile.
    pub available: bool,
    /// The input, the function and the output are among what this controller runs.
    pub supported: bool,
    /// Why it does not run or is not available, as data (the same as in [`crate::ReportRow`]).
    pub reason: Option<RowReason>,
    /// v1 can change this row: every row that carries one input of this controller alone, however many the input has.
    /// The sequences are kept as they are and come out as non-editable (the mode settings go to [`ModeView::settings`]);
    /// a tube combination is edited like a single tube.
    pub editable: bool,
}

/// A sensitivity preference for the sliders, **as it stands in this profile**: the row of its
/// `Preferences` sheet if it has one, otherwise the controller's `prefs.csv` and otherwise the factory value.
///
/// The numbers are `i64` here and `number` in TypeScript: the preference ranges fit easily in a
/// `number` (in JSON they travel as numbers, not `bigint`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct PrefView {
    /// The QuadStick name (`sip_puff_threshold`). The interface looks up its label by this name in its catalog.
    pub name: String,
    /// The **effective** value in this profile (the one the controller runs with this game).
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub value: i64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub min: i64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub max: i64,
    /// `percent`, `milliseconds` or empty.
    pub unit: String,
    /// Where `value` comes from: a row of this profile, the controller's `prefs.csv` or the factory.
    pub origin: PrefOrigin,
    /// The **controller's** default value (that of `prefs.csv`, or the factory one if it says nothing): the one this
    /// game would have without its own row, and the one edited with the "controller" scope.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub controller_value: i64,
    /// `prefs.csv` says nothing about this preference (the controller has no `prefs.csv`, or does not carry it): `controller_value`
    /// is the factory one. It has nothing to do with [`ProfileView::controller_runs_factory_profile`] (which profile the
    /// controller runs): default values are one thing and the profile is another.
    pub controller_factory_value: bool,
    /// The factory value, to which the controller's default value returns when reset.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub default_value: i64,
    /// What is wrong with this preference, as data (the interface composes the sentence), or empty: that the last row of
    /// this preference in the profile is **not valid** ([`PrefProblem::InvalidRow`]: not an integer, or out of range; the
    /// controller ignores it and keeps the previous value) and/or that it is part of threshold chains that the controller
    /// **cannot satisfy** (with them, it discards this sensitivity's thresholds and uses the factory ones: which value
    /// clashes with which and where each one comes from). In that order.
    pub problems: Vec<PrefProblem>,
    /// `problems` includes that the last row of this preference in the profile is **not valid** (not an integer, or out
    /// of range): a row that "Reset" on the game can remove. `false` if the problem is only with a threshold
    /// chain (there is nothing of its own to remove: it is fixed by changing some of the values that clash) or there is no
    /// problem. The interface uses it instead of deducing it from the text.
    pub problem_is_row_level: bool,
    /// The modes that change this preference while they are active, with the value they give it: those the controller runs
    /// ([`ModeState::Runs`]) with a valid row of it ([`ModeView::settings`]), the last one of each mode. Empty if no mode
    /// changes it.
    pub modes: Vec<ModeValue>,
}

/// A controller default value that was changed here (without the controller connected, or with another) and that the controller that
/// connects has different from what it had at the start: changing it on save would overwrite a controller value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrefsConflict {
    /// The QuadStick name (`sip_puff_threshold`).
    pub name: String,
    /// The app's label for it, in English.
    pub label: String,
    /// What it is worth now in the app (what would be saved).
    pub app_value: i64,
    /// What the controller has.
    pub controller_value: i64,
}

/// What happened on adopting a controller's `prefs.csv` ([`Editing::adopt_prefs`]).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PrefsAdoption {
    /// Controller values changed here that are kept because the controller had not touched them (they will be saved).
    pub kept: Vec<String>,
    /// Values changed here and different on the controller: what is here is kept, but saving would overwrite them.
    pub conflicts: Vec<PrefsConflict>,
}

/// A profile and the controller preferences open for editing.
///
/// Each operation is done whole or not at all: if it fails, nothing changes.
///
/// The profile's **advanced settings** (`ps1.puff.soft`...) are rows of its `Preferences` sheet, so they live in
/// the profile itself: there is no other state here than what was saved ([`Editing::advanced`] and
/// [`Editing::edit_advanced`] read them from the grid and write them to it).
#[derive(Debug, Clone)]
pub struct Editing {
    profile: ProfileFile,
    prefs: ProfileFile,
    /// The advanced own values there were on opening or at the last save: used to mark what
    /// differs from what was saved.
    base_advanced: BTreeMap<String, f64>,
    /// The profile and the preferences as they were on opening or on save (their CSV), to know whether there are
    /// real changes: setting a value and putting it back does not change anything.
    base_profile: String,
    base_prefs: String,
    /// The profile's `Preferences` sheet belongs to the app (it created it, or on opening or saving it only had rows
    /// of its own): only then is it removed when resetting its last value.
    own_sheet: bool,
    /// The advanced-settings rows that were put into canonical form on opening: that is already done, this
    /// is what the user is told.
    normalized: Vec<AdvancedRow>,
    /// The rows of the 12 preferences of the profile's `Preferences` sheet that were read on opening **as they are sent**
    /// (without the Unicode space at an edge that the writer strips), with their note.
    sensitivity_as_sent: Vec<AdvancedRow>,
    /// The same in the controller's `prefs.csv`: its rows of the 12 preferences, read as they are sent.
    prefs_as_sent: Vec<AdvancedRow>,
    /// The controller had no `prefs.csv` (or it was empty) and `prefs` is the one made up with the factory values:
    /// it is not yet "from the controller", so its values come out as "factory". Turned off on save (then the
    /// controller does have it) or on editing the controller's default value.
    prefs_without_controller: bool,
    /// What `prefs_without_controller` was on opening or at the last save: if the controller's default value is edited
    /// and put back, `prefs.csv` goes back to being the made-up one and not "from the controller".
    base_without_controller: bool,
    /// The controller values changed here that the controller has different ([`Editing::adopt_prefs`]): saving them
    /// would overwrite them, and that has to be confirmed.
    conflicts: Vec<PrefsConflict>,
}

impl Editing {
    /// Opens the profile `profile_csv` and the preferences `prefs_csv`. Without preferences (or with an
    /// empty `prefs.csv`, which is legal on the controller) it starts from the default values.
    ///
    /// Fails if the text is not a QuadStick profile (it has no `Profile` sheet) or if
    /// the preferences have no `Preferences` sheet. Opening does not dirty: [`Editing::is_dirty`] is
    /// false until the first edit.
    ///
    /// **The advanced-settings rows are put into canonical form on opening** (`PROTOCOL.md` §6.1:
    /// lower-case name, decimals with a dot, no `%`, yes/no as 1 and 0, and a repeated key keeps its
    /// last row). The "unsaved" baseline is already the normalised text, so opening a profile with `0,4`
    /// **does not leave it marked as changed**; the file on disk stays as it was until the first save.
    /// [`Editing::normalizations`] says what was changed.
    ///
    /// **The rows of the 12 sensitivity preferences are read as they are sent**: a Unicode space
    /// at the edge of their name or value (U+00A0...) never reaches the controller, because the writer strips it, so
    /// it is read without it and not as a bad row. It does not dirty either; [`Editing::sensitivity_normalizations`] reports it.
    pub fn new(profile_csv: &str, prefs_csv: Option<&str>) -> Result<Self, ProfileError> {
        let prefs_without_controller = prefs_csv.is_none_or(|t| t.trim().is_empty());
        let mut profile = ProfileFile::load(profile_csv);
        if first_mode(&profile).is_none() {
            return Err(ProfileError::UnreadableProfile(
                crate::UnreadableReason::NotQuadstickProfile,
            ));
        }
        let normalized = normalize_rows(&mut profile, true);
        let sensitivity_as_sent = sensitivity::as_sent(&mut profile);
        let mut prefs = match prefs_csv {
            Some(text) if !text.trim().is_empty() => ProfileFile::load(text),
            _ => ProfileFile::load(&prefs::default_text()),
        };
        // As in the profile: what the controller will apply from the first test. Before checking it, which
        // compares what the app reads with what the controller reads of the text that is sent.
        let prefs_as_sent = sensitivity::as_sent(&mut prefs);
        check_prefs(&prefs)?;
        let mut e = Self {
            profile,
            prefs,
            base_advanced: BTreeMap::new(),
            base_profile: String::new(),
            base_prefs: String::new(),
            own_sheet: false,
            normalized,
            sensitivity_as_sent,
            prefs_as_sent,
            prefs_without_controller: false,
            base_without_controller: false,
            conflicts: Vec::new(),
        };
        e.clear();
        e.prefs_without_controller = prefs_without_controller;
        e.base_without_controller = prefs_without_controller;
        Ok(e)
    }

    /// Assigns the `output` to the `input` in mode `mode` (from 1: the N-th `Profile Name` sheet), with `action` as the
    /// action name (column L of the row). It changes the input's row if there is one (the first that carries it
    /// alone), and otherwise adds one at the end of the mode.
    ///
    /// **The row ends up with a function the controller runs**: if it already had one (`normal`, `toggle`,
    /// `pulse 300 2`... with valid parameters, [`Capabilities::function_cell`]) it is kept; if it had one the
    /// controller does not run (`macro`, bad parameters...), assigning replaces it with `normal`, because with it
    /// the row would not run even if the output were good. The notes (column K) and the other columns of the row
    /// are not touched.
    ///
    /// `action` as `None` (or empty) leaves the row without an action name: the name described the
    /// previous output. The same name on two rows (of any mode) is only valid if they have the same output.
    ///
    /// Fails if the mode does not exist ([`ModeReason::NotFound`]), if the input or the output are not from this
    /// controller (`Capabilities::v1()`, plus the two mode-change outputs [`MODE_CHANGE_OUTPUTS`]; a PlayStation
    /// output is not valid either, see [`Editing::convert_to_xbox`]) or if the name is not valid (truly
    /// empty, over 40 characters, the same as an output, or of another output). Asking for what is already
    /// there (same output, same name and a function the controller runs) does nothing and does not dirty.
    pub fn assign(
        &mut self,
        mode: u32,
        input: &str,
        output: &str,
        action: Option<&str>,
    ) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        check_input(input)?;
        let name = checked_output(output, action)?;
        match row_of(&self.profile, sheet, input).cloned() {
            Some(b) => self.put_output(mode, &b, output, name),
            None => self
                .new_output_row(mode, sheet, None, input, output, name)
                .map(|_| ()),
        }
    }

    /// Converts the profile's PlayStation outputs to Xbox, **in all modes**: `left_1` to
    /// `left_bumper`, `x` to `A`, `circle` to `B`, `square` to `X`, `triangle` to `Y`, `select` to
    /// `back`, `ps3` to `guide`... (twelve names with an exact equivalent) and the "PlayStation
    /// Outputs" label to "XBox Outputs". Nothing else changes: not the notes, nor the action names, nor the
    /// other columns, nor the outputs without an equivalent (`touch`, `increment_mode`...).
    ///
    /// Returns how many cells it changed (outputs and labels). If it is 0 it does nothing and does not dirty;
    /// otherwise the edit becomes dirty. It is what is offered when a profile brings outputs the view calls PlayStation
    /// outputs: an imported one no longer does ([`crate::import_profile`] converts them), but one that reached the profiles
    /// folder some other way can.
    pub fn convert_to_xbox(&mut self) -> usize {
        let mut copy = self.profile.clone();
        let changed = xbox::convert(&mut copy).cells();
        if changed > 0 {
            self.profile = copy;
        }
        changed
    }

    /// Sets the **action name** of the `output` in mode `mode`: what that button does in the game («Jump»), in column L
    /// of every row of the mode that sends that output. `None` or empty removes it: the name is optional, and the profile
    /// works the same without it. Only the names change: not the outputs, nor the functions, nor the other columns.
    ///
    /// Fails, changing nothing, if the mode does not exist, if the name is not valid ([`ActionReason::InvalidName`]),
    /// if another output already has it in some mode ([`ActionReason::NameTaken`]) or if no row of the mode sends that
    /// output, which would have nowhere to carry it ([`ActionReason::NoGesture`]). Asking for what is already there
    /// does nothing and does not dirty.
    ///
    /// [`ActionReason::InvalidName`]: crate::ActionReason::InvalidName
    /// [`ActionReason::NameTaken`]: crate::ActionReason::NameTaken
    /// [`ActionReason::NoGesture`]: crate::ActionReason::NoGesture
    pub fn set_action(
        &mut self,
        mode: u32,
        output: &str,
        action: Option<&str>,
    ) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        let name = action_name(action)?;
        let rows: Vec<(usize, bool)> = self.profile.document.sheets[sheet]
            .bindings
            .iter()
            .filter(|b| b.output == output)
            .map(|b| (b.row, b.action_name != name))
            .collect();
        if rows.is_empty() {
            return Err(ProfileError::InvalidAction(ActionReason::NoGesture {
                name: name.to_owned(),
            }));
        }
        if !name.is_empty() && other_output_name(&self.profile, None, output, name) {
            return Err(name_taken(name));
        }
        if rows.iter().all(|&(_, changes)| !changes) {
            return Ok(());
        }
        // On a copy: if one row fails, the original has not been touched.
        let mut copy = self.profile.clone();
        for (row, _) in rows.into_iter().filter(|&(_, changes)| changes) {
            if !copy.set_output(row, output, name) {
                return Err(could_not_set(name));
            }
        }
        self.profile = copy;
        Ok(())
    }

    /// Sets the `output` of row `row` (the CSV row, from 1) of mode `mode`, which carries the gesture `input` alone, with
    /// `action` as its action name (column L). The row commands address one of a gesture's rows, which can have several
    /// ([`RowView::row`]); the other rows of the gesture are not touched. As in [`Editing::assign`], the row ends up with
    /// a function the controller runs, and its notes and other columns stay as they were.
    ///
    /// Fails, changing nothing, for the same reasons as [`Editing::assign`], and also if the profile has no row `row`
    /// ([`GridReason::NoSuchRow`]) or that row is not one of mode `mode` carrying `input` alone ([`GridReason::RowMoved`]:
    /// the view the edit came from is out of date). Asking for what is already there does nothing and does not dirty.
    pub fn set_output_at(
        &mut self,
        mode: u32,
        row: u32,
        input: &str,
        output: &str,
        action: Option<&str>,
    ) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        check_input(input)?;
        let name = checked_output(output, action)?;
        let b = gesture_row(&self.profile, sheet, row, input)?;
        self.put_output(mode, &b, output, name)
    }

    /// Sets the **output function** (column B) of row `row` of mode `mode`, which carries the gesture `input` alone, with
    /// its parameters (`cell` is what goes in the cell: `toggle`, `pulse 100 3`...). The row has to carry an output
    /// ([`FunctionReason::NoOutput`]). Fails, changing nothing, if the mode does not exist, if the input is not from this
    /// controller, if the function is not one the controller runs or its parameters are not integers in range
    /// ([`Capabilities::function_cell`]) or, as in [`Editing::set_output_at`], if the row is not that gesture's. Asking for
    /// what is already there changes nothing.
    pub fn set_function_at(
        &mut self,
        mode: u32,
        row: u32,
        input: &str,
        cell: &str,
    ) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        check_input(input)?;
        let cell = checked_function(cell)?;
        let b = gesture_row(&self.profile, sheet, row, input)?;
        self.put_function(mode, &b, &cell)
    }

    /// Sets the **note** (column K, trimmed) of row `row` of mode `mode`, which carries the gesture `input` alone: free
    /// text for whoever reads the profile, which the controller does not run. `None` or empty clears it. Only that cell
    /// changes: not the output, the function, the action name nor the other columns.
    ///
    /// Fails, changing nothing, if the mode does not exist, if the input is not from this controller, if the note has a
    /// line break ([`NoteReason::LineBreak`]), if the row carries no output ([`NoteReason::NoRow`]), if with the note the
    /// row would be over 1023 bytes counting the `\r`, as the firmware measures it, and the controller would discard the
    /// profile ([`NoteReason::TooLong`], with how many bytes of plain text fit) or, as in [`Editing::set_output_at`], if
    /// the row is not that gesture's. Asking for what is already there does nothing and does not dirty.
    ///
    /// [`NoteReason::LineBreak`]: crate::NoteReason::LineBreak
    /// [`NoteReason::NoRow`]: crate::NoteReason::NoRow
    /// [`NoteReason::TooLong`]: crate::NoteReason::TooLong
    pub fn set_note_at(
        &mut self,
        mode: u32,
        row: u32,
        input: &str,
        note: Option<&str>,
    ) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        check_input(input)?;
        let note = checked_note(note)?;
        let b = gesture_row(&self.profile, sheet, row, input)?;
        self.put_note(mode, &b, note)
    }

    /// Deletes row `row` of mode `mode`, which carries the gesture `input` alone. The gesture's other rows stay. Fails,
    /// changing nothing, if the mode does not exist, the input is not from this controller or, as in
    /// [`Editing::set_output_at`], the row is not that gesture's.
    pub fn remove_row(&mut self, mode: u32, row: u32, input: &str) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        check_input(input)?;
        let b = gesture_row(&self.profile, sheet, row, input)?;
        self.delete_rows(mode, &[b.row])
    }

    /// Adds one more output to the gesture `input` of mode `mode`: a new row that sends `output`, with `action` as its
    /// action name and the `normal` function, **right after the last row of the mode that carries that gesture alone**,
    /// or at the end of the mode if it has none. The gesture's other rows stay: the controller runs every one. Returns the
    /// new row's number (from 1).
    ///
    /// Fails, changing nothing, for the same reasons as [`Editing::assign`].
    pub fn add_output(
        &mut self,
        mode: u32,
        input: &str,
        output: &str,
        action: Option<&str>,
    ) -> Result<u32, ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        check_input(input)?;
        let name = checked_output(output, action)?;
        let last = self.profile.document.sheets[sheet]
            .bindings
            .iter()
            .rfind(|b| carries_alone(b, input))
            .map(|b| b.row);
        self.new_output_row(mode, sheet, last, input, output, name)
            .map(as_u32)
    }

    /// Moves row `row` of mode `mode`, which carries the gesture `input` alone, to the gesture `to`: only the row's input
    /// cell changes, so it keeps its output, function, action name, notes and other columns. **The rows `to` already had
    /// stay**: the gesture then runs them all. Moving it to the same input does nothing.
    ///
    /// Fails, changing nothing, if the mode does not exist, either input is not from this controller, the row is not that
    /// gesture's (as in [`Editing::set_output_at`]) or one of the rows `to` already has sends the same output
    /// ([`GridReason::AlreadyThere`]): the gesture would send it twice.
    pub fn move_row(
        &mut self,
        mode: u32,
        row: u32,
        input: &str,
        to: &str,
    ) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        [input, to].into_iter().try_for_each(check_input)?;
        let b = gesture_row(&self.profile, sheet, row, input)?;
        if input == to {
            return Ok(());
        }
        let twin = self.profile.document.sheets[sheet]
            .bindings
            .iter()
            .find(|other| carries_alone(other, to) && other.output == b.output)
            .filter(|_| !b.output.is_empty());
        if let Some(twin) = twin {
            return Err(ProfileError::Grid(GridReason::AlreadyThere {
                row: as_u32(twin.row),
            }));
        }
        let mut copy = self.profile.clone();
        if !put_input(&mut copy, &b, to) {
            return Err(could_not_change(mode));
        }
        self.profile = copy;
        Ok(())
    }

    /// Sets `output` and the action name `name` (both already checked) on the existing row `b` of mode `mode`, leaving it
    /// with a function the controller runs: one it does not run is replaced with `normal` ([`Editing::assign`]). Asking
    /// for what is already there changes nothing.
    fn put_output(
        &mut self,
        mode: u32,
        b: &Binding,
        output: &str,
        name: &str,
    ) -> Result<(), ProfileError> {
        let changes_output = b.output != output || b.action_name != name;
        // Only a function the controller does not run is replaced (an empty cell is `normal`, as in `set_function_at`).
        let changes_function =
            !Capabilities::v1_ref().function_cell(b.function.trim_matches(CONTROLLER_WHITESPACE));
        if !name.is_empty() && other_output_name(&self.profile, Some(b.row), output, name) {
            return Err(name_taken(name));
        }
        if !changes_output && !changes_function {
            return Ok(());
        }
        // On a copy: if something fails midway, the original has not been touched.
        let mut copy = self.profile.clone();
        if changes_output && !copy.set_output(b.row, output, name) {
            return Err(could_not_set(name));
        }
        if changes_function && !copy.set_cell(b.row, 1, DEFAULT_FUNCTION.to_owned()) {
            return Err(could_not_change(mode));
        }
        self.profile = copy;
        Ok(())
    }

    /// Adds a row to mode `mode` (the sheet `sheet`) that sends `output` on `input`, with the action name `name` (both
    /// already checked) and the `normal` function: right after row `after`, or after the mode's last row if `None`.
    /// Returns its row number.
    fn new_output_row(
        &mut self,
        mode: u32,
        sheet: usize,
        after: Option<usize>,
        input: &str,
        output: &str,
        name: &str,
    ) -> Result<usize, ProfileError> {
        if !name.is_empty() && other_output_name(&self.profile, None, output, name) {
            return Err(name_taken(name));
        }
        // On a copy: if something fails midway, the original has not been touched.
        let mut copy = self.profile.clone();
        // The new row already carries the `normal` function.
        let mut row = copy
            .add_binding_row(sheet)
            .ok_or_else(|| could_not_change(mode))?;
        if !copy.set_cell(row, 2, input.to_owned()) {
            return Err(could_not_change(mode));
        }
        if !copy.set_output(row, output, name) {
            return Err(could_not_set(name));
        }
        // `add_binding_row` puts it after the mode's last row.
        if let Some(after) = after.filter(|&after| after + 1 != row) {
            if !copy.move_rows_after(&[row], after) {
                return Err(could_not_change(mode));
            }
            row = after + 1;
        }
        self.profile = copy;
        Ok(row)
    }

    /// Sets the function `cell` (already checked and written with single spaces) on row `b` of mode `mode`, which has to
    /// carry an output. Asking for what is already there changes nothing.
    fn put_function(&mut self, mode: u32, b: &Binding, cell: &str) -> Result<(), ProfileError> {
        if b.output.is_empty() {
            return Err(ProfileError::InvalidFunction(FunctionReason::NoOutput));
        }
        let current = single_spaced(&b.function);
        if current == cell || (current.is_empty() && cell == DEFAULT_FUNCTION) {
            return Ok(());
        }
        let mut copy = self.profile.clone();
        if !copy.set_cell(b.row, 1, cell.to_owned()) {
            return Err(could_not_change(mode));
        }
        self.profile = copy;
        Ok(())
    }

    /// Sets the note `note` (already checked and trimmed) on row `b` of mode `mode`, which has to carry an output, if with
    /// it the row still fits in what the controller reads. Asking for what is already there changes nothing.
    fn put_note(&mut self, mode: u32, b: &Binding, note: &str) -> Result<(), ProfileError> {
        if b.output.is_empty() {
            return Err(ProfileError::InvalidNote(NoteReason::NoRow));
        }
        let row = b.row;
        if self.profile.get_cell(row, NOTE_COLUMN) == note {
            return Ok(());
        }
        // On a copy: a note that does not fit leaves the original untouched.
        let with_note = |text: &str| {
            let mut copy = self.profile.clone();
            copy.set_cell(row, NOTE_COLUMN, text.to_owned())
                .then_some(copy)
                .ok_or_else(|| could_not_change(mode))
        };
        let copy = with_note(note)?;
        if !note.is_empty() {
            let length = format::row_length(&copy.to_csv_text(), row).unwrap_or(0);
            if length > format::LINE_MAX {
                // What the row takes without the note: measured with a one-byte note that needs no quotes.
                let probe = with_note("x")?;
                let rest = format::row_length(&probe.to_csv_text(), row).unwrap_or(0);
                return Err(ProfileError::InvalidNote(NoteReason::TooLong {
                    fits: (format::LINE_MAX + 1).saturating_sub(rest),
                }));
            }
        }
        self.profile = copy;
        Ok(())
    }

    /// Deletes the rows `rows` of mode `mode`, all of them or none.
    fn delete_rows(&mut self, mode: u32, rows: &[usize]) -> Result<(), ProfileError> {
        let mut copy = self.profile.clone();
        if !copy.delete_rows(rows) {
            return Err(could_not_change(mode));
        }
        self.profile = copy;
        Ok(())
    }

    /// Adds a mode, empty (no rows), **after the last mode** (before a `Preferences` sheet that follows it, if any), with
    /// the label of mode 1 (`XBox Outputs` if mode 1 has no label) and its channel only if it runs on USB (`usb` or
    /// `both`); otherwise the new mode is for `usb`. `name` is trimmed and can be empty.
    /// Returns the new mode's number.
    ///
    /// Fails, changing nothing, if the name is not valid ([`ModeReason::InvalidName`]) or the profile already has
    /// [`MAX_MODES`] modes ([`ModeReason::TooMany`]).
    pub fn add_mode(&mut self, name: &str) -> Result<u32, ProfileError> {
        let name = mode_name(name)?;
        check_room(&self.profile)?;
        let (_, first) = first_mode(&self.profile).ok_or_else(without_mode)?;
        let label = if first.header_label.is_empty() {
            "XBox Outputs".to_owned()
        } else {
            first.header_label.clone()
        };
        let channel = if format::channel_that_runs(first.channel.as_bytes()) {
            first.channel.clone()
        } else {
            "usb".to_owned()
        };
        let rows = vec![
            vec!["Profile Name".to_owned(), String::new(), name],
            Vec::new(),
            vec![label, "Function".to_owned(), channel],
        ];
        let mut copy = self.profile.clone();
        let n = place_new_mode(&mut copy, &rows).ok_or_else(without_mode)?;
        self.profile = copy;
        Ok(n)
    }

    /// Adds a copy of mode `mode` called `name` (trimmed; empty leaves the copy without a name), **after the last mode**,
    /// with the same rows and the **same channel** (a copy of a Bluetooth mode is a Bluetooth mode). If `mode` is the
    /// first one, the copy does not carry the file name of the second line. Returns the copy's number.
    ///
    /// Fails, changing nothing, if the mode does not exist, the name is not valid or the profile already has
    /// [`MAX_MODES`] modes.
    pub fn duplicate_mode(&mut self, mode: u32, name: &str) -> Result<u32, ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        let name = mode_name(name)?;
        check_room(&self.profile)?;
        let start = self.profile.document.sheets[sheet].start_row;
        // From the mode's `Profile Name` row to the last that is not blank.
        let end = (start..=last_row(&self.profile, sheet))
            .rev()
            .find(|&row| !has_no_text(&self.profile.grid[row - 1]))
            .unwrap_or(start);
        let mut rows: Vec<Vec<String>> = self.profile.grid[start - 1..end].to_vec();
        if rows[0].len() < 3 {
            rows[0].resize(3, String::new());
        }
        rows[0][2] = name;
        if mode == 1
            && let Some(file_name) = rows.get_mut(1).filter(|row| !row.is_empty())
        {
            file_name[0].clear();
        }
        let mut copy = self.profile.clone();
        let n = place_new_mode(&mut copy, &rows).ok_or_else(|| could_not_change(mode))?;
        self.profile = copy;
        Ok(n)
    }

    /// Renames mode `mode`: sets cell C of its `Profile Name` row to `name`, trimmed. An empty name is allowed (the app calls the
    /// mode "Mode N"). Asking for the name it already has changes nothing and does not dirty.
    ///
    /// Fails, changing nothing, if the mode does not exist or the name is not valid.
    pub fn rename_mode(&mut self, mode: u32, name: &str) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        let name = mode_name(name)?;
        let current = &self.profile.document.sheets[sheet];
        if current.mode_name == name {
            return Ok(());
        }
        let mut copy = self.profile.clone();
        if !copy.set_cell(current.start_row, 2, name) {
            return Err(could_not_change(mode));
        }
        self.profile = copy;
        Ok(())
    }

    /// Removes mode `mode`, whole. If it is the first, the file name of the second line goes to the new first mode. The
    /// only mode cannot be removed ([`ModeReason::OnlyOne`]). Fails, changing nothing, if the mode does not exist.
    pub fn remove_mode(&mut self, mode: u32) -> Result<(), ProfileError> {
        let sheet = mode_sheet(&self.profile, mode)?;
        if mode_count(&self.profile) <= 1 {
            return Err(ProfileError::Mode(ModeReason::OnlyOne));
        }
        let was_last = sheet + 1 == self.profile.document.sheets.len();
        let mut copy = self.profile.clone();
        if !copy.delete_mode(sheet) {
            return Err(could_not_change(mode));
        }
        if was_last {
            // The blank line that separated the removed mode from the one before is now the end of the file.
            while copy.grid.last().is_some_and(|row| has_no_text(row)) {
                if !copy.delete_row(copy.grid.len()) {
                    return Err(could_not_change(mode));
                }
            }
        }
        self.profile = copy;
        Ok(())
    }

    /// Sets the preference `name` to `value` **while mode `mode` is active** (a mode setting, `mouse_speed,,200`): the value
    /// of the last row of the mode with that preference changes (the one the controller keeps), or, if the mode has none,
    /// a `name,,value` row is added at the end of the mode. The value is written in the row's only input, wherever it is
    /// (`mouse_speed,,,200` stays with D); a row with no input or several gets it in column C and its other inputs cleared,
    /// so that it runs with the new value. Nothing else changes: the other rows of that preference, the note and the rest
    /// of the row stay as they were. The name is compared ignoring ASCII case, as the firmware does.
    ///
    /// Fails, changing nothing, if the mode does not exist, if `name` is not a preference a mode can set
    /// ([`ProfileError::UnknownPreference`]; [`Capabilities::mode_settings`]), if the value is out of its range
    /// ([`ProfileError::OutOfRange`]) or if the mode's thresholds or D-pad rings, put together with the profile's, would
    /// be left in the wrong order ([`ProfileError::ModeOrder`]: 2 points or more apart, as in `prefs.csv`). Asking for
    /// what is already there changes nothing.
    pub fn set_mode_setting(
        &mut self,
        mode: u32,
        name: &str,
        value: i64,
    ) -> Result<(), ProfileError> {
        let (canonical, range) = mode_setting_named(name)?;
        let (min, max) = (i64::from(range.0), i64::from(range.1));
        if value < min || value > max {
            return Err(ProfileError::OutOfRange {
                name: canonical.to_owned(),
                value,
                min,
                max,
            });
        }
        let sheet = mode_sheet(&self.profile, mode)?;
        let last = mode_settings::setting_rows(&self.profile, sheet, Capabilities::v1_ref())
            .into_iter()
            .rfind(|r| r.name == canonical)
            .map(|r| {
                let b = r.binding;
                (
                    b.row,
                    mode_settings::value_column(b),
                    b.input_cols.clone(),
                    r.value,
                )
            });
        let text = value.to_string();
        // On a copy: if something fails midway, the original has not been touched.
        let mut copy = self.profile.clone();
        match last {
            Some((_, _, ref cols, Some(current))) if cols.len() == 1 && current == value => {
                return Ok(());
            }
            Some((row, column, cols, _)) => {
                // The other inputs, if it had several: with more than one value the controller skips the row.
                let written = copy.set_cell(row, column, text)
                    && cols
                        .iter()
                        .filter(|&&c| c != column && INPUT_COLUMNS.contains(&c))
                        .all(|&c| copy.set_cell(row, c, String::new()));
                if !written {
                    return Err(could_not_change(mode));
                }
            }
            None => {
                let row = copy
                    .add_binding_row(sheet)
                    .ok_or_else(|| could_not_change(mode))?;
                // `add_binding_row` leaves the `normal` function: a mode setting has none (column B is ignored).
                let written = copy.set_cell(row, 0, name.trim().to_owned())
                    && copy.set_cell(row, 1, String::new())
                    && copy.set_cell(row, VALUE_COLUMN, text);
                if !written {
                    return Err(could_not_change(mode));
                }
            }
        }
        self.check_modes(&self.prefs, self.prefs_without_controller, &copy, &[mode])?;
        self.profile = copy;
        Ok(())
    }

    /// Removes **every** row of mode `mode` that sets the preference `name` (ignoring ASCII case): while the mode is
    /// active, the preference keeps the profile's value. With none, it does nothing and does not dirty.
    ///
    /// Fails, changing nothing, if the mode does not exist, if `name` is not a preference a mode can set
    /// ([`ProfileError::UnknownPreference`]) or if, without those rows, the mode's thresholds would be left in the wrong
    /// order with the profile's ([`ProfileError::ModeOrder`], as in [`Editing::set_mode_setting`]: a mode with a soft
    /// threshold of its own above the profile's hard one, for instance, when its own hard one is removed).
    pub fn remove_mode_setting(&mut self, mode: u32, name: &str) -> Result<(), ProfileError> {
        let (canonical, _) = mode_setting_named(name)?;
        let sheet = mode_sheet(&self.profile, mode)?;
        let rows: Vec<usize> =
            mode_settings::setting_rows(&self.profile, sheet, Capabilities::v1_ref())
                .into_iter()
                .filter(|r| r.name == canonical)
                .map(|r| r.binding.row)
                .collect();
        if rows.is_empty() {
            return Ok(());
        }
        let mut copy = self.profile.clone();
        if !copy.delete_rows(&rows) {
            return Err(could_not_change(mode));
        }
        self.check_modes(&self.prefs, self.prefs_without_controller, &copy, &[mode])?;
        self.profile = copy;
        Ok(())
    }

    /// Fails ([`ProfileError::ModeOrder`]) if, with the controller's `prefs.csv` `prefs_after` (none if
    /// `no_controller_after`) and the profile `profile_after` (edited copies of them, or the current ones), one of the
    /// modes `modes` of `profile_after` has a problem in its thresholds or D-pad rings, put together with the profile's
    /// effective values ([`mode_settings::mode_problems`], with the 2 points of [`prefs::PREFS_GAP`]), that it did not
    /// have before. Like [`prefs::check_order`], only what the edit moves counts, by value (where each value comes from
    /// does not matter): a mode that already came wrong does not block the rest, and can be fixed step by step.
    fn check_modes(
        &self,
        prefs_after: &ProfileFile,
        no_controller_after: bool,
        profile_after: &ProfileFile,
        modes: &[u32],
    ) -> Result<(), ProfileError> {
        let gap = prefs::PREFS_GAP;
        let before_values = self.effective_prefs_in(&self.profile);
        let after_values = effective_with(prefs_after, no_controller_after, profile_after);
        for &mode in modes {
            let before: Vec<PrefProblem> =
                mode_settings::mode_problems(&self.profile, &before_values, mode, gap)
                    .iter()
                    .map(mode_settings::by_values)
                    .collect();
            let new = mode_settings::mode_problems(profile_after, &after_values, mode, gap)
                .into_iter()
                .find(|p| !before.contains(&mode_settings::by_values(p)));
            if let Some(problem) = new {
                return Err(ProfileError::ModeOrder {
                    mode,
                    reason: crate::OrderReason::Chain { problem },
                });
            }
        }
        Ok(())
    }

    /// Sets one of the sensitivity preferences (those the view shows) at the given `scope`:
    ///
    /// - [`PrefScope::Game`]: **this game's** sensitivity, a row of the profile's `Preferences` sheet
    ///   (created or changed; the sheet is created at the end of the file if there is none);
    /// - [`PrefScope::Controller`]: the **controller's default value**, `prefs.csv`, which the games that do not
    ///   define their own inherit.
    ///
    /// Fails, changing nothing, if the name is not one v1 edits
    /// ([`ProfileError::UnknownPreference`]), if the value is out of its range
    /// ([`ProfileError::OutOfRange`]) or if the change leaves the soft threshold, the hard one
    /// and the maximum in the wrong order ([`ProfileError::Order`]): they have to stay 2 points or more apart and the soft one at 2 %
    /// or more. The **effective values of this profile** are checked (the own row, otherwise `prefs.csv`, otherwise the
    /// factory; a 0 in the sip or puff ones means "use the general one") and those of the advanced settings that depend on
    /// them. **With the controller scope it is also checked that `prefs.csv` is fine on its own**; the other
    /// games, which also inherit it, cannot be checked from here (only this profile is open): they are
    /// checked when opening them with [`Editing::chain_problems`] (the log and the preferences involved
    /// say so) and `save` refuses one that cannot be satisfied ([`Editing::check_chain`]). With either scope, it also
    /// fails ([`ProfileError::ModeOrder`]) if the change leaves the thresholds or the D-pad rings of a mode of this
    /// profile that sets some of its own ([`Editing::set_mode_setting`]) in the wrong order, put together with the values
    /// the change leaves the profile with (the other games' modes cannot be checked from here either).
    ///
    /// Asking for what is already there changes nothing.
    pub fn set_pref(
        &mut self,
        name: &str,
        value: i64,
        scope: PrefScope,
    ) -> Result<(), ProfileError> {
        let def = def_of(name)?;
        if value < def.min || value > def.max {
            return Err(ProfileError::OutOfRange {
                name: name.to_owned(),
                value,
                min: def.min,
                max: def.max,
            });
        }
        match scope {
            PrefScope::Game => {
                if sensitivity::value_in(&self.profile, def) == Some(value) {
                    return Ok(());
                }
                let (new_value, created) = sensitivity::set(&self.profile, def, value)?;
                self.check_sensitivity(
                    &self.prefs,
                    &new_value,
                    self.prefs_without_controller,
                    false,
                )?;
                self.profile = new_value;
                self.own_sheet |= created;
            }
            PrefScope::Controller => {
                if sensitivity::value_in(&self.prefs, def) == Some(value) {
                    return Ok(());
                }
                let new_ones = with_pref(&self.prefs, def, value)?;
                self.check_sensitivity(&new_ones, &self.profile, false, true)?;
                self.prefs = new_ones;
                self.recompute_prefs_without_controller();
                self.conflicts.retain(|c| c.name != name);
            }
        }
        Ok(())
    }

    /// Resets a sensitivity preference at the given `scope`:
    ///
    /// - [`PrefScope::Game`]: removes **all** the rows of that preference from the profile (also those that were
    ///   not valid) and the game goes back to inheriting the controller's value. The `Preferences` sheet is removed if it is left
    ///   without rows and belongs to the app;
    /// - [`PrefScope::Controller`]: removes the row from `prefs.csv` and the controller's default value goes back to following
    ///   the factory (`origin` `Factory`, `controller_factory_value`). If the controller has no `prefs.csv`, or it does not carry that
    ///   preference, it already is the factory one: it does nothing and does not dirty.
    ///
    /// Fails, changing nothing, with the same checks as [`Editing::set_pref`], on the values the reset leaves: inheriting
    /// can leave this profile's thresholds in the wrong order ([`ProfileError::Order`], also those of its advanced
    /// settings) or those of one of its modes, put together with the profile's ([`ProfileError::ModeOrder`]). With nothing
    /// to reset, it does nothing.
    pub fn reset_pref(&mut self, name: &str, scope: PrefScope) -> Result<(), ProfileError> {
        let def = def_of(name)?;
        match scope {
            PrefScope::Game => {
                let Some(new_value) = sensitivity::remove(&self.profile, def, self.own_sheet)
                else {
                    return Ok(());
                };
                self.check_sensitivity(
                    &self.prefs,
                    &new_value,
                    self.prefs_without_controller,
                    false,
                )?;
                self.profile = new_value;
                Ok(())
            }
            PrefScope::Controller => {
                // The controller has no `prefs.csv` (what is there is the factory one the app makes up), or it says nothing
                // about this preference: it already is the factory one.
                if self.prefs_without_controller {
                    return Ok(());
                }
                let Some(new_ones) = sensitivity::remove(&self.prefs, def, false) else {
                    return Ok(());
                };
                self.check_sensitivity(&new_ones, &self.profile, false, true)?;
                self.prefs = new_ones;
                self.recompute_prefs_without_controller();
                self.conflicts.retain(|c| c.name != name);
                Ok(())
            }
        }
    }

    /// The controller default values that were changed here and that the connected controller has different
    /// ([`Editing::adopt_prefs`]). Until they are edited again or saved, saving would overwrite them.
    pub fn conflicts_with_controller(&self) -> &[PrefsConflict] {
        &self.conflicts
    }

    /// The controller has just saved these preferences (those of this edit at the moment of saving): they are the new "unsaved"
    /// base **even if edited afterwards**. It happens with a cut-off save that did reach the controller: what was
    /// changed in the meantime is a change on top of what was saved, not a conflict with it. The pending conflicts are
    /// considered resolved (what is here is what was saved). A text that is not a `prefs.csv` changes nothing.
    pub fn mark_prefs_saved(&mut self, saved: &str) {
        let saved = ProfileFile::load(saved);
        if preferences_sheet(&saved).is_none() {
            return;
        }
        self.base_prefs = saved.to_csv_text();
        self.base_without_controller = false;
        self.prefs_without_controller = false;
        self.conflicts.clear();
    }

    /// Marks the conflicts with the controller as seen ([`Editing::conflicts_with_controller`]): the controller that connects has
    /// no `prefs.csv`, so there are no values of its own to overwrite.
    pub fn forget_conflicts(&mut self) {
        self.conflicts.clear();
    }

    /// Resolves in favour of the controller the pending conflicts ([`Editing::conflicts_with_controller`]): each value
    /// changed here that the controller has different goes back to **what the controller has**, and the conflicts are
    /// considered resolved. It returns those it resolved, with the value that was here and the one that remains; with no conflicts, it does nothing and
    /// returns an empty list.
    ///
    /// It is the "keep the controller's" exit of the save dialog, the opposite of "use the ones here" (saving
    /// by overwriting the controller's). It follows the three-way merge of [`Editing::adopt_prefs`]: the base is the text the
    /// controller had the last time it was adopted, and each preference in conflict gets **its row back as it
    /// was in that text** (or the one added is removed, if the controller said nothing about it). So `prefs.csv` ends up
    /// identical to the controller's in those preferences and [`Editing::controller_dirty`] counts nothing for them. The rest
    /// changed here (the `kept` of the adoption, which the controller had not touched) stays and will be saved. As what is here
    /// is now worth the same as the controller, adopting another `prefs.csv` afterwards does not raise the conflict again: the
    /// controller's rules.
    ///
    /// **It does not check the order of the thresholds**: going back to what the controller already has is not a change that can be
    /// refused. If with the controller's values and this game's the thresholds do not fit, the preference's warning
    /// ([`PrefView::problems`]) and [`Editing::check_chain`] say so, which is what blocks saving.
    pub fn keep_controller_values(&mut self) -> Vec<PrefsConflict> {
        let resolved = std::mem::take(&mut self.conflicts);
        if resolved.is_empty() {
            return resolved;
        }
        // With pending conflicts the base is always the controller's `prefs.csv` that caused them (`adopt_prefs`).
        let controller_value = ProfileFile::load(&self.base_prefs);
        for c in &resolved {
            if let Ok(d) = def_of(&c.name) {
                self.prefs = sensitivity::as_in(&self.prefs, &controller_value, d);
            }
        }
        resolved
    }

    /// Adopts the `prefs.csv` of a controller that connects or changes **keeping what was changed here**
    ///: the controller's default sensitivity belongs to all games and saving with the
    /// app's, which was made up without a controller or came from another, would reset it without anyone having touched it.
    ///
    /// It is a three-way merge per preference: `base` (what this edit was opened with or last saved with), `here` (what
    /// there is now) and `controller` (what it brings). If it was not changed here, the controller wins. If it was changed and the
    /// controller is still like the base, what is here is kept (`kept`, it will be saved). If it was changed and the controller
    /// too, and differently, what is here is kept but it stays as a conflict ([`Editing::conflicts_with_controller`]):
    /// saving would overwrite a controller value and whoever saves has to confirm it. The rest of the controller's file (what the
    /// app does not edit) stays as it is.
    ///
    /// Adopting the same text again **does not clear a pending conflict**: it is kept while the controller is still different
    /// from what is here (and nobody has edited, saved or discarded that value).
    ///
    /// Fails, changing nothing (nor the conflicts), if the text is not a QuadStick `prefs.csv`.
    pub fn adopt_prefs(&mut self, controller_prefs: &str) -> Result<PrefsAdoption, ProfileError> {
        let mut controller_value = ProfileFile::load(controller_prefs);
        let as_sent = sensitivity::as_sent(&mut controller_value);
        check_prefs(&controller_value)?;
        let base = ProfileFile::load(&self.base_prefs);
        let value =
            |a: &ProfileFile, d: &Def| sensitivity::value_in(a, d).unwrap_or(d.default_value);
        let mut mix = controller_value.clone();
        let mut adoption = PrefsAdoption::default();
        // The conflicts that were already unresolved: the base becomes the controller's text and, if the same one comes back,
        // "the controller has not changed since the base" would pass off as clean a change here that nobody has confirmed.
        let pending: Vec<String> = self.conflicts.iter().map(|c| c.name.clone()).collect();
        for d in prefs::defs() {
            let (before, here, controller) = (
                value(&base, d),
                value(&self.prefs, d),
                value(&controller_value, d),
            );
            if here == before || here == controller {
                // It was not touched here, or the controller already has it: the controller wins.
                continue;
            }
            mix = with_pref(&mix, d, here)?;
            if controller == before && !pending.iter().any(|n| n == d.name) {
                adoption.kept.push(d.name.to_owned());
            } else {
                adoption.conflicts.push(PrefsConflict {
                    name: d.name.to_owned(),
                    label: d.label.to_owned(),
                    app_value: here,
                    controller_value: controller,
                });
            }
        }
        self.base_prefs = controller_value.to_csv_text();
        self.prefs = mix;
        self.prefs_as_sent = as_sent;
        self.prefs_without_controller = false;
        self.base_without_controller = false;
        self.conflicts = adoption.conflicts.clone();
        Ok(adoption)
    }

    /// `prefs.csv` is still the one the app makes up if the controller had none and nothing has been changed with respect
    /// to that: a change and its undoing leave it as it was.
    fn recompute_prefs_without_controller(&mut self) {
        self.prefs_without_controller =
            self.base_without_controller && self.prefs.to_csv_text() == self.base_prefs;
    }

    /// Checks a sensitivity change: from the current preferences and profile to those of `*_after`: the profile's
    /// thresholds, those of its advanced settings and those of its modes ([`Editing::check_modes`]).
    /// With `controller` (`prefs.csv` is changed) it also checks that `prefs.csv` is fine on its own.
    fn check_sensitivity(
        &self,
        prefs_after: &ProfileFile,
        profile_after: &ProfileFile,
        no_controller_after: bool,
        controller: bool,
    ) -> Result<(), ProfileError> {
        if controller {
            prefs::check_order(
                &controller_values(&self.prefs),
                &controller_values(prefs_after),
            )?;
        }
        prefs::check_order(
            &effective_values(&self.prefs, &self.profile),
            &effective_values(prefs_after, profile_after),
        )?;
        // What counts as "general" for this profile's advanced settings are the effective ones: a change that
        // leaves one of its own in the wrong order is rejected.
        self.advanced().check_general_prefs_change(
            &self.general_prefs(),
            &general_with(no_controller_after, prefs_after, profile_after),
        )?;
        // And so are the thresholds and rings of the modes that set some of their own.
        let every_mode: Vec<u32> = (1..=as_u32(mode_count(profile_after))).collect();
        self.check_modes(prefs_after, no_controller_after, profile_after, &every_mode)
    }

    /// Takes as saved, to mark what differs from it on the advanced settings screen
    /// ([`AdvancedEditing::is_dirty`], `ParamView::saved`), the own values of `text`: the profile as it
    /// is on disk. It is what is needed when the working copy came from **importing** a file:
    /// what was imported is not saved.
    pub fn set_saved_advanced(&mut self, text: &str) {
        self.base_advanced = AdvancedEditing::from_profile(&ProfileFile::load(text))
            .0
            .own_values()
            .clone();
    }

    /// The open profile's advanced settings, read from the rows of its `Preferences` sheet, with what
    /// was saved as the base ([`AdvancedEditing::is_dirty`]). It is a copy for consulting; to change them
    /// there is [`Editing::edit_advanced`].
    pub fn advanced(&self) -> AdvancedEditing {
        AdvancedEditing::from_profile(&self.profile)
            .0
            .with_base(self.base_advanced.clone())
    }

    /// What reading the profile's advanced rows reports: those that are not valid (they are ignored, as the
    /// controller does) and those that deserve a warning.
    pub fn advanced_report(&self) -> AdvancedReport {
        AdvancedEditing::from_profile(&self.profile).1
    }

    /// The rows of the 12 sensitivity preferences that were read on opening **as they are sent** to the controller:
    /// one note per row, with the preference, the row (that of the text that is sent) and what was removed (a U+00A0 at the
    /// end of the value...). The file on disk does not change until saved. Empty if there was nothing like that.
    pub fn sensitivity_normalizations(&self) -> &[AdvancedRow] {
        &self.sensitivity_as_sent
    }

    /// The same in the controller's `prefs.csv`: its rows of the 12 preferences that were read **as they
    /// are sent** (the app sends its `prefs.csv` with the profile when testing and when saving, and its writer strips the
    /// Unicode space at an edge). On opening and on adopting the controller's. Empty if there was nothing like that.
    pub fn prefs_normalizations(&self) -> &[AdvancedRow] {
        &self.prefs_as_sent
    }

    /// The advanced-settings rows that were put into canonical form on opening the profile: one note per
    /// parameter, with the row it gets in the already normalised text. Empty if the file was already canonical.
    pub fn normalizations(&self) -> &[AdvancedRow] {
        &self.normalized
    }

    /// The advanced settings as the screen shows them, with the general values of the open
    /// preferences.
    pub fn advanced_view(&self) -> Vec<GroupView> {
        self.advanced().view(&self.general_prefs())
    }

    /// Edits the profile's advanced settings and writes the result to its `Preferences` sheet. `changes` receives
    /// a copy of the settings and of the general values ([`Editing::general_prefs`]); if it fails, **nothing
    /// changes**, not even what had already changed inside `changes`. Asking for what is already there does not dirty.
    ///
    /// Only the rows of the keys that change are touched: the profile's other rows (the QuadStick ones, the
    /// invalid ones, the repeated ones) stay as they are. If the profile has no `Preferences` sheet, it is created when
    /// setting the first value; when resetting the last one, if the sheet is left without rows, it is removed.
    pub fn edit_advanced<T>(
        &mut self,
        changes: impl FnOnce(&mut AdvancedEditing, &GeneralPrefs) -> Result<T, ProfileError>,
    ) -> Result<T, ProfileError> {
        let general_prefs = self.general_prefs();
        let before = self.advanced();
        let mut after = before.clone();
        let result = changes(&mut after, &general_prefs)?;
        if let Some((new_value, own)) = after.write_to(&self.profile, &before, self.own_sheet)? {
            self.profile = new_value;
            self.own_sheet = own;
        }
        Ok(result)
    }

    /// What this profile's sensitivity says about the soft, hard and maximum thresholds and the soft one's
    /// delay: the **general** values of its advanced settings. They are the effective ones: the profile's sheet overrides
    /// `prefs.csv`, as the firmware does (`qs_load`). If the controller had no `prefs.csv` and it has not been edited, it
    /// sets nothing (everything is factory).
    pub fn general_prefs(&self) -> GeneralPrefs {
        general_with(self.prefs_without_controller, &self.prefs, &self.profile)
    }

    /// The profile being edited. Its `issues` are those of the current grid: every edit reparses it.
    pub(crate) fn profile_file(&self) -> &ProfileFile {
        &self.profile
    }

    /// Applies an edit of the sheet view ([`GridOp`]) to the profile, whole or not at all.
    ///
    /// It is refused, and nothing changes, if a row or a column is not in the profile ([`GridReason::NoSuchRow`],
    /// [`GridReason::NoSuchColumn`]), if it would change the file-name cell (column A of the row after the first sheet's
    /// keyword, which the app manages) or delete or move its row ([`GridReason::ProtectedCell`]), or if the app could not
    /// open the profile it would leave ([`GridReason::WouldNotOpen`]: with no mode left, for example). Anything else is
    /// allowed, even what the controller will not run, which the view shows as a finding. An edit that leaves the profile
    /// as it was changes nothing (it does not dirty it).
    ///
    /// A change to the `Preferences` sheet the app made (a note typed in it, say) makes the sheet the user's: it is no
    /// longer removed when its last preference is reset.
    pub fn edit_sheet(&mut self, op: &GridOp) -> Result<(), ProfileError> {
        if let Some(copy) = sheet::edited(&self.profile, op)? {
            if self.own_sheet && preferences_rows(&self.profile) != preferences_rows(&copy) {
                self.own_sheet = false;
            }
            self.profile = copy;
        }
        Ok(())
    }

    /// The profile as it is saved: the QuadStick CSV ready for disk and for the controller.
    pub fn profile_csv(&self) -> String {
        self.profile.to_csv_text()
    }

    /// The preferences as they are saved: a QuadStick `prefs.csv`.
    pub fn prefs_csv(&self) -> String {
        self.prefs.to_csv_text()
    }

    /// There are unsaved changes, in the profile (with its advanced settings) or in the preferences: what is there
    /// is not what was opened or last saved. Changing something and putting it back does not count.
    pub fn is_dirty(&self) -> bool {
        self.profile_dirty() || self.controller_dirty()
    }

    /// The profile (its rows, the game's sensitivity and its advanced settings) is not what was opened or last saved
    /// ([`ProfileView::profile_dirty`], except what was imported and what the controller is testing, which the core knows).
    pub fn profile_dirty(&self) -> bool {
        self.profile.dirty() && self.profile.to_csv_text() != self.base_profile
    }

    /// The controller preferences (`prefs.csv`) are not what the controller has or was last saved
    /// ([`ProfileView::controller_dirty`]). The base changes on adopting the `prefs.csv` of a controller that arrives
    /// ([`Editing::adopt_prefs`]): adopting it does not dirty.
    pub fn controller_dirty(&self) -> bool {
        self.prefs.dirty() && self.prefs.to_csv_text() != self.base_prefs
    }

    /// Marks everything as saved.
    pub fn clear(&mut self) {
        self.profile.mark_clean();
        self.prefs.mark_clean();
        self.base_profile = self.profile.to_csv_text();
        self.base_prefs = self.prefs.to_csv_text();
        self.base_advanced = AdvancedEditing::from_profile(&self.profile)
            .0
            .own_values()
            .clone();
        self.own_sheet = app_only_sheet(&self.profile);
        // Once saved, the controller already has this `prefs.csv`.
        self.prefs_without_controller = false;
        self.base_without_controller = false;
        self.conflicts.clear();
    }

    /// Marks **only the profile** as saved (its rows, the game's sensitivity and its advanced settings): what a save on
    /// the PC alone writes, without the controller. The controller preferences (`prefs.csv`) are not touched: they live
    /// on the controller, so their changes stay unsaved ([`Editing::controller_dirty`]), and so do their conflicts.
    pub fn mark_profile_saved(&mut self) {
        self.profile.mark_clean();
        self.base_profile = self.profile.to_csv_text();
        self.base_advanced = AdvancedEditing::from_profile(&self.profile)
            .0
            .own_values()
            .clone();
        self.own_sheet = app_only_sheet(&self.profile);
    }

    /// The editor view for a controller with those `caps` and those `fitted`.
    pub fn view(&self, caps: &Capabilities, fitted: &Fitted) -> ProfileView {
        let walked = walk(&self.profile, &self.profile_csv(), caps, fitted);
        let effective = self.effective_prefs_in(&self.profile);
        let modes: Vec<ModeView> = walked
            .modes
            .iter()
            .map(|mode| ModeView {
                n: mode.n,
                name: mode.name.clone(),
                state: mode.state.clone(),
                rows: mode_rows(&self.profile, mode, caps, fitted),
                settings: mode_settings::settings_view(&self.profile, mode.sheet, caps, &effective),
            })
            .collect();
        let findings = review(self, &walked, &modes);
        // What each mode sets, to say on each preference which modes change it. A mode that does not run (its channel is
        // not `usb`, it is past the last one the controller loads...) changes nothing: the controller never applies it.
        let mode_values: Vec<(u32, BTreeMap<usize, i64>)> = walked
            .modes
            .iter()
            .filter(|m| m.state == ModeState::Runs)
            .map(|m| {
                (
                    m.n,
                    mode_settings::mode_values(&self.profile, m.sheet, caps),
                )
            })
            .collect();
        ProfileView {
            modes,
            findings,
            uses_factory_profile: walked.uses_factory_profile,
            prefs: {
                let clashes = self.clashes();
                prefs::defs()
                    .iter()
                    .enumerate()
                    .map(|(i, d)| self.pref_view(i, d, &clashes, &mode_values))
                    .collect()
            },
            on_controller: OnController::NoController,
            controller_runs_factory_profile: false,
            pc_copy_stale: false,
            profile_dirty: self.profile_dirty(),
            controller_dirty: self.controller_dirty(),
            sheets: sheet::sheet_views(&self.profile),
            revision: 0,
        }
    }

    /// How the profile numbers its rows and its modes now: comparing it before and after an edit says which numbers the
    /// edit may have changed ([`Layout::renumbered`]).
    #[must_use]
    pub fn layout(&self) -> Layout {
        Layout::of(&self.profile)
    }

    /// The value of the controller's `prefs.csv` for `d`; `None` if it says nothing (or the controller has no `prefs.csv`: the one
    /// the app makes up is not yet "from the controller").
    fn controller_value(&self, d: &Def) -> Option<i64> {
        if self.prefs_without_controller {
            None
        } else {
            sensitivity::value_in(&self.prefs, d)
        }
    }

    /// The effective value of `d` in this profile and where it comes from: the profile's row, otherwise the controller's `prefs.csv`
    /// and otherwise the factory.
    fn effective(&self, d: &Def) -> prefs::Effective {
        self.effective_in(&self.profile, d)
    }

    /// [`Editing::effective`] for `profile` instead of the profile being edited (an edited copy of it), with the same
    /// controller preferences.
    fn effective_in(&self, profile: &ProfileFile, d: &Def) -> prefs::Effective {
        effective_of(&self.prefs, self.prefs_without_controller, profile, d)
    }

    /// The effective value of every preference of [`prefs::defs`], in their order, in `profile` (the profile being
    /// edited or an edited copy of it), with where each comes from.
    pub(crate) fn effective_prefs_in(&self, profile: &ProfileFile) -> Vec<prefs::Effective> {
        effective_with(&self.prefs, self.prefs_without_controller, profile)
    }

    /// What the firmware cannot satisfy in this profile's effective sensitivity ([`prefs::chain_clashes`]).
    fn clashes(&self) -> Vec<prefs::Clash> {
        prefs::chain_clashes(&self.effective_prefs_in(&self.profile))
    }

    /// The threshold chains of this profile's **effective** sensitivity that the firmware cannot satisfy,
    /// one sentence for each: which value clashes with which and where each one comes from ("from this game", "from the controller" or
    /// "factory"). With them the controller discards this sensitivity's thresholds and uses the factory ones, and what is
    /// seen is not what runs.
    ///
    /// It is an **absolute** checker, not of what a change moves: it sees what arrives by inheritance (the controller's default
    /// value changed while this profile inherited it), by an import or by another program. It uses the firmware
    /// rule (a one-point gap and the soft one at 2 % or more), not the 2 points used to reject on
    /// writing. Empty if everything can be satisfied.
    pub fn chain_problems(&self) -> Vec<String> {
        self.clashes().iter().map(prefs::Clash::text).collect()
    }

    /// [`Editing::chain_problems`] as data, for the screen: each chain the firmware cannot satisfy.
    pub fn chain_reasons(&self) -> Vec<crate::OrderReason> {
        self.clashes()
            .into_iter()
            .map(|c| crate::OrderReason::Chain { problem: c.problem })
            .collect()
    }

    /// Fails ([`ProfileError::Order`], with the first of [`Editing::chain_problems`]) if this profile's effective
    /// sensitivity cannot be satisfied: it is not saved until fixed.
    pub fn check_chain(&self) -> Result<(), ProfileError> {
        match self.chain_reasons().into_iter().next() {
            Some(reason) => Err(ProfileError::Order(reason)),
            None => Ok(()),
        }
    }

    /// What, in the text as it is sent ([`Editing::profile_csv`] and [`Editing::prefs_csv`]), would make the controller
    /// **discard the whole profile and run the factory one** (`qs_needs_factory` in the firmware), or a mode that is not the one
    /// shown: a row over 1023 bytes counting the `\r` (a long note in column K), a mode 1 keyword that the controller
    /// does not recognise (`profile name` in lower case...), a mode 1 whose channel is neither `usb` nor `both`, a
    /// mode 1 that the controller ends earlier than the app (`Preferences2,,lip` in the middle), or a
    /// `prefs.csv` with an excess row or without any sheet the controller recognises. The rules are those of the firmware
    /// reader (`firmware/core/qs_csv.c`); the rows of the other modes are reviewed by the walk, not here.
    ///
    /// Each one is a serious [`crate::Problem`], with the row and cell of the profile (those of `prefs.csv`, without them) and what to
    /// do. Empty if the controller can use the profile. [`Editing::check_format`] is what blocks saving and
    /// sending to the controller.
    pub fn format_problems(&self) -> Vec<crate::Problem> {
        let mut v = format::profile_problems(&self.profile_csv(), &self.profile);
        v.extend(format::prefs_problems(&self.prefs_csv(), &self.prefs));
        v
    }

    /// Fails ([`ProfileError::Format`], with the text of **all** the [`Editing::format_problems`]) if the controller
    /// could not use the profile as it is sent: it is not saved nor sent until fixed.
    pub fn check_format(&self) -> Result<(), ProfileError> {
        let problems = self.format_problems();
        if problems.is_empty() {
            return Ok(());
        }
        Err(ProfileError::Format(problems))
    }

    /// The preference `d` as it stands in this profile, with where it comes from. `clashes` are those from
    /// [`Editing::clashes`], computed once for all twelve, and `mode_values` what each mode sets
    /// ([`mode_settings::mode_values`]).
    fn pref_view(
        &self,
        i: usize,
        d: &Def,
        clashes: &[prefs::Clash],
        mode_values: &[(u32, BTreeMap<usize, i64>)],
    ) -> PrefView {
        let controller_value = self.controller_value(d);
        let (value, origin) = self.effective(d);
        // What is wrong with this preference: its last row is not valid, or it is part of a chain that the controller
        // cannot satisfy.
        let mut problems: Vec<PrefProblem> = Vec::new();
        let bad_row = sensitivity::bad_row_in(&self.profile, d);
        let problem_is_row_level = bad_row.is_some();
        if let Some(text) = bad_row {
            problems.push(PrefProblem::InvalidRow {
                text: text.to_string(),
                min: d.min,
                max: d.max,
            });
        }
        problems.extend(
            clashes
                .iter()
                .filter(|c| c.involved.contains(&i))
                .map(|c| c.problem.clone()),
        );
        PrefView {
            name: d.name.to_owned(),
            value,
            min: d.min,
            max: d.max,
            unit: d.unit.clone(),
            origin,
            controller_value: controller_value.unwrap_or(d.default_value),
            controller_factory_value: controller_value.is_none(),
            default_value: d.default_value,
            problems,
            problem_is_row_level,
            modes: mode_values
                .iter()
                .filter_map(|(mode, set)| {
                    set.get(&i).map(|&value| ModeValue { mode: *mode, value })
                })
                .collect(),
        }
    }
}

/// The preference a mode can set with that name (ignoring ASCII case), as the capabilities name it, and its range.
fn mode_setting_named(name: &str) -> Result<(&'static str, (i32, i32)), ProfileError> {
    mode_settings::setting_named(Capabilities::v1_ref(), name.trim())
        .ok_or_else(|| ProfileError::UnknownPreference(name.to_owned()))
}

/// The sensitivity preference with that name.
fn def_of(name: &str) -> Result<&'static Def, ProfileError> {
    prefs::index_of(name)
        .map(|i| &prefs::defs()[i])
        .ok_or_else(|| ProfileError::UnknownPreference(name.to_owned()))
}

/// The **effective** value of each preference in [`prefs::defs`], in their order, for a profile with those
/// controller preferences: the profile's last valid row, otherwise that of `prefs`, otherwise the factory one.
fn effective_values(prefs: &ProfileFile, profile: &ProfileFile) -> Vec<i64> {
    prefs::defs()
        .iter()
        .map(|d| {
            sensitivity::value_in(profile, d)
                .or_else(|| sensitivity::value_in(prefs, d))
                .unwrap_or(d.default_value)
        })
        .collect()
}

/// The **controller's** default value of each preference, in the order of [`prefs::defs`]: that of `prefs` or the
/// factory one.
pub(crate) fn controller_values(prefs: &ProfileFile) -> Vec<i64> {
    prefs::defs()
        .iter()
        .map(|d| sensitivity::value_in(prefs, d).unwrap_or(d.default_value))
        .collect()
}

/// The effective value of `d` in `profile` with the controller's `prefs.csv` `prefs` (none if `no_controller`: the one the
/// app makes up is not "from the controller") and where it comes from: the profile's row, otherwise `prefs.csv`, otherwise
/// the factory.
fn effective_of(
    prefs: &ProfileFile,
    no_controller: bool,
    profile: &ProfileFile,
    d: &Def,
) -> prefs::Effective {
    let controller = (!no_controller)
        .then(|| sensitivity::value_in(prefs, d))
        .flatten();
    match (sensitivity::value_in(profile, d), controller) {
        (Some(v), _) => (v, PrefOrigin::Game),
        (None, Some(v)) => (v, PrefOrigin::Controller),
        (None, None) => (d.default_value, PrefOrigin::Factory),
    }
}

/// [`effective_of`] for every preference of [`prefs::defs`], in their order.
fn effective_with(
    prefs: &ProfileFile,
    no_controller: bool,
    profile: &ProfileFile,
) -> Vec<prefs::Effective> {
    prefs::defs()
        .iter()
        .map(|d| effective_of(prefs, no_controller, profile, d))
        .collect()
}

/// The general values of a profile's advanced settings: `prefs.csv` (if the controller has it) and, on
/// top of it, the profile's sheet.
fn general_with(no_controller: bool, prefs: &ProfileFile, profile: &ProfileFile) -> GeneralPrefs {
    if no_controller {
        GeneralPrefs::from_archives(&[profile])
    } else {
        GeneralPrefs::from_archives(&[prefs, profile])
    }
}

fn without_mode() -> ProfileError {
    ProfileError::UnreadableProfile(crate::UnreadableReason::ProfileWithoutProfileSheet)
}

fn could_not_change(mode: u32) -> ProfileError {
    ProfileError::Mode(ModeReason::CouldNotChange { mode })
}

fn name_taken(name: &str) -> ProfileError {
    ProfileError::InvalidAction(ActionReason::NameTaken {
        name: name.to_owned(),
    })
}

fn could_not_set(name: &str) -> ProfileError {
    ProfileError::InvalidAction(ActionReason::CouldNotSet {
        name: name.to_owned(),
    })
}

/// Fails if `input` is not one the editor assigns on this controller (`Capabilities::v1()`: an input of its own or a tube
/// combination).
fn check_input(input: &str) -> Result<(), ProfileError> {
    if Capabilities::v1_ref().assignable_input(input) {
        Ok(())
    } else {
        Err(ProfileError::InvalidInput(input.to_owned()))
    }
}

/// The action name as it is written (trimmed; `None` is empty), if it is empty or valid ([`ActionReason::InvalidName`]).
fn action_name(action: Option<&str>) -> Result<&str, ProfileError> {
    let name = action.map_or("", str::trim);
    if !name.is_empty() && !ProfileFile::is_legal_action_name(name) {
        return Err(ProfileError::InvalidAction(ActionReason::InvalidName {
            name: name.to_owned(),
        }));
    }
    Ok(name)
}

/// The action name of an assignment of `output` ([`action_name`]), if the output is one the editor assigns on this
/// controller or a mode change ([`MODE_CHANGE_OUTPUTS`]).
fn checked_output<'a>(output: &str, action: Option<&'a str>) -> Result<&'a str, ProfileError> {
    if !Capabilities::v1_ref().output(output) && !MODE_CHANGE_OUTPUTS.contains(&output) {
        return Err(ProfileError::InvalidOutput(output.to_owned()));
    }
    action_name(action)
}

/// A function cell as it is written: trimmed, `normal` if empty and with single spaces, if the controller runs it with
/// those parameters ([`Capabilities::function_cell`]).
fn checked_function(cell: &str) -> Result<String, ProfileError> {
    let cell = cell.trim_matches(CONTROLLER_WHITESPACE);
    let cell = if cell.is_empty() {
        DEFAULT_FUNCTION
    } else {
        cell
    };
    if !Capabilities::v1_ref().function_cell(cell) {
        return Err(ProfileError::InvalidFunction(
            FunctionReason::InvalidFunction {
                cell: cell.to_owned(),
            },
        ));
    }
    Ok(single_spaced(cell))
}

/// The words of a cell, split where the controller splits them (spaces and tabs), joined by one space.
fn single_spaced(cell: &str) -> String {
    cell.split(CONTROLLER_WHITESPACE)
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// A note as it is written (trimmed; `None` is empty), if it has no line break ([`NoteReason::LineBreak`]).
fn checked_note(note: Option<&str>) -> Result<&str, ProfileError> {
    let raw = note.unwrap_or("");
    if raw.contains(['\n', '\r']) {
        return Err(ProfileError::InvalidNote(NoteReason::LineBreak));
    }
    Ok(raw.trim())
}

/// How many modes (`Profile Name` sheets) the profile has.
fn mode_count(profile: &ProfileFile) -> usize {
    profile
        .document
        .sheets
        .iter()
        .filter(|s| s.sheet_type == SheetType::ProfileName)
        .count()
}

/// Fails if the profile cannot take another mode: the controller loads [`MAX_MODES`].
fn check_room(profile: &ProfileFile) -> Result<(), ProfileError> {
    if mode_count(profile) >= MAX_MODES {
        return Err(ProfileError::Mode(ModeReason::TooMany {
            max: as_u32(MAX_MODES),
        }));
    }
    Ok(())
}

/// The index in `document.sheets` of mode `mode` (from 1): the N-th `Profile Name` sheet, the same numbering the walk
/// of the modes gives ([`ModeVerdict::n`]), even past the 16th.
pub(crate) fn mode_sheet(profile: &ProfileFile, mode: u32) -> Result<usize, ProfileError> {
    let index = (mode as usize).checked_sub(1).and_then(|n| {
        profile
            .document
            .sheets
            .iter()
            .enumerate()
            .filter(|(_, s)| s.sheet_type == SheetType::ProfileName)
            .nth(n)
            .map(|(i, _)| i)
    });
    index.ok_or(ProfileError::Mode(ModeReason::NotFound { mode }))
}

/// A mode name as it is written: trimmed. At most [`MAX_MODE_NAME`] characters and no control characters (line breaks
/// included); it can be empty.
fn mode_name(name: &str) -> Result<String, ProfileError> {
    let name = name.trim();
    if name.chars().count() > MAX_MODE_NAME || name.chars().any(char::is_control) {
        return Err(ProfileError::Mode(ModeReason::InvalidName {
            name: name.to_owned(),
        }));
    }
    Ok(name.to_owned())
}

/// Puts a new mode (`rows`, starting with its `Profile Name` row) **after the last mode**: before the sheet that follows
/// it (a `Preferences` one, for instance), or at the end of the file if none does, with one blank line before and, when
/// another sheet follows, another after. Returns the new mode's number.
fn place_new_mode(copy: &mut ProfileFile, rows: &[Vec<String>]) -> Option<u32> {
    let sheets = &copy.document.sheets;
    let last = sheets
        .iter()
        .rposition(|s| s.sheet_type == SheetType::ProfileName)?;
    let next = sheets.get(last + 1).map(|s| s.start_row);
    if next.is_none() {
        // At the end of the file: the blank lines it already ends with would pile up on the one that goes before the mode.
        while copy.grid.last().is_some_and(|row| has_no_text(row)) {
            if !copy.delete_row(copy.grid.len()) {
                return None;
            }
        }
    }
    let n = copy.grid.len();
    copy.append_sheet_rows(rows)?;
    if let Some(next) = next {
        // The mode's rows come after the blank line `append_sheet_rows` put at `n + 1`.
        let moving: Vec<usize> = (n + 2..n + 2 + rows.len()).collect();
        if !copy.move_rows_before(&moving, next) {
            return None;
        }
        // The blank line left at the end of the file now separates the new mode from the sheet behind it.
        let blank = copy.grid.len();
        if !copy.move_rows_before(&[blank], next + rows.len()) {
            return None;
        }
    }
    Some(as_u32(mode_count(copy)))
}

/// The row carries that input and no other.
fn carries_alone(b: &Binding, input: &str) -> bool {
    b.inputs.len() == 1 && b.inputs[0] == input
}

/// Row `row` of the sheet `sheet`, if it carries `input` alone (with or without an output): the row a row command acts on.
/// Fails with [`GridReason::NoSuchRow`] if the profile has no row `row`, and with [`GridReason::RowMoved`] if that row is
/// not one of the sheet that carries `input` alone (the view the command came from is out of date).
fn gesture_row(
    profile: &ProfileFile,
    sheet: usize,
    row: u32,
    input: &str,
) -> Result<Binding, ProfileError> {
    let n = row as usize;
    if n == 0 || n > profile.grid.len() {
        return Err(ProfileError::Grid(GridReason::NoSuchRow { row }));
    }
    profile.document.sheets[sheet]
        .bindings
        .iter()
        .find(|b| b.row == n && carries_alone(b, input))
        .cloned()
        .ok_or(ProfileError::Grid(GridReason::RowMoved { row }))
}

/// Puts `to` in the cell where row `b` carries its only input (column C, or the one it is in if C is empty), so the row
/// carries `to` alone. Returns whether it could.
fn put_input(copy: &mut ProfileFile, b: &Binding, to: &str) -> bool {
    let col = b.input_cols.first().copied().unwrap_or(2);
    copy.set_cell(b.row, col, to.to_owned())
}

/// The first row of the sheet `sheet` that carries that input alone, with or without an output.
pub(crate) fn row_of<'a>(
    profile: &'a ProfileFile,
    sheet: usize,
    input: &str,
) -> Option<&'a Binding> {
    profile
        .document
        .sheets
        .get(sheet)?
        .bindings
        .iter()
        .find(|b| carries_alone(b, input))
}

/// Another row of some mode (which is not `row`) already has that action name with another output.
fn other_output_name(profile: &ProfileFile, row: Option<usize>, output: &str, name: &str) -> bool {
    let equal =
        |a: &str, b: &str| a.eq_ignore_ascii_case(b) || a.to_lowercase() == b.to_lowercase();
    profile
        .document
        .sheets
        .iter()
        .filter(|s| s.sheet_type == SheetType::ProfileName)
        .flat_map(|s| &s.bindings)
        .any(|b| Some(b.row) != row && equal(&b.action_name, name) && b.output != output)
}

/// What the walk says about row `b` of the mode being built. The walk has a verdict for every assignment row of every mode, so
/// a row without one means the view and the walk disagree about what that mode is.
fn verdict_of(b: &Binding, mode: Option<&ModeVerdict>) -> Verdict {
    mode.and_then(|m| m.rows.iter().find(|r| r.row == b.row))
        .expect("the walk has a verdict for every assignment row of the mode being built")
        .verdict
        .clone()
}

/// The rows of one mode: for each controller input and tube combination, every row of the mode that carries it alone with
/// an output, in file order, or one with no row if there is none; then the assignment rows that are not a gesture's
/// (sequences, inputs the editor does not assign) nor a mode setting.
fn mode_rows(
    profile: &ProfileFile,
    mode: &ModeVerdict,
    caps: &Capabilities,
    fitted: &Fitted,
) -> Vec<RowView> {
    let file_rows = profile.document.sheets[mode.sheet].bindings.as_slice();
    let mut rows = Vec::new();
    let mut shown = HashSet::new();
    // The inputs with a row of their own, then the tube combinations: every assignable input has its editable row.
    let inputs = caps
        .inputs
        .iter()
        .map(String::as_str)
        .chain(caps.combination_inputs());
    for input in inputs {
        // A row without an output runs nothing: it is not one of the gesture's.
        let mut gesture = file_rows
            .iter()
            .filter(|b| carries_alone(b, input) && !b.output.is_empty())
            .peekable();
        if gesture.peek().is_none() {
            rows.push(input_row(profile, input, None, Some(mode), fitted));
        }
        for b in gesture {
            shown.insert(b.row);
            rows.push(input_row(profile, input, Some(b), Some(mode), fitted));
        }
    }
    // The mode settings have their own list ([`ModeView::settings`]).
    for b in file_rows
        .iter()
        .filter(|b| is_assignment(b) && !shown.contains(&b.row))
        .filter(|b| !verdict_of(b, Some(mode)).mode_setting)
    {
        rows.push(non_editable_row(profile, b, Some(mode)));
    }
    rows
}

/// The view of row `row` of the gesture `input`, or of the gesture with no row (`None`).
fn input_row(
    profile: &ProfileFile,
    input: &str,
    row: Option<&Binding>,
    mode: Option<&ModeVerdict>,
    fitted: &Fitted,
) -> RowView {
    // A row without an output runs nothing: it is as if the input had no assignment.
    let Some(b) = row.filter(|b| !b.output.is_empty()) else {
        let reason = fitting_reason(input, fitted);
        return RowView {
            row: None,
            inputs: vec![input.to_owned()],
            output: None,
            action: None,
            note: None,
            function: DEFAULT_FUNCTION.to_owned(),
            params: String::new(),
            available: reason.is_none(),
            supported: true,
            reason,
            editable: true,
        };
    };
    let verdict = verdict_of(b, mode);
    RowView {
        row: Some(as_u32(b.row)),
        inputs: vec![input.to_owned()],
        output: Some(b.output.clone()),
        action: action_of(b),
        note: note_of(profile, b),
        function: first_word(&b.function).to_owned(),
        params: params_of(&b.function),
        available: verdict.available,
        supported: verdict.supported,
        reason: verdict.reason,
        editable: true,
    }
}

/// A row that v1 does not edit: a sequence or an input the editor does not assign.
fn non_editable_row(profile: &ProfileFile, b: &Binding, mode: Option<&ModeVerdict>) -> RowView {
    let verdict = verdict_of(b, mode);
    RowView {
        row: Some(as_u32(b.row)),
        inputs: inputs_of(b),
        output: Some(b.output.clone()),
        action: action_of(b),
        note: note_of(profile, b),
        function: first_word(&b.function).to_owned(),
        params: params_of(&b.function),
        available: verdict.available,
        supported: verdict.supported,
        reason: verdict.reason,
        editable: false,
    }
}

/// What follows the function name in the cell, with the controller's blanks collapsed to one space.
fn params_of(cell: &str) -> String {
    cell.split(CONTROLLER_WHITESPACE)
        .filter(|p| !p.is_empty())
        .skip(1)
        .collect::<Vec<_>>()
        .join(" ")
}

fn action_of(b: &Binding) -> Option<String> {
    (!b.action_name.is_empty()).then(|| b.action_name.clone())
}

/// The note of the row (column K), trimmed; `None` if it is empty.
fn note_of(profile: &ProfileFile, b: &Binding) -> Option<String> {
    let note = profile.get_cell(b.row, NOTE_COLUMN);
    (!note.is_empty()).then(|| note.to_owned())
}

/// `text` can be used as the controller's `prefs.csv` ([`Editing::new`], [`Editing::adopt_prefs`]): it is empty (same as
/// having none) or the app understands it and the controller reads it like the app. The error says why not, without asking for it to be fixed: whoever opens
/// starts from the factory values and the app replaces it on save.
pub fn usable_prefs(text: &str) -> Result<(), ProfileError> {
    if text.trim().is_empty() {
        return Ok(());
    }
    let mut prefs = ProfileFile::load(text);
    sensitivity::as_sent(&mut prefs);
    check_prefs(&prefs)
}

/// The controller preferences `prefs` can be used: they have the "Preferences" sheet and the controller reads them like the app; otherwise,
/// with what it would do with them (a `prefs.csv` that the controller does not read, or not like the app, is not used).
fn check_prefs(prefs: &ProfileFile) -> Result<(), ProfileError> {
    if preferences_sheet(prefs).is_none() {
        return Err(ProfileError::UnreadableProfile(
            crate::UnreadableReason::PrefsNotQuadstick,
        ));
    }
    let reasons = format::prefs_reasons(&prefs.to_csv_text(), prefs);
    if reasons.is_empty() {
        Ok(())
    } else {
        Err(ProfileError::UnreadableProfile(
            crate::UnreadableReason::PrefsUnusable { reasons },
        ))
    }
}

/// The `Preferences` sheet of a `prefs.csv`.
fn preferences_sheet(prefs: &ProfileFile) -> Option<usize> {
    prefs
        .document
        .sheets
        .iter()
        .position(|s| s.sheet_type == SheetType::Preferences)
}

/// The preferences with `def` set to `value`: the last row that carries it is changed or one is added
/// at the end of the sheet. The rest of the file stays as it is.
fn with_pref(prefs: &ProfileFile, def: &Def, value: i64) -> Result<ProfileFile, ProfileError> {
    sensitivity::set(prefs, def, value).map(|(copy, _)| copy)
}
