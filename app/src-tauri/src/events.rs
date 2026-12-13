//! The events the app sends to the UI, and how they come out of what the core reports.
//!
//! | Event             | Data             | When |
//! |-------------------|------------------|--------|
//! | `controller`           | `ControllerState`    | at start-up and every time the controller state changes |
//! | `log`        | `LogEntry`| a new log entry |
//! | `after_reconnect` | `AfterReconnect` | it became known how a cut-off «Save» ended |
//! | `view`           | `ProfileView`    | the core was able to rebuild the open profile's working copy |
//! | `telemetry`      | `Telemetry`     | live pressure, 30 Hz at most |
//! | `close_requested` | (nothing)        | the window is closed with unsaved changes |

use app_core::{AfterReconnect, ControllerState, LogEntry, Notification};
use profiles::ProfileView;
use tauri::{AppHandle, Emitter, Runtime};

pub const EVENT_CONTROLLER: &str = "controller";
pub const EVENT_LOG: &str = "log";
pub const EVENT_AFTER_RECONNECT: &str = "after_reconnect";
pub const EVENT_VIEW: &str = "view";
pub const EVENT_TELEMETRY: &str = "telemetry";
pub const EVENT_CLOSE_REQUESTED: &str = "close_requested";

/// An event for the UI that comes out of the core's polling.
#[derive(Debug, Clone, PartialEq)]
pub enum UiEvent {
    Controller(ControllerState),
    Log(LogEntry),
    AfterReconnect(AfterReconnect),
    View(ProfileView),
}

impl UiEvent {
    /// The event name.
    pub fn event(&self) -> &'static str {
        match self {
            Self::Controller(_) => EVENT_CONTROLLER,
            Self::Log(_) => EVENT_LOG,
            Self::AfterReconnect(_) => EVENT_AFTER_RECONNECT,
            Self::View(_) => EVENT_VIEW,
        }
    }

    /// Sends it to all windows. A failure (the window already closed) has no remedy and
    /// does not matter.
    pub fn emit<R: Runtime>(&self, app: &AppHandle<R>) {
        let name = self.event();
        let _ = match self {
            Self::Controller(e) => app.emit(name, e),
            Self::Log(e) => app.emit(name, e),
            Self::AfterReconnect(e) => app.emit(name, e),
            Self::View(e) => app.emit(name, e),
        };
    }
}

