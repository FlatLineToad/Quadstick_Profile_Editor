// The mock-up's made-up data. No game exists: they are test names with accents, an
// «Ō», a very long name and some with no cover art. The profile rows follow the shape of those of the
// core (app/crates/profiles/tests/xbox.rs): the new profile comes from the QuadStick
// template already with Xbox names.

import type { Fitted } from './generated/Fitted'

/** The rev04b board: sensors 1 and 2, joystick, no lip sensor (like the simulator). */
export const FITTED_REV04B: Fitted = { ps: [true, true, false, false], lip: false, joy: true }

export interface DemoRow {
  /** The row's input; in a sequence, its inputs joined by a space (which matches no input: see `sequence`). */
  input: string
  /** A sequence row: its inputs in order, as the core sends them (`RowView.inputs`). */
  sequence?: readonly string[]
  output: string | null
  action: string | null
  editable: boolean
  /** The row's function, if it is not `normal` (the v1 controller only does `normal`). */
  function?: string
  /** What follows the function name in its cell (`100 3`), if anything. */
  params?: string
  /** The row's note (column K), if it has one. */
  note?: string
}

/** A mode of a profile: the editor edits it and the import report reviews its rows. */
export interface DemoMode {
  /** Its name (the second cell of the row that opens its sheet), if it has one. */
  name: string | null
  /** Its channel (cell C of its third row), as it comes: the controller runs the mode only on usb or both, in any case. */
  channel: string
  rows: DemoRow[]
}

export interface DemoProfile {
  file: string
  /** Its modes, in order (always at least one). */
  modes: DemoMode[]
  /**
   * The profile's own advanced settings (key → value): in the core they are rows of the `Preferences` sheet of its
   * CSV. Without them, everything is general or factory.
   */
  own?: Record<string, number>
  /**
   * The profile's own sensitivity (QuadStick name → value): in the core they are rows of the `Preferences` sheet
   * of its CSV (sensitivity is per game). Without it, the game inherits the controller's (`prefs.csv`) and, failing that, the
   * factory one.
   */
  sensitivity?: Record<string, number>
}

export interface DemoGame {
  appid: number
  name: string
  /** Colours and shape of the made-up cover art; no cover art if absent. */
  cover: { from: string; to: string; shape: 'tree' | 'moon' | 'ship' | 'lighthouse' | 'mist' } | null
  /** The file of its profile in the profiles folder, if it already has one. */
  profile: string | null
}

const e = (input: string, output: string | null, action: string | null = null): DemoRow => ({
  input,
  output,
  action,
  editable: true,
})
const fixed = (input: string | readonly string[], output: string): DemoRow =>
  typeof input === 'string'
    ? { input, output, action: null, editable: false }
    : { input: input.join(' '), sequence: input, output, action: null, editable: false }

/** A row of another mode, with its action if it has one. */
const other = (input: string, output: string, action: string | null = null): DemoRow => ({ input, output, action, editable: true })

/** Mode 1 of a profile: no name and for USB, like the first sheet of the QuadStick template. */
const first = (rows: DemoRow[]): DemoMode => ({ name: null, channel: 'usb', rows })

/** The three two-tube combinations of the template, edited like a single tube. */
const COMBINATIONS = (): DemoRow[] => [
  e('mp_left_center_sip', 'left_stick'),
  e('mp_right_center_sip', 'right_stick'),
  e('mp_right_center_puff', 'Y'),
]

/** The QuadStick template with Xbox names and without its `touch` row (the controller does not run it): what a newly created profile has. */
export function template(file: string): DemoProfile {
  return {
    file,
    modes: [
      first([
        e('right_sip', 'increment_mode'),
        e('right_puff', 'decrement_mode'),
        e('left', 'left_joy_left'),
        e('right', 'left_joy_right'),
        e('up', 'left_joy_up'),
        e('down', 'left_joy_down'),
        e('mp_left_sip', 'left_bumper'),
        e('mp_left_puff', 'left_trigger'),
        e('mp_right_sip', 'right_bumper'),
        e('mp_right_puff', 'right_trigger'),
        e('lip', 'A'),
        e('mp_center_puff', 'B'),
        e('mp_center_sip', 'X'),
        e('mp_left_sip_soft', 'back'),
        e('mp_center_sip_soft', 'guide'),
        e('mp_right_sip_soft', 'start'),
        ...COMBINATIONS(),
      ]),
    ],
  }
}

