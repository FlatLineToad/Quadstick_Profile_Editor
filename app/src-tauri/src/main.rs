//! Tauri layer of the controller configuration app.
//!
//! It only translates: the UI commands are methods of `core::Core` ([`commands`]), what
//! the core reports goes out as events ([`events`], [`threads`]) and the folders are decided in
//! [`paths`]. The logic is in the `core` crate, which is tested without Tauri.
//!
//! Command line: `--simulated` uses a simulated controller (that of the rev04b bench board) instead of
//! the serial port, to test the app without a controller. Its flash has the layout of the loader A, with A 0.1.0 and the
//! firmware B `sim` ([`SIM_LOADER`]), so that the app offers it both of the images it carries (a version it cannot read
//! counts as older). So that the window is not flat, the simulated one
//! carries a demo signal (a puff on the centre tube and a sip on the left one, see
//! `core::DemoSignal`) that stops on exit. The simulated controller has profile slots (the current firmware); with
//! `--no-slots` as well, it is the previous firmware's (a single profile): the smoke test goes through both. With
//! `--board rev05b` (or `--board=rev05b`) the simulated controller is the rev05b instead: the four sensors, the lip and
//! the joystick, and the demo signal also moves the lip and the right and side tubes. An unknown board is the rev04b, and
//! the log says so. With `--old-layout` as well, the simulated controller's flash has the layout of the 0.2.x images
//! instead (the A/B pair, no loader A), running the firmware [`OLD_LAYOUT_FW`]: the app offers to move it to the new
//! layout (the table, A and B), and the smoke test goes through that move. Its store survives the move; with
//! `--old-layout=empty` it comes back empty, and the app offers to give the profiles back from its backup
//! ([`SimLayout`]).
//!
//! `CONFIGURATOR_TEST_SILENT=1` (for tests only) swaps the serial port for something that looks like a
//! plugged-in controller and **never answers**: it serves to check, with the real `.exe`, that the
//! window does not sit waiting for such a device (see [`controller`]).
//!
//! `--profiles <path>` and `--data <path>` (or the variables `CONFIGURATOR_PROFILES` and
//! `CONFIGURATOR_DATA`) set the profiles folder and the app's data folder (backups and
//! `settings.json`): they are for tests, which this way never touch the user's files. See [`paths`].
//!
//! `--language <code>` (or `CONFIGURATOR_LANGUAGE`; the option wins) asks for an interface language (`en`, `es`) over
//! the one saved and the system's (translations plan §3.1): the smoke test starts with `--language es`.
//!
//! `CONFIGURATOR_NO_NETWORK=1` turns off the app's one network request: the Steam store's cover for a new profile without
//! a game and without an image (`app/README.md`, «La red»). Its cover is then only looked for among the installed games.
//! The smoke test sets it, so that it never uses the network.

// On Windows, the production build does not open a console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod events;
mod paths;
mod threads;

/// The firmware images embedded at build time (`build.rs`, from `app/firmware/`): the partition table, the loader A and
/// the firmware B of each board.
mod embedded_firmware {
    /// One board's three files (`app/firmware/LEEME.md`).
    pub struct Embedded {
        pub board: &'static str,
        /// `quad_pt_<board>.uf2`.
        pub table: &'static [u8],
        /// `quad_a_<board>.uf2`.
        pub loader: &'static [u8],
        /// `quad_b_<board>.uf2`.
        pub image: &'static [u8],
    }

    include!(concat!(env!("OUT_DIR"), "/firmware_images.rs"));

    /// As the core takes them (it checks them: `app_core::FirmwareImages::check`).
    pub fn files() -> Vec<app_core::BoardFiles> {
        EMBEDDED
            .iter()
            .map(|e| app_core::BoardFiles {
                board: e.board.to_owned(),
                table: e.table.to_vec(),
                loader: e.loader.to_vec(),
                image: e.image.to_vec(),
            })
            .collect()
    }
}

use std::ffi::{OsStr, OsString};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use app_core::{Connector, Core, DemoSignal, SerialConnector, SilentConnector, SimConnector};
use simulator::{SimConfig, Simulator};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

use crate::commands::{AppState, CloseDecision};
use crate::events::EVENT_CLOSE_REQUESTED;
use crate::paths::Launch;

/// The main window (the one in `tauri.conf.json` and `capabilities/default.json`).
const WINDOW: &str = "main";

/// The command-line arguments (without the program name) ask for the simulated controller.
fn is_simulated<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    args.into_iter().any(|a| a.as_ref() == "--simulated")
}

/// The version of the loader A of the simulated controller (`--simulated`): its flash has the layout of the loader A
/// (`A | log | B | Bdata`, `SimConfig::loader`), with the firmware B of [`SimConfig::default`] (`sim`, a version the app
/// cannot read, so it offers its own B). Older than the A the app carries, so that its update is offered too.
const SIM_LOADER: &str = "0.1.0";

/// With `--simulated`, `--no-slots` asks for the previous firmware's simulated controller (no slots, a single profile).
fn has_no_slots<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    args.into_iter().any(|a| a.as_ref() == "--no-slots")
}

