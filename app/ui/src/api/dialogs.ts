// The open-file and save-file dialogs.
//
// They are not core commands: in Tauri they come from the `dialog` plugin (`dialog:allow-open` and
// `dialog:allow-save`, already in the capabilities; the choose-folder one is the open one with
// `directory: true`, so no other permission is needed). The interface asks for the path here and passes it
// to `importProfile`, `exportProfile`, `diagnostics`, `changeProfilesFolder`, `updateFirmware`, or to `coverPreview`
// and the profile details' `cover`.

export type FileKind = 'csv' | 'xlsx' | 'txt'

export interface Dialogs {
  /** Dialog to open a QuadStick profile (`.csv` or `.xlsx`). `null` if cancelled. */
  chooseProfile(): Promise<string | null>
  /** Dialog to open an image (`.png` or `.jpg`) for a profile's own cover. `null` if cancelled. */
  chooseImage(): Promise<string | null>
  /** Dialog to choose a folder (the profiles one). `null` if cancelled. */
  chooseFolder(): Promise<string | null>
  /** Dialog to open a firmware image (`.uf2`), for «Install from a file…». `null` if cancelled. */
  chooseFirmware(): Promise<string | null>
  /**
   * Save dialog with the extension of `kind` and the proposed name. `null` if cancelled. With `texts`, the title
   * and the filter name are those (advanced settings are also a `.csv`, but not a profile).
   */
  chooseTarget(kind: FileKind, suggestedName: string, texts?: { title: string; filter: string }): Promise<string | null>
}
