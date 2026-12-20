# src-tauri: thin Tauri layer

It only translates: each command of the interface is a method of `app_core::Core`; what the core reports (polling,
telemetry) goes out as events. The logic is in `app/crates/core`, which is tested without Tauri.

## Building

- **The interface has to be built before compiling this crate**: `tauri.conf.json` points to
  `../ui/dist` (`frontendDist`) and Tauri embeds it when compiling. `build.rs` checks it and, if
  `app/ui/dist/index.html` is missing, fails with a message in English that says how to build it. To build it: `npm --prefix ui run build` from `app/`.
  To develop only the Rust side, a placeholder `index.html` in `app/ui/dist/` is enough (it is in `.gitignore`).
- `app/Cargo.toml` has `default-members` **without** this crate: plain `cargo build`, `cargo test` and `cargo clippy`, in
  a fresh clone, do not need `ui/dist` and do not compile Tauri. For this crate: `-p configurator` or `--workspace`.
- The Tauri CLI is run **from `app/`** (it looks for `src-tauri/` below). The icons in `icons/` are placeholders.
- `--simulated` (`tauri dev -- -- --simulated`, or `qpe.exe --simulated`): a simulated rev04b controller instead of the
  serial port (with `--board rev05b`, the rev05b one; with `--no-slots`, the one with the firmware without slots). The window
  says so in the title. Its flash has the layout of loader A (`A | log | B | Bdata`), with A 0.1.0 and firmware B
  `sim` (`SIM_LOADER` in `main.rs`): the app offers it the two images it carries (the A it carries is newer, and a version
  it does not understand counts as older). There is nothing to move to the new layout. With `--old-layout`, in addition, the flash
  of the simulated controller has the layout of the 0.2.x images (the A/B pair, without loader A) with firmware 0.2.3
  (`OLD_LAYOUT_FW`): the app offers to move it to the new layout (table, A and B), and the smoke test goes through it. Its
  store survives the move, like the rev05b's on 2026-11-28; with `--old-layout=empty` it comes back empty
  (`SimConfig::store_lost_in_move`), and the app offers to restore the profiles from its copy: the smoke test also
  goes through it. A value it does not know counts as `--old-layout`, with a warning in the log. Without `--simulated` it does not count,
  and the log warns about it.
- `build.rs` puts the three images of each board from `app/firmware/` into the `.exe` (table, A and B; the choice is in
  `firmware_files.rs`, with its tests from `main.rs`): a board that lacks any of them gets none, with a
  warning when compiling. This copy of the app does not include `app/firmware/`: the `.exe` built from it carries no
  images, and “Controller” only offers the update from a file.
- `CONFIGURATOR_TEST_SILENT=1` (only that value; `main.rs`): instead of the serial port, an `app_core::SilentConnector`, which always
  seems to be plugged in and **never replies** (`link::SilentTransport`); it wins over `--simulated`. It is used to test with the
  real `.exe` (the smoke test, `--only silent`) that the window does not wait for such a device. **It is also accepted
  in the production `.exe`**: it does not open any real port (it cannot write anything to a controller or to another
  device), the test has to test the same program that is delivered, and the window says in the title “test
  controller that does not reply”. A hostile environment that could set that variable already controls the process.
- **Folders** (`paths.rs`, pure functions with tests): `--profiles <path>` and `--data <path>` (also
  `--profiles=<path>`), or the variables `CONFIGURATOR_PROFILES` and `CONFIGURATOR_DATA`. The data folder
  (`backups/` and `settings.json`) comes from `--data` > `CONFIGURATOR_DATA` > Tauri's `app_data_dir`. The profiles folder, from
  `--profiles` > `CONFIGURATOR_PROFILES` > `settings.json` > `Documentos\configurator\Profiles`
  (`app_core::resolve_profiles_folder`). An empty value is ignored; a relative path from the argument or the environment is
  made absolute; an option without a path is ignored and the log warns about it. With `--profiles` or the variable, the screen does not
  let the folder be changed (`can_change: false`). The smoke tests use it so as never to touch the user's data.
  Old installations are still read (`paths.rs`, module `legacy`; `LEGACY_SETTINGS_FILE` = `ajustes.json` in `crates/core/src/folder.rs`).