/// The flash of the simulated controller (`--old-layout`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SimLayout {
    /// The layout of the loader A, with A [`SIM_LOADER`] (without `--old-layout`).
    New,
    /// `--old-layout`: the layout of the 0.2.x images (the A/B pair, no loader A), running [`OLD_LAYOUT_FW`]; its store
    /// survives the move to the new layout, as the rev05b's did on 2026-11-28.
    Old,
    /// `--old-layout=empty`: the same, but the store comes back empty from the move, so that the app offers to give the
    /// profiles back from its backup (`SimConfig::store_lost_in_move`).
    OldStoreLost,
}

/// With `--simulated`, `--old-layout` (or `--old-layout=empty`) asks for a simulated controller with the flash of the
/// 0.2.x images: the app offers to move it to the layout of the loader A. The last one counts; a value it does not know
/// is `--old-layout`, with the notice for the log.
fn old_layout<I, S>(args: I) -> (SimLayout, Option<String>)
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut found = (SimLayout::New, None);
    for arg in args {
        let Some(arg) = arg.as_ref().to_str() else {
            continue;
        };
        if arg == "--old-layout" {
            found = (SimLayout::Old, None);
        } else if let Some(value) = arg.strip_prefix("--old-layout=") {
            found = if value == "empty" {
                (SimLayout::OldStoreLost, None)
            } else {
                (
                    SimLayout::Old,
                    Some(format!(
                        "--old-layout={value}: unknown value (empty); the store survives the move"
                    )),
                )
            };
        }
    }
    found
}

/// The firmware of the simulated controller of `--old-layout`: the last v1 of the 0.2.x layout, the one the first rev05b
/// ran before it moved to the new layout (`firmware/partitions/LEEME.md`).
const OLD_LAYOUT_FW: &str = "0.2.3";

/// The simulated controller: that of the board `--board` asks for (`rev04b` or `rev05b`; without it, the rev04b) and,
/// with `slots` false (`--no-slots`), the previous firmware's. Its flash is that of `layout` ([`SimLayout`]): the layout
/// of the loader A ([`SIM_LOADER`]) or that of the 0.2.x images, with [`OLD_LAYOUT_FW`] in partition A. A board the
/// simulator does not know is the rev04b, and `--board` or `--old-layout` without `--simulated` change nothing: either
/// way, the notices for the log.
fn simulated_config(
    board: Option<&OsStr>,
    simulated: bool,
    slots: bool,
    layout: SimLayout,
) -> (SimConfig, Vec<String>) {
    let mut notices = Vec::new();
    let config = match board {
        None => SimConfig::default(),
        Some(_) if !simulated => {
            notices.push("--board only counts with --simulated: it is ignored".to_owned());
            SimConfig::default()
        }
        Some(name) => name.to_str().and_then(SimConfig::for_board).unwrap_or_else(|| {
            notices.push(format!(
                "--board {}: unknown board (rev04b, rev05b); the simulated controller is the rev04b",
                name.to_string_lossy()
            ));
            SimConfig::default()
        }),
    };
    if layout != SimLayout::New && !simulated {
        notices.push("--old-layout only counts with --simulated: it is ignored".to_owned());
    }
    let config = match layout {
        SimLayout::New => SimConfig {
            slots,
            loader: Some(SIM_LOADER.to_owned()),
            ..config
        },
        SimLayout::Old | SimLayout::OldStoreLost => SimConfig {
            slots,
            fw: OLD_LAYOUT_FW.to_owned(),
            loader: None,
            store_lost_in_move: layout == SimLayout::OldStoreLost,
            ..config
        },
    };
    (config, notices)
}

/// The environment variable that asks for the «controller» that does not answer.
const SILENT_VAR: &str = "CONFIGURATOR_TEST_SILENT";

/// The value of [`SILENT_VAR`] asks for the controller that does not answer: only `1`, so that an empty
/// variable or one with another value changes nothing.
fn is_silent(value: Option<OsString>) -> bool {
    value.is_some_and(|v| v == "1")
}

/// The environment variable that turns off the Steam store's cover (the app's one network request).
const NO_NETWORK_VAR: &str = "CONFIGURATOR_NO_NETWORK";

/// The value of [`NO_NETWORK_VAR`] turns the network off: only `1`, like [`SILENT_VAR`].
fn is_offline(value: Option<OsString>) -> bool {
    value.is_some_and(|v| v == "1")
}

/// The client that asks the Steam store for a new profile's cover: WinHTTP, the system's, with its TLS and its proxy
/// (`games::WinHttp`). None off Windows, nor when [`NO_NETWORK_VAR`] turns the network off.
fn store_client(offline: bool) -> Option<Arc<dyn games::Fetch>> {
    #[cfg(windows)]
    if !offline {
        return Some(Arc::new(games::WinHttp));
    }
    let _ = offline;
    None
}

/// `core` with the Steam store's client, if there is one ([`store_client`]).
fn with_store(core: Core, offline: bool) -> Core {
    match store_client(offline) {
        Some(client) => core.with_store_covers(client),
        None => core,
    }
}

