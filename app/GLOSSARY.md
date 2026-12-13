# Glossary

**The code is in English** since 2026-11-12: file and module names, identifiers (types, functions, fields), serialized
names, command-line options, environment variables, file names on disk and comments. Before that date the identifiers
were Spanish; the old names survive only where the app still reads files written by an older version (see “Earlier
names” in [`README.md`](README.md)) and in the rename tables below. **User-facing strings are translated**: the
interface has one catalog per language (`ui/src/i18n/catalogs/`), **English is the source** and Spanish is a
translation; the catalog keys are English. The log and the diagnostics report are always in English. **The documents of
`app/` (`*.md`) were originally written in Spanish**, with today's names. This file maps the Spanish vocabulary of
those documents and of the Spanish interface to the names in the code.

Read it together with [`ARCHITECTURE.md`](ARCHITECTURE.md) (architecture map) and
[`PROTOCOL.md`](PROTOCOL.md) (the wire protocol between the app and the controller).

## 1. What the product is

| Term | Spanish | Meaning |
|---|---|---|
| **Controller** | *mando* | The adaptive game controller (a QuadStick-compatible device): sip/puff pressure sensors, a joystick and a lip sensor. Plugged in by USB, it appears as a serial port **and** as a gamepad. The app configures it. |
| **Sip / puff** | *sorbo / soplo* | Inhaling / exhaling through a mouthpiece. Each is a distinct input. |
| **Tube** | *tubo* | One mouthpiece channel with its own pressure sensor. `PS1` = left, `PS2` = center, `PS3` = right, `PS4` = side tube. The user knows the *tube*; `PSn` is the board's name and only appears where the board matters. |
| **Soft / hard threshold** | *umbral suave / fuerte* | Two pressure levels per direction (percent of the sensor's full scale). Crossing *soft* gives level ±1, crossing *hard* gives ±2. |
| **Release** | *suelta* | Level at which an input is released again (the firmware derives it as half of *soft*). |
| **Lip sensor** | *labio* | Position sensor (a linear potentiometer) read as an analogue value. |
| **Gamepad outputs** | *salidas* | What the controller sends to the game: the buttons, triggers, d-pad and stick directions of an Xbox controller (25 outputs; no mouse or keyboard outputs in v1). The catalogue is in `protocol/capabilities_v1.json`. A profile written with PlayStation names is converted to the Xbox ones on request. |
| **Entry / input** | *entrada* | A physical thing the user does (`mp_left_sip`, `mp_center_puff_soft`, …). A profile maps inputs to outputs. |
| **Side-tube gesture / switch gesture** | *gesto de cambio* | A long hold on the side tube that moves to the next profile slot. |
| **Bench firmware** | *firmware de banco* | Early test firmware that speaks a different, older protocol (see `PROTOCOL.md` §8). It shares the USB id `1209:0001` with the v1 firmware, so the app tells them apart by the answer to `hello`; it warns that the firmware must be updated and writes nothing to it. |

## 2. Profiles and settings

| Term | Spanish | Meaning |
|---|---|---|
| **Profile** | *perfil* | One CSV file in QuadStick's format: sheets such as `Profile` (the input → output rows) and `Preferences` (setting rows). One profile per game. |
| **Profiles folder** | *carpeta de perfiles* | Where the PC keeps the profile CSVs (plus `index.json`, backups in `backups/`). |
| **`prefs.csv`** | | The controller's *general* defaults, stored in the controller for all games. Reserved file name. |
| **Slot** | *ranura* | The controller stores up to 5 profiles, one per slot; `slots.csv` (reserved) says which game is in which slot. |
| **Sensitivity** | *sensibilidad* | The six threshold preferences (`sip_puff_threshold_soft`, `sip_puff_threshold`, …). **Per game**: a row in the profile's `Preferences` sheet overrides the controller's default. |
| **Advanced settings** | *ajustes avanzados* | Fine sensor/joystick/auto-zero parameters (`psN.puff.soft`, `joy.*`, …) stored as rows in the profile's `Preferences` sheet. |
| **Origin of a value** | *origen* (`Origin`) | Where an effective value comes from, in precedence order: **own** (*propio*, a row in this profile) → **general** (*general*, from `prefs.csv`) → **factory** (*de fábrica*, what the firmware applies when nothing is set). The UI says *De este juego* / *Del mando* / *De fábrica*. |
| **Factory profile** | *perfil de fábrica* | What the controller runs when its flash holds no usable profile. |
| **Canonical form** | *forma canónica* | The normalised spelling of the app's rows (lower-case names, dot decimals, no `%`, yes/no as 1/0, last duplicate wins) applied when a profile is opened or imported. |

## 3. Talking to the controller

| Term | Spanish | Meaning |
|---|---|---|
| **Link / session** | *enlace / sesión* | The serial connection and the request/response layer on top of it (`link` crate, `Session`). |
| **`hello`** | | First message of the protocol: the controller reports firmware, board, capabilities and what is mounted. |
| **Polling** | *sondeo* | Once a second the app looks for the controller (connect, disconnect, events). |
| **Telemetry** | *telemetría* | Live pressure levels at ~30 Hz, shown as bars. |
| **Live test** | *probar en vivo* | Every edit is sent to the controller right away so it *executes* what you see. |
| **Staged / provisional** | *provisional* | Sent with `stage_begin → stage_data → stage_end`; it only lives in RAM. `revert`, unplugging or a DTR edge throws it away. |
| **Commit** | | **Not git.** The protocol command that atomically writes the staged files to the controller's flash. |
| **Save** | *guardar* | `commit` on the controller first, and only if the controller confirms, write the PC copy. |
| **PC copy behind / stale** | *copia del PC atrasada / desfasada* | The controller saved but the PC file could not be written; it is retried later and a persistent warning is shown. |
| **Discard / revert** | *descartar / revertir* | Throw away unsaved changes and return the controller to the last saved state. |
| **Capabilities** | *capacidades* | The catalogue of outputs/inputs a firmware supports; the app validates profiles against it. |
| **Simulator** | *simulador* | An in-process fake controller: the reference implementation of the protocol, used by the tests and `--simulated`. |
| **Demo (mock)** | *maqueta / demo* | An in-memory `Api` that lets the UI run in a plain browser, without Tauri or a controller. |

## 4. Architecture names

| Name | Old (Spanish) name | What it is |
|---|---|---|
| `protocol` crate | `protocolo` | Message types and codec for the line-based JSON protocol v1. No I/O. |
| `link` crate | `enlace` | Serial port detection (`detection`), `Session` (`session`), `transport`. |
| `profiles` crate | `perfiles` | Profile store (`ProfileStore`), editing model (`Editing`), CSV/xlsx import and export, sensitivity, advanced settings. |
| `games` crate | `juegos` | Steam game detection and cover art. |
| `simulator` crate | `simulador` | The fake controller. |
| `core` crate (package `app-core`), type `Core` | `nucleo`, `Nucleo` | The app's logic and state machine, without Tauri. |
| `src-tauri` (package `configurator`) | `configurador` | Thin shell: one `Mutex<Core>`, one blocking thread per command. |
| `ui/` | | React + TypeScript front end. `src/i18n/` holds **all** user-facing text: `catalogs/en.ts` (source), `catalogs/es.ts`, the registry `languages.ts`. |

### Rust module renames

| Old | New | | Old | New |
|---|---|---|---|---|
| `avanzado` | `advanced` | | `mando` | `controller` |
| `carpeta` | `folder` | | `mensajes` | `messages` |
| `conector` | `connector` | | `nombres` | `names` |
| `deteccion` | `detection` | | `orden` | `command` |
| `diagnostico` | `diagnostics` | | `ordenes` | `commands` |
| `edicion` | `editing` | | `ranuras` | `slots` |
| `en_el_mando` | `on_controller` | | `registro` | `log` |
| `estado` | `state` | | `rutas` | `paths` |
| `eventos` | `events` | | `sensibilidad` | `sensitivity` |
| `ficheros` | `files` | | `sesion` | `session` |
| `formato` | `format` | | `telemetria` | `telemetry` |
| `funciones` | `functions` | | `texto` | `text` |
| `guardar` | `save` | | `tipos` | `types` |
| `hilos` | `threads` | | `transporte` | `transport` |
| `importar` | `importer` (module) | | `tubos` | `tubes` |

### UI folder renames

`componentes` → `components`, `logica` → `logic`, `pantallas` → `screens`, `pruebas` → `tests`,
`textos` → `texts`, `herramientas` → `tools`, `generado` → `generated`.

React components were renamed together with their files (for example `BarraCambios` in `BarraCambios.tsx` →
`ChangesBar` in `ChangesBar.tsx`).

## 5. Common identifiers

| Identifier | Meaning |
|---|---|
| `ControllerState` | State of the controller: `Searching`, `Connected`, `BenchFirmware`, `Incompatible`, `OriginalQuadStick`, `Error`. |
| `SaveOutcome` | Result of save: `Done`, `NoController`, `SavedOnPc` (saved on the PC only, without the controller: `save_on_pc`), `NeedsConfirmation` (asks to confirm a replacement), `SavedWithoutPcCopy`, … |
| `NeedsConfirmation { replaces, reason }` | The save would overwrite something (another game's profile, another version of this one, or `prefs.csv`); `replaces` says what and `reason` (`ConfirmReason`) why. |
| `SaveOutcome::NeedsSlot` | All 5 slots are taken by other profiles; the user must choose one. |
| `hasChanges`, `pcCopyStale`, `base` | UI state: unsaved changes, stale PC copy, the last saved view. |
| `Origin::{Own, General, Factory}` | See *Origin of a value*. |
| `Capabilities`, `Fitted` | Capabilities, and which sensors/lip sensor are mounted. |
| `Core::{save, try_on_controller, advanced, poll}` | save, live-test the open profile, advanced settings, one polling pass. |
| *perfil abierto* (UI term) | The profile currently being edited. |

## 6. Conventions

- **Neutral address.** User-facing Spanish avoids *tú*/*usted*: it uses the bare imperative («Guarda…»), never *te*, *tu* or *puedes*. Tests (`ui/src/i18n/rules/es.test.ts`; `rules/en.test.ts` for the English rules) enforce it; Rust writes no Spanish (`crates/core/tests/english_in_rust.rs`).
- **User text lives in the catalogs.** `ui/src/i18n/catalogs/<code>.ts`, read with `useTexts()`; a test fails if a component writes visible text inline. Adding a language or a text: `ui/src/i18n/catalogs/README.md`.
- **Rust sends codes, not sentences.** What reaches the screen is a code plus parameters (`ProblemCode`, `ErrorCause`, `FrameReason`…) and the interface writes the sentence in the active language. What Rust writes itself (log, diagnostics report, `CoreError.text`, the `Description` column of the CSV) is English.
- **Catalog keys.** The catalog was renamed from Spanish to English keys with `ui/tools/i18n-keys.json` (old path → new path; for example `avisoMando…` → `controllerNotice…`, `app.idioma` → `app.language`). That table is the glossary of old keys; `stayBehind` records the keys left as they were in that pass because they mirrored Rust identifiers that were still Spanish then (`estadoCorto.Buscando`); those went to English with the code (`shortStatus.searching`). The renaming tool `tools/i18n-rename.mjs` is already applied: it is not run again.
- **Generated types.** Everything crossing the Rust ↔ TypeScript boundary lives in `ui/src/api/generated/` and is produced by `ts-rs` when the `core` crate's tests run (`TS_RS_EXPORT_DIR`, set in `app/.cargo/config.toml`). Never edit by hand.
- **Ticket ids** (`R48`, `G-05`, `M-3`, `H-arq`, …) that survive in old comments refer to internal review notes. They carry no meaning on their own; the comment should say why.
