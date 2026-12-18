# ui: the configurator's interface

React 19 + TypeScript + Vite + Tailwind 4, with shadcn/ui components copied into
`src/components/ui/` (Radix, MIT) and state in Zustand. Inside the Tauri window it talks to the
Rust core; in an ordinary browser it works on its own, as a **mock-up** with made-up data.

## Viewing the mock-up

```
npm install        # the first time
npm run dev        # http://localhost:5173
```

With `?demo` in the address (`http://localhost:5173/?demo`), a small handle **“Demo”** appears at the end of the log row.
It opens (upwards) the mock-up panel:
- change the controller's state (searching, connected, test firmware, incompatible, error) to see
  each notice;
- simulate the window being closed, the CSV changing in Excel, an interrupted save (that either goes through or not) or
  a PC without Steam.

The mock-up (`src/api/demo.ts`) imitates the core with the rev04b board (sensors 1 and 2, joystick, no
lip sensor):
- seven made-up games and a test profile with action names (“→ A (jump)”);
- **where the profile is relative to the controller** (the block at the top of the Editor): the mock-up's controller stores
  another game's profile, so the Editor offers “Try this profile on the controller”. The “The controller stores” group of the
  demo panel sets each case (another profile, another version of this one, one with a very long name, none, this very one); with the
  controller unplugged it says nothing. The drawing lights up with what the controller runs, not with what is on screen;
- live pressure: a puff through the center tube every 4 s, a slow sip through the left one and
  a turn of the joystick now and then;
- the Editor's Xbox controller lights up with what the profile would give, computed as in the simulator;
- the controller stores another game's profile, so the first “Save” asks for confirmation;
- importing brings in a profile with PlayStation names.

Nothing touches the disk or the network.

## The Editor

A single page, like the bench one (`firmware/web/config.html`):
- **where the profile is relative to the controller** (under the title; `components/ProfileOnController.tsx`, drawn from
  `view.on_controller`): “This profile is being tried on the controller (not saved)”, “This profile is saved on the controller”, or, if the
  controller runs something else (“another version”, “another profile”, “none”), it says so with the game's name and offers “Try this
  profile on the controller”, which sends it without saving (the bar changes to “Unsaved changes”; “Discard” undoes it). It is a
  live `status` region that is always on the page (empty if there is no controller: the notice at the top already says so);
- **the Xbox controller the game sees** (the controller map, below): the photo of the controller with a label per button, outside it,
  joined by a line: its name on top and which gesture triggers it underneath. It lights up green while it is being sent. A click on a
  button opens its panel (“This button is triggered by: …”, “Change”, “Remove”, “Choose a gesture”). Below are the unassigned buttons.
  **“Remove” does not ask** (2026-12-07): it removes at once and the notice says what was removed, with “Undo”. In the whole Editor,
  **Ctrl+Z undoes the last change to the profile and Ctrl+Y (or Ctrl+Shift+Z) redoes it**, except inside a text field or with a
  dialog open (`components/useUndoKeys.ts`). The core keeps the history (`crates/core/src/history.rs`, commands `undo` and
  `redo`); a notice with “Undo” or “Redo” goes away as soon as another change arrives, because its button would no longer undo what it says;
- **live pressure** of each sensor (sip to the left, puff to the right, with their soft, hard and maximum
  zones) and the two sticks. The four bars appear again, under “Live pressure”, **above the thresholds of the
  sensitivity block** (2026-12-07): at the top they were about 400 px away and could not be seen at the same time as the sliders;
