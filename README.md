# Quadstick Profile Editor

A desktop app to **create, edit, check and save game profiles** for the original QuadStick and derived devices: game
controllers you use with your mouth (sip and puff tubes, a lip sensor) and a joystick. You choose what each sip, puff,
the joystick and the lip do in each game, see the pressure live, try the changes on the controller before saving them,
and keep up to 5 profiles in the controller's memory.

It was written with Claude agents, in Rust + Tauri 2 + React.

**It is not an official QuadStick app**, and it is not affiliated with the QuadStick or its maker.

The profiles use the **QuadStick CSV format**. With this project's open-source controller the app talks over USB: it
tries the profile live, saves it in a slot and updates the firmware. With an original QuadStick it only reads and writes
the profile files (`.csv` and `.xlsx`), which are then copied to the QuadStick's drive.

It runs on Windows today. The interface is in English, Spanish and Catalan: it follows the system language, and it can
be changed in the app. A new language is one more catalog (how to add one: `app/ui/src/i18n/catalogs/README.md`). The
code is meant to build on Linux and macOS too, but that has never been tried: see
[Linux and macOS (untested)](#linux-and-macos-untested).

![Games: the profiles on the controller and the Steam games of the PC](docs/screenshots/01-games.png)

> ⚠️ **Status:** the screenshots were taken with the **simulated controller** (`--simulated --board rev05b`), not
> with a real one. Updating the controller's firmware from the app hasn't been tried on a real board yet.

## Download

On **Windows 10 or 11 (64-bit)**: download `qpe.exe` from the
[latest release](https://gitlab.com/kermitlab/quadstick-profile-editor/-/releases/permalink/latest) and run it. It is
a single file, with nothing to install. All it needs is Microsoft's WebView2, which Windows 11 and an up-to-date
Windows 10 already have.

The `.exe` isn't signed, so the first time Windows SmartScreen will say it “protected your PC”: click *More info* and
then *Run anyway*. Each release gives the file's SHA-256, to check that the download is the one published.

There is no installer and no automatic update: to update, download the new `qpe.exe` and replace the old one. Your
profiles are kept, because they are in your Documents folder, not next to the `.exe`.

## What it's for

A profile is a CSV file: each row says which **output** of the controller (a button, a stick direction, a key, a mode
change…) is triggered by which **gesture** (a soft or hard sip or puff on one of the tubes, the lip, the joystick, a
switch…). A profile can have several **modes**, and the controller switches between them with a gesture.

Writing those files by hand, in Excel or a text editor, is slow and easy to get wrong. With this app you:

- **make a profile per game**, starting from the Steam games installed on the PC or from “New profile”;
- **edit it visually**, on a drawing of the mouthpiece or of an Xbox controller, or **row by row** in a CSV sheet;
  both views are the same profile;
- **try it on the controller while you edit**, with the live pressure of each tube on screen;
- **get a review** of what the controller won't do as the profile says, before saving;
- **save it in one of the controller's 5 slots**; a long hard puff on the side tube switches slots;
- **import and export** QuadStick profiles (`.csv` and `.xlsx`), with a report of what this controller runs.

## How it works, step by step

### 1. Games

![Games](docs/screenshots/01-games.png)

The app opens on **Games**. At the top, **On the controller**: its 5 slots and the profile in each one. Below, the
**Steam games installed on the PC**, with their covers, and the **New profile** card for anything else. Clicking a
game opens its profile, or makes one if it doesn't have one yet. The bar on the left leads to the **Editor**,
**Advanced** (the sensors, joystick and auto-zero settings of the open profile) and **Controller**.

### 2. Create a profile

![The New profile dialog](docs/screenshots/02-new-profile.png)

**New profile** asks for a name, a platform (PC, PS5, Switch or Xbox) and, optionally, a cover image. Without an image,
the app looks for the game's cover among the installed Steam games and then on the Steam store.

### 3. The editor: the mouthpiece

![The editor on the mouthpiece drawing, with the live pressure](docs/screenshots/03-editor.png)

The new profile opens in the **Editor**, on the **mouthpiece** drawing. Each tube (left, center, right and side) has a
card with its four gestures (soft puff, hard puff, hard sip, soft sip) and the output each one triggers; below are the
joystick, the lip, the IN jack switches and the tube combinations. A row lights up while its gesture is being sent.
Under the drawing, **Live pressure** shows each tube in kPa and where the soft and hard levels are, and the two analog
sticks the game sees.

Above the drawing are the profile's **modes** (one tab each) with *Add mode*, *Rename*, *Duplicate* and *Remove*.

### 4. Give a button a gesture

![The Xbox controller drawing, with D-pad up still unassigned](docs/screenshots/04-xbox.png)

The **Xbox controller** drawing shows the controller as the game sees it, with the gesture that triggers each button
next to it; in a PS5 or Switch profile it is that console's controller (DualSense or Switch 2 Pro), with its own button
names. Clicking a button (here *D-pad up*, unassigned) opens its panel, with **Choose a gesture**:

![Choosing which gesture triggers D-pad up](docs/screenshots/05-gesture.png)

The dialog lists the gestures by tube, each with what it does now. Here, *soft puff on the center tube*, which is free:

![D-pad up now triggered by a soft puff on the center tube, and named “Horn”](docs/screenshots/06-assigned.png)

The button now shows its gesture, and you can add **what it does in the game** (“Horn”), which is shown on both
drawings. The bar at the top turns yellow: **unsaved changes, already being tried on the controller**. “Save” makes
them permanent; “Discard” goes back to the last saved state.

### 5. The CSV sheet

![The whole profile as a CSV sheet](docs/screenshots/07-sheet.png)

**CSV sheet** shows the same profile as the file holds it, one row per output: the output in column A, the function in
B and the gestures in C to J. Editing a cell changes the profile in the visual view too, and Ctrl+Z undoes from either
view. Rows can be inserted, deleted and moved, and copied and pasted with the Windows clipboard. A row the controller
is sending right now is marked with a pulse (row 33 here), and a row this controller doesn't run, with ⊘.

### 6. Review

![The review of the profile, with one serious finding](docs/screenshots/08-review.png)

**Review** lists what the controller won't do as the profile says, each finding with its mode, its row and why, and
**Go to it**. Here, a second mode, *Menus*, just added with *Add mode*: none of its gestures changes mode, so once the
controller gets there it can't leave it. A new profile has nothing to review.

### 7. Save it on the controller

![The profile saved on the controller, in slot 1](docs/screenshots/09-saved.png)

**Save** writes the profile to the PC and to the controller's memory. A profile with no slot goes to the first free
one; with the 5 slots taken, the app asks which one to replace. The notice reminds you of what the review found.

![Games, with the profile in slot 1](docs/screenshots/10-on-controller.png)

Back on **Games**, the profile is in slot 1, *In use*, and its card carries the slot number.

### 8. Import a QuadStick profile

![The import report of a two-mode profile](docs/screenshots/12-import-report.png)

**Import and export**, at the bottom of Games, opens a QuadStick profile (`.csv` or `.xlsx`). The app asks for the
profile's name, platform and cover, converts PlayStation output names to Xbox ones, and shows a **report**: mode by
mode, what this controller runs and what it doesn't, and why. The controller tries the imported profile at once; it
isn't saved until “Save”. The open profile can be exported as `.csv` or as `.xlsx` for Excel.

### 9. The controller

![The Controller screen: status, firmware, calibration and test bench](docs/screenshots/11-controller.png)

**Controller** shows the connected controller (board and firmware), **updates its firmware**, **calibrates** the
pressure sensors and the joystick, sets the LED brightness, and has a **test bench** to check that each tube, the lip,
the switches and the joystick respond. It also sets the slot-switching gesture (how long, and puff or sip). *Save the
controller's log* and *Diagnostics report* save to a file what's needed to ask for help; nothing is sent anywhere.

⚠️ **The firmware images are not in this repository.** In the original one the `.exe` carries the firmware of each
board and offers it when it is newer than the controller's; an `.exe` built from here, like the one in the releases,
carries none, so “Controller” only offers “Install from a file…” (a `.uf2`).

## Trying it without a controller

```powershell
qpe.exe --simulated                  # a simulated rev04b board (two tubes and the joystick)
qpe.exe --simulated --board rev05b   # a simulated rev05b board (four tubes, lip and joystick)
```

The simulated controller has a demo signal (slow sips and puffs on several tubes), so the pressure gauges and the
drawings move. The Steam games are still the real ones of the PC.

## Building from source

You need **Windows 10 or 11 (64-bit)**, [Rust](https://rustup.rs/) 1.98 or later with the Visual Studio build tools
(“Desktop development with C++”, MSVC), **Node 24** and **WebView2** (Windows 11 and an up-to-date Windows 10 already
have it).

```powershell
cd app\ui
npm ci                                   # the first time
npm run exe                              # = cd .. && tauri build --no-bundle
```

This produces `app\target\release\qpe.exe`, a single file you can copy and run without installing anything. The first
build takes 2 to 5 minutes. There is no installer, signature or automatic update, so Windows SmartScreen will warn the
first time it is opened. If the source folder is inside OneDrive, set `CARGO_TARGET_DIR` to a folder outside it
(`$env:CARGO_TARGET_DIR = 'C:\dev\qpe-target'`).

To work on the interface only, in a browser with made-up data: `npm run dev` in `app\ui`.

### Linux and macOS (untested)

⚠️ **Nobody has built or run the app on Linux or macOS yet.** The parts that differ from Windows have their own code,
and on 2026-12-11 `cargo check` passed for Linux and macOS on the crates that talk to the controller (`link`, `protocol`
and `simulator`). The rest (the core, the profiles and the Tauri window) hasn't been compiled there. If you try it,
please report what happens.

You need [Rust](https://rustup.rs/) 1.98 or later and **Node 24**, plus:

- **Linux:** Tauri's system libraries (WebKitGTK 4.1 and the rest:
  [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)), a C compiler, `pkg-config` and `libudev`, which the
  serial port library needs. On Debian or Ubuntu:

  ```sh
  sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev \
    libayatana-appindicator3-dev librsvg2-dev libudev-dev pkg-config
  ```

- **macOS:** the Xcode command line tools (`xcode-select --install`).

```sh
cd app/ui
npm ci
npm run exe
```

This should produce `app/target/release/qpe`, a bare program without an installer or a macOS `.app` bundle
(`--no-bundle`). What should be different from Windows:

- **Talking to the controller on Linux** needs access to its serial port: add your user to the `dialout` group (on
  Debian, Ubuntu and Fedora; `uucp` on Arch) and log in again.
- **Installing firmware from a file** looks for the controller's BOOTSEL drive in `/media` and `/run/media` on Linux
  (where the desktop mounts USB drives) and in `/Volumes` on macOS.
- **No network at all:** the search for game covers in the Steam store only exists on Windows (it uses WinHTTP).
- **Folders:** the profiles go in `configurator/Profiles` inside the system's Documents folder, and the app's data in
  `~/.local/share/io.gitlab.kermitlab.configurator` on Linux and
  `~/Library/Application Support/io.gitlab.kermitlab.configurator` on macOS.
- **“Credits and licenses”** lists the libraries of the Windows build: the generator
  (`app/ui/tools/third-party-notices.mjs`) is fixed to the Windows target.
- **`npm run smoke`** only works on Windows.

### Command-line options

| What | Option | Environment variable | Default |
|---|---|---|---|
| profiles folder | `--profiles <folder>` | `CONFIGURATOR_PROFILES` | `Documents\configurator\Profiles` |
| data folder (backups and `settings.json`) | `--data <folder>` | `CONFIGURATOR_DATA` | the app's folder in `%APPDATA%` |
| interface language (`en`, `es`, `ca`) | `--language <code>` | `CONFIGURATOR_LANGUAGE` | the one chosen in the app, or the system's |
| simulated controller | `--simulated` (with `--board rev05b`, that board) | — | — |
| no network at all (no cover search) | — | `CONFIGURATOR_NO_NETWORK=1` | — |

## Privacy and network

There is no telemetry, no account and no automatic update. The app uses the network for **one thing only**: when you
create a profile with no image and the game isn't installed, it asks the Steam store for the game's cover, sending only
the name you typed. `CONFIGURATOR_NO_NETWORK=1` turns that off, and on Linux and macOS that search doesn't exist.
`app/deny.toml` keeps HTTP and TLS crates out of the
build (the request goes through Windows' own WinHTTP), and the window's security policy doesn't let the interface
connect anywhere.

## Code layout

Everything is in `app/`:

| Folder | What it is |
|---|---|
| `crates/protocol` | the protocol with the controller (`PROTOCOL.md`) |
| `crates/link` | the USB serial link |
| `crates/simulator` | the simulated controller (`--simulated`) |
| `crates/profiles` | profiles: reading, writing, editing, the review, slots and import |
| `crates/games` | the Steam games of the PC and their covers |
| `crates/core` | the app's core, without Tauri: it puts everything together |
| `vendor/qcm-config` | the QuadStick format library, ported from the Quadstick Config Manager (MIT) |
| `src-tauri` | the thin Tauri layer (commands, events, background threads) |
| `ui` | the interface (React 19 + TypeScript + Vite + Tailwind); texts in `ui/src/i18n/catalogs/` |
| `ui/tools` | the smoke test that drives the real `.exe`, and other development tools |
| `protocol` | the protocol's capabilities and test cases, shared with the firmware |

## Tests

From `app\`:

```powershell
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd ui
npm test
npx tsc -b
npm run lint
npm run exe
npm run smoke              # drives the real .exe, with the simulated controller, for several minutes
```

`npm run smoke` starts the real `.exe` and drives it with real mouse and keyboard input through the whole flow (games,
editor, both drawings, sheet, saving, slots, import and export, firmware update, layout at several widths and scales),
always on temporary folders, and checks that no real user folder is touched.

The tests that need what this repository doesn't include are skipped with a warning: the firmware images (and the smoke
test's firmware update with them), and the controller firmware's source, against which some tests compare the keys and
limits the app uses.

## Developer documentation

Inside `app/`: [`README.md`](app/README.md) (building, using and testing it), [`ARCHITECTURE.md`](app/ARCHITECTURE.md),
[`PROTOCOL.md`](app/PROTOCOL.md) (the USB protocol with the controller), [`GLOSSARY.md`](app/GLOSSARY.md),
[`CREDITS.md`](app/CREDITS.md), and a `README.md` in several folders. They were written in the repository where the app
started, next to the controller's hardware and firmware, which are not included here; their mentions of `firmware/`,
`docs/` and `CLAUDE.md` point to that repository.

## Credits and license

The code is free software under the **GNU General Public License, version 3 or (at your option) any later version**
(GPL-3.0-or-later: [`LICENSE`](LICENSE), also in [`app/LICENSE`](app/LICENSE)). You can share it and change it, and a
changed version that you hand out has to stay open, under the same license. The app shows its notice and the license
first in *Credits and licenses*. What comes from elsewhere keeps its own license:

- `app/vendor/qcm-config` is ported from the **Quadstick Config Manager**, © 2025 Brizly, MIT license
  ([`app/vendor/qcm-config/LICENSE`](app/vendor/qcm-config/LICENSE)).
- The D-pad icons of “Controller” are by Mustofa Bayu, from The Noun Project: “Created by Mustofa Bayu from Noun
  Project”.
- The app's *Credits and licenses* dialog shows those notices and the license of every library built into the `.exe`.