- **Demo signal (only with `--simulated`).** With nobody blowing, the simulator sends pressure 0 and the window
  shows nothing. `main.rs` starts `app_core::DemoSignal` (one thread, `demo_signal.rs`), which every 33 ms calls
  `Simulator::set_pressure` with `app_core::demo_pressure(t_ms)`: a **puff on PS2** (center tube) from 0 to
  1.2 kPa every 4 s and a **slow sip on PS1** (left tube) from 0 to −0.6 kPa every 7 s, with cosine ramps
  (rises 1 s, holds 0.8 s, falls 1 s; the sip, 1.6 + 0.8 + 1.4 s starting at 1.5 s of the period). In addition, a **soft
  sip on PS3** (right tube, −0.3 kPa every 7 s, while the left one rests), a **soft puff on PS4** (side
  tube, 0.4 kPa every 14 s; soft because a strong, long one is the slot gesture) and the **lip** up to 60 % every
  7 s (`app_core::demo_lip`); those three are only seen on a board that has them (`--board rev05b`): on the rev04b the
  simulator sends them as 0. `demo_pressure` and `demo_lip` are pure functions of time (they are tested without threads: periods, signs, smooth ramp); the thread
  stops on exit (`RunEvent::Exit` → `ActiveSignal::stop`, which waits for it to finish) and when it is dropped. The real controller
  has none of this.

## Commands (`invoke`)

