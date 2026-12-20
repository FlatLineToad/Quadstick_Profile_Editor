# Changelog

What changes in each version of Quadstick Profile Editor, for the people who use it. The newest version comes first. To
update, download the new `qpe.exe` from the
[latest release](https://github.com/FlatLineToad/Quadstick_Profile_Editor/releases/latest) and replace the old one: your
profiles are in your Documents folder and are kept.

## [0.2.0] - 2026-12-18

### Added

- **A guide to the twelve behaviors** (Normal, Toggle, Pulse, Repeat…). The “?” next to *Behavior* opens it: what each
  one does, when it helps, an example, its settings, and a drawing of a gesture with what the output does. The same
  guide is in the README: [How each behavior works](README.md#how-each-behavior-works).
- **The controller drawings show each button's behavior** when it isn't the normal one, so you can see at a glance which
  buttons toggle or repeat.
- *Toggle* now warns about games that can already toggle the same action: turn it on in only one of the two places, or
  each change takes two gestures.
- The LED brightness can also be typed as a number, not only set with the slider.
- An original QuadStick is also recognized when it identifies itself over USB as `16D0:092D` (its PS4 modes, when it is
  plugged into a PC) or `1FC9:205B` (older devices).

### Changed

- **A new profile starts with fewer gestures already assigned:** the center tube on A, B, X and Y, the left tube on the
  triggers, the joystick on the left stick, and “next mode” on a side tube sip. The other buttons start with no gesture,
  ready for you to choose. The profiles you already have don't change.
- **All the app's code is now our own, under the GPL-3.0-or-later.** The part that reads, checks and writes the profiles
  was rewritten for this app and replaces the copy of the Quadstick Config Manager's library that 0.1.0 carried.

### Fixed

- Importing an `.xlsx` no longer loses the characters `&`, `"`, `<` and `>`: 0.1.0 turned “Grenade & Gadget” into
  “Grenade  Gadget”. If a profile you imported with 0.1.0 is missing any, import its `.xlsx` again.
- Importing a profile no longer warns that a setting is out of range when this project's controller accepts its value,
  such as a mouse speed of 450.

### Not tested yet

- This version hasn't been tried with a real controller or with an original QuadStick. If you try it, please tell us
  how it went in an [issue](https://github.com/FlatLineToad/Quadstick_Profile_Editor/issues).

## [0.1.0] - 2026-12-14

First public version.

- Create, edit, check and save game profiles in the QuadStick CSV format, one per game.
- Edit on a picture of the mouthpiece or of the game controller, or row by row in a CSV sheet.
- Import and export `.csv` and `.xlsx`, with a report of what the controller runs.
- With this project's open-source controller: try the profile live, save it in one of 5 slots, calibrate and test.
- With an original QuadStick: it reads and writes the profile files, which you copy to the QuadStick's drive.
- In English, Spanish and Catalan.

[0.2.0]: https://github.com/FlatLineToad/Quadstick_Profile_Editor/releases/tag/v0.2.0
[0.1.0]: https://github.com/FlatLineToad/Quadstick_Profile_Editor/releases/tag/v0.1.0
