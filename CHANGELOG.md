# Changelog

What changes in each version of Quadstick Profile Editor, for the people who use it. The newest version comes first. To
update, download the new `qpe.exe` from the
[latest release](https://github.com/FlatLineToad/Quadstick_Profile_Editor/releases/latest) and replace the old one: your
profiles are in your Documents folder and are kept.

## [0.2.2] - 2026-12-20

There is no 0.2.1: the number was skipped.

### Added

- **Delete a profile** from its *Profile details* (the pencil next to its name). It asks first, says what is lost, and
  keeps a copy of the file and its cover in the app's backups folder. What the controller has in its slots doesn't change.
- An **Edit cell** button in the CSV sheet: editing no longer needs a double click or a key.
- A triangle on the tab of a mode the controller can never get to, or can't leave.
- In the CSV sheet, rows can be pasted whole from the row number, not only from column A.

### Changed

- **The mode buttons** (*Add mode*, *Rename*, *Duplicate*, *Remove*) are on their own line under the tabs, in the editor
  and in the CSV sheet.
- **The profiles folder is read again when you come back to the window:** files you copy, move or delete there show up
  without restarting the app.
- An error stays on screen until you close it: an information notice no longer takes its place.
- An output can't be moved to a gesture that already has it, which would have sent it twice.
- In *Only in this mode*, each control says which mode it belongs to, for screen readers.
- The CSV sheet redraws only the rows that change.

### Fixed

- In the CSV sheet, what you are typing in a cell is no longer lost, or written in another row, when you change tabs, go
  back to the visual view, or the row is moved or deleted by an undo. If it can't be written, a notice says what it was.
- Choosing a suggestion in a cell while another edit was still being applied could leave the letters typed to find it
  instead of the word chosen.
- *Delete* and *Move up* no longer try to act on the row that holds the file name.
- A note typed in the first rows of the settings sheet the app adds to a profile is no longer deleted with that sheet.

### Not tested yet

- This version hasn't been tried with a real controller or with an original QuadStick. If you try it, please tell us
  how it went in an [issue](https://github.com/FlatLineToad/Quadstick_Profile_Editor/issues).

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
