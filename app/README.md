# app: the controller configurator (Quadstick Profile Editor, `qpe.exe`)

Desktop application (Windows first) to configure the controller: choose what each puff, sip, the joystick and the lip does,
adjust the sensitivity while watching the pressure live (with the mouse, or typing the value with the keyboard; **it belongs to each game**: what a game does not define
comes from the controller's default value, which the interface does not edit separately), fine-tune the sensors, the joystick and the autozero in “Advanced”, and save the profile on the controller. Rust + Tauri 2 + React. Design and
acceptance criteria:
`docs/superpowers/specs/2026-10-25-app-configuracion-design.md`, in the original repository (not included here).
The protocol with the controller is in [`PROTOCOL.md`](PROTOCOL.md).

| Folder | What it is |
|---|---|
| `crates/` | the Rust core, without Tauri: `protocol`, `link` (serial port), `simulator` (simulated controller), `sheetfile` (the QuadStick profile format: CSV, `.xlsx`, name catalogue and validation), `profiles`, `games` (Steam) and `core` (ties it all together) |
| `src-tauri/` | the thin Tauri layer (`configurator`): commands, events and the background threads. [`README`](src-tauri/README.md) |
| `ui/` | the interface (React + Vite). [`README`](ui/README.md) |

## License

All the application's code is GPL-3.0-or-later; the libraries it uses and some images keep their license and
author (see Credits and licenses). The license text is in [`LICENSE`](LICENSE) and the details are in
[`CREDITS.md`](CREDITS.md); the app shows them in “Credits and licenses”, in the sidebar.

## Building the `.exe` (Windows 10 or 11, 64-bit)

For Linux and macOS, which nobody has tried yet, see “Linux and macOS (untested)” in the
[repository's README](../README.md#linux-and-macos-untested).

You need, once:

- **Rust 1.98 or later** (`rustup`; `rust-toolchain.toml` asks for the stable channel) and the **Visual Studio build
  tools** with “Desktop development with C++” (MSVC).
- **Node 24**.
- **WebView2**: it comes with Windows 11 and with an updated Windows 10. It is what draws the window; the `.exe` does not
  carry it inside.

```
cd app/ui
npm install                  # the first time
npm run exe                  # = cd .. && tauri build --no-bundle
```

The result is **`app/target/release/qpe.exe`**, a single file (about 10 MB) that opens with a
double click, with nothing to install. **The first time it takes 2 to 5 minutes**: it compiles 266 crates with LTO (`[profile.release]` in `Cargo.toml`; about 3 min on this PC with
the downloads already done; with an empty `cargo` cache they have to be downloaded first). After that, if only the app's code
changes, half a minute or a minute. `npm run exe` first builds the interface in `release` mode (`npm run build`, without the
mock-up or the made-up data) and embeds it.

- The Tauri CLI runs **from `app/`** (it looks for `src-tauri/` below it); that is why the script does
  `cd ..`. Unpackaged (`--no-bundle`, and `bundle.active` is `false`): there is no installer, no signing and no
  automatic update in v1 (§10 of the design). Windows SmartScreen will warn when it is opened.
- `target/`, `ui/node_modules/` and `ui/dist/` are in the `.gitignore`. **Better outside OneDrive**: if
  the repository lives in a synchronized folder, set `CARGO_TARGET_DIR` outside it.
- Plain `cargo build`, `cargo test` and `cargo clippy` (without `--workspace`) do not compile Tauri and do not
  need `ui/dist`: only the core. **`--workspace` does compile Tauri and needs `ui/dist`** (a placeholder
  `index.html` is enough; if it does not exist, `build.rs` fails with a message, in English, that says how to build it).

## Using it

- **With the real controller:** plug it in over USB (with the app open or closed) and open
  `qpe.exe`. It detects the controller by its VID:PID and says whether the firmware is the test one (it has to be
  updated) or one that understands the protocol.
- **Profiles by slots.** The controller stores up to 5 profiles, one per slot (`slots.csv`), and holding the side tube
  switches to the next one. “Games” shows at the top the “On the controller” row, with the 5 slots; each one opens a small menu to choose its profile (all yellow: the color
  is not chosen and the app always writes `FFD000`), and the games that are on the controller carry the number over their cover (since 2026-12-04 there is no “Profiles” screen); in “Controller”, the side-tube gesture; the Editor says the slot of the open profile and, with no profile open, the bar at the top of “Controller” and “Games”
  says the active slot. Profiles without a game are one more card in “Games” (with “No game”) and are still in the Editor; a search box above filters games and profiles by name. “Save” writes the profile and `slots.csv` in the same `commit`; a profile without a slot goes to the first
  free one and, with all 5 taken, the app asks which one to replace. With firmware that has no slots (no `hello.slots`) the app shows
  none of this and saves a single profile, as before. Protocol in [`PROTOCOL.md`](PROTOCOL.md) §3 “Switching profiles”.
- **Deleting a profile** (0.2.2): in “Profile details” (the pencil of its card), “Delete profile”. It asks first, and says if unsaved
  changes are lost. It removes the CSV, its index entry and its own cover, and leaves a copy in the backups folder. What the
  controller has in its slots is not touched; a game stays in the list, without a profile. Whatever is copied, moved or deleted from
  outside in the profiles folder shows on coming back to the window, without restarting the app.
- **Modes.** The Editor edits **all** the modes of the profile, with tabs “Mode N · name” (the arrow keys, Home and End move through them;
  the tab of the mode the controller is running says “On the controller”, and only when the controller is running this profile). The controller map
  lights up only on the tab of the controller's mode; on the others it is off, and a notice says where it is shown. A triangle marks the tab of
  a mode the controller does not run, that nothing leads to or that has no way out. Under the tabs, a line with “Add mode”
  (up to 16, with an optional name of 40 characters at most), “Duplicate”, “Rename” and “Remove” (a mode with rows asks for confirmation;
  “Discard” brings it back as long as it has not been saved; the only mode cannot be removed). To go from one mode to another there is a “Mode” category
  in the output selector: “Go to the next mode” (`increment_mode`) and “Go back to the previous mode” (`decrement_mode`). The
  sensitivity belongs to the whole profile, except what is changed in “Only in this mode”. **What is not done:** reordering the modes, or
  choosing their channel (USB or Bluetooth) outside the CSV sheet. A mode name with quotation marks also keeps them when exporting to `.xlsx` and importing
  again (since 2026-12-18: the `.xlsx` reader of `crates/sheetfile` decodes `&quot;`; the one before lost them).
- **Updating the firmware without buttons** (since 2026-11-20; ⚠️ **not tested on a board**). The app carries inside the
  `.exe` the v1 firmware of each board (`firmware/`, not included in this copy: a build from it carries none, and only
  “Install from a file…” works) and in “Controller” it shows the version and the partition (A or B)
  of the controller and “Update the firmware to …” **only if its own is newer**; “Install from a file…” chooses a `.uf2`
  (a firmware built after the app). With firmware 0.2.0 or later there is nothing to press (`bootsel`, and if the drive
  does not appear, the 1200-baud touch); with an earlier one or with the test one, the app asks you to hold BOOTSEL while
  plugging it in **once** and carries on by itself when the drive appears (it can be canceled while it waits). First it copies the files
  of the controller to `backups\before-firmware-update.<date>\`. It says whether the new firmware **stayed**, whether **the previous one came back**
  (it did not pass its self-test) or whether **no image boots** (the controller stays in BOOTSEL and can be reinstalled). A controller
  that shows up in BOOTSEL without a serial port appears as “A controller is waiting for its firmware”, with the board to choose (the app
  proposes the one of the last controller it saw). With `--simulated` the simulated controller has a fake bootrom (drive, A/B,
  test) and the update runs all the way through. Protocol in [`PROTOCOL.md`](PROTOCOL.md) §3 `bootsel`; flow in
  `crates/core/src/firmware.rs`.
- **Only one window at a time.** If the app is already open, opening it again does not open another: it brings the existing one
  to the front (and restores it if minimized) and the second one closes by itself, touching nothing (plugin `tauri-plugin-single-instance`).
  Two at once would overwrite each other's profile index. It applies to every way of opening it (`--simulated`, another folder…)
  and between the debug `.exe` and the production one, because they go by the app's identifier; that is why the smoke test
  is run with the app closed.
- **Without a controller:** `qpe.exe --simulated`. It starts a simulated rev04b controller (sensors 1 and 2,
  joystick, no lip) and the window title says “simulated controller”. So that the window is not
  flat, the simulated one carries a **demo signal**: a puff through the center tube (from 0 to
  1.2 kPa, every 4 s) and a slow sip through the left one (from 0 to −0.6 kPa, every 7 s), with smooth ramps;
  it stops when the window closes. The simulated controller is that of the current firmware, with the **5 profile slots** (`slots.csv`); with
  `--simulated --no-slots` it is that of the earlier firmware, with a single profile. With `--board rev05b` (or
  `--board=rev05b`) the simulated controller is the **rev05b**: the four sensors, the lip
  and the joystick, and the demo signal also moves a soft sip through the right tube (when the left one rests,
  so that it is not a combination), a soft puff through the side tube (soft: a strong, long one is the real controller's
  profile-change gesture) and the lip, up to 60 % of its travel. An unknown board is the rev04b, and the log
  says so (since 2026-11-14). In development: `cd ui && npm run dev:simulated` (`npm run dev:app` with the real controller; they serve the
  interface from Vite and **without the CSP**: the CSP is tested with the `.exe`).
- The games come from **your Steam** also with `--simulated` (the Steam reading is the real one).
- **Command line and environment variables** (for tests and shortcuts; the first two take precedence over what
  is chosen on screen):

  | What | Command line | Environment variable |
  |---|---|---|
  | profiles folder | `--profiles <path>` (or `--profiles=<path>`) | `CONFIGURATOR_PROFILES` |
  | data folder (backups and `settings.json`) | `--data <path>` (or `--data=<path>`) | `CONFIGURATOR_DATA` |
  | interface language (`en`, `es`) | `--language <code>` (or `--language=<code>`) | `CONFIGURATOR_LANGUAGE` |
  | simulated controller | `--simulated` | — |
  | the simulated controller of the earlier firmware (a single profile, no slots) | `--simulated --no-slots` | — |
  | the board of the simulated controller (`rev04b`, the usual one, or `rev05b`) | `--board <board>` (or `--board=<board>`), with the simulated controller | — |
  | a device that does not answer (**for tests only**) | — | `CONFIGURATOR_TEST_SILENT=1` |

  An empty value, or one made only of spaces, is ignored (and the next one is used); surrounding quotation marks are removed (in `cmd`,
  `set X="C:\a folder"` keeps them); a relative path is understood from where the app was launched. An option with no path
  is ignored and the log warns about it.

  **Language.** The first one that is valid wins: `--language`, `CONFIGURATOR_LANGUAGE`, the one chosen in the selector in the sidebar
  (saved in `settings.json`), the system's and, if the app does not have it, English. An unknown code is ignored (and the
  log warns about it). The window log and the diagnostics report are **always in English**. How to add a
  language: `ui/src/i18n/catalogs/README.md`.

  `CONFIGURATOR_TEST_SILENT=1` (only that value) replaces the serial port with something that **looks like a plugged-in controller and
  never answers**; the window title says “test controller that doesn’t respond”. It is for checking with the real `.exe`
  that the window does not get stuck waiting for such a device (see “Opening the controller does not freeze the window”). It **does not
  open any real port**, so it cannot write anything to a controller; that is why the `.exe` that is delivered accepts it too
  (the smoke test has to test the same program), just like `--simulated`.

### What it does with each controller (2026-11-15)

**The app decides nothing by the name of the board.** It looks for the serial port by the controller's USB identifier
(`1209:0001`, the same on the rev04b and the rev05b), sends it `hello` and goes by what it answers: `proto`, what it has
mounted (`fitted`) and whether it has slots (`slots`). `hello.board` is only shown (in “Controller” and in the status line,
next to the firmware). “Controller” also shows “Update date”: when the running B was installed, read from the controller's
log (its last `B_UPDATED`), not the build date (`built`). With a bench test image (`…-test-…`) it says
“Not known”: its log points one version below its `hello.fw`. The state is `ControllerState` (`crates/core/src/types.rs`).

| What it finds | What it says | Does it write to it? |
|---|---|---|
| Nothing | “No controller connected”. The controller's controls are disabled; profiles are edited, saved on the PC and exported all the same | — |
| A controller with v1 firmware (`proto` 1) | connected: board, firmware and update date | **yes** |
| A controller with the old bench firmware (it answers `hello` with `{"ok":0,"err":"cmd"}` without `id`, and `ping` with `pong`; PROTOCOL §8) | “This controller has the test firmware and needs an update” | no |
| A controller with another `proto` (0 if it does not speak the protocol) | “This controller and the app can’t work together” | no |
| A controller whose port cannot be opened (`NotFound` from `serialport`: another program has it open) | “the controller is plugged in (COMx), but another program has its port open” | no; it retries by itself |
| Something with that USB identifier that does not answer | error; it retries every ~7 s without freezing the window | no |
| No controller port, but a BOOTSEL drive (`INFO_UF2.TXT` with `Board-ID: RP2350`) | “A controller is waiting for its firmware”: it is installed from “Controller”, choosing the board | only the firmware |
| An original QuadStick (`16D0:092B`, `092C` or `092E`, its modes 0, 2 and 6) | “This is an original QuadStick”: it does not configure it | no |

- **The original QuadStick is only looked for if none of ours is present**, in the list of USB devices (`nusb`),
  without opening it. In the modes that borrow the identifier of Sony, Microsoft, Nintendo or HORI it cannot be told apart from
  those controllers and it is not recognized.
- ⚠️ **With two of ours plugged in it connects to the first one by port name** (`find_controllers` sorts them),
  with no way to choose.

**rev04b and rev05b.** What changes is `fitted`:

| | sensors | lip | joystick |
|---|---|---|---|
| rev04b | 1 and 2 | no | yes |
| rev05b | all 4 | yes | yes |

What is not mounted shows as “Not mounted” in the pressure bars and in the test bench, grayed out in the Editor and in
the controller map (“Not mounted on this controller”), and the import report says so (“sensor 3 not mounted”, “lip sensor not
mounted”, “joystick not mounted”). **Those rows are not removed**: they are saved in the profile and go to the controller, which does not measure them; the
same profile works on both boards. With no controller connected, the `fitted` of the last one seen applies, and if none has been
seen, everything is mounted (`ALL_FITTED`), so as not to say “not mounted” about a controller that is not known.

The preference settings are shown on both boards: on the rev04b the volume does nothing (it has no buzzer) and
neither do those of the lip.

**Slots.** With `hello.slots` (5 in the current firmware), everything in “Profiles by slots” above. Without it (earlier
firmware), no slots: a single profile, and saving another asks for confirmation because it replaces the one that was there. If
`status.factory` says the controller is running its factory profile, the notice “The controller is using the factory profile” appears.

⚠️ **What the app does not know about the firmware.**
- **Which exact v1 firmware it is.** The list of capabilities is fixed by the protocol version and does not travel over the cable
  (PROTOCOL §7), so with an old v1 the app takes for good rows that this firmware skips: tube
  combinations, the mouse and the keyboard (in the firmware since 2026-11-07) and the preferences set per mode (since
  2026-11-13).
- **The 58 settings of “Advanced”** (`psN.*`, `joy.*`, `az.*`) are saved in the profile, but the v1 firmware does not read them:
  it keeps using the sensitivity (the game's or the controller's) or the factory ones, and the screen warns about it (“The connected
  controller doesn’t apply these settings yet”). The ones it does read are in `KEYS_READ_BY_CONTROLLER_V1`
  (`crates/profiles/src/advanced.rs`).

### Opening the controller does not freeze the window

With something plugged in that has the controller's USB identifier and does not speak its protocol (or with a half-open port),
each attempt to connect waits 2 s for `hello`, and it repeats every ~7 s. If that were done with the core's lock
held, **every command from the window would wait just as long** and the app would look hung (“it keeps spinning”). That is why
the once-a-second polling goes in three steps (`Core::start_polling` → `ConnectionAttempt::run` →
`Core::finish_polling`): the lock is held only to decide and to adopt the result, and **the wait for the controller
(finding the port, opening it, `hello`, `ls`, reading files) happens without it**. `Core::poll` joins them for whoever holds the
core exclusively (the tests). Details in [`src-tauri/README.md`](src-tauri/README.md).

## Where it leaves things

| What | Where |
|---|---|
| Profiles (QuadStick `.csv`) and their `index.json` index | **the profiles folder** (below). By default `Documentos\configurator\Profiles\` (the Documents folder the system gives: it may be in OneDrive). They open with Excel or a text editor. The index is **version 2**: one entry per profile, with or without a game, with the name shown, the platform (`pc`, `ps5`, `switch` or `xbox`) and whether it has its own cover (notice below) |
| The profiles' own covers | **`covers\` inside the profiles folder**, next to `index.json`: a copy of the chosen image, named after the profile (`covers\Mario_Kart.png` for `Mario_Kart.csv`). They travel with the folder: to save or move the profiles you have to copy the whole folder, with `covers\` and `index.json`, not just the `.csv` files |
| Each game's advanced settings (sensors, joystick and autozero) | **inside the profile's CSV**, as `name,value` rows of its `Preferences` sheet (there is no separate file or separate copy). They are created when the first own value is saved and removed when the last one is reset. If the controller saves the profile and the PC cannot be written to, the app warns in the log and tries again when saving, when reconnecting and when closing (and with “Retry the copy”) |
| Backups of what was on the controller before writing to it, and of the profiles you delete | `%APPDATA%\io.gitlab.kermitlab.configurator\backups\` (the data folder); a deleted profile is kept as `<name>.deleted.<date>.csv`, with its cover next to it |
| What the app remembers (the profiles folder you chose) | `settings.json` in the data folder: `{"version":1,"profiles_folder":"<path>"\|null,"language":"<code>","last_platform":"<platform>"}` (`language` only if one was chosen; `last_platform`, the last platform chosen when creating or importing a profile or when changing it in its details, which the next one starts with) |
| Log of what the app does | only in the window (“Show the log”, the last 200 lines): **it is not written to disk** |
| Diagnostics report | wherever you save it (“Diagnostics report”); it is not sent anywhere |

**A version 2 index is not opened by an earlier app.** An app from before the profile details (which only reads
version 1) does not read a version 2 `index.json`: it gives an error and does not touch it, so as not to rewrite it without the names,
platforms and covers. This app does the same with an index of a future version, or a version 2 one with a field or a
platform it does not know. ⚠️ **Two PCs that share the folder (through OneDrive, for example) need the same version of
the app**: as soon as the new one changes something, the index goes to version 2 and the old one stops reading it. A version 1
folder is read (each game as a PC profile without its own cover) and is written as version 2 with the first change.

**Earlier names (until 2026-11-12 the app saved with Spanish names).** Nothing is lost when updating:
- an earlier installation keeps its `Documentos\configurador\Perfiles\` as the default folder as long as the
  new one does not exist (the profiles are not moved);
- an `indice.json` is read and written as `index.json`, and an `ajustes.json` as `settings.json` (the old ones stay
  where they were);
- the `copias\` folder is renamed `backups\`;
- the earlier data folder, `%APPDATA%\io.gitlab.kermitlab.configurador\`, is copied to the new one if that does not
  exist (with `--data` or `CONFIGURATOR_DATA` nothing is copied).

This is done by `src-tauri/src/paths.rs` (module `legacy`), `crates/core/src/folder.rs` and `crates/profiles/src/store.rs`.

### The profiles folder is a setting

It is changed in **Games → Import and export → Profiles folder → “Change folder…”** (the system's folder dialog), and
the app remembers it in `settings.json`. The screen shows the whole path and where it comes from. Order of decision, the first
one present wins:

| # | Where from | The screen says | Can it be changed from the screen? |
|---|---|---|---|
| 1 | `--profiles <path>` | “Set when the app is opened, by whoever installed it” | no: the button is disabled and explains why |
| 2 | variable `CONFIGURATOR_PROFILES` | “Set when the app is opened, by whoever installed it” | no |
| 3 | `settings.json` (the one you chose) | “Chosen in the app” | yes |
| 4 | `Documentos\configurator\Profiles` (or the `configurador\Perfiles` of an earlier installation) | “Factory folder” | yes |

- **The profiles in the previous folder are neither moved nor deleted**: each folder has its own `index.json`, and the
  screen reminds you of it. Going back to the previous one recovers them.
- Changing it closes the open profile, so there must be no unsaved changes (if there are, the button is disabled and
  says so). The folder has to be on a disk of the PC (no `\\server\…` for now), it is created if it does not exist, it is
  checked that it can be written to (with a test file that is deleted) and it cannot be inside the backups
  folder.
- A `settings.json` that cannot be read (broken, empty, from another version) is **ignored and not touched**: it is not overwritten
  with the default values until the folder is changed. A warning goes to the log **and into the section itself**
  (“The saved folder choice couldn’t be read (the settings file is damaged or from another version); the factory folder is used instead”). The same if the saved path is not valid (relative, a network path, with `:` where it does not belong): it is not used, and the section says
  which it was and why. If `--profiles` or the variable override a saved choice that is valid, the section also
  says so (“The saved choice is …; it isn’t used now because whoever installed the app set another folder”). The warning goes away when
  another folder is chosen.
- **With an interrupted “Save” that is unresolved the folder is not changed** (it is resolved when the controller is connected again, writing
  to the folder of that moment: with another folder the profile would end up in the wrong place). The screen gives the error
  “a save was interrupted and it isn’t known yet whether the controller completed it…”; it is enough to connect the controller again.
- To save in `Quad\Perfiles` (for example): “Change folder…” and choose that folder once.

### The network

**The app uses the network for one thing only: the cover of a new profile** (requested by the owner on 2026-12-09). When creating a
profile without a game (“New profile” in Games) without choosing an image, the core looks for the cover of the game it names
(`core::cover_search`, `games::store`):

1. among the installed games, in the PC's Steam cache: no network;
2. if it is not there, in the Steam store: a search to `store.steampowered.com/api/storesearch/` with the name that was typed
   (in English and in the US store, the same for everyone) and, if a game has that name (the whole name or what comes before the
   subtitle: “Hades” is not “Hades II”), its image from `shared.steamstatic.com`, the vertical one or, failing that, the header one.

Nothing else: no other request, nothing about the user apart from that name, no cookies or authentication (turned off). It is done
by **WinHTTP**, the Windows client (with its TLS and its proxy), so no HTTP or TLS crate comes in: `deny.toml` still
bans them. It waits without the core's lock, 8 s at most; with no network, no answer or no game with that name, the profile
is created without a cover, as before and without an error. With a chosen image nothing is looked up. **`CONFIGURATOR_NO_NETWORK=1` turns it off**
(only the installed games are looked at): the smoke test always sets it, and the core's tests use a fake store.

The interface opens no connections: it only talks to the core (`ipc.localhost`), the window's CSP does not allow requesting anything from another
site, and the smoke test checks it in the page with DevTools (“no request to a site other than the app itself”).

What does go out to the Internet on its own is **the WebView2 engine** that draws the window (the Microsoft Edge one that comes with
Windows): it has its own background network, which is not the app's code and which the page does not see. To reduce it, the window starts with
`--disable-background-networking --disable-component-update --disable-domain-reliability --no-pings` (`additionalBrowserArgs`
in `src-tauri/tauri.conf.json`, together with the two arguments Tauri already set by default and which have to be
repeated when others are set). Measured on 2026-10-31 with the `.exe` and the simulated controller, six times before and six after (at rest for 60 to 90 s, with
the smoke test's debugging port and with the smoke test using the app for a minute): TCP connections of the WebView2 processes of that
run, without the local ones.

| Who | Before | After |
|---|---|---|
| The WebView2 network service: Microsoft (`150.171.27.11` and `150.171.28.11`, port 443) and Akamai (`2.20.253.93`, `95.100.109.75` and `95.100.109.91`, port 80), and some UDP socket | in 4 of 6 | **in none** |
| The main WebView2 process: two connections to Microsoft (`52.97.117.x` or `52.98.248-250.x`, port 443) | in 5 of 6 | **still there, in 4 of 6** |

The second one is not removed by any of those arguments: it comes from the browser's main process, not from its network service, and
it has not been identified what it is (those addresses have no reverse name). The app sends it nothing and nothing else has been added
blindly to cover it up.

## Testing

From `app/`:

```
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings   # --workspace compiles Tauri: it needs ui/dist
cargo test --workspace         # the Tauri tests use a simulated app, with no window (they also need ui/dist)
cargo deny check               # licenses, security advisories (RustSec), bans and sources
cd ui
npm test                       # Vitest + Testing Library + axe
npx tsc -b
npm run lint                   # oxlint
```

**Smoke test of the real window** (`ui/tools/smoke.mjs`; it needs the compiled `.exe`;
it opens the window and drives it with real mouse clicks through the WebView2 DevTools protocol, on a
free debugging port chosen at random and after checking that the page is the app's, `tauri.localhost`):

```
cd ui
npm run smoke -- --captures <folder outside the repository> [--games 8]    # with --simulated
npm run smoke -- --real --captures <folder>                                # with the board plugged in
npm run smoke -- --only layout|map|keyboard|dialogs|folder|notices|silent|block|advanced|sensitivity|slots|details|rev05b|english|modes|review|firmware|migration|restore|sheet --captures <folder>   # a single stretch
```

⚠️ `--only sheet` copies and pastes with the Windows clipboard, which it drives with **Windows PowerShell** (`powershell`, not `pwsh`):
it needs an open **desktop session**. Without one (a service, a scheduled task or an SSH session) that part fails.

It goes through the screens, the Steam games, opening one (the block at the top of the editor says which profile the
controller is running and “Try this profile on the controller” sends it without saving), choosing a gesture, saving (with the confirmation
if the controller already has another profile), the log with 60 lines, the timings of each step, importing and
exporting with the **system dialogs** (`dialog.ps1`, through UI Automation: no keys or focus),
importing real public QuadStick profiles (if they are in
`%LOCALAPPDATA%\quad-build\perfiles-terceros\`, outside git), **the layout at 5 widths (600, 700, 900, 1100,
1400 px) × 3 scales (100, 125 and 150 %)** with `Emulation.setDeviceMetricsOverride`
(`layout.mjs`: it measures with `getBoundingClientRect` and `scrollWidth`, not with jsdom, that no text overlaps, gets
cut off or spills out of its card; it leaves the table in `layout.json`; the window does not go below 900 px wide, the
sizes of 600 and 700 are only to see the margin), the change of the profiles folder with the system's folder dialog
(a **second run** of the app, because with `--profiles` the folder is fixed; there as well, the notice
“Profiles will be saved in …” with a long path without spaces, at the 5 widths: the text wraps and the close
button is visible), what the folder section says about a saved choice that cannot be used (damaged settings, or
covered by `--profiles`: the **third and fourth runs**, both with a temporary `--profiles`), **a device that does not
answer** (the **fifth run**, with `CONFIGURATOR_TEST_SILENT=1`: for 11 s
the app is asked, without stopping and by the same route as the interface, for the state, the changes, the list of games and to open a
game —no command takes more than 200 ms while it tries to connect with something mute— and afterwards “Games” is entered and a game is opened
with real clicks), the “where the profile is” block with respect to the controller (the **sixth run**, `--only block`:
a temporary profiles folder with a game with a very long name already in the index, saved on the controller; when another
profile is opened the block says the controller uses that one, with its full name, and the drawing lights up the “A” of the controller's profile until
“Try this profile on the controller” is pressed; the block is measured at 5 widths × 3 scales), **the controller map** (in the main tour: 25 named buttons, the photo loaded without violating the CSP, the simulated pressure light with its thick green line, holding a button down with the real mouse, Tab in reading order with its ring, and Enter; with `--only map`, in addition, its layout at 8 widths × 3 scales with the new profile and with the empty one, and captures in light and dark), the **sensitivity of each game** (`--only
sensitivity`: opening a profile, typing a threshold with the keyboard —a single command—, “From this game” and its “Reset” with Enter and the
focus in the field, saving and another game seeing “From the controller” and not the first one's value, that the block is called “Sensitivity” and has no
scope selector (inside a game the sensitivity is the game's), that the first game keeps its own, a
profile with rows that are not valid, an imported one that brings its sensitivity, and the block at 900-1600 px; and, in the main tour, that the
Editor at 900-1600 px has the 9 sliders of the block at 120 px or more), the **profile slots** (`--only slots`, which together with `--only details`
are the only runs with the simulated controller of the current firmware; all the others carry `--no-slots`, because they test the single-profile flow: a new
profile says “No slot” in the Editor header and when saved goes to slot 1 without asking, a second one to slot 2; in “Controller”,
the side-tube gesture card, without the “On the controller” row; in “Games”, the 5 slots with the active one, the number on the covers, the slot menu with “Try on the controller” and Esc, without a
color selector), the **profile details** (`--only details`: “New profile” with a name, Switch and a PNG cover written
to a temporary folder, the slot and platform corners on its card, slot 3, changing the name and the cover from
the pencil without the slot bar being left pending, and the dialog and the card at 1100 and 900 px and with large text), the **simulated rev05b** (`--only rev05b`: “Controller” says the board, the test bench has the four tubes
and the lip mounted, and the demo signal presses the lip and makes the right tube sip and the side one puff), **all the modes of a profile** (`--only modes`: a two-mode profile with two tabs, changing mode with clicks and with the arrow keys, changing a gesture of mode 2, trying it on the controller and seeing “On the controller” on tab 2, adding, renaming and removing a mode, the tabs at 900, 1100 and 1400 px, saving and reading the CSV from disk, and in a second run mode 2 as it was left), the **Editor's CSV sheet** (`--only sheet`: “CSV sheet” shows the sheets as tabs with the A to L grid and the file-name cell locked; a cell changed in the sheet is seen in the drawing and a gesture changed in the drawing is seen in the sheet; Ctrl+Z in the sheet undoes what was done in the drawing and in the visual view what was done in the sheet, because the history is one; “Add another output” leaves two rows for one gesture; a setting of “Only in this mode” is its row in the sheet; an `ir_play` row and a mode with channel `bluetooth` written in the sheet come out marked as something this controller does not run, also in the visual view, and “Edit in the sheet” of a sequence returns to its row; and copy and paste with the real keys and the Windows clipboard: Ctrl+C of a cell and Ctrl+V of a 2 × 2 block in a single edit, which one Ctrl+Z reverts; the text the clipboard had is restored at the end) and the warning when
closing with changes. It checks that there are no console errors, no CSP violations and no requests to other sites.

**Isolation: the test never touches your things.** It ALWAYS starts the app with `--profiles <new temporary folder>
--data <new temporary folder>` (they are deleted at the end; `--keep` leaves them and says where), and at the end it checks,
read-only (list, sizes and dates), that **`Documentos\configurator`, `Documentos\configurador` (the earlier one) and
`%APPDATA%\io.gitlab.kermitlab.configurator` are as they were** (and that they do not exist now if they did not exist before). The second
run does not carry `--profiles`: it starts from a `settings.json` that the test itself writes in its temporary data folder, which points to another temporary folder.
With `--real` it only looks (the app, on its own, sends `hello` and `ping` to a test firmware) and saves or
exports nothing; if the notice that appears is not the test firmware's, **it stops before touching anything** (with firmware that
understands the protocol, editing would try the changes on the controller).

What cannot be automated and a person has to check:

- **Real Excel:** open the exported `.xlsx` in Excel, change a cell in column A, save it
  as “CSV (semicolon delimited)” and import it. The smoke test imitates Excel's CSV with
  `;`, it does not use Excel.
- **Playing:** that the game sees an Xbox controller and that the puff and the sip do what the profile says
  (criterion 5 of the design; today the bench does not present XInput).
- **Unplugging and plugging back in** the controller with the app open, and that the profile is still there.
- **The look:** light and dark, at 1100 × 760 and at 900 × 600, with the PC's screen scale.
