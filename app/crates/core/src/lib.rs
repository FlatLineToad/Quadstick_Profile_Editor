//! The configuration app's logic, without Tauri: it joins the connection to the controller (`link`), the
//! profiles folder and the editor (`profiles`) and the Steam games (`games`) into a state
//! machine that can be tested with the simulated controller.
//!
//! The Tauri layer only translates: each interface command is a method of [`Core`], and what happens
//! without the interface asking for it (connect, disconnect, the log) comes out of polling as
//! [`Notification`]s. Polling runs in three steps so as not to wait for the controller while holding the core:
//! [`Core::start_polling`], [`ConnectionAttempt::run`] and [`Core::finish_polling`]
//! ([`Core::poll`] joins them).
//!
//! - [`Connector`] finds the controller: [`SerialConnector`] (the real one) or [`SimConnector`].
//! - [`DemoSignal`] moves the simulated controller's pressure (`--simulated`) so the window is not
//!   flat.
//! - The types that reach the interface derive `ts_rs::TS`; when this crate's tests pass they are
//!   written to `app/ui/src/api/generated/` along with those of `protocol` and `profiles` that it uses.
//!
//! Modules: `state` (the core and the open profile), `controller` (the connection and live testing),
//! `on_controller` (which profile the controller runs relative to the open one, [`OnController`], and "Test on the
//! controller"), `save` (saving and interrupted saving), `advanced` (the advanced settings of the open
//! profile, rows of its `Preferences` sheet), `slots` (the controller's profile slots and what the app
//! changes in them), `firmware` (the images the app carries and the update without buttons), `restore` (sending the
//! profiles back after moving the controller to the loader A's layout), `controller_log` (the controller's event log),
//! `folder` (where the
//! profiles and `settings.json` are), `led_brightness` (the controller's general LED brightness, from the "Controller"
//! screen), `diagnostics`, `revision` (which state of the working copy each view shows, and the edits computed from an older one), `log`, `types`,
//! `error`, `connector` and `demo_signal`.

mod advanced;
mod clock;
mod connector;
mod controller;
mod controller_log;
mod cover_search;
mod demo_signal;
mod diagnostics;
mod error;
mod firmware;
mod folder;
mod history;
mod led_brightness;
mod log;
mod on_controller;
mod restore;
mod revision;
mod save;
mod slots;
mod state;
mod types;