- **the table**: what each gesture does on each tube (gestures only: the thresholds are no longer in it);
- **sensitivity** (`components/Sensitivity.tsx`, task 16b; the block's title is “Sensitivity”): the sip and puff thresholds
  (the same for all tubes), the lights and sound, and the lip sensor. The soft gesture's delay and the joystick settings are in
  “Advanced”, group “Joystick” (`AdvancedJoystickPrefs`). **Sensitivity belongs to each game**: each value
  comes from this game (a row of its profile), from the controller (`prefs.csv`, what the games that don't define their own inherit) or from the factory, and
  it says so **in text** (“From this game”, “From the controller”, “Factory”; color only helps) and the screen reader reads it too: the
  origin (with “Uses the shared value”, “This game uses the value it sets…” and the warning, if there are any) goes in the accessible description of the slider and
  of the field (`aria-describedby`). If it comes from this game, “Reset” appears, which
  removes the row and goes back to inheriting (and leaves the focus on the row's field). **Inside a game, sensitivity belongs to the game**: the
  “This game / Controller default value” selector was removed and the interface no longer offers editing the controller's value. The “controller” scope
  still exists in the core (`set_pref` and `reset_pref` with `scope: "controller"`, which write or remove the row of `prefs.csv`) and in
  the store (`sensitivityScope`, `chooseSensitivityScope`), and the block keeps what it would draw with it, but no screen
  selects it. What lives in `prefs.csv` is on the controller, not in the profile, so it **does not travel with the exported profile**.
  An own 0 in sip or puff is shown as “Uses the shared value” (with the shared value and a sentence that explains it), not as 0 %. What the
  controller cannot meet (`PrefView.problems`: a profile row that is not valid, thresholds that do not fit together, or both) is
  flagged next to the value of the preferences involved with the mark “Can’t be used” and the core's text as it is (which value clashes with
  which and where each one comes from). `PrefView.problem_is_row_level` says whether a bad row is involved; “Reset” appears where there is something of its own to
  remove (the value is from this game, or there is a bad row that the controller ignores), and where the problem is only thresholds that do not fit
  and the value comes from the controller or the factory there is no button: the row says that this game has no row of its own to remove and where
  it is fixed (by changing one of the clashing values, here or in “Controller default value”). If the core found nothing to remove
  (`resetPref` gives `no_changes`: the preference stays exactly the same, a view that arrived late), the row says that nothing has
  changed. The shared ones, which have no row of their own, appear together below.
  `logic/prefs.ts` computes it (`groupPrefs(prefs, scope)`); the scope is kept by the store (`sensitivityScope`), which today
  always stays at `game`. **“Save”** refuses (an error that stays at the top: “Nothing was saved.”, the core's text and what to do; it is decided by the error's class, `profile`) if the thresholds cannot be met, and if the controller has other default values than the ones changed here (`needs_confirmation` with
  `replaces` = `prefs.csv`, `PREFS_FILE`) **its own dialog** appears (“Use the values from here on the controller?”: what changes,
  “Use the values from here” → `save(true)`; “Keep the controller’s values” → `keepControllerValues()`, which asks the core to leave those values
  as the controller has them and goes on saving the rest (with `save(true)` if replacing the profile was already confirmed; if the command
  fails, the error stays at the top and nothing is saved); “Go back” → nothing is saved, and it is where the focus starts). If the controller also stores another game's profile there are **two
  dialogs in a row**, as in the core: “Replace the controller’s profile?” and, once that is confirmed, the one about the values (only the second
  confirmation saves; with “Go back” in the second one nothing is saved and the next “Save” starts again from the first; the mock-up
  imitates it, with `profileAsked`). The alert dialogs return the focus to where it was before the first one (`components/ui/alert-dialog.tsx`
  remembers the last focus outside the dialogs). The “There are unsaved changes” and “Can’t save without
  the controller” dialogs say **what** is not saved (`unsavedChanges(view)` of `logic/prefs.ts`, which reads `profile_dirty` and `controller_dirty`
  of the view: the core computes them and the interface compares nothing): the profile, the controller's default values or both; and the second warns that the exported file does not
  carry the controller's;
- the joystick and the lip sensor, the rows that are not changed, the PlayStation notice and the other modes (collapsed).

With 1400 px of space or more (a window of about 1620 px), the controller and the pressure go side by side; with less, one below the other, and the controller map takes the whole width (at a window of 1280 px, with two columns, the photo dropped from 520 to 300 px all at once).
The table is gestures only (34 rem minimum width for the four tubes); the sensitivity block puts sip and
puff in two columns (one if they do not fit), the lights and sound below and the lip sensor apart, in a third column in very wide windows. From 900 to 1600 px
of window the table has no scroll bar and none of the 9 sensitivity sliders drops below 120 px (the smoke test measures it,
`editorLayout`, at rest and with own values with their “Reset”).

## The controller map (task 17)

`components/Gamepad.tsx` draws the photo of the Xbox controller (`src/assets/xbox-controller.webp`, a 1152 px WebP with transparency,
92 KB, bundled by Vite: it comes in through `'self'` and the CSP does not need touching) on a dark plate, and outside it a label per button,
with a line to it. It is the “Unity map” of `docs/propuesta_mapa_mando.html`, ported to React.

- **What each label says** (`logic/map.ts`): the button's name on top and underneath a pill with the gesture: `PS2 ▲ Hard puff`.
  The sensors are called **PS1 to PS4** (left, center, right and side tube, like the pressure bars and the schematic).
  **Solid fill = hard gesture; border and tint = soft gesture**, one color per sensor (`--s1` to `--s4`, with their tint `--sN-f` and the
  text `--on-s`; in `index.css`, light and dark, measured in `contrast.test.tsx`). The lip sensor and the joystick belong to no
  sensor: a pill with the brand's border. If several gestures trigger the button, the first is shown and “+N”. On the sticks and the
  d-pad, each part is preceded by its arrow (“↑ PS2 ▲ Hard puff”, “Press …”).
- **“Proportional”**: under the pill, written out, when a **hard** pressure gesture goes to a trigger or to a direction of a
  stick: it is what the firmware does (`core/mapping.c`): between the hard threshold and the maximum the output grows from 0 to 1; the soft gesture
  delivers it whole, like a button. **The row's function is not drawn on the map.** The v1 controller runs the 12 functions of
  `capabilities_v1.json` (`normal`, `toggle`, `pulse`, `repeat`, `force_off`, `delay_on`, `tap`, `delay_off`, `delayed_latch`,
  `greater_than`, `less_than` and `duty`) and the view (`RowView.function`) brings each row's, but the map does not use it: a row with a
  function other than `normal` appears like any gesture (the function is chosen in the button's panel, `components/GestureFunction.tsx`).
- **A gesture this controller does not do**: if the sensor is not mounted (PS3 and PS4 on the rev04b) or the row is not one of those the controller runs (`RowView.available`
  and `admitida`, the same ones that already switch off the table), the pill comes out **gray and dashed**, without the sensor's color, with “not mounted” or “doesn’t run”
  written underneath and, in the accessible name, the core's reason. `outputGestures` puts the gestures that are done first, so a button with a good one
  and a bad one shows the good one. The legend explains it.
- **Line**: solid with a gesture, dashed with a hollow dot when unassigned **or with a gesture this controller does not do** (the line cannot say “assigned” while the pill says
  “not mounted”; only what runs counts as assigned); if the button is being sent, green and thick. Always
  with a border in the card's color, so that it can be seen over the light of the casing and over the black of the buttons. Back, Xbox and Start:
  Xbox goes straight up from its button; the other two go up to a leg that runs 10 px below all the labels and from there go up to the
  center of theirs (so they do not cross or pass next to someone else's, whatever the texts).
- **What lights up and how**: the telemetry the app already has (the `pad` of `telemetry`; **not** the browser's Gamepad API). Each
  of the 25 outputs has its zone on the photo (`components/map-zones.ts`: the shapes the owner marked; RT and RB, a mirror of LT
  and LB; the sticks, split into four sectors and the press disc): it lights up with the level being sent (a trigger or a
  stick, in proportion to how much it is pressed or tilted). With no controller, **holding down** a button of the photo with the mouse's primary button (the
  right and middle ones do nothing), or Enter / Space with focus, lights it up while it is held, and a click (or Enter) also selects it.
- **Press zones of 24 × 24 px or more** (`components/map-press.ts`; WCAG 2.5.8, with no huge buttons: what is seen does not change, only the click zone): each
  output carries an invisible zone (tinted when the mouse is over it) computed for the photo's scale: round buttons grow in a circle
  up to 24 px; triggers and bumpers are widened with an invisible stroke by what they lack; each stick is a disc with four rings that
  reach 24 px along their short side; the d-pad (arms of about 12 px, touching) is four wedges from its center. Where a trigger and its
  bumper touch, the later one wins; the rest do not overlap. Triggers and bumpers carry 0.4 px of slack above the 24 (`SLACK_PX`, the
  same as the sticks and the d-pad): without it the exact zone measured exactly 24.00 px and one extra subpixel could leave it at 23.x.
  `map-press.test.ts` measures it with a half-pixel grid at photo sizes of 300, 306, 334, 340, 400 and 520 px
  and `layout.mjs` (`measureMapZones`) measures it in the real browser by asking what is on top of each point (`elementFromPoint`).
- **For the keyboard and screen readers**: each output is a `role="button"` over its zone (with `aria-pressed` = “selected”, focus with a dashed
  ring and a name such as “A: triggered by Hard puff · center (PS2)”, with “, proportional”, “, not mounted” and “, and N more”). **A single Tab stop
  for the whole map** (roving tabindex): Tab enters at the last button where the focus was, **the arrow keys** move from one to another in reading
  order, **Home and End** go to the first and the last, and Tab leaves the map; Enter and Space select. **With Alt, Ctrl or Meta the arrow keys are not intercepted**
  (Alt+Left is still “back”). The help above the map says so and the legend explains
  the “selected” ring. **Reading order**: the left from top to bottom (LT, LB, left stick: press, ↑ ↓ ← →; d-pad ↑ ↓ ← →), the center
  (Back, Xbox, Start) and the right from top to bottom (RT, RB, Y, B, X, A, right stick). The labels and the lines are `aria-hidden` (the same is already in
  the name) and can also be clicked with the mouse. The drawing is a `role="group"` and not a `role="img"` because an `img` hides from screen readers what it
  contains (here, the 25 buttons). There are no animations or transitions, so there is nothing to remove with “reduce motion”.
- **At any width and with any text size** (`components/map-geometry.ts`): the canvas (`viewBox`) measures what the drawing measures on screen, so
  the text does not shrink with the window: 14 px the name, 12.5 px the pill and 11.5 px “proportional” **with the normal system text; everything is multiplied by
  the root font size divided by 16** (`useTextScale`: text at 150 % gives 21 / 18.75 / 17.25 px, and the heights and columns with it). What adapts is the photo and
  the labels: with room for two columns and a 300 px photo (about 570 px of drawing with normal text; more with large text) the map is **lateral**: the photo
  measures half the width (from 300 to 400 px, and up to 520 if there is room) and the labels break into two lines before taking room from it. In a narrower card
  (a 900 px window with zoom at 150 %) it is **stacked**: the photo on top at full width and the labels below in two columns (the left one and the center,
  and the right one), with no lines. The columns at the sides stack without overlapping (isotonic regression) and the lines pass along the photo's edge: they do not cross.
  **The Editor goes to two columns at 1400 px of space (a window of about 1620), not at 1000**: so the map has the whole width from 1200 to 1600 px of
  window (the photo measures 520) and does not shrink all at once; live pressure stays below, as it already did from 900 to 1220 px. `map-geometry.test.ts` checks it with
  4 profiles (empty, full with the longest labels, mixed, the top row very uneven) × 4 text sizes (100 to 200 %) × 14 widths (308 to 2000 px)
  and with 125 combinations of the real texts of the top row; `smoke.mjs --only map` measures it in the real window. The legend at the foot is also in `rem`
  (`text-[0.6875rem]`), not in pixels, so that it grows with the system text. The cut at 1400 px is tested by `tests/editor-columns.test.tsx` (the grid's class,
  which jsdom cannot evaluate; also, that nothing else splits the grid and that no `max-w-*` prevents reaching the cut); what comes out of it, the photo's size from 900 to 1600 px
  (the cut falls at a window of about 1620), is measured by the smoke test. **Past the cut the photo gives way** (a consequence of the cut, measured on 2026-10-31 with the reviewer's own probe, which is not part of the repository; the smoke test ends
  at 1600 px, before it): with normal text, 520 px at a 1650 px window (one column) and 490 px at 1700 px (two columns); with text at 150 %, 520 px at 1700 px
  and 384 px at 1800 px. It never goes below 300 px or below 24 × 24 px in the press zones.
  **“Text at 150 %” in the smoke test** = the root font size at 24 px plus a `resize` (`setSize(…, fontSize)` and `setRootFontSize` in `smoke.mjs`), not just
  `deviceScaleFactor`, which gives more screen pixels per CSS pixel but does not change what the map sees; `mapZonesByWidth` uses it and leaves the root as it was at the end of each
  measurement. The photo “does not shrink when widening” is measured within each mode (stacked and lateral); the step from stacked to lateral is left out (the photo gives up room to the labels
  at the sides), as are the step where the sidebar unfolds and the step where the selected button's panel moves from below the map to its side
  (accepted on 2026-12-02: the panel stays next to what is selected even if the photo is smaller), and the floor of 300 px and of 24 × 24 px holds across the whole range and in both modes; that comparison is a pure function
  (`tools/photo-does-not-shrink.mjs`) with its vitest tests. After each change of the root font size the smoke test also checks that **the map applied the scale**
  (its names measure 14 px × font / 16), not just that the root is 24 px. “Hold down” retries once if the first attempt does not light the button (leaving the map's
  selection as it was) and the retry is not hidden: it comes out as `NOTE`, in the final count (“N retries”) and in the `retries` field of `result.json`, without counting as a failure.
  The smoke test also presses one button of each family (d-pad, A/B/X/Y, bumpers, triggers, sticks, Back/Xbox/Start) and checks that each one lights the line of ITS control;
  the table that says which control each output belongs to (`tools/output-control.mjs`) is compared by vitest with `CONTROLS` and with what the map draws.
- **Windows high contrast** (`@media (forced-colors: active)` in `index.css`, `forced-colors.test.ts`): each thing the map draws carries a `map-*` class and a
  system color (text `CanvasText` on `Canvas` pills with a `ButtonText` border; `CanvasText` lines with a `Canvas` border; what is selected, focused and pressed,
  `Highlight`, and the pressed one also thicker). Verified with DevTools emulation (which applies the rules but **does not paint with the system palette**: it has not been
  seen with the real Windows high-contrast theme).
- `data-output` and `data-status` (`lit` / `assigned` / `free`) remain on each zone; also `data-level` (0 to 1), `data-control`
  (each label's line; its `data-status` has a fourth value, **`off`**: the control has a gesture but none of them runs, and its line comes out dashed
  and gray, like unassigned) and `data-chip` (the pill of each output with a gesture). **The `data-status` vocabulary is not the same in the three places**: the control
  (`[data-control]`) has four values (`free`, `assigned`, `lit`, `off`); the zone (`[data-output]`) and the pill (`[data-chip]`) have three (`free`,
  `assigned`, `lit`), and there `assigned` includes the inert gesture (that of an unmounted sensor or a row that does not run, which on the control is `off`: the
  `OutputStatus` type of `logic/map.ts` is that of the zone and the pill, and was not widened). The button's accessible name is the one that says “not mounted” / “doesn’t run”.

**Changing the photo.** To use another picture of the controller, replace `src/assets/xbox-controller.webp` with another of the
same format (1152 × 768) and redo the zones of `map-zones.ts`.

## Advanced and values with the keyboard

**“General” in “Advanced” (16b)**: the core gives that origin to everything that comes from sensitivity (the profile's row or, if there is none,
`prefs.csv`), so the legend says “this game's sensitivity or, if it does not define one, the controller's” and the value follows whatever is
changed in the Editor, in the game or in the controller's default value.

- **A field to type each value** (`components/NumberField.tsx`), in the Editor's thresholds (next to the slider and
  “−”/“+”, which stay) and in all those of “Advanced”: Enter or leaving the field applies, Escape returns the previous value, ↑ ↓ change by one
  step (holding them down sends a single command), a comma or a point is accepted, and the unit and the range are always visible. In “Advanced” each
  field also carries **“−” and “+”** at its sides (2026-12-07, prop `steppers`): they raise or lower by one step and apply it, are disabled at the
  minimum and the maximum and **are not Tab stops** (there would be about 80 more; with the keyboard there are ↑ ↓) and do not take the focus away from whoever has it. If it is not a number, or
  the core rejects it (with its reason, which the interface writes in the active language), the field keeps what was typed, marked with `aria-invalid` and the message linked; it does not
  block anything. “Save” works with a number typed and not applied: the click applies it and the store waits for that command.
- **“Advanced”** (`screens/Advanced.tsx`): six collapsible groups (the four sensors, the joystick and auto-zero). Each parameter says
  where its value comes from (Own, General, Factory), whether it is “Not saved”, its description and its range, and the thresholds show their kPa. “Reset”
  per value (only where there is something to remove), per group and for everything (with confirmation if own values are lost), the preset “Set the left tube as a
  proportional trigger” (which asks first if it would overwrite thresholds already changed: `PresetDialog.tsx`). The “Change several thresholds at once” mode was removed from the interface on 2026-11-12, and its Rust command (`set_advanced_thresholds`) with it. **They belong to the open profile** (rows of the `Preferences` sheet of its CSV; tasks
  15a and 15b): with no open profile the screen is an empty state that leads to “Games”; with one, the title says which one they belong to and their changes are
  profile changes (the changes bar counts them with the rest and “Save” and “Discard” are the profile's). The profile rows that are not
  valid come out in a clear notice and marked “Not valid”; “Reset” removes them. If the first request fails, “Retry”. It works without a
  controller. There is no longer a separate “Export” or “Import advanced settings”: they travel with the profile, and the import report says how many advanced
  settings it brings. The keyboard focus stays in a logical place when the button that had it disappears (reset).
- **What keeps a wrong click from costing work** (2026-12-07): “Profile details” and a mode's name only close with a click outside
  if nothing has been changed (Esc and “Cancel” always close); **“Update the firmware” and “Install” ask first**
  (how it goes, that the controller does not work in games meanwhile and what happens to the profiles; “Go back” starts nothing). They do not ask
  for “Install from a file…” (the file dialog is already the second step) or for the update from rescue mode (it is the
  way out). In “Controller”, **“Pressure sensors” and “Joystick” wait 3 s** before zeroing or calibrating: the notice says so, the button
  becomes “Cancel (3)” and a second click, Esc, leaving the screen or unplugging the controller cancels it. The “Firmware
  updated” or “canceled” card goes away when the controller it speaks of goes away; that of a failure or rescue stays until it is closed.
- Two notices that do not go away on their own: **“The controller is using the factory profile”** (Editor and Controller) and **“Saved on the controller, PC copy
  missing”** (all screens, with “Retry the copy” when possible).
- **Games** no longer shows its title (an `h1` remains only for screen readers) and the covers are cropped to the center.
- In the mock-up (`?demo`), the “Demo” panel has “Controller with the factory profile”, “PC copy missing” and “Fix the PC disk”.

## Tests and build

```
npm test           # Vitest + Testing Library + jsdom + axe-core
npm run lint       # oxlint
npm run build      # the app's: license notices, types and dist/ WITHOUT the mock-up (`release` mode)
npm run build:demo # the same, with the mock-up (to show it without Tauri)
```

- **`npm run build` is the one Tauri uses** (`beforeBuildCommand`). It runs in `release` mode: `.env.release`
  sets `VITE_NO_DEMO=1`. That removes the branch that loads the mock-up (`src/api/startup.ts`), which is only
  loaded with `import()`. The `.exe`'s package carries not a single made-up datum. If that build is
  opened in a browser, it says it only works inside the app.
- `dist/` is in the `.gitignore`. Tauri needs it to compile `src-tauri` (see
  `../src-tauri/README.md`).
- `npm run exe` produces `../target/release/qpe.exe` (`cd .. && tauri build --no-bundle`);
  `npm run dev:simulado` opens the development window with the simulated controller; `npm run smoke` is the smoke test of
  the real window. All of it, in [`../README.md`](../README.md).
- Screenshots and measurement of the “where the profile is” block (each case, light and dark, at 1100 × 760 and 900 × 600, and its
  layout at 5 widths × 3 scales, with a control that proves the measurement can fail):
  `node tools/captures-on-controller.mjs http://localhost:5173/?demo <folder outside the repo>`.
- Screenshots of each screen and theme (PNG of 1100 × 760, and the Editor also at 900 × 600), with
  `npm run dev` running:
  `node tools/captures.mjs http://localhost:5173/?demo <folder outside the repo>`. It also says
  how tall the Editor is.

## How it is built

| Where | What |
|---|---|
| `src/api/api.ts` | the `Api` interface: one method per Tauri command and `listen` for the six events. `api.test.ts` compares it with `commands.rs` and `events.rs` |
| `src/api/generated/` | the types generated by the Rust core (ts-rs). **Not edited by hand** |
| `src/api/startup.ts` | chooses the platform: Tauri inside the app, the mock-up in a browser |
| `src/api/demo.ts`, `demo-advanced.ts` | the mock-up's in-memory `Api`; `demo-advanced.ts` imitates the advanced settings (the table of 58 parameters is compared with `generated/params.json`, which `cargo test` only compares; it is regenerated with `REGENERATE_PARAMS=1 cargo test -p app-core`) |
| `src/api/tauri.ts` | the `Api` over Tauri (`invoke` with the names in `COMMANDS`, `listen`, the dialogs of `@tauri-apps/plugin-dialog` with `.csv`/`.xlsx`/`.txt` filters). Errors always come out as `{kind, text}`; a Tauri string is `kind: 'internal'`. `tauri.test.ts` tests it with `mockIPC` |
| `src/api/errors.ts` | errors arrive as `{kind, text}` or as a string: both are valid |
| `src/state.ts` | the state (Zustand) and everything that calls the core; the 150 ms wait of the thresholds |
| `src/logic/` | what does not draw: plain names, the Xbox controller (what is sent, which gesture triggers each button), the pressure bars, the order of the games, covers, sensitivity, telemetry |
| `src/i18n/` | the language: `catalogs/` (`en.ts` source, `es.ts`, `*.source.json`, and `README.md` with the glossary and how to add a language), `languages.ts` (the registry), `state.ts` (store, `useTexts()`), `choice.ts` (startup language), `format.ts`, `pseudo-language.ts` (`qps`, development only) and `rules/<code>.test.ts` |
| `src/screens/`, `src/components/` | Controller, Profiles (the controller's slots), Games, Editor and Advanced, and their pieces (`NumberField`, `AdvancedRow`, `FactoryNotice`, `PcCopyNotice`, `ResetDialog`). “Import and export” (`screens/ImportExport.tsx`) is not a separate screen: it goes at the end of “Games”, and carries at its end the **Profiles folder** section (`components/ProfilesFolder.tsx`) |
| `src/components/BarGroup.tsx`, `SensorBar.tsx`, `Sticks.tsx` | the “Live pressure” card (Editor and Controller screen): the bars take the whole width of the card (a container-query container `@container/live`: two rows per sensor with little room, one with room), the two sticks go below, and no text is cut with an ellipsis: it wraps |
| `src/components/Gamepad.tsx`, `map-geometry.ts`, `map-zones.ts`, `map-press.ts`, `useTextScale.ts`, `src/logic/map.ts`, `src/assets/xbox-controller.webp` | the Editor's controller map: the photo with a label per button (see “The controller map”). `map-geometry.ts` places everything in screen pixels, `map-zones.ts` keeps the photo's zones (what lights up), `map-press.ts` the click zones (24 px at least) and `logic/map.ts` the text, the sensor, the strength, the proportional part and what is lit |
| `tools/` | `smoke.mjs` (the smoke test of the real window; `--only english` is the short pass in English), `qps-layout.mjs` (the layout with the pseudo-language, in Edge or Chrome), `i18n-source.mjs` (`npm run i18n:source`), `i18n-rename.mjs` and `i18n-keys.json` (the renaming of keys to English, already applied: not rerun), `catalogs.mjs` (bundles the catalogs for the smoke test), `layout.mjs` (the measurement that no text overlaps, is cut or leaves its card, which runs inside the page), `photo-does-not-shrink.mjs` and `output-control.mjs` (two pure pieces of the smoke test, with vitest tests), `dialog.ps1`, `window.ps1`, `captures.mjs` and `captures-on-controller.mjs`, `third-party-notices.mjs` (`npm run notices`, see “Licenses”) and `licenses/` (the license texts that do not come in the packages) |

## Rules

- **Texts only in the catalogs of `src/i18n/catalogs/`** (`en.ts` is the source; they are read with `useTexts()`). `tests/texts.test.ts` fails if a component writes
  visible text by hand (between tags, in expressions or in attributes and properties) and `tests/texts-logic.test.ts` if `logic/` or `api/` does, imports a catalog
  outside `i18n/` or uses `Intl`/`toLocale*` outside `i18n/format.ts`. `tests/used-texts.test.ts` fails if any is left over.
  The existing tests pin `es` (`tests/setup.ts`) and look things up by the catalog. Adding a language or a text: `src/i18n/catalogs/README.md`.
- **Language:** `--language <code>` or `CONFIGURATOR_LANGUAGE`, then `settings.json`, then the system's, then `en`; selector in the sidebar. The log and the diagnostic report are always in English. The pseudo-language `qps` (`?language=qps` in the mock-up) does not go in the `.exe`.
- **Neutral address, no second person** (`src/i18n/rules/es.test.ts`, on the `es` catalog; the Rust one, `neutral_address.rs`, was replaced on 2026-11-11 by `crates/core/tests/english_in_rust.rs`, because Rust no longer writes Spanish; English has its own in `rules/en.test.ts`): a closed rule. Every word that ends like a second person (“-as”, “-es”, “-ás”, “-és”, “-ís”,
  the voseo on an accented vowel, the imperative with “te” attached: “asegúrate”, and the voseo with the pronoun attached and no accent: “guardalo”, “ponelo”,
  “mostrame”) has to be listed with its reason (third person, noun…)
  or the text is rewritten; the pronouns (“tú”, “vos”, “tuyo”, “usted”, “os”…) always fail. A homograph (a plural that is also a verb:
  “nombres”, “pruebas”, “ajustes”) fails right after a word that opens a verb (“entonces”, “siempre”, “después”, “antes”, “primero”,
  “mejor”, “así”, “mientras”, adverbs in -mente…);
  a comma, a number, a template slot or an identifier between the two words cuts the sentence. **What it does not see**: a homograph after a
  word that does not open a verb (“Allí ajustes”), because “Usa nombres cortos” is an imperative with its object; a homograph at the start of a
  sentence (“Ajustes avanzados”), which is a noun; spelling without accents
  (“estas” for “estás”); and a one-piece literal with hyphens, which is taken for an identifier. The mock-up's literal reader
  understands multi-line templates, nested `${}`, regular expressions and block comments, and if a file leaves it
  lost the test says so instead of staying silent.
- **No raw HTML** (`innerHTML` and the like): names of Steam games and of actions from third-party CSVs
  are drawn. **No network**: no fonts (the system's are used), no scripts, no analytics.
  The mock-up, only with `import()`. `tests/security.test.ts` checks it.
- **Everything with pointer and click**: no mandatory shortcuts, no dragging, no double click, no information
  that only appears on hover, no typing for ordinary things. **Typing a value with the keyboard is an option** (`NumberField`), never the
  only way: the sliders and “−”/“+” stay, and everything can also be done with the keyboard alone (visible focus, logical order).
- **AA contrast** in light and dark (`tests/contrast.test.tsx`): the theme's pairs and the text
  really seen on the screens, with their classes. **No opacity on text** (it lightens the
  text and eats the contrast): what is disabled and what is not mounted go in gray and with a dashed border.
  Focus always visible (in the controller drawing, a dashed ring).
- **The label in the name** (WCAG 2.5.3, `tests/names.test.tsx`): each control's accessible name
  contains what is seen on it. The threshold sliders too: what is seen is the caption of their
  row in the sensitivity block (“Soft”, inside the group “Sip”) and they are called “Soft sip threshold”; “Reset” and “Use factory
  value” are called the same as what they remove (“Reset soft sip threshold”). If a short name is seen (“L. stick ←”), the long one goes after it
  in an `sr-only`, never in place of the short one. Every `sr-only` has a `relative` ancestor inside the zone that
  clips (the button, the log list, the central zone, the window): otherwise that text is positioned relative
  to the window and lengthens the whole document (`tests/screen-readers-only.test.tsx`; the real measurement, with the
  document growing from 760 to about 1800 px without those classes, is done by the smoke test).
- **The ↑ ↓ arrows are text, not emoji**: `font-variant-emoji: text` on `body` (`index.css`).
- **Layout is not tested with jsdom** (it computes nothing): `tests/pressure-card.test.tsx` pins the structure
  and `tools/layout.mjs`, which runs in the real window with `npm run smoke`, measures at 5 widths × 3 scales
  that no text overlaps, is cut or leaves its card, and (since task 15b) also **what scrolls sideways inside its
  card** (a table that does not fit): at 900 px or more it is a failure. The Editor is also measured between 900 and 1600 px (`editorLayout`: no
  bar on the table and sliders of 120 px or more). The window does not go below 900 px (`minWidth`).
- **The profiles folder**: the “Change folder…” buttons are disabled with the reason written below
  (never just a gray), and the folder dialog is Tauri's open dialog with `directory: true`
  (`dialogs.chooseFolder`); canceling it does nothing. If the core has something to say about the saved choice
  (the view's `notice`: damaged settings, a path that is not valid, or a choice that `--profiles` covers), it appears **in the section
  itself**, not as a notice that goes away on its own. In the mock-up, the “Simulate damaged settings” button of the panel.
- **A text with a long path and no spaces** (the profiles folder, a notice) carries `min-w-0` and `wrap-anywhere`:
  in a flex row, without `min-w-0` the text does not go below what its longest word measures and pushes what is next to it (the notice's
  close button) out of the window. Sentences that end in a path carry no final period. They are measured by
  `tests/components.test.tsx` (the classes) and the smoke test (`noticeSizes`, with the real window).
- The internal names (`mp_left_sip`, `left_bumper`) are not shown, except in “Technical details”.

## Licenses

**“Credits and licenses”** (`src/components/CreditsDialog.tsx`, from the sidebar) first says that all the app's code is
GPL-3.0-or-later and that the libraries and some images keep their license and author (since 2026-12-18), then shows the
app's own notice and license (`../LICENSE`, since 2026-12-11: the GPL asks a program with a user interface to show them;
the generator below reads it with the `.exe`'s name and version), the attribution of the D-Pad icons of “Controller” (Mustofa Bayu, Noun Project; see
[`../CREDITS.md`](../CREDITS.md)), the controller firmware it carries, if any (GPL, since 2026-12-11), and then **the
notices of the other libraries that go inside the `.exe`**, Rust and JavaScript (219 on 2026-12-10). MIT, BSD, ISC, Zlib, Unicode, Apache and MPL require their notice in
every copy of the program, and the `.exe` is one.

- `tools/third-party-notices.mjs` writes them to `src/generated/third-party-notices.json`, which goes in git. **`npm run build`
  runs it first of all**, so each `.exe` carries the notices of what it carries. By hand: `npm run notices`, or
  `node tools/third-party-notices.mjs --check` to know whether the file is up to date without writing it.
- **Rust:** `cargo tree` of the Tauri crate (`configurator`) for `x86_64-pc-windows-msvc`, without build
  dependencies or macros (they do not go in the `.exe`), and `cargo metadata` for their licenses and folders. The repository's
  crates do not appear.
- **JavaScript:** the modules that really enter the `vite build` bundle (not all of `dependencies`: of `radix-ui`
  only a few go in), counted in memory without writing anything.
- Each text comes from the package's own `LICENSE`/`COPYING`/`NOTICE`; with an `A OR B` expression the first of
  the preference list is chosen (MIT before Apache). Apache-2.0 and MPL-2.0 go with their official text (`tools/licenses/`), and
  an Apache package with a `NOTICE` carries that file too. MPL-2.0 says where the source code is. Packages with the
  same text go together in a drop-down.
- **The controller firmware** (the images of `../firmware/` that `build.rs` puts into the `.exe`) goes in its own section,
  between the icons and the other libraries: it is a separate program, under GPL-3.0-or-later. It shows its notice (the
  `text` block of “License” in the project's `firmware/README.md`), the GPL (the project's `firmware/LICENSE`), the name
  and version of each program as its image says them (the pico-sdk's `binary_info` and the `VERSION` item of its
  `IMAGE_DEF`, which the app already reads in `crates/protocol/src/uf2.rs`) and the notices of what it links: pico-sdk,
  TinyUSB, Marco Paland's printf and newlib. Without images, as in this copy, the section isn't shown.
- **Microsoft's WebView2 loader** (`WebView2LoaderStatic.lib`) is linked into the `.exe` by `webview2-com-sys`:
  it comes out with its license (BSD) even though it is not a package.
- **If a new library brings no recognizable text, the script stops** and says which. How to fix it, and where
  each text of `tools/licenses/` comes from, in [`tools/licenses/README.md`](tools/licenses/README.md).
- The dialog splits the texts into paragraphs (`src/logic/license-text.ts`): lines cut at 80 columns are joined and
  lists, copyright notices and titles start a paragraph. Neither the order nor the words change.

And the check that everything that goes in the app has an allowed license:

```
npx license-checker-rseidelsohn --production --excludePrivatePackages --summary \
  --onlyAllow "MIT;Apache-2.0;BSD-2-Clause;BSD-3-Clause;ISC;0BSD;CC0-1.0;Zlib;MPL-2.0;Unicode-3.0"
```

What goes in the app passes the list. `dom-accessibility-api` (MIT) is a development dependency: it computes the accessible
name in the tests. `jsdom` is a development tool (it does not go in the app) and brings packages
with licenses that are not in it:
- `lru-cache` 11 (BlueOak-1.0.0);
- two `@csstools` packages (MIT-0).