/// What `Core::poll` reported, as events and in the same order.
///
/// - `initial_state` is the controller state the first time: it goes out as `controller` even if nothing has
///   changed (and only once: if the polling already brings a state change, it is not repeated). On its
///   own it does not ask for the view: at start-up there is no open profile.
/// - If the polling brings a controller change or a `AfterReconnect`, the core may have rebuilt
///   the working copy (other preferences, another save), so, if there is an open profile
///   (`view` returns something), the new view goes out last. The UI does not have to guess when
///   to ask for it. `view` is only called if needed.
pub fn ui_events_from(
    notices: Vec<Notification>,
    initial_state: Option<ControllerState>,
    view: impl FnOnce() -> Option<ProfileView>,
) -> Vec<UiEvent> {
    let changes_controller = notices
        .iter()
        .any(|a| matches!(a, Notification::Controller(_)));
    let rebuilt = changes_controller
        || notices
            .iter()
            .any(|a| matches!(a, Notification::AfterReconnect(_)));

    let mut outputs = Vec::with_capacity(notices.len() + 2);
    if let Some(initial) = initial_state
        && !changes_controller
    {
        outputs.push(UiEvent::Controller(initial));
    }
    outputs.extend(notices.into_iter().map(|a| match a {
        Notification::Controller(e) => UiEvent::Controller(e),
        Notification::Log(e) => UiEvent::Log(e),
        Notification::AfterReconnect(e) => UiEvent::AfterReconnect(e),
    }));
    if rebuilt && let Some(v) = view() {
        outputs.push(UiEvent::View(v));
    }
    outputs
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use app_core::{AfterReconnect, ControllerState, LogEntry, Notification};
    use profiles::{OnController, ProfileView};

    use super::*;

    fn log(text: &str) -> LogEntry {
        LogEntry {
            time: "12:00:00".into(),
            level: "info".into(),
            text: text.into(),
        }
    }

    fn a_view() -> ProfileView {
        ProfileView {
            modes: vec![profiles::ModeView {
                n: 2,
                name: Some("scoreboard".into()),
                state: profiles::ModeState::Runs,
                rows: Vec::new(),
                settings: Vec::new(),
            }],
            findings: Vec::new(),
            uses_factory_profile: false,
            prefs: Vec::new(),
            on_controller: OnController::NoController,
            controller_runs_factory_profile: false,
            pc_copy_stale: false,
            profile_dirty: false,
            controller_dirty: false,
            sheets: Vec::new(),
            revision: 3,
        }
    }

    #[test]
    fn the_names_are_those_of_the_contract() {
        assert_eq!(EVENT_CONTROLLER, "controller");
        assert_eq!(EVENT_LOG, "log");
        assert_eq!(EVENT_AFTER_RECONNECT, "after_reconnect");
        assert_eq!(EVENT_VIEW, "view");
        assert_eq!(EVENT_TELEMETRY, "telemetry");
        assert_eq!(EVENT_CLOSE_REQUESTED, "close_requested");
        assert_eq!(
            UiEvent::Controller(ControllerState::Searching).event(),
            "controller"
        );
        assert_eq!(UiEvent::Log(log("x")).event(), "log");
        assert_eq!(
            UiEvent::AfterReconnect(AfterReconnect::DidSave).event(),
            "after_reconnect"
        );
        assert_eq!(UiEvent::View(a_view()).event(), "view");
    }

    #[test]
    fn each_notice_goes_out_as_its_event_and_in_order() {
        let notices = vec![
            Notification::Log(log("one")),
            Notification::Controller(ControllerState::Searching),
            Notification::Log(log("two")),
        ];
        // There is a controller change, but no open profile: there is no view.
        let s = ui_events_from(notices, None, || None);
        assert_eq!(
            s,
            vec![
                UiEvent::Log(log("one")),
                UiEvent::Controller(ControllerState::Searching),
                UiEvent::Log(log("two")),
            ]
        );
    }

    #[test]
    fn without_notices_nothing_goes_out_and_the_view_is_not_requested() {
        let requested = Cell::new(false);
        let s = ui_events_from(Vec::new(), None, || {
            requested.set(true);
            Some(a_view())
        });
        assert!(s.is_empty());
        assert!(!requested.get());
    }

    /// After `DidSave` and `DidNotSave`, with an open profile, the view goes out (last).
    #[test]
    fn after_reconnecting_it_brings_the_new_view() {
        for r in [AfterReconnect::DidSave, AfterReconnect::DidNotSave] {
            let s = ui_events_from(
                vec![
                    Notification::AfterReconnect(r),
                    Notification::Log(log("after")),
                ],
                None,
                || Some(a_view()),
            );
            assert_eq!(
                s,
                vec![
                    UiEvent::AfterReconnect(r),
                    UiEvent::Log(log("after")),
                    UiEvent::View(a_view()),
                ]
            );
        }
    }

    /// The core rebuilds the working copy when connecting a controller with other preferences, and that
    /// arrives as a controller state change.
    #[test]
    fn a_controller_change_brings_the_new_view_if_there_is_a_profile() {
        let s = ui_events_from(
            vec![Notification::Controller(ControllerState::BenchFirmware)],
            None,
            || Some(a_view()),
        );
        assert_eq!(
            s,
            vec![
                UiEvent::Controller(ControllerState::BenchFirmware),
                UiEvent::View(a_view())
            ]
        );
    }

    #[test]
    fn a_log_entry_alone_does_not_request_the_view() {
        let requested = Cell::new(false);
        let s = ui_events_from(vec![Notification::Log(log("x"))], None, || {
            requested.set(true);
            Some(a_view())
        });
        assert_eq!(s, vec![UiEvent::Log(log("x"))]);
        assert!(!requested.get(), "a log entry rebuilds nothing");
    }

    #[test]
    fn the_initial_state_goes_out_even_if_nothing_changed() {
        let s = ui_events_from(Vec::new(), Some(ControllerState::Searching), || None);
        assert_eq!(s, vec![UiEvent::Controller(ControllerState::Searching)]);
    }

    #[test]
    fn the_initial_state_is_not_repeated_if_the_poll_already_brings_a_change() {
        let s = ui_events_from(
            vec![Notification::Controller(ControllerState::BenchFirmware)],
            Some(ControllerState::BenchFirmware),
            || None,
        );
        assert_eq!(s, vec![UiEvent::Controller(ControllerState::BenchFirmware)]);
    }

    /// At start-up there is no open profile to repaint: the initial state alone does not ask for the view.
    #[test]
    fn the_initial_state_alone_does_not_request_the_view() {
        let requested = Cell::new(false);
        let s = ui_events_from(Vec::new(), Some(ControllerState::Searching), || {
            requested.set(true);
            Some(a_view())
        });
        assert_eq!(s, vec![UiEvent::Controller(ControllerState::Searching)]);
        assert!(!requested.get());
    }
}