/** The test game's profile, prepared from its controls with an Xbox controller. */
export function treeProfile(file: string): DemoProfile {
  return {
    file,
    modes: [
      first([
        e('mp_center_puff', 'A', 'jump'),
        e('mp_center_sip', 'B', 'dodge'),
        e('mp_left_sip', 'X', 'atacar'),
        e('mp_left_puff', 'right_trigger', 'run'),
        e('mp_center_puff_soft', 'left_stick', 'curarse'),
        e('mp_left_sip_soft', 'back', 'map'),
        e('mp_center_sip_soft', 'start', 'pause'),
        e('mp_left_puff_soft', 'left_bumper', 'switch weapon'),
        e('mp_right_sip', 'right_bumper', 'habilidad'),
        e('mp_right_puff', 'left_trigger', 'aim'),
        e('right_sip', 'dpad_N', 'quick item'),
        e('lip', 'dpad_S'),
        e('left', 'left_joy_left'),
        e('right', 'left_joy_right'),
        e('up', 'left_joy_up'),
        e('down', 'left_joy_down'),
        // Two things the review of the profile points out: a «Force off» on a button nothing in the mode leaves on (a
        // warning, with the fix of removing the row), and a double sip, a sequence the controller does not run (serious).
        { ...e('mp_right_puff_soft', 'dpad_W'), function: 'force_off' },
        ...COMBINATIONS(),
        fixed(['mp_center_sip', 'mp_center_sip'], 'dpad_E'),
      ]),
    ],
  }
}

/** A QuadStick profile from the library, with PlayStation names, like the one that gets imported. */
export function importedProfile(file: string): DemoProfile {
  return {
    file,
    modes: [
      first([
        e('mp_center_puff', 'x', 'acelerar'),
        e('mp_center_sip', 'square', 'frenar'),
        e('mp_left_sip', 'left_1', 'look back'),
        e('mp_left_puff', 'right_2', 'turbo'),
        e('mp_right_sip', 'circle', 'claxon'),
        e('lip', 'triangle', 'camera'),
        e('left', 'left_joy_left'),
        e('right', 'left_joy_right'),
        e('mp_left_sip_soft', 'select', 'menu'),
        e('mp_center_sip_soft', 'ps3'),
        { ...e('mp_center_puff_soft', 'dpad_N', 'lights'), function: 'toggle' },
        e('right_sip', 'increment_mode'),
        fixed(['mp_left_sip', 'mp_left_sip'], 'right_3'),
        { ...e('mp_left_center_puff', 'dpad_E'), function: 'pulse' },
      ]),
      // A USB mode: the controller runs some of its rows; the sequence and the lip (not mounted on the rev04b) it doesn't.
      {
        name: 'Drive with joystick',
        channel: 'usb',
        rows: [
          other('mp_center_puff', 'right_trigger', 'accelerate'),
          other('mp_center_sip', 'left_trigger', 'brake'),
          other('left', 'left_joy_left'),
          other('right', 'left_joy_right'),
          other('lip', 'Y', 'horn'),
          fixed(['mp_left_sip', 'mp_left_puff'], 'right_stick'),
          other('mp_left_sip_soft', 'decrement_mode'),
        ],
      },
      // A Bluetooth mode: the controller enters it when a row changes mode, but runs none of its rows (not even the one
      // that would leave it).
      {
        name: 'Menus',
        channel: 'bluetooth',
        rows: [
          other('mp_center_puff', 'A', 'accept'),
          other('mp_center_sip', 'B', 'back'),
          other('right_sip', 'increment_mode'),
        ],
      },
    ],
  }
}