/// The real controller (the serial port with its USB identifier), the simulated one (with its demo
/// signal, which only exists in the simulated one and must be kept until exit) or, for tests only,
/// one that looks plugged in and never answers (`silent`, which wins over `simulated`).
///
/// That last one **opens no real port**, so it cannot send anything to a controller
/// or any other device; that is why the production `.exe` accepts it (the smoke test has to
/// test the same program that is delivered) and the window says so in its title.
/// `config` (the board and the slots: [`simulated_config`]) only counts with the simulated one.
fn controller(
    simulated: bool,
    silent: bool,
    config: SimConfig,
) -> (Box<dyn Connector>, Option<DemoSignal>) {
    if silent {
        return (Box::new(SilentConnector), None);
    }
    if !simulated {
        return (Box::new(SerialConnector), None);
    }
    let sim = Arc::new(Mutex::new(Simulator::new(config)));
    // If the thread does not start, the simulated controller is still valid: it just stays flat.
    let signal = DemoSignal::spawn(sim.clone()).ok();
    (Box::new(SimConnector::new(sim)), signal)
}

/// Someone has opened the app again while this one is already open: its window is un-minimised,
/// shown and brought to the front. The other run exits on its own (the single-instance plugin does not let it continue). Returns whether
/// there was a window: if the second one arrives while this one is still starting, there is nothing to bring.
fn bring_to_front<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    let Some(window) = app.get_webview_window(WINDOW) else {
        return false;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    true
}

/// The demo signal running (only with `--simulated`), to stop it on exit.
struct ActiveSignal(Mutex<Option<DemoSignal>>);

impl ActiveSignal {
    /// Stops the signal and waits for the thread to finish. Stopping twice does nothing.
    fn stop(&self) {
        let signal = self.0.lock().unwrap_or_else(PoisonError::into_inner).take();
        if let Some(mut signal) = signal {
            signal.stop();
        }
    }
}