pub use connector::{
    Bootrom, Connector, SIM_DRIVE, SearchOutcome, SerialConnector, SilentConnector, SimConnector,
};
pub use firmware::{
    BoardFiles, BoardImageView, BoardImages, FirmwareImages, FirmwareImagesView, FirmwareReason,
    FirmwareStatus, FirmwareUpdate, SEARCH_WAIT, UpdateFailure, UpdateOutcome, UpdateProgress,
    UpdateResult, UpdateStep, UpdateTimings,
};
pub use folder::{
    FolderNotice, FolderOrigin, FolderReason, InitialLanguage, ProfilesFolderView, SETTINGS_FILE,
    SETTINGS_VERSION, SavedChoice, Settings, SettingsRead, check_shape, is_language_code_shape,
    non_empty_value, read_settings, resolve_profiles_folder, update_settings, write_settings,
};
// What a `Connector` returns: whoever writes one (the tests) does not need to depend on `link`.
pub use controller::{ConnectionAttempt, ConnectionOutcome};
pub use controller_log::UpdateDateStep;
pub use cover_search::{CoverSearch, STORE_DEADLINE};
pub use error::{
    ControllerLogReason, CoreError, CoreErrorKind, ErrorCause, FrameReason, InternalReason,
    LinkReason, SlotsReason, link_cause,
};
pub use link::Transport;
pub use state::{Core, PC_COPY_WAIT_ON_CLOSE};
// Where the open profile stands relative to the controller: it travels in the `ProfileView` (defined in `profiles`
// because the view belongs to that crate; here the core computes it).
pub use demo_signal::{DemoSignal, demo_pressure};
pub use log::LogEntry;
pub use profiles::OnController;
pub use types::{
    AdvancedProblem, AdvancedView, AfterReconnect, AssignOutcome, BrightnessBlock, ConfirmReason,
    ControllerState, CoverChange, GameView, LedBrightness, NewProfileDetails, Notification, Paths,
    PrefConflict, ProfileDetails, ProfilesAfterUpdate, RescueReason, RestoreOffer, SaveOutcome,
    SlotsView, StandaloneProfileView,
};
// The controller's profile slots: the `slots.csv` model belongs to `profiles`.
pub use profiles::{GestureDirection, Slot, Slots};

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use ts_rs::{Config, TS};

    /// With this variable set (to any value) `cargo test` rewrites `params.json`; without it
    /// it only compares it. A test that writes files of the tree hides the changes: the
    /// parameter table changes on purpose and shows up in the diff, not by accident when running the tests.
    const REGENERATE_PARAMS: &str = "REGENERATE_PARAMS";

    /// Compares `table` with the `file` (ignoring line endings: the tree may have it as CRLF) or, if
    /// `regenerate`, writes it. The error says how to generate it again.
    fn compare_or_write(file: &Path, table: &str, regenerate: bool) -> Result<(), String> {
        if regenerate {
            return std::fs::write(file, table)
                .map_err(|e| format!("could not write {}: {e}", file.display()));
        }
        let how_to_regenerate = format!(
            "to regenerate it: {REGENERATE_PARAMS}=1 cargo test -p app-core exports_the_ui_types"
        );
        let on_disk = std::fs::read_to_string(file).map_err(|e| {
            format!(
                "could not read {} ({e}); {how_to_regenerate}",
                file.display()
            )
        })?;
        if on_disk.replace("\r\n", "\n") == table.replace("\r\n", "\n") {
            Ok(())
        } else {
            Err(format!(
                "{} does not match profiles::params(); {how_to_regenerate}",
                file.display()
            ))
        }
    }

    #[test]
    fn the_parameter_table_is_compared_and_only_written_on_request() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("params.json");
        // No file: error, and it does not create it.
        let e = compare_or_write(&f, "[1]\n", false).unwrap_err();
        assert!(e.contains(REGENERATE_PARAMS), "{e}");
        assert!(!f.exists());
        // When asked to, it writes it; afterwards it matches, also if the tree has it as CRLF.
        compare_or_write(&f, "[1]\n", true).unwrap();
        compare_or_write(&f, "[1]\n", false).unwrap();
        std::fs::write(&f, "[1]\r\n").unwrap();
        compare_or_write(&f, "[1]\n", false).unwrap();
        // Different: error and the file stays as it was.
        let e = compare_or_write(&f, "[2]\n", false).unwrap_err();
        assert!(e.contains("does not match"), "{e}");
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "[1]\r\n");
    }

    /// The `protocol` and `profiles` types that the interface receives (or sends, like `Format`) and
    /// that do not hang off any type of this crate: they are exported here so that `cargo test -p
    /// app-core` leaves all the interface's `.ts` files.
    #[test]
    fn exports_the_ui_types() {
        let cfg = Config::from_env();
        protocol::Telemetry::export_all(&cfg).unwrap();
        protocol::LogRecord::export_all(&cfg).unwrap();
        profiles::ProfileView::export_all(&cfg).unwrap();
        profiles::ImportReport::export_all(&cfg).unwrap();
        // `Problem` flattens its code (`#[serde(flatten)]`), so ts-rs inlines `ProblemCode` there and does not export
        // it as a dependency: without this line `ProblemCode.ts` is left from an older run.
        profiles::ProblemCode::export_all(&cfg).unwrap();
        profiles::Format::export_all(&cfg).unwrap();
        crate::ControllerState::export_all(&cfg).unwrap();
        crate::ProfilesFolderView::export_all(&cfg).unwrap();
        crate::AdvancedView::export_all(&cfg).unwrap();
        crate::SlotsView::export_all(&cfg).unwrap();
        crate::AssignOutcome::export_all(&cfg).unwrap();
        crate::SaveOutcome::export_all(&cfg).unwrap();
        crate::ErrorCause::export_all(&cfg).unwrap();
        crate::UpdateOutcome::export_all(&cfg).unwrap();
        crate::FirmwareImagesView::export_all(&cfg).unwrap();
        crate::RestoreOffer::export_all(&cfg).unwrap();
        crate::ProfilesAfterUpdate::export_all(&cfg).unwrap();
        profiles::Group::export_all(&cfg).unwrap();
        profiles::ParamDef::export_all(&cfg).unwrap();
        profiles::AdvancedThresholds::export_all(&cfg).unwrap();
        profiles::ResetScope::export_all(&cfg).unwrap();
        // `GameView` and `StandaloneProfileView` carry it; exported here too so that this test's check below does not
        // depend on the order the tests run in.
        profiles::GamePlatform::export_all(&cfg).unwrap();
        // What the "Profile details" dialog sends: nothing of this crate hangs off them.
        crate::NewProfileDetails::export_all(&cfg).unwrap();
        crate::ProfileDetails::export_all(&cfg).unwrap();
        // The sheet view's edit, which the interface sends, and the words it offers while typing.
        profiles::GridOp::export_all(&cfg).unwrap();
        profiles::SheetVocabulary::export_all(&cfg).unwrap();

        let dir = PathBuf::from(
            std::env::var("TS_RS_EXPORT_DIR")
                .expect("app/.cargo/config.toml sets TS_RS_EXPORT_DIR"),
        );
        // The advanced parameter table, as is: the interface's mock has its own
        // (`demo-advanced.ts`) and its test compares it with this file, so they do not drift apart. Here it is only
        // COMPARED with what is in the tree; it is rewritten with `REGENERATE_PARAMS=1`.
        let mut table = serde_json::to_string_pretty(profiles::params()).unwrap();
        table.push('\n');
        assert!(
            dir.ends_with("ui/src/api/generated"),
            "the .ts files have to go to app/ui/src/api/generated, not to {}",
            dir.display()
        );
        if let Err(e) = compare_or_write(
            &dir.join("params.json"),
            &table,
            std::env::var_os(REGENERATE_PARAMS).is_some(),
        ) {
            panic!("{e}");
        }
        for kind in [
            "Telemetry",
            "Pad",
            "LogRecord",
            "Fitted",
            "ProfileView",
            "OnController",
            "RowView",
            "PrefView",
            "PrefProblem",
            "PrefValue",
            "PrefName",
            "ImportReport",
            "ReportRow",
            "ModeReport",
            "ModeState",
            "Problem",
            "ProblemCode",
            "SeenAs",
            "OpenedSheet",
            "PrefsReason",
            "RowReason",
            "AdvancedReason",
            "RowField",
            "Format",
            "ControllerState",
            "ProfilesFolderView",
            "FolderOrigin",
            "FolderNotice",
            "AdvancedView",
            "AdvancedProblem",
            "GroupView",
            "ParamView",
            "Group",
            "Direction",
            "ParamKind",
            "Origin",
            "ParamDef",
            "ParamCode",
            "AdvancedThresholds",
            "ResetScope",
            "Slots",
            "Slot",
            "GestureDirection",
            "SlotsView",
            "AssignOutcome",
            "ConfirmReason",
            "PrefConflict",
            "ErrorCause",
            "ModeView",
            "OrderReason",
            "Threshold",
            "PrefsChain",
            "UnreadableReason",
            "ActionReason",
            "NoteReason",
            "FunctionReason",
            "SettingReason",
            "FirmwareStatus",
            "UpdateStep",
            "UpdateOutcome",
            "UpdateFailure",
            "FirmwareReason",
            "FirmwareImagesView",
            "BoardImageView",
            "LedBrightness",
            "BrightnessBlock",
            "RescueReason",
            "RestoreOffer",
            "ProfilesAfterUpdate",
            "ControllerLogReason",
            "GamePlatform",
            "ProfileDataReason",
            "GridReason",
            "NewProfileDetails",
            "ProfileDetails",
            "CoverChange",
            "GridOp",
            "SheetVocabulary",
            "VocabWord",
            "SheetView",
            "SheetRow",
            "SheetKind",
            "ModeSettingView",
        ] {
            assert!(
                dir.join(format!("{kind}.ts")).is_file(),
                "{kind}.ts is missing"
            );
        }
    }
}
