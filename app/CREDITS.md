# Third-party credits (configurator)

All the application's code is GPL-3.0-or-later; the libraries it uses and some images keep their license and
author (see Credits and licenses).

## What the app shows in “Credits and licenses”

The sidebar dialog (`ui/src/components/CreditsDialog.tsx`) carries:

1. **The sentence above**, without the parenthesis, as the dialog's description (since 2026-12-18).
2. **The app's own notice and license**, the GPL-3.0-or-later, with its name and version (since 2026-12-11; the GPL asks a
   program with a user interface to show them).
3. **The credit for the D-Pad icons** below, “Created by Mustofa Bayu from Noun Project” as they ask for it, with
   the pages of the five icons (since 2026-12-10).
4. **The controller firmware** the `.exe` carries, if any: its notice, the GPL and the notices of what it links (this copy
   carries none: see below).
5. **The notices of the other libraries in the `.exe`**, Rust and JavaScript: 219 on 2026-12-10, with Microsoft's
   WebView2 loader. `ui/tools/third-party-notices.mjs` writes them on every `npm run build`; how they are computed is in
   “Licenses” in [`ui/README.md`](ui/README.md).

## The app's license (decided on 2026-12-11)

- **The app is GPL-3.0-or-later** ([`LICENSE`](LICENSE), © 2026 Kermit Henson), like the controller firmware: a changed
  version that is handed out has to stay open. It was first decided MIT and moved to the GPL the same day; `Cargo.toml`,
  `ui/package.json` and `deny.toml` say so. Its dependencies (MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0, MPL-2.0) can
  all go into a GPL program. What isn't the app's keeps its own license: the libraries and
  the D-Pad icons (below).
- History: until 2026-12-18 the app carried in `vendor/qcm-config/` a copy (MIT, © 2025 Brizly) of the Quadstick Config
  Manager's format library, and “Credits and licenses” showed its license. It is replaced by `crates/sheetfile`, written for
  the app without copying its code or its data (where its catalogue comes from:
  [`crates/sheetfile/data/SOURCES.md`](crates/sheetfile/data/SOURCES.md)).
- **This copy carries no controller firmware.** Built with the firmware images in `app/firmware/` (in the project's own
  repository), *Credits and licenses* adds a “Controller firmware” section: the firmware's notice, the GPL with the
  programs and their versions, and the notices of what each image links (pico-sdk, TinyUSB, Marco Paland's printf and
  newlib). Without images the section isn't shown.

## D-Pad icons (Test bench, Controller tab)

They are in `ui/src/assets/dpad/` (`rest`, `up`, `right`, `down`, `left`), `ui/src/components/TestBench.tsx` draws them and
each SVG carries its author and its number in a comment. `ui/src/tests/credits.test.tsx` checks that the numbers in the
dialog are those of the SVGs.

- **Author:** Mustofa Bayu, via [The Noun Project](https://thenounproject.com/).
- **“gamepad” icons** (rest and one key pressed per direction):
  - 7052567 — rest: <https://thenounproject.com/icon/gamepad-7052567/>
  - 7052437 — up: <https://thenounproject.com/icon/gamepad-7052437/>
  - 7052427 — right: <https://thenounproject.com/icon/gamepad-7052427/>
  - 7052094 — down: <https://thenounproject.com/icon/gamepad-7052094/>
  - 7052082 — left: <https://thenounproject.com/icon/gamepad-7052082/>
- **Attribution text required by the SVG itself:** “Created by Mustofa Bayu from Noun Project”.
- The original SVGs were downloaded by hand on 2026-11-07.

> Since 2026-12-10 the app shows this credit in “Credits and licenses” (`CreditsDialog.tsx` and `credits.icons` in the
> catalogs).