/** The file name the controller accepts, from a game or profile name. */
export function fileName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    // Like the core: the apostrophe is not replaced by a `_`, it is removed («Gwen's Garden» → `Gwens_Garden.csv`).
    .replace(/['`]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24)
    .replace(/_+$/, '')
  return `${base || 'game'}.csv`
}

export const GAMES: DemoGame[] = [
  { appid: 2100110, name: 'Zigurat', cover: null, profile: null },
  {
    appid: 2100120,
    name: 'Árbol de Cristal',
    cover: { from: '#0f766e', to: '#134e4a', shape: 'tree' },
    profile: 'Arbol_de_Cristal.csv',
  },
  {
    appid: 2100130,
    name: 'Ōkami no Mori',
    cover: { from: '#312e81', to: '#0f172a', shape: 'moon' },
    profile: null,
  },
  {
    appid: 2100140,
    name: 'Pequeña Nave',
    cover: { from: '#b45309', to: '#7c2d12', shape: 'ship' },
    profile: null,
  },
  {
    appid: 2100150,
    name: 'Crónicas del Reino Olvidado: Edición Definitiva del Aniversario con Todos los Contenidos Descargables',
    cover: null,
    profile: null,
  },
  {
    appid: 2100160,
    name: 'El Faro del Norte',
    cover: { from: '#334155', to: '#0b1220', shape: 'lighthouse' },
    profile: 'El_Faro_del_Norte.csv',
  },
  {
    appid: 2100170,
    name: 'Bruma',
    cover: { from: '#9f1239', to: '#4c0519', shape: 'mist' },
    profile: null,
  },
  // With an apostrophe: its file is `Gwens_Garden.csv`, and what is shown is the game's name.
  {
    appid: 2100180,
    name: "Gwen's Garden",
    cover: { from: '#4d7c0f', to: '#1a2e05', shape: 'tree' },
    profile: null,
  },
]

/** The twenty-one v1 preferences with their values and ranges, as the demo shows them (the app takes them from the
 *  catalogue, `sheetfile`'s `settings.json`). */
export const PREFS: { name: string; value: number; min: number; max: number; unit: string }[] = [
  { name: 'sip_puff_threshold_soft', value: 8, min: 5, max: 100, unit: 'percent' },
  { name: 'sip_puff_threshold', value: 40, min: 10, max: 100, unit: 'percent' },
  { name: 'sip_puff_maximum', value: 70, min: 10, max: 100, unit: 'percent' },
  { name: 'sip_puff_delay_soft', value: 1300, min: 100, max: 3000, unit: 'milliseconds' },
  { name: 'sip_threshold_soft', value: 0, min: 0, max: 100, unit: 'percent' },
  { name: 'sip_threshold', value: 0, min: 0, max: 100, unit: 'percent' },
  { name: 'sip_maximum', value: 0, min: 0, max: 100, unit: 'percent' },
  { name: 'puff_threshold_soft', value: 0, min: 0, max: 100, unit: 'percent' },
  { name: 'puff_threshold', value: 0, min: 0, max: 100, unit: 'percent' },
  { name: 'puff_maximum', value: 0, min: 0, max: 100, unit: 'percent' },
  { name: 'joystick_deflection_minimum', value: 8, min: 0, max: 20, unit: '' },
  { name: 'joystick_deflection_maximum', value: 25, min: 10, max: 50, unit: '' },
  { name: 'deflection_multiplier_up', value: 140, min: 1, max: 1000, unit: '' },
  { name: 'deflection_multiplier_down', value: 130, min: 1, max: 1000, unit: '' },
  { name: 'deflection_multiplier_left', value: 100, min: 1, max: 1000, unit: '' },
  { name: 'deflection_multiplier_right', value: 100, min: 1, max: 1000, unit: '' },
  { name: 'joystick_D_Pad_inner', value: 25, min: 10, max: 100, unit: '' },
  { name: 'joystick_D_Pad_outer', value: 80, min: 10, max: 100, unit: '' },
  { name: 'mouse_speed', value: 100, min: 0, max: 250, unit: '' },
  { name: 'mouse_response_curve', value: 1, min: 0, max: 2, unit: '' },
  { name: 'joystick_dead_zone_shape', value: 1, min: 0, max: 1, unit: '' },
  { name: 'brightness', value: 75, min: 0, max: 100, unit: 'percent' },
  { name: 'volume', value: 40, min: 0, max: 100, unit: 'percent' },
  { name: 'digital_out_1', value: 0, min: 0, max: 1, unit: '' },
  { name: 'digital_out_2', value: 0, min: 0, max: 1, unit: '' },
  { name: 'lip_position_minimum', value: 8, min: 5, max: 100, unit: 'percent' },
  { name: 'lip_position_maximum', value: 35, min: 5, max: 100, unit: 'percent' },
  { name: 'enable_swap_inputs', value: 0, min: 0, max: 1, unit: '' },
]

/** The colours and shape of a made-up cover: a game's, or a profile's own one in the mock-up. */
export type DemoCover = NonNullable<DemoGame['cover']>

/**
 * The mock-up's Steam store: games that are not installed, whose cover a new profile with their name gets (the core asks the
 * real store over the network, `core::cover_search`). The installed games are looked at first, as in the core.
 */
export const STORE_GAMES: { appid: number; name: string; cover: DemoCover }[] = [
  { appid: 2100210, name: 'Cielo de Papel', cover: { from: '#0369a1', to: '#082f49', shape: 'ship' } },
  { appid: 2100220, name: 'Nieve Eterna: Edición Completa', cover: { from: '#475569', to: '#0f172a', shape: 'mist' } },
]

// The mock-up's own covers. It reads no file: what the core would say about an image is told by the path's file name.
// - A file name that contains `too_large` is refused as the core refuses an image of more than 8 MiB (`cover_too_large`).
// - One that contains `not_an_image` is refused as the core refuses a file that is neither a JPEG nor a PNG
//   (`cover_not_image`). The size is checked first, as in the core.
// - Any other path is a good image: its cover is made up from the path (`ownCoverOf`), so two paths give two covers.
// Case does not matter.

/** The image the mock-up's choose-image dialog returns: a good one. */
export const DEMO_COVER_IMAGE = 'C:\\Users\\demo\\Pictures\\cover.png'
/** An image the mock-up refuses as not being a JPEG or a PNG. */
export const DEMO_COVER_NOT_IMAGE = 'C:\\Users\\demo\\Pictures\\not_an_image.png'
/** An image the mock-up refuses as being larger than 8 MiB. */
export const DEMO_COVER_TOO_LARGE = 'C:\\Users\\demo\\Pictures\\too_large.jpg'

/** Why the core would refuse the image at `path` as a cover (see above), or `null` if it is a good one. */
export function coverRefusal(path: string): 'cover_too_large' | 'cover_not_image' | null {
  const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase()
  if (name.includes('too_large')) return 'cover_too_large'
  if (name.includes('not_an_image')) return 'cover_not_image'
  return null
}

const OWN_COVER_COLOURS: readonly (readonly [string, string])[] = [
  ['#1d4ed8', '#172554'],
  ['#be185d', '#500724'],
  ['#15803d', '#052e16'],
  ['#c2410c', '#431407'],
  ['#6d28d9', '#2e1065'],
  ['#0e7490', '#083344'],
]
const OWN_COVER_SHAPES: readonly DemoCover['shape'][] = ['tree', 'moon', 'ship', 'lighthouse', 'mist']

/** The made-up cover of the image at `path`: always the same for the same path, ignoring case. */
export function ownCoverOf(path: string): DemoCover {
  let hash = 0
  for (const ch of path.toLowerCase()) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  const [from, to] = OWN_COVER_COLOURS[hash % OWN_COVER_COLOURS.length]
  return { from, to, shape: OWN_COVER_SHAPES[Math.floor(hash / OWN_COVER_COLOURS.length) % OWN_COVER_SHAPES.length] }
}

/** A made-up 600 × 900 cover, like those of the Steam library, in SVG. */
export function coverSvg(c: DemoCover): string {
  const shapes: Record<typeof c.shape, string> = {
    tree:
      '<path d="M300 170 L470 520 H130 Z" fill="#ccfbf1" opacity=".9"/><path d="M300 330 L520 720 H80 Z" fill="#5eead4" opacity=".55"/><rect x="282" y="700" width="36" height="110" fill="#042f2e"/>',
    moon: '<circle cx="380" cy="300" r="150" fill="#fef3c7"/><circle cx="440" cy="260" r="140" fill="#312e81"/><path d="M0 760 Q150 640 300 720 T600 680 V900 H0 Z" fill="#020617"/>',
    ship: '<circle cx="300" cy="420" r="210" fill="#fde68a" opacity=".25"/><path d="M300 250 L370 520 L300 480 L230 520 Z" fill="#fff7ed"/><circle cx="300" cy="380" r="22" fill="#7c2d12"/>',
    lighthouse: '<path d="M300 300 L600 180 V420 Z" fill="#fef9c3" opacity=".35"/><path d="M270 300 H330 L350 800 H250 Z" fill="#e2e8f0"/><rect x="262" y="270" width="76" height="40" fill="#fde047"/><path d="M0 800 H600 V900 H0 Z" fill="#020617"/>',
    mist:
      '<rect y="300" width="600" height="60" fill="#fecdd3" opacity=".35"/><rect y="420" width="600" height="80" fill="#fecdd3" opacity=".25"/><rect y="560" width="600" height="110" fill="#fecdd3" opacity=".18"/>',
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.from}"/><stop offset="1" stop-color="${c.to}"/></linearGradient></defs><rect width="600" height="900" fill="url(#g)"/>${shapes[c.shape]}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