Arguments go in JSON with **camelCase** names (`save { confirmReplace }`); paths are strings
given by the open or save dialog. All of them return `T` or an error `{kind, text, cause?}` (`CoreError`; `kind: "internal"` if the
core's lock is poisoned or a command fails unexpectedly). `text` is the core's text, in English, for
the log: **it is not shown**; the screen writes its message from `cause` (`ErrorCause`, a datum) or, without it, a generic
one by `kind`.

**Tauri's errors when reading the arguments** (a missing argument, a wrong type, a command that does not exist) **reach the
interface as a string, not as `{kind, text}`**: the interface's error handler has to accept both
forms.

`controller_state`, `games`, `cover(appid)` (`data:image/...;base64,...` or `null`), `recent_log(max?)`
(the latest log entries, the newest last; 200 by default, 500 at most), `view`, `open_profile`,
`has_changes`, `standalone_profiles`, `profiles_folder` (`{path, origin: "argument"|"environment"|"setting"|"default",
can_change, notice}`; `notice` is `null` or a datum (`FolderNotice`) about the saved choice: an unreadable `settings.json`,
a saved path that is not valid, or a choice that `--profiles` or the variable cover), `advanced` (the advanced settings of the open profile: `AdvancedView`, see
below), `open_game(appid)`, `open_standalone_profile(file)`, `new_standalone_profile(details)` (`details` = `{name, platform, cover}`: the name, from 1 to 100 characters without the spaces at the ends, the platform, which is mandatory (`pc`, `ps5`, `switch` or `xbox`: a new profile always has one), and the own cover, the path of a JPEG or PNG image or `null`; `profile_data` errors with `empty_name`, `name_too_long`, `cover_not_image` or `cover_too_large`),
`set_profile_details(file, details)` (changes the name, the platform and the own cover of a profile in the folder; `details.cover` is `{kind: "keep"}`, `{kind: "set", path}` or `{kind: "remove"}`; it writes the index and not the CSV, so it is fine with unsaved changes; a platform cannot be removed, `platform_removed`; a name that the controller does not accept gives `invalid_profile_name`, and a valid one that is not in the folder, because it was deleted by hand, an `io` error with `not_found`), `delete_profile(file, discardChanges)` (deletes a profile of the folder: the CSV, its index entry and its own cover, leaving a copy in the backups folder; it returns the path of the copy, or `null` if the CSV was already gone; if it is the open profile it closes it, and with unsaved changes `discardChanges` is needed or it gives `pending_changes`; what the controller stores is not touched), `profile_cover(file)` (the own cover as `data:image/...;base64,...`, otherwise the game's, otherwise `null`), `last_platform` (the last platform chosen, from `settings.json`, or `null`) and `cover_preview(path)` (the chosen image as `data:image/...;base64,...`, with the same `profile_data` errors as when saving it),
`assign(input, output, action?)` (gives an output to a gesture that has none), the per-row commands, which carry the CSV row number
(`RowView.row`) of the gesture they belong to: `set_output_at(mode, row, input, output, action?)`,
`set_function_at(mode, row, input, function)` (the output function, with its parameters, and the test on the controller),
`set_note_at(mode, row, input, note)`, `remove_row(mode, row, input)` and `move_row(mode, row, input, to)` (the destination
gesture keeps its rows; if one already has that output, `grid` with `already_there`); a row that is no longer that gesture's gives `grid` with `row_moved`; and `add_output(mode, input,
output, action?)` (another output for the gesture, in a new row after its last one), `set_mode_setting(mode, name, value)` and
`remove_mode_setting(mode, name)` (the settings a mode changes, “Only in this mode”: `ModeView.settings`), `edit_sheet(op)` (an
edit of the “CSV sheet” view: `op` is a `GridOp` with `type` `set_cell`, `paste`, `insert_row`, `delete_rows` or `move_rows`; it is
applied whole or not at all and is one history step; if it is rejected it gives `grid` with its reason, for example `protected_cell` or
`would_not_open`) and `sheet_vocabulary` (the words each column of the sheet offers, with the ones this controller does not run
marked). The commands that name a mode or a row by its number (`assign`, `set_action`, the row ones, `add_output`,
`set_mode_setting`, `remove_mode_setting`, `edit_sheet`, `duplicate_mode`, `rename_mode` and `remove_mode`) carry `revision`
first, that of the view they came from (`ProfileView.revision`); if modes or rows have moved since, they give `grid` with
`stale` and change nothing. Then come `set_pref(name, value, scope?)` and `reset_pref(name, scope?)` (the
sensitivity belongs to each game: `scope` `"game"`, the default, writes or removes the open profile's row; `"controller"` changes the controller's
default value, `prefs.csv`; both require an open profile, `no_open_profile`, and return the view with `PrefView.{value, origin, controller_value, controller_factory_value, default_value, problems, problem_is_row_level}`; the
order of the thresholds is checked with that profile's effective values, `profile`),
`keep_controller_values` (the third way out of `save`'s `prefs.csv` question: it leaves the conflicting values as the
controller has them, without saving or confirming anything; without conflicts it returns the view as it is; it requires an open profile, `no_open_profile`),
`set_advanced(key, value)`, `ps1_trigger_preset`, `reset_advanced(scope)`,
`convert_to_xbox`, `save(confirmReplace)`, `retry_pc_copy` (R47: retries ONLY the PC copy that was left
behind; it does not save anything on the controller, does not touch the unsaved changes and needs neither an open profile nor a controller; it gives `Done` or
`SavedWithoutPcCopy`, never an error for that), `discard` (throws everything away, profile with its advanced settings and preferences; it gives `null` if there is no open
profile), `try_on_controller` (sends the open profile to the controller WITHOUT saving it, like the first
edit: afterwards there are unsaved changes and `discard` undoes it; it does nothing if it is already being tried, but if the controller already stores it
it sends it again (with the profile's advanced-settings rows); it gives the view; errors `no_open_profile` and
`no_controller`), `import_profile(path, details?)` (with an open profile, `details` is not used; without one, `details` gives the name, the platform and the cover of the imported profile, and with `null` the name comes from the file and it is left without a platform), `export_profile(path, format: "csv"|"xlsx")`,
`change_profiles_folder(path)` (the path comes from the choose-folder dialog: it is the open one with `directory: true`, which
`dialog:allow-open` already covers, so no new permission is needed; it returns the new view; errors `pending_changes`,
`folder` if it is not valid, it is pinned, there is an interrupted “Save” left unresolved or an out-of-date PC copy that cannot be written, `io`),
`reload_if_changed`, `diagnostics(path)`, `zero`, `calibrate_joystick`, `close_and_exit`, `ack_close_request` (the close
protocol, see §Events: it does not wait for the core and returns nothing).

**Profile slots** (only with a firmware that has them; `PROTOCOL.md` §3): `slots` (the app's slots, with the
unsaved changes; `null` without a controller or with a controller without slots), `assign_slot(file, n, confirm)` (puts a profile in
slot `n`, without saving; if another one occupies it and it is not confirmed, it says so without changing anything), `set_gesture(holdMs, direction)` (the
side-tube gesture, from 500 to 5000 ms, puff or sip), `save_slots(confirm)` (writes only `slots.csv`, in one `commit`),
`discard_slots` and `activate_slot(n)` (makes slot `n` the active one on the controller, without saving).

**Window and language:** `controller_mode` (`"real"`, `"simulated"` or `"silent"`, for the window title, which the
interface writes), `initial_language` (what the startup asked for and what `settings.json` stores; the interface applies the order) and
`set_language(code)` (stores it in `settings.json` for next time; `null` follows the system's).

Extensions of the paths (errors `{kind: "io"}` or `{kind: "profile"}`, case-insensitive): `import_profile` only
`.csv` or `.xlsx`; `export_profile` only `.csv` if the format is `csv` and `.xlsx` if it is `xlsx`; `diagnostics` only `.txt`. A name with `:` is not valid. The interface's save dialog
has to offer those extensions.

### Advanced settings (tasks 14a and 15a)

Five commands (`advanced`, `set_advanced`, `ps1_trigger_preset`, `reset_advanced` and
`retry_pc_copy`; `fijar_umbrales_avanzado` was removed on 2026-11-12 along with the interface mode that used it), with the core in `crates/core/src/advanced.rs`. They belong to the **open profile**: `name,value` rows
of the `Preferences` sheet of each game's CSV (`PROTOCOL.md` §6.1; until 14b they were a global `perfil_avanzado.csv` of the controller,
with export and import commands that no longer exist). A change is a profile change: it is tried live with it, it counts in
`has_changes`, `discard` throws it away and `save` saves it in the same `commit` (flash and the PC's profiles folder). **Without an open
profile**, the three edit commands give the error `no_open_profile` and `advanced` gives an empty view.

| Command | Arguments | Returns | Errors |
|---|---|---|---|
| `advanced` | — | `AdvancedView` | — |
| `set_advanced` | `{ key, value }`: `value` is **a mandatory number** (without it, or with `null`, which is what JavaScript sends for a `NaN` or an infinity, it gives Tauri's argument error, as a string; it never resets) | `AdvancedView` | `no_open_profile`; `profile`: unknown key, out of range, not an integer, thresholds in the wrong order |
| `ps1_trigger_preset` | — | `AdvancedView` | `no_open_profile` (all or nothing: sets release 3 %, soft 6 %, hard 12 % and maximum 60 % of sensor 1, for puff and sip; a single sync with the controller) |
| `reset_advanced` | `{ scope }`: `{"group": {"kind":"sensor","n":2}}` (or `joystick`, `auto_zero`), `{"key":"ps1.puff.soft"}` or `{"all":true}` | `AdvancedView` | `no_open_profile`; `profile`: a sensor that does not exist, unknown key, `{"all":false}`, a single value whose return to the general one breaks the order (a `scope` that is not of that form gives Tauri's argument error) |
| `retry_pc_copy` | — | `SaveOutcome`: `Done` or `SavedWithoutPcCopy` | — (if it still cannot be written, it is not an error) |

`AdvancedView { open_profile, groups, has_own_values, saved, warnings, problems, trigger_preset_overwrites_values, pc_copy_stale }`: `open_profile` says whether there is
a profile (if not, the rest is empty); `groups` are the six (Sensor 1 to 4, Joystick, Auto-zero) with their
`params` (`ParamView`: `key`, `code`, `direction`, `unit`, `kind`, `min`, `max`, `step`, `default_value`,
`own`, `saved`, `effective`, `origin: "own"|"general"|"factory"`, `controller_applies`, `on_controller`,
`origin_on_controller`, `kpa`; the name and description of each setting are set by the interface from `code`, and
`controller_applies` says whether firmware v1 reads that row: if not, `on_controller` is the value it actually uses); `has_own_values` says whether the profile carries any row of
these settings; `saved`, that there are no unsaved changes in them; `warnings`, the thresholds that are not in order
because of `prefs.csv`; `problems`, the profile rows that are not valid (`AdvancedProblem { key, reasons }`: the table's key and the reasons, separately): they are not an own
value, but they stay in the profile and go to the controller, which returns that preference to the default and warns (“Reset” on that setting removes it);
`trigger_preset_overwrites_values`, whether `ps1_trigger_preset` would replace an own value of sensor 1 with another (any of the eight thresholds, puff and sip,
that is already set and differs from the preset's; equal ones, ones that have not been set, those of other sensors and rows that are not valid do not count): the interface asks before overwriting it;
`pc_copy_stale`, that the controller stores something that the PC's profiles folder does not have (as in `ProfileView`). `ParamView.saved` is the own value that is saved (`null` if there was none), to mark what changed.
The QuadStick's own rows of the `Preferences` sheet are neither shown here nor touched; the app's 58 never come out as a problem when
importing. `discard` throws away **everything** (profile with its advanced settings and preferences) and gives `null` if there is no open profile. `save` gives
the error `profile` if the effective thresholds are not in order and writes nothing. If the controller saves and the PC does not, `save` **does not give an error**: it gives `{"kind":"saved_without_pc_copy","cause":…}`
(the `cause`, if there is one, says why the copy failed; the screen writes that the controller did save and that it will be retried), what is saved on the controller is what counts, the
PC copy is left out of date (warning in the log, `pc_copy_stale` in `ProfileView` and in `AdvancedView`) and it is retried
when saving, with `retry_pc_copy`, when opening or discarding, when the controller reconnects and when closing. While it lasts, `change_profiles_folder`
gives the error `folder`. A `perfil_avanzado.csv` left by an earlier version is an ordinary file: a profile like the others.

## Events (`listen`)

`controller` (`ControllerState`: at startup and on change; `Connected` carries `profile_name`, the name of the game of the saved profile, and `at_factory`, true if
the controller runs the built-in factory profile: it is emitted every time it changes, also when trying live or reverting), `log` (`LogEntry`), `after_reconnect`
(`AfterReconnect`), `view` (`ProfileView`: after `after_reconnect` or a change on the controller, if there is an open profile; it carries `on_controller` and
`controller_runs_factory_profile`, true if the controller runs the built-in factory profile, and `profile_dirty`/`controller_dirty`, which of them is unsaved),
`telemetry` (`Telemetry`, 30 Hz at most) and `close_requested` (no data: the window's X has been pressed; the interface
decides and replies with `close_and_exit` or with its dialog).

**The close protocol** (`CloseProtocol` in `commands.rs`, TAU-02 and UIS-01). Only the interface knows about a preference that
is waiting out its 150 ms or about a field that has been typed but not applied, so, **while the interface is listening, every X is held
back** and comes out as `close_requested`; the interface sends what is pending, asks the core again (changes, PC copy, slots) and closes or
asks. The interface calls `ack_close_request` right after listening for `close_requested` (it is announced) and as the first thing on
receiving each one (acknowledgment). States:

- **The interface is not listening yet** (startup, or it could not listen): Rust decides at once with `has_changes() ||
  pc_copy_stale() || unsaved_slots()` (or the core busy): with nothing to lose it closes; with something, it
  asks and starts counting the deadline, as below.
- **It listens and replies**: it always asks. A second X with the dialog open asks again; **it is never forced
  while there is an acknowledgment**. With the core busy (a save) the acknowledgment arrives anyway: it does not take the core's lock.
- **Error screen** (`ErrorBoundary`): it keeps listening and acknowledging, with the usual dialog.
- **The page does not respond** (hung, or reloaded and not listening yet): the X presses within 5 s (`CLOSE_ACK_TIMEOUT`) of the
  first one without an acknowledgment are held back; the first one after that **lets it close** even if something is pending (otherwise only
  the Task Manager would be left). `RunEvent::Exit` returns the controller to what is saved. An acknowledgment restarts the deadline.

- **Events emitted before the interface listens are lost.** When mounting: listen first and then ask for
  `controller_state`, `view` and `recent_log` (a log entry may arrive by both routes: they have no
  identifier, and one equal in time, level and text can be taken as a repeat).
- **`close_requested` is emitted without checking whether there are changes** (with the interface listening, always). The interface has to send what is
  pending, ask again for `has_changes`, the advanced view and `slots` (they wait for the core) and, if there is nothing to lose,
  call `close_and_exit` without asking the user.

## Threads and security

One `Mutex<Core>`; every command runs on a blocking thread; polling (1 s) and telemetry (`try_lock`) on their
own threads.

**The lock never waits for the controller when connecting.** With something plugged in that does not reply, one connection attempt is 2 s
(the `hello` deadline) every ~7 s; with the lock held, each command of the window would wait just as long. The polling thread
(`threads.rs`, `one_poll`) works in three steps: (1) with the lock, `Core::start_polling` handles the controller's events
(log, disconnection) and, if it is time to search, takes out the connector and hands over a `ConnectionAttempt`; (2) **without the lock**,
`ConnectionAttempt::run` finds the port, opens it and reads (`hello`, `ls`, `prefs.csv`, the profile, `stream`, `status`);
(3) with the lock again, `Core::finish_polling` adopts the result (the controller connected or rejected, an interrupted save
that gets resolved, the preferences, and trying the unsaved changes live again: the only thing that already talks to the
controller with the lock held, and if the controller falls silent there the connection is dropped after a single lost request, with an
error and the usual retry). While the attempt is out, the core has no connector: another one is not started.
The events that were already there (the log of a command) go out when the first step ends; the controller's initial state, when the
last step of the first poll ends (a single event, the result's). If the app is quitting when the attempt ends, the
result is dropped without being adopted. The disconnection is noticed in the first step, and telemetry uses `try_lock`: neither
waits for an attempt. This is fixed by `core/tests/connection.rs`, `threads::tests::commands_do_not_wait_for_a_controller_that_does_not_reply`
and, with the real window, `npm run smoke -- --only silent`.

**An attempt cannot be lost.** The connector lives in a shared slot (`app_core::controller::ConnectorHolder`) and the attempt
carries it *on loan* (`Lent`): when dropped, the attempt or its result **always returns it** (it only takes that slot, never the
core's lock: there is no way for them to block each other, not even when the app quits in the middle of an attempt). And
`ConnectionAttempt::run` catches the panic of a connector or a transport (`catch_unwind`) and leaves it as an error
(“the controller search failed; it will be retried”, with the detail in the log) with the usual wait: the polling thread
does not die. A panic inside the link thread (the transport) looks like a controller that does not reply or that drops.

**When trying the unsaved changes again on connecting** (the only part of adopting the connection that talks to the controller), each
failure is treated as outside that: the controller answers “no” (`Controller`) → it stays connected, what it said is noted and the change stays
unsaved; it is unplugged (`Disconnected`) → `Searching` and it searches again at once; it does not answer in time or answers something
unreadable (`Timeout`, `Frame`) → the session is left in doubt: it is dropped with an error and the usual wait, without asking it for anything more with
the lock held.

On exit, the core closes waiting for the lock for at most 3 s (the controller returns to what is saved when the
port closes even if it does not arrive in time). Capabilities: only `core:default`, `core:window:allow-set-title` (the title is written by the interface in the active language),
`dialog:allow-open` and `dialog:allow-save`; CSP without
remote origins. The app's own commands do not go through the capabilities (Tauri's default). The tests in
`main.rs` (`security`) fix the list of permissions, the CSP and that there are no file, process or network plugins: the only
plugins are `tauri-plugin-dialog` and `tauri-plugin-single-instance`, the latter without features (`deep-link` would bring another).

**A single instance** (final review, I-3): `tauri-plugin-single-instance` is registered first. If the app is already
open, the second run passes its arguments to it, gives it the right to come to the front and exits with code 0 before
creating the core; the first one (`bring_to_front`) takes its window out of minimized, shows it and gives it focus. On Windows it is a
named mutex and a `WM_COPYDATA` message to a hidden window, all keyed by the app's identifier
(`io.gitlab.kermitlab.configurator`): it adds no commands, permissions or network (`cargo tree -p configurator -e normal -i reqwest`
still prints nothing on Windows; on Linux it brings `zbus`, the local session bus). Checked with the debug `.exe`:
the second one exits in ~0.2 s and the first one stops being minimized.

**Rules for the interface:**

- **No raw HTML dumps** (`innerHTML`, `dangerouslySetInnerHTML`, `insertAdjacentHTML`...): the interface
  paints third-party strings (Steam game names, action names from imported CSVs, texts from the controller's
  log). Always as text.
- **`tauri dev` serves the page from the Vite server without the CSP** (Tauri only injects it into the pages it serves
  itself). The CSP has to be tested on a built `dist` (`npm run exe` in `ui/`, that is,
  `tauri build --no-bundle`), not in development. A plain `cargo build --release` is **not** enough for that: it does not enable
  `custom-protocol` (the Tauri CLI does) and that `.exe` would ask the Vite server for the page. The smoke test
  (`ui/tools/smoke.mjs`) checks the CSP in the real window of the `.exe` that comes out of `npm run exe`.
- **`tauri build` rewrites `src-tauri/Cargo.toml` if `tauri` or `tauri-build` do not carry the list of features** that
  it computes from `tauri.conf.json`. That is why they are already declared as `{ version = "2", features = [] }`: that way nothing changes when
  compiling. If one day the configuration asks for features (the tray, for example), the CLI adds them to the list; they are committed
  with the change, and `security::tauri_build_has_nothing_to_rewrite_in_the_manifest` says so.