/// F5 and Ctrl+R reload the page, and Tauri only releases JavaScript event listeners when the webview is destroyed: after a
/// reload there would be orphaned listeners that keep costing a script per event. The accelerator keys
/// of the WebView2 browser (reload, find, print...) are removed; in debug builds they are left (F12, F5). The page's
/// context menu (which also carries «Reload») is removed by the UI, outside text fields.
#[cfg(windows)]
fn remove_browser_shortcuts(window: &tauri::WebviewWindow) {
    // If something fails the app stays the same (with F5 reloading), but it is reported, like the failures of `commands.rs`.
    let notice = |what: &str, e: &dyn std::fmt::Display| {
        eprintln!("could not remove the browser shortcuts ({what}): {e}");
    };
    let r = window.with_webview(move |webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
        use windows_core::Interface;
        // SAFETY: COM calls on the live controller that Tauri provides, on the UI thread.
        let r = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.Settings())
                .and_then(|settings| settings.cast::<ICoreWebView2Settings3>())
                .and_then(|settings3| settings3.SetAreBrowserAcceleratorKeysEnabled(false))
        };
        if let Err(e) = r {
            notice("WebView2", &e);
        }
    });
    if let Err(e) = r {
        notice("with_webview", &e);
    }
}

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let simulated = is_simulated(&args);
    let slots = !has_no_slots(&args);
    let (layout, layout_notice) = old_layout(&args);
    let silent = is_silent(std::env::var_os(SILENT_VAR));
    let offline = is_offline(std::env::var_os(NO_NETWORK_VAR));
    let mut launch = Launch::read(&args, |name| std::env::var_os(name));
    let (sim_config, sim_notices) =
        simulated_config(launch.board_arg.as_deref(), simulated, slots, layout);
    launch.notices.extend(layout_notice);
    launch.notices.extend(sim_notices);
    let language = commands::StartupLanguage(paths::requested_language(&launch));

    tauri::Builder::default()
        // The first (the plugin requires it): opening the app again brings this window to the front and the other exits. Two
        // instances would trample each other's profile index.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _folder| {
            bring_to_front(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(commands::handler())
        .setup(move |app| {
            let system_data = app.path().app_data_dir()?;
            let data = paths::resolve_data(&launch, &system_data);
            // The bundle identifier changed and with it the folder the system gives: what the old one held comes along
            // (only when that folder is the one in use, not one chosen at launch).
            let migrated = (data == system_data)
                .then(|| paths::migrate_app_data(&system_data))
                .flatten();
            let documents = paths::choose_documents(dirs::document_dir(), dirs::home_dir(), &data);
            let mut paths = paths::paths_from(&documents, &data, games::steam_root(), &launch);
            paths.notices.extend(migrated);

            let (connector, signal) = controller(simulated, silent, sim_config);
            app.manage(ActiveSignal(Mutex::new(signal)));
            // The language asked for at launch: the interface weighs it against the saved one and the system's.
            app.manage(language);
            let state = AppState::new(with_store(
                Core::new(paths, connector).with_firmware(embedded_firmware::files()),
                offline,
            ));
            app.manage(state.clone());
            threads::spawn(app.handle().clone(), state)?;

            // So it is not mistaken for a real controller, the window title says so: the interface writes it in its
            // language from this (translations plan R7, `controller_mode`).
            app.manage(if silent {
                commands::ControllerMode::Silent
            } else if simulated {
                commands::ControllerMode::Simulated
            } else {
                commands::ControllerMode::Real
            });
            #[cfg(windows)]
            if !cfg!(debug_assertions)
                && let Some(window) = app.get_webview_window(WINDOW)
            {
                remove_browser_shortcuts(&window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // The close protocol (`commands::CloseProtocol`): with the UI listening every close is prevented and handed
            // to it (only it knows of a preference waiting its turn or a typed field); it acknowledges and answers with
            // `close_and_exit` or its dialog. Before it listens, or if it stops acknowledging, Rust decides.
            if let WindowEvent::CloseRequested { api, .. } = event
                && let Some(state) = window.try_state::<AppState>()
                && state.decides_close(Instant::now()) == CloseDecision::Ask
            {
                api.prevent_close();
                let _ = window.emit(EVENT_CLOSE_REQUESTED, ());
            }
        })
        .build(tauri::generate_context!())
        .expect("could not start the app")
        .run(|app, event| {
            // However it exits (window without changes, `close_and_exit`...), the demo signal
            // stops and the controller returns to what was saved.
            if let RunEvent::Exit = event {
                if let Some(signal) = app.try_state::<ActiveSignal>() {
                    signal.stop();
                }
                if let Some(state) = app.try_state::<AppState>() {
                    state.close_on_exit();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;

    use super::*;

    /// What `build.rs` embeds of `app/firmware/` (`src-tauri/firmware_files.rs`; the path is from `src/tests/`).
    #[path = "../../firmware_files.rs"]
    mod firmware_files;

    #[test]
    fn no_slots_is_requested_with_the_argument() {
        assert!(has_no_slots(["--simulated", "--no-slots"]));
        assert!(!has_no_slots(["--simulated"]));
        assert!(!has_no_slots(["--no-slot"]));
    }

    #[test]
    fn old_layout_is_requested_with_the_argument() {
        assert_eq!(
            old_layout(["--simulated", "--old-layout"]),
            (SimLayout::Old, None)
        );
        assert_eq!(
            old_layout(["--old-layout=empty", "--simulated", "--no-slots"]),
            (SimLayout::OldStoreLost, None)
        );
        assert_eq!(old_layout(["--simulated"]), (SimLayout::New, None));
        assert_eq!(
            old_layout([
                "--old-layouts",
                "--old_layout",
                "old-layout",
                "old-layout=empty",
                "--old-layout-empty"
            ]),
            (SimLayout::New, None)
        );
        // A value it does not know: the old layout, with its store kept, and the log says so.
        assert_eq!(
            old_layout(["--old-layout=full"]),
            (
                SimLayout::Old,
                Some(
                    "--old-layout=full: unknown value (empty); the store survives the move"
                        .to_owned()
                )
            )
        );
        // The last one counts.
        assert_eq!(
            old_layout(["--old-layout=empty", "--old-layout"]),
            (SimLayout::Old, None)
        );
    }

    #[test]
    fn simulated_is_requested_with_the_argument() {
        assert!(is_simulated(["--simulated"]));
        assert!(is_simulated(["--other", "--simulated"]));
        assert!(!is_simulated(["--simulad"]));
        assert!(!is_simulated(["simulated"]));
        assert!(!is_simulated(Vec::<String>::new()));
    }

    /// An argument that is not Unicode does not bring the app down (`std::env::args` would panic).
    #[test]
    fn a_non_unicode_argument_does_not_panic() {
        #[cfg(windows)]
        let odd = {
            use std::os::windows::ffi::OsStringExt;
            OsString::from_wide(&[0x61, 0xD800, 0x62])
        };
        #[cfg(not(windows))]
        let odd = {
            use std::os::unix::ffi::OsStringExt;
            OsString::from_vec(vec![0x61, 0xFF, 0x62])
        };
        assert!(!is_simulated([odd.clone()]));
        assert!(is_simulated([odd, OsString::from("--simulated")]));
    }

    #[test]
    fn the_simulated_connector_connects_and_the_real_one_does_not_invent_a_controller() {
        let (mut simulated, signal) = controller(true, false, SimConfig::default());
        assert!(simulated.connect().is_some());
        // The simulated controller carries its demo signal; it stops without hanging.
        let mut signal = signal.expect("the simulated one carries a demo signal");
        signal.stop();
        // `SerialConnector` looks for a port with the controller's USB identifier: on a test PC
        // there is none; it is only checked that building it opens nothing or panics, and that
        // the real controller carries no made-up signal.
        let (_, no_signal) = controller(false, false, SimConfig::default());
        assert!(no_signal.is_none());
    }

    /// `config` with the flash of the simulated controller of `--simulated`: the layout of the loader A.
    fn on_the_new_layout(config: SimConfig) -> SimConfig {
        SimConfig {
            loader: Some(SIM_LOADER.to_owned()),
            ..config
        }
    }

    #[test]
    fn board_chooses_the_simulated_controller() {
        let board = |name: Option<&str>, simulated: bool, slots: bool| {
            simulated_config(name.map(OsStr::new), simulated, slots, SimLayout::New)
        };
        // Without `--board`, the rev04b; with it, the board asked for, and `--no-slots` still counts.
        assert_eq!(
            board(None, true, true),
            (on_the_new_layout(SimConfig::default()), vec![])
        );
        let (c, notices) = board(Some("rev05b"), true, true);
        assert_eq!(
            (c, notices),
            (on_the_new_layout(SimConfig::rev05b()), vec![])
        );
        let (c, _) = board(Some("rev05b"), true, false);
        assert!(!c.slots && c.fitted.lip);
        assert_eq!(
            board(Some("rev04b"), true, true),
            (on_the_new_layout(SimConfig::default()), vec![])
        );
        // A board the simulator does not know: the rev04b, and the log says so.
        let (c, notices) = board(Some("rev09"), true, true);
        assert_eq!(c, on_the_new_layout(SimConfig::default()));
        assert_eq!(
            notices,
            [
                "--board rev09: unknown board (rev04b, rev05b); the simulated controller is the rev04b"
            ]
        );
        // Without `--simulated` it does not count: there is no simulated controller.
        let (_, notices) = board(Some("rev05b"), false, true);
        assert_eq!(
            notices,
            ["--board only counts with --simulated: it is ignored"]
        );
    }

    /// `--old-layout` is the flash of the 0.2.x images: no loader A, the firmware [`OLD_LAYOUT_FW`] in partition A, and
    /// `--old-layout=empty` the same with a store that comes back empty from the move. On any board, with or without
    /// slots; without `--simulated` it does not count, and the log says so.
    #[test]
    fn old_layout_chooses_the_flash_of_the_0_2_images() {
        let old = |config: SimConfig| SimConfig {
            fw: OLD_LAYOUT_FW.to_owned(),
            loader: None,
            ..config
        };
        assert_eq!(
            simulated_config(None, true, true, SimLayout::Old),
            (old(SimConfig::default()), vec![])
        );
        assert_eq!(
            simulated_config(None, true, true, SimLayout::OldStoreLost),
            (
                SimConfig {
                    store_lost_in_move: true,
                    ..old(SimConfig::default())
                },
                vec![]
            )
        );
        let (c, notices) =
            simulated_config(Some(OsStr::new("rev05b")), true, false, SimLayout::Old);
        assert_eq!(
            (c, notices),
            (
                old(SimConfig {
                    slots: false,
                    ..SimConfig::rev05b()
                }),
                vec![]
            )
        );
        assert!(
            OLD_LAYOUT_FW.starts_with("0.2."),
            "a 0.2.x: {OLD_LAYOUT_FW}"
        );
        for layout in [SimLayout::Old, SimLayout::OldStoreLost] {
            let (_, notices) = simulated_config(Some(OsStr::new("rev05b")), false, true, layout);
            assert_eq!(
                notices,
                [
                    "--board only counts with --simulated: it is ignored",
                    "--old-layout only counts with --simulated: it is ignored"
                ]
            );
        }
    }

    /// Short waits for an update: the simulator answers at once.
    fn fast_updates() -> app_core::UpdateTimings {
        app_core::UpdateTimings {
            drive: std::time::Duration::from_secs(2),
            manual: std::time::Duration::from_secs(5),
            gone: std::time::Duration::from_millis(300),
            table_back: std::time::Duration::from_secs(2),
            verify: std::time::Duration::from_secs(5),
            settle: std::time::Duration::from_millis(30),
            poll: std::time::Duration::from_millis(5),
        }
    }

    /// The core over the simulated controller `sim`, with the images the `.exe` carries, already polled once.
    fn core_with(sim: Simulator, dir: &std::path::Path) -> (Core, Arc<Mutex<Simulator>>) {
        let sim = Arc::new(Mutex::new(sim));
        let mut core = Core::new(
            app_core::Paths::new(dir.join("Profiles"), dir.join("backups"), None),
            Box::new(SimConnector::new(sim.clone())),
        )
        .with_firmware(embedded_firmware::files());
        core.poll();
        (core, sim)
    }

    /// The core over the simulated controller of `config` (see [`core_with`]).
    fn core_over(config: SimConfig, dir: &std::path::Path) -> Core {
        core_with(Simulator::new(config), dir).0
    }

    /// A `prefs.csv` to save on the simulated controller.
    const PREFS: &[u8] = b"QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\n";

    /// Saves `name` on the simulated controller, as a save from the app would (`stage_*` and `commit`).
    fn save_on(sim: &mut Simulator, name: &str, data: &[u8]) {
        use base64::Engine as _;
        let crc = protocol::crc_to_hex(protocol::crc32(data));
        let encoded = base64::engine::general_purpose::STANDARD.encode(data);
        let lines = [
            serde_json::json!({"id": 901, "cmd": "stage_begin", "name": name, "size": data.len(), "crc": crc}),
            serde_json::json!({"id": 902, "cmd": "stage_data", "name": name, "off": 0, "data": encoded}),
            serde_json::json!({"id": 903, "cmd": "stage_end", "name": name}),
            serde_json::json!({"id": 904, "cmd": "commit"}),
        ];
        for line in lines {
            let reply = sim.handle(&format!("{line}\n"));
            assert!(
                reply.iter().any(|r| r.contains("\"ok\":true")),
                "{line}: {reply:?}"
            );
        }
    }

    /// Runs the update `job` to its end.
    fn finish(core: &mut Core, job: app_core::FirmwareUpdate) -> app_core::UpdateOutcome {
        let result = job.run(&mut |_| {});
        core.finish_firmware_update(result)
    }

    /// Polls until the controller is connected again (after an update the link notices it on its own thread).
    fn until_connected(core: &mut Core) {
        let end = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !matches!(
            core.controller_state(),
            app_core::ControllerState::Connected { .. }
        ) {
            assert!(
                std::time::Instant::now() < end,
                "{:?}",
                core.controller_state()
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
            core.poll();
        }
    }

    /// A copy of `app/` without its firmware images (the public one): `build.rs` embeds nothing, so the tests that walk
    /// an update with the carried images have nothing to walk.
    fn without_carried_images() -> bool {
        let without = embedded_firmware::EMBEDDED.is_empty();
        if without {
            eprintln!(
                "without app/firmware/ the .exe carries no images: the update with them is not tried"
            );
        }
        without
    }

    /// `--simulated --old-layout`: the app offers to move the controller to the layout of the loader A, and the move,
    /// with the images the `.exe` carries, ends with its firmware B launched by its A (what the smoke test walks). Its
    /// store survives the move: nothing is offered back.
    #[test]
    fn the_old_layout_controller_is_moved_to_the_new_layout_with_the_carried_images() {
        if without_carried_images() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let (config, _) = simulated_config(None, true, true, SimLayout::Old);
        let mut sim = Simulator::new(config);
        save_on(&mut sim, "prefs.csv", PREFS);
        let (core, sim) = core_with(sim, tmp.path());
        let mut core = core.with_update_timings(fast_updates());
        let app_core::ControllerState::Connected {
            fw,
            loader,
            part,
            firmware,
            ..
        } = core.controller_state()
        else {
            panic!("not connected: {:?}", core.controller_state());
        };
        assert_eq!(
            (fw.as_str(), loader.as_deref(), part.as_deref()),
            (OLD_LAYOUT_FW, None, Some("A"))
        );
        assert!(
            firmware.can_update && firmware.newer && firmware.migrates && firmware.automatic,
            "{firmware:?}"
        );
        assert!(!firmware.loader_newer, "{firmware:?}");
        let carried = app_core::FirmwareImages::check(embedded_firmware::files()).0;
        let rev04b = carried.for_board("rev04b").expect("carried");
        let job = core.start_firmware_update(None, None).expect("it starts");
        assert_eq!(
            finish(&mut core, job),
            app_core::UpdateOutcome::Stayed {
                fw: rev04b.version.to_string(),
                part: Some("B".into()),
                loader: Some(rev04b.loader_version.to_string()),
            }
        );
        until_connected(&mut core);
        assert!(
            sim.lock().unwrap().flash().contains_key("prefs.csv"),
            "the store is kept"
        );
        assert_eq!(core.restore_offer(), None);
    }

    /// `--simulated --old-layout=empty`: the controller comes back from the move with its store empty, so the app offers
    /// the backup it made first, and sends it back only when asked: then the controller holds its files again and the
    /// offer is gone (what the smoke test walks, with the real window).
    #[test]
    fn with_the_store_lost_in_the_move_the_app_offers_the_profiles_back() {
        if without_carried_images() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let (config, _) = simulated_config(None, true, true, SimLayout::OldStoreLost);
        let mut sim = Simulator::new(config);
        save_on(&mut sim, "prefs.csv", PREFS);
        let (core, sim) = core_with(sim, tmp.path());
        let mut core = core.with_update_timings(fast_updates());
        let job = core.start_firmware_update(None, None).expect("it starts");
        assert!(matches!(
            finish(&mut core, job),
            app_core::UpdateOutcome::Stayed { .. }
        ));
        until_connected(&mut core);
        assert!(
            sim.lock().unwrap().flash().is_empty(),
            "the store came back empty"
        );
        let offer = core.restore_offer().expect("the backup is offered");
        assert!(
            offer.backup_dir.starts_with("before-firmware-update."),
            "{offer:?}"
        );
        assert_eq!(offer.files, ["prefs.csv"]);
        assert_eq!(core.restore_profiles(&offer.backup_dir).unwrap(), 1);
        assert_eq!(
            sim.lock()
                .unwrap()
                .flash()
                .get("prefs.csv")
                .map(Vec::as_slice),
            Some(PREFS)
        );
        until_connected(&mut core);
        assert_eq!(core.restore_offer(), None, "sent back, no longer offered");
    }

    /// What `build.rs` embeds: the three files of each board in `app/firmware/` (the four boards the firmware builds
    /// for), and they pass the check the app makes when it starts: the table of the layout of the loader A, the board's
    /// A and B with their versions, B from 0.3.0.
    #[test]
    fn the_exe_carries_the_three_images_of_each_board_and_they_pass_the_check() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../firmware");
        if !dir.is_dir() {
            // A copy of `app/` without its firmware images (the public one): `build.rs` embeds nothing, and the app offers only the update from a file.
            assert!(embedded_firmware::EMBEDDED.is_empty());
            return;
        }
        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        let (boards, warnings) = firmware_files::choose(names.iter().map(String::as_str));
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(boards, ["rev04b", "rev04d", "rev05b", "rev05c"]);
        let embedded: Vec<&str> = embedded_firmware::EMBEDDED
            .iter()
            .map(|e| e.board)
            .collect();
        assert_eq!(embedded, boards, "build.rs embeds what is in the folder");
        let (images, notices) = app_core::FirmwareImages::check(embedded_firmware::files());
        assert!(notices.is_empty(), "{notices:?}");
        let first_b = protocol::uf2::FwVersion::parse("0.3.0").unwrap();
        for board in boards {
            let b = images.for_board(&board).expect("checked");
            assert!(
                b.version >= first_b && !b.version.is_test(),
                "{board}: B {}",
                b.version
            );
            assert!(
                !b.loader_version.is_test(),
                "{board}: A {}",
                b.loader_version
            );
        }
    }

    /// `--simulated` is the layout of the loader A, with an A older than the app's and a B whose version it cannot
    /// read: the app offers both of its images, and nothing has to be moved to the new layout. With `--no-slots` and
    /// with `--board rev05b` too.
    #[test]
    fn the_simulated_controller_has_the_loader_a_and_is_offered_both_images() {
        if without_carried_images() {
            return;
        }
        for (board, slots) in [(None, true), (None, false), (Some("rev05b"), true)] {
            let tmp = tempfile::tempdir().unwrap();
            let (config, _) = simulated_config(board.map(OsStr::new), true, slots, SimLayout::New);
            let core = core_over(config, tmp.path());
            let app_core::ControllerState::Connected {
                fw,
                board: on,
                loader,
                part,
                firmware,
                ..
            } = core.controller_state()
            else {
                panic!(
                    "{board:?} {slots}: not connected: {:?}",
                    core.controller_state()
                );
            };
            assert_eq!(on, board.unwrap_or("rev04b"));
            assert_eq!(
                (fw.as_str(), loader.as_deref(), part.as_deref()),
                ("sim", Some(SIM_LOADER), Some("B"))
            );
            assert!(firmware.can_update && firmware.newer, "{firmware:?}");
            assert!(!firmware.migrates, "{firmware:?}");
            assert!(firmware.loader_newer, "{firmware:?}");
        }
    }

    #[test]
    fn the_silent_controller_is_requested_only_with_a_1() {
        assert!(is_silent(Some(OsString::from("1"))));
        for no in ["", "0", "true", "11", " 1", "si"] {
            assert!(!is_silent(Some(OsString::from(no))), "{no:?}");
        }
        assert!(!is_silent(None));
    }

    #[test]
    fn the_network_is_turned_off_only_with_a_1() {
        assert!(is_offline(Some(OsString::from("1"))));
        for no in ["", "0", "true", "11", " 1", "si"] {
            assert!(!is_offline(Some(OsString::from(no))), "{no:?}");
        }
        assert!(!is_offline(None));
        assert!(store_client(true).is_none());
        assert_eq!(store_client(false).is_some(), cfg!(windows));
    }

    /// It looks plugged in, accepts what is sent to it and never answers; and it wins over the simulated one.
    #[test]
    fn the_silent_controller_is_there_and_does_not_reply() {
        for simulated in [false, true] {
            let (mut c, signal) = controller(simulated, true, SimConfig::default());
            assert!(signal.is_none(), "the silent one carries no demo signal");
            let mut t = c.connect().expect("it looks plugged in");
            t.send(
                "{\"id\":1,\"cmd\":\"hello\"}
",
            )
            .unwrap();
            let start = std::time::Instant::now();
            assert_eq!(
                t.receive(std::time::Duration::from_millis(30)).unwrap(),
                None
            );
            assert!(start.elapsed() >= std::time::Duration::from_millis(25));
        }
    }

    /// When the app is opened again, the second run brings to the front the window of the one
    /// already open (and un-minimises it) and exits; here, what the first one does when it finds out.
    #[test]
    fn the_second_run_brings_the_already_open_window_to_the_front() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        // If it arrives before the window exists (the first is still starting), nothing happens.
        assert!(!bring_to_front(app.handle()));
        let _window = tauri::WebviewWindowBuilder::new(&app, WINDOW, Default::default())
            .build()
            .unwrap();
        assert!(bring_to_front(app.handle()));
    }

    #[test]
    fn the_active_signal_is_stopped_once_and_stopping_again_does_nothing() {
        let (_, signal) = controller(true, false, SimConfig::default());
        let active = ActiveSignal(Mutex::new(signal));
        active.stop();
        assert!(
            active
                .0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .is_none()
        );
        active.stop();
        // Without a signal (the real controller) nothing happens either.
        ActiveSignal(Mutex::new(None)).stop();
    }
}

/// Pins down the security decisions of `capabilities/` and `tauri.conf.json`: if someone changes them,
/// let it be on purpose and with these tests in view.
#[cfg(test)]
mod security {
    use std::fs;
    use std::path::Path;

    use serde_json::{Value, json};

    const CAPABILITY: &str = include_str!("../capabilities/default.json");
    const CONFIGURATION: &str = include_str!("../tauri.conf.json");
    const CARGO: &str = include_str!("../Cargo.toml");

    fn json(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn the_window_capability_has_exactly_four_permissions() {
        let c = json(CAPABILITY);
        assert_eq!(c["identifier"], "default");
        assert_eq!(c["windows"], json!(["main"]));
        assert_eq!(
            c["permissions"],
            json!([
                "core:default",
                "core:window:allow-set-title",
                "dialog:allow-open",
                "dialog:allow-save"
            ])
        );
        // Nothing else: no remote origins, no wildcard webviews, no scoped permissions.
        for key in c.as_object().unwrap().keys() {
            assert!(
                [
                    "$schema",
                    "identifier",
                    "description",
                    "windows",
                    "permissions"
                ]
                .contains(&key.as_str()),
                "unexpected key in the capability: {key}"
            );
        }
        assert!(c.get("remote").is_none());
        assert!(c.get("webviews").is_none());
        assert_ne!(c.get("local"), Some(&json!(false)));
    }

    #[test]
    fn there_is_only_one_capability() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["default.json"]);
    }

    #[test]
    fn the_configuration_carries_the_csp_and_opens_nothing() {
        let c = json(CONFIGURATION);
        assert_eq!(
            c["app"]["security"]["csp"],
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src ipc: http://ipc.localhost"
        );
        assert_eq!(c["bundle"]["active"], false);
        assert_eq!(c["identifier"], "io.gitlab.kermitlab.configurator");
        assert_eq!(c["productName"], "Quadstick Profile Editor");
        // The executable is `qpe.exe`; the identifier, and with it the data folder, stays the old one.
        assert_eq!(c["mainBinaryName"], "qpe");
        // No global Tauri object, no remote access, no file protocol, no weakened CSP.
        assert!(matches!(
            c["app"].get("withGlobalTauri"),
            None | Some(Value::Bool(false))
        ));
        for key in c["app"]["security"].as_object().unwrap().keys() {
            assert_eq!(key, "csp", "unexpected security setting: {key}");
        }
        assert!(c["app"].get("trayIcon").is_none());
        // A single window, the capability's.
        let windows = c["app"]["windows"].as_array().unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0]["label"], "main");
        // The UI is a local directory, not an internet URL.
        assert_eq!(c["build"]["frontendDist"], "../ui/dist");
        assert!(c.get("plugins").is_none(), "no plugin configuration");
    }

    /// The Tauri plugins that may be registered: the dependency ones. Only two, and on purpose: the open and save
    /// dialogs, and the single-instance one, which has no commands for the UI and no permissions, and
    /// opens no network, files or processes (on Windows, a named mutex and a message between windows). No extra
    /// features: that of `deep-link` would bring in another plugin.
    #[test]
    fn there_are_no_file_process_or_network_plugins() {
        let mut plugins: Vec<&str> = CARGO
            .match_indices("tauri-plugin-")
            .map(|(i, _)| {
                let rest = &CARGO[i..];
                let end = rest
                    .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
                    .unwrap_or(rest.len());
                &rest[..end]
            })
            .collect();
        plugins.sort_unstable();
        plugins.dedup();
        assert_eq!(
            plugins,
            ["tauri-plugin-dialog", "tauri-plugin-single-instance"]
        );
        assert!(
            CARGO
                .lines()
                .any(|l| l.trim() == "tauri-plugin-single-instance = \"2\""),
            "without enabling anything else of the plugin"
        );
        for plugin in [
            "tauri-plugin-fs",
            "tauri-plugin-shell",
            "tauri-plugin-http",
            "tauri-plugin-opener",
            "tauri-plugin-process",
            "tauri-plugin-os",
            "tauri-plugin-updater",
            "tauri-plugin-websocket",
            "tauri-plugin-global-shortcut",
            "tauri-plugin-clipboard-manager",
        ] {
            assert!(!CARGO.contains(plugin), "{plugin} must not be a dependency");
        }
        assert!(CARGO.contains("tauri-plugin-dialog"));
    }

    /// The single-instance one has to be the first registered (its documentation requires it: otherwise the second
    /// run may end up initialising other plugins before exiting).
    #[test]
    fn single_instance_is_the_first_plugin_registered() {
        let code = include_str!("main.rs")
            .split("#[cfg(test)]")
            .next()
            .unwrap();
        let only_one = code
            .find(".plugin(tauri_plugin_single_instance::init(")
            .expect("the single-instance plugin is registered");
        let first = code.find(".plugin(").unwrap();
        assert_eq!(only_one, first, "it is the first");
    }

    /// In the delivered `.exe`, F5 or Ctrl+R reloaded the page and left orphaned Tauri listeners
    /// (Tauri only releases them when the webview is destroyed). The WebView2 browser keys are removed when the
    /// window is created, **only outside debug** (F12 and F5 stay in `npm run dev:app`). The context menu is filtered by the
    /// UI (`ui/src/logic/context-menu.ts`): without «Reload», with cut, copy and paste in fields.
    #[test]
    fn in_the_release_build_the_browser_shortcuts_are_removed() {
        let code = include_str!("main.rs")
            .split("#[cfg(test)]")
            .next()
            .unwrap();
        assert!(code.contains("SetAreBrowserAcceleratorKeysEnabled(false)"));
        let call = code
            .find("remove_browser_shortcuts(&window)")
            .expect("it is called on creating the window");
        let before = &code[..call];
        let condition = before
            .rfind("if !cfg!(debug_assertions)")
            .expect("only outside debug");
        assert!(call - condition < 200, "the condition is that call's");
    }

    /// The Tauri CLI (`npm run exe`, `npm run dev:app`) rewrites this `Cargo.toml`
    /// when `tauri` or `tauri-build` are declared with the bare version (`tauri = "2"`): it turns them into the table form with
    /// an empty feature list, and the tree was left dirty after every `.exe` build. With that form already written,
    /// the CLI has nothing to change (two `npm run exe` in a row leave the file the same). If one day the
    /// configuration asks for `tauri` features (a tray icon, for example), the CLI will add them to that list and
    /// this test will say so: they are written here too.
    #[test]
    fn tauri_build_has_nothing_to_rewrite_in_the_manifest() {
        for (dependency, expected) in [
            (
                "tauri-build",
                "tauri-build = { version = \"2\", features = [] }",
            ),
            ("tauri", "tauri = { version = \"2\", features = [] }"),
        ] {
            assert!(
                CARGO.lines().any(|l| l.trim() == expected),
                "`{dependency}` has to be declared as `{expected}`: in another form, `tauri build` rewrites the Cargo.toml"
            );
        }
    }
}
