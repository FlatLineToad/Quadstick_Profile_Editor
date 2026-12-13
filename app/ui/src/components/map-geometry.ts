// The layout of the controller map: the photo of the controller (Xbox, DualSense or Switch 2 Pro, by the profile's
// platform) in the centre and, outside, one label per button (its name on top and the gesture below) joined to the button
// by a line, like a Unity map. Each controller brings its photo's size and its controls (`MapFrame`); the Xbox one is
// the one used when none is given.
//
// Everything is computed in screen pixels: the drawing's `viewBox` is the same size as its width on screen, so the
// text always comes out at the size requested here (it does not shrink with the window) and what adapts is the photo, which
// grows or shrinks, and the labels, which split into two lines if they do not fit. Back, Xbox and Start sit on top of the
// photo, in the centre, so that their lines cross neither the stick nor the d-pad.
//
// The position of each Xbox button in the photo comes from the owner's proposal (`docs/propuesta_mapa_mando.html`); those
// of the DualSense and the Switch 2 Pro, from their zones (`docs/mapa_mandos/`), with bands worked out the same way. All
// in fractions of the photo so they hold at any size. Each line at the sides is a diagonal out of the button and a horizontal
// into its label (a single horizontal if the button is already at the label's height): each label goes where its line
// arrives, inside a band of heights where the line crosses no other button. If the labels do not fit there (a narrow
// window, large text or very tall labels), the line keeps its height inside the photo and, outside it, goes to its label.

import { PHOTO_HEIGHT, PHOTO_WIDTH } from './map-zones'

export type Side = 'left' | 'top' | 'right'

export interface ControlDef {
  id: string
  /** The outputs it shows, in the order they are read (and traversed with the keyboard). */
  outputs: readonly string[]
  side: Side
  /** Side ones: the height at which the line would best run into its label, in fractions of the photo's height (within `band`). */
  anchor?: number
  /** The button's point in the photo, in fractions (u, v). */
  point: readonly [number, number]
  /**
   * Side ones: between which heights (fractions of the photo's height) the line can run into its label without crossing
   * another button or another line. The bands of a side do not overlap and go down in reading order.
   */
  band?: readonly [number, number]
  /** How far the point of the button's centre is shifted outwards, in fractions of the photo's width (buttons with a letter). */
  edge?: number
  /** Side ones: the angle of the diagonal that leaves the button, in degrees from the horizontal (45 if not given). */
  angle?: number
}

/** The Xbox controller's controls, in the order they are read: the left side from top to bottom, the centre and the right. */
export const CONTROLS: readonly ControlDef[] = [
  { id: 'LT', outputs: ['left_trigger'], side: 'left', anchor: 0.0635, band: [0, 0.09], point: [0.2578, 0.0635] },
  { id: 'LB', outputs: ['left_bumper'], side: 'left', anchor: 0.1289, band: [0.11, 0.22], point: [0.2637, 0.1289] },
  {
    id: 'LS',
    outputs: ['left_stick', 'left_joy_up', 'left_joy_down', 'left_joy_left', 'left_joy_right'],
    side: 'left',
    anchor: 0.3564,
    band: [0.27, 0.52],
    point: [0.2487, 0.3564],
  },
  // Down to the left, between the left and the lower arm, so as not to cross either.
  { id: 'dpad', outputs: ['dpad_N', 'dpad_S', 'dpad_W', 'dpad_E'], side: 'left', anchor: 0.72, band: [0.635, 0.96], point: [0.3678, 0.584] },
  { id: 'back', outputs: ['back'], side: 'top', point: [0.431, 0.3574], edge: 0.0312 },
  { id: 'guide', outputs: ['guide'], side: 'top', point: [0.5, 0.1953], edge: 0.0437 },
  { id: 'start', outputs: ['start'], side: 'top', point: [0.569, 0.3574], edge: 0.0312 },
  { id: 'RT', outputs: ['right_trigger'], side: 'right', anchor: 0.0635, band: [0, 0.09], point: [0.7422, 0.0635] },
  { id: 'RB', outputs: ['right_bumper'], side: 'right', anchor: 0.1289, band: [0.11, 0.185], point: [0.7363, 0.1289] },
  // Y cannot go down: B is in the way.
  { id: 'Y', outputs: ['Y'], side: 'right', anchor: 0.2607, band: [0.21, 0.288], point: [0.7617, 0.2607], edge: 0.0344 },
  { id: 'B', outputs: ['B'], side: 'right', anchor: 0.3594, band: [0.3, 0.4], point: [0.832, 0.3594], edge: 0.0344 },
  // X leaves between B and A, the only gap there is: a shallow diagonal that turns once past B.
  { id: 'X', outputs: ['X'], side: 'right', anchor: 0.48, band: [0.423, 0.5], point: [0.6901, 0.3594], edge: 0.0344, angle: 18 },
  { id: 'A', outputs: ['A'], side: 'right', anchor: 0.6, band: [0.51, 0.63], point: [0.7617, 0.459], edge: 0.0344 },
  {
    id: 'RS',
    outputs: ['right_stick', 'right_joy_up', 'right_joy_down', 'right_joy_left', 'right_joy_right'],
    side: 'right',
    anchor: 0.78,
    band: [0.66, 0.98],
    point: [0.6302, 0.584],
  },
]

/**
 * The DualSense's controls (PS5). Unlike the Xbox controller, its d-pad is above the left stick, and the PS button is low, in
 * the centre between the two sticks: its line rises straight across the touchpad, which is not a button of the profile.
 * L2 is the upper face of the shoulder and L1 the front one (`docs/mapa_mandos/LEEME.md`); the face buttons keep the
 * proportions of the Xbox ones, and so their bands.
 */
export const DUALSENSE_CONTROLS: readonly ControlDef[] = [
  { id: 'LT', outputs: ['left_trigger'], side: 'left', anchor: 0.0273, band: [0, 0.04], point: [0.1955, 0.0273] },
  // Down past the d-pad's upper-left corner, if its label has to go lower.
  { id: 'LB', outputs: ['left_bumper'], side: 'left', anchor: 0.0487, band: [0.045, 0.31], point: [0.1955, 0.0487] },
  // Down to the left, between the left and the lower arm, so as not to cross either.
  { id: 'dpad', outputs: ['dpad_N', 'dpad_S', 'dpad_W', 'dpad_E'], side: 'left', anchor: 0.4, band: [0.33, 0.45], point: [0.201, 0.2789] },
  {
    id: 'LS',
    outputs: ['left_stick', 'left_joy_up', 'left_joy_down', 'left_joy_left', 'left_joy_right'],
    side: 'left',
    anchor: 0.4728,
    band: [0.47, 0.98],
    point: [0.3458, 0.4728],
  },
  { id: 'back', outputs: ['back'], side: 'top', point: [0.2747, 0.1268], edge: 0.022 },
  { id: 'guide', outputs: ['guide'], side: 'top', point: [0.5, 0.4589], edge: 0.0346 },
  { id: 'start', outputs: ['start'], side: 'top', point: [0.7251, 0.1268], edge: 0.022 },
  { id: 'RT', outputs: ['right_trigger'], side: 'right', anchor: 0.0273, band: [0, 0.04], point: [0.8045, 0.0273] },
  { id: 'RB', outputs: ['right_bumper'], side: 'right', anchor: 0.0487, band: [0.045, 0.11], point: [0.8045, 0.0487] },
  { id: 'Y', outputs: ['Y'], side: 'right', anchor: 0.1769, band: [0.126, 0.204], point: [0.8002, 0.1769], edge: 0.0306 },
  { id: 'B', outputs: ['B'], side: 'right', anchor: 0.2799, band: [0.2205, 0.32], point: [0.871, 0.2799], edge: 0.0306 },
  // Square's line runs between Circle and Cross, steeper than on the Xbox one (22°) so that in an 800 px window it still
  // reaches its band, which ends lower, before the edge of the photo.
  { id: 'X', outputs: ['X'], side: 'right', anchor: 0.4, band: [0.343, 0.43], point: [0.7296, 0.2797], edge: 0.0306, angle: 22 },
  { id: 'A', outputs: ['A'], side: 'right', anchor: 0.52, band: [0.434, 0.553], point: [0.8003, 0.3826], edge: 0.0306 },
  {
    id: 'RS',
    outputs: ['right_stick', 'right_joy_up', 'right_joy_down', 'right_joy_left', 'right_joy_right'],
    side: 'right',
    anchor: 0.67,
    band: [0.565, 0.98],
    point: [0.6543, 0.4728],
  },
]

/**
 * The Switch 2 Pro's controls: laid out like the Xbox controller (left stick up, d-pad down; face buttons up, right
 * stick down). ZL and L are the upper and lower half of the same grey band. The face buttons go by POSITION: the output
 * `A` is the bottom button, which on the Switch is B (`docs/mapa_mandos/LEEME.md`).
 */
export const SWITCH_CONTROLS: readonly ControlDef[] = [
  { id: 'LT', outputs: ['left_trigger'], side: 'left', anchor: 0.052, band: [0, 0.06], point: [0.2119, 0.052] },
  { id: 'LB', outputs: ['left_bumper'], side: 'left', anchor: 0.0719, band: [0.065, 0.2], point: [0.2119, 0.0719] },
  {
    id: 'LS',
    outputs: ['left_stick', 'left_joy_up', 'left_joy_down', 'left_joy_left', 'left_joy_right'],
    side: 'left',
    anchor: 0.312,
    band: [0.22, 0.45],
    point: [0.2383, 0.312],
  },
  // Down to the left, between the left and the lower arm, so as not to cross either.
  { id: 'dpad', outputs: ['dpad_N', 'dpad_S', 'dpad_W', 'dpad_E'], side: 'left', anchor: 0.65, band: [0.55, 0.96], point: [0.3597, 0.4959] },
  { id: 'back', outputs: ['back'], side: 'top', point: [0.3834, 0.2078], edge: 0.026 },
  { id: 'guide', outputs: ['guide'], side: 'top', point: [0.5584, 0.3111], edge: 0.029 },
  { id: 'start', outputs: ['start'], side: 'top', point: [0.6159, 0.2078], edge: 0.026 },
  { id: 'RT', outputs: ['right_trigger'], side: 'right', anchor: 0.052, band: [0, 0.06], point: [0.788, 0.052] },
  { id: 'RB', outputs: ['right_bumper'], side: 'right', anchor: 0.0719, band: [0.065, 0.15], point: [0.788, 0.0719] },
  { id: 'Y', outputs: ['Y'], side: 'right', anchor: 0.2191, band: [0.1715, 0.2448], point: [0.7496, 0.2191], edge: 0.036 },
  { id: 'B', outputs: ['B'], side: 'right', anchor: 0.3117, band: [0.2559, 0.3498], point: [0.8273, 0.3117], edge: 0.036 },
  { id: 'X', outputs: ['X'], side: 'right', anchor: 0.4251, band: [0.3714, 0.4438], point: [0.6718, 0.3117], edge: 0.036, angle: 18 },
  { id: 'A', outputs: ['A'], side: 'right', anchor: 0.5375, band: [0.453, 0.5657], point: [0.7496, 0.405], edge: 0.036 },
  {
    id: 'RS',
    outputs: ['right_stick', 'right_joy_up', 'right_joy_down', 'right_joy_left', 'right_joy_right'],
    side: 'right',
    anchor: 0.7,
    band: [0.58, 0.98],
    point: [0.6174, 0.5006],
  },
]

/** A controller's photo (the size of the frame its zones are in) and its controls: what the map is laid out around. */
export interface MapFrame {
  width: number
  height: number
  controls: readonly ControlDef[]
  /**
   * The narrowest the photo gets, in screen px, with the labels at the sides: below it its press zones would overlap. In a
   * card too narrow for it the map is stacked, and only there (a card narrower than the window allows) it can be smaller.
   */
  minPhoto: number
}

// ------------------------------------------------------------------------------------------ measurements

/** The text size, in screen pixels with the system text at its normal size (16 px); everything scales with it. */
export const NAME_FONT_SIZE = 14
export const PILL_FONT_SIZE = 12.5
export const EXTRA_FONT_SIZE = 11.5
const NAME_HEIGHT = 18
const PILL_PADDING_X = 7
const PILL_LINE_HEIGHT = 15
const PILL_PADDING_Y = 2.5
const ROW_GAP = 4
const EXTRA_HEIGHT = 14
const UNASSIGNED_HEIGHT = 18
/** Between the photo's edge and the text, and between the photo's edge and where the line ends. */
const TEXT_GAP = 30
const LINE_GAP = 14
const MARGIN = 4
const BOX_GAP = 4
/** Between Back, Xbox and Start. */
const TOP_GAP = 12
/** Between the lowest part of the top labels and the photo: their lines pass through there. */
const TOP_BAND = 18
/** At what height in that band the horizontal leg of the top lines runs, measured from the lowest part of the labels. */
const TOP_LEG = 10
/**
 * The Xbox photo, in the map with the labels at the sides: never below 300 px (and the labels split before it is taken
 * from the photo). Each controller has its own minimum (`MapFrame.minPhoto`): the smallest photo at which its press
 * zones are 24 × 24 px without overlapping (`map-press.test.ts`).
 */
const PHOTO_MIN = 300
const PHOTO_MAX = 520
const PHOTO_FRACTION = 0.5
const PHOTO_PREFERRED = 400
/** The narrowest a column of labels is allowed to get before switching to the stacked map (with the text at its normal size). */
const MIN_COLUMN = 100
/** The smallest photo that is drawn (only in a card narrower than the window allows). */
const PHOTO_ABSOLUTE = 100

/** The Xbox controller's frame: the one the map is laid out around when no other is given. */
export const XBOX_FRAME: MapFrame = { width: PHOTO_WIDTH, height: PHOTO_HEIGHT, controls: CONTROLS, minPhoto: PHOTO_MIN }
/** Where a side line best enters its label, from its top: in the gap between the name and the first pill. */
const END_Y = 18
/** Where it may enter it, from its top: from the top of the name to the bottom of the first pill. */
const LAND_TOP = 2
const LAND_BOTTOM = 36
const ROWS_Y = 20
/** The width floor of the top labels (otherwise «PS1 ▼ Sorbo suave» would break into a narrow column). */
const MIN_TOP_WIDTH = 160

/** The width of a text at a given font size, in pixels. */
export type Measure = (text: string, fontSize: number, bold?: boolean) => number

const NARROW = new Set([...'ijlI.,:;·|!\''])
const MEDIUM = new Set([...'ftr()[]'])
const WIDE = new Set([...'mwMW'])

/** What a character takes up, in «em», erring on the high side (Segoe UI bold and similar). */
function widthOf(c: string): number {
  if (c === ' ') return 0.3
  if (NARROW.has(c)) return 0.32
  if (MEDIUM.has(c)) return 0.42
  if (WIDE.has(c)) return 0.92
  // The arrows and the PlayStation symbols (✕ ○ □ △), which some fonts draw a whole letter wide.
  if (/[←→↑↓▲▼✕○□△]/.test(c)) return 1
  if (/[0-9]/.test(c)) return 0.6
  if (/[A-ZÁÉÍÓÚÑ]/.test(c)) return 0.7
  return 0.58
}

/** The approximate width of a text, on the high side: it decides whether a label fits and sizes its pill. */
export function measureApprox(text: string, fontSize: number): number {
  let em = 0
  for (const c of text) em += widthOf(c)
  return em * fontSize
}

/** The text in lines of at most `max` width, split by words (a word longer than that stays whole). */
export function splitByWords(text: string, max: number, measure: (t: string) => number): string[] {
  if (measure(text) <= max) return [text]
  const lines: string[] = []
  let current = ''
  for (const word of text.split(' ')) {
    const trial = current ? `${current} ${word}` : word
    if (!current || measure(trial) <= max) {
      current = trial
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

/** The measurements that depend on the system text size: `f` is that size divided by 16 px (1 = normal). */
interface Metrics {
  f: number
  nameFontSize: number
  pillFontSize: number
  extraFontSize: number
  nameHeight: number
  paddingX: number
  lineHeight: number
  paddingY: number
  extraHeight: number
  unassignedHeight: number
  endY: number
  landTop: number
  landBottom: number
  rowsY: number
  minColumn: number
}

function metrics(f: number): Metrics {
  return {
    f,
    nameFontSize: NAME_FONT_SIZE * f,
    pillFontSize: PILL_FONT_SIZE * f,
    extraFontSize: EXTRA_FONT_SIZE * f,
    nameHeight: NAME_HEIGHT * f,
    paddingX: PILL_PADDING_X * f,
    lineHeight: PILL_LINE_HEIGHT * f,
    paddingY: PILL_PADDING_Y * f,
    extraHeight: EXTRA_HEIGHT * f,
    unassignedHeight: UNASSIGNED_HEIGHT * f,
    endY: END_Y * f,
    landTop: LAND_TOP * f,
    landBottom: LAND_BOTTOM * f,
    rowsY: ROWS_Y * f,
    minColumn: MIN_COLUMN * f,
  }
}

// ------------------------------------------------------------------------------------- the layout

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** A control's gesture: what is written in its pill and, if it has one, the line below («proporcional»). */
export interface RowEntry {
  output: string
  text: string
  extra: string | null
}

/** What has to be written for a control: its name, the gestures (if any) and, if it has none, «Sin asignar». */
export interface ControlEntry {
  id: string
  name: string
  rows: readonly RowEntry[]
  unassigned: string
}

export interface TextLine {
  text: string
  x: number
  /** The line's centre. */
  y: number
}

export interface LaidOutRow {
  output: string
  /** The pill. */
  box: Rect
  lines: TextLine[]
  /** The line below the pill («proporcional», what it does in the game), split if it does not fit; empty if it has none. */
  extra: TextLine[]
}

export interface LaidOutControl {
  def: ControlDef
  /** The whole label (name, pills and «proporcional» lines). */
  box: Rect
  /** Which side of the point `x` the text is aligned to. */
  alignment: 'start' | 'end' | 'middle'
  /** The name («Y», «Y - Saltar»), split into lines if it does not fit. */
  name: TextLine[]
  rows: LaidOutRow[]
  unassigned: TextLine | null
  /** The line, from the button to the label; empty in the stacked map, which carries no lines. */
  line: [number, number][]
}

export interface MapLayout {
  width: number
  height: number
  photo: Rect
  /** Screen pixels per pixel of the original photo. */
  scale: number
  /** `side`: the photo in the centre and the labels outside, joined with lines. `stacked`: the photo on top and the labels below, without lines (the card is very narrow). */
  mode: 'side' | 'stacked'
  /** Each element's text size, already with the system text size applied. */
  fontSizes: { name: number; pill: number; extra: number }
  controls: LaidOutControl[]
}

export interface MapOptions {
  /** The system text size divided by 16 px (`rem` / 16): 1 is the normal one. */
  text?: number
  /** The controller's photo and controls; the Xbox one if not given. */
  frame?: MapFrame
}

interface PreparedBox {
  def: ControlDef
  input: ControlEntry
  width: number
  height: number
  /** The name, split for the width given. */
  name: string[]
  /** The split rows, with their width and height, for the width given; `extra`, the line below, split as well. */
  rows: { row: RowEntry; lines: string[]; extra: string[]; width: number; height: number }[]
}

function prepare(def: ControlDef, input: ControlEntry, maxWidth: number, measure: Measure, m: Metrics): PreparedBox {
  const measurePill = (t: string) => measure(t, m.pillFontSize, true)
  const measureName = (t: string) => measure(t, m.nameFontSize, true)
  const measureExtra = (t: string) => measure(t, m.extraFontSize)
  const rows = input.rows.map((row) => {
    const lines = splitByWords(row.text, maxWidth - 2 * m.paddingX, measurePill)
    const text = Math.max(...lines.map(measurePill))
    const height = lines.length * m.lineHeight + 2 * m.paddingY
    const extra = row.extra ? splitByWords(row.extra, maxWidth, measureExtra) : []
    return { row, lines, extra, width: text + 2 * m.paddingX, height }
  })
  const name = splitByWords(input.name, maxWidth, measureName)
  let width = Math.max(...name.map(measureName))
  let height = m.rowsY + (name.length - 1) * m.nameHeight
  if (rows.length === 0) {
    width = Math.max(width, measure(input.unassigned, m.pillFontSize))
    height += m.unassignedHeight
  }
  rows.forEach((f, i) => {
    width = Math.max(width, f.width, ...f.extra.map(measureExtra))
    height += f.height + f.extra.length * m.extraHeight + (i > 0 ? ROW_GAP : 0)
  })
  return { def, input, width: Math.min(width, maxWidth), height, name, rows }
}

const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), high)

/**
 * Where a side column puts its heads (the top edge of each) so that each line runs into its label inside its `band`: the
 * line enters between `landTop` and `landBottom` px below the head, best at the `preferred` height and with the head
 * `endY` px above it. Without overlapping (`heights` plus `gap`) nor rising above `minimum`. If they do not all fit, the
 * lower ones go down, even out of their band.
 */
export function intoBands(
  bands: readonly (readonly [number, number])[],
  preferred: readonly number[],
  heights: readonly number[],
  gap: number,
  minimum: number,
  m: Pick<Metrics, 'landTop' | 'landBottom' | 'endY'>,
): number[] {
  // From top to bottom, as high as each can go and still have its line arrive inside its band.
  const low: number[] = []
  bands.forEach(([b], i) => {
    const below = i === 0 ? minimum : low[i - 1] + heights[i - 1] + gap
    low.push(Math.max(below, b - m.landBottom))
  })
  // From bottom to top, each one as close as possible to its preferred height without pushing the one below.
  const heads = [...low]
  for (let i = bands.length - 1; i >= 0; i--) {
    const best = Math.max(low[i], preferred[i] - m.endY)
    heads[i] = i === bands.length - 1 ? best : Math.min(best, heads[i + 1] - gap - heights[i])
  }
  return heads
}

/** A label in place: `x` is where the text is aligned and `y` its top. */
function place(c: PreparedBox, x: number, y: number, alignment: 'start' | 'end' | 'middle', m: Metrics): Omit<LaidOutControl, 'line'> {
  const left = alignment === 'end' ? x - c.width : alignment === 'middle' ? x - c.width / 2 : x
  const nameBelow = (c.name.length - 1) * m.nameHeight
  let yRow = y + m.rowsY + nameBelow
  const rows: LaidOutRow[] = c.rows.map(({ row, lines, extra: below, width, height }) => {
    const box: Rect = {
      x: alignment === 'end' ? x - width : alignment === 'middle' ? x - width / 2 : x,
      y: yRow,
      width,
      height,
    }
    const centerX = box.x + width / 2
    const text = lines.map((t, i) => ({ text: t, x: centerX, y: box.y + m.paddingY + m.lineHeight * (i + 0.5) }))
    const extra = below.map((t, i) => ({ text: t, x, y: box.y + height + m.extraHeight * (i + 0.5) }))
    yRow += height + extra.length * m.extraHeight + ROW_GAP
    return { output: row.output, box, lines: text, extra }
  })
  return {
    def: c.def,
    box: { x: left, y, width: c.width, height: c.height },
    alignment,
    name: c.name.map((t, i) => ({ text: t, x, y: y + m.nameHeight * (i + 0.5) })),
    rows,
    unassigned: c.rows.length === 0 ? { text: c.input.unassigned, x, y: y + m.rowsY + nameBelow + m.unassignedHeight / 2 } : null,
  }
}

/**
 * Where everything goes with the drawing at `width` pixels. `controls` gives what is written on each one (by `id`); those that
 * are missing are skipped. With room for a 300 px photo and two columns of labels at its sides (with the text at its
 * normal size, about 550 px), the map is `side`; with less, `stacked`.
 */
export function layOutMap(controls: readonly ControlEntry[], width: number, measure: Measure = measureApprox, options: MapOptions = {}): MapLayout {
  const m = metrics(options.text ?? 1)
  const frame = options.frame ?? XBOX_FRAME
  const has = (def: ControlDef) => controls.find((c) => c.id === def.id)
  const defs = frame.controls.filter((d) => has(d))
  const available = width - 2 * MARGIN
  const letters = { name: m.nameFontSize, pill: m.pillFontSize, extra: m.extraFontSize }
  if (available < frame.minPhoto + 2 * (m.minColumn + TEXT_GAP)) return stacked(defs, has, width, available, measure, m, letters, frame)

  // The side columns measure as much as the widest label, but without taking from the photo what belongs to it (half the
  // width, between the controller's minimum, 300 px for the Xbox one, and 400 px): if they do not fit, the labels split
  // into two lines. If room is left over, the photo grows up to 520 px.
  const naturals = (side: Side) =>
    Math.max(0, ...defs.filter((d) => d.side === side).map((d) => prepare(d, has(d)!, 1e6, measure, m).width))
  const natural = Math.max(naturals('left'), naturals('right'))
  const minPhoto = Math.max(frame.minPhoto, Math.min(PHOTO_PREFERRED, PHOTO_FRACTION * available))
  const columnWidth = Math.min(natural, Math.max(m.minColumn, (available - minPhoto) / 2 - TEXT_GAP))
  const photoWidth = Math.min(PHOTO_MAX, available - 2 * (columnWidth + TEXT_GAP))
  const photoHeight = (photoWidth * frame.height) / frame.width
  const scale = photoWidth / frame.width
  const photoX = (width - photoWidth) / 2

  // At the top, in the centre: Back, Xbox and Start, side by side, each at most a third of what there is.
  const topWidth = Math.min(Math.max(columnWidth, MIN_TOP_WIDTH * m.f), (available - 2 * TOP_GAP) / 3)
  const up = defs.filter((d) => d.side === 'top').map((d) => prepare(d, has(d)!, topWidth, measure, m))
  const topHeight = Math.max(0, ...up.map((c) => c.height))
  const photoY = MARGIN + topHeight + TOP_BAND
  const photo: Rect = { x: photoX, y: photoY, width: photoWidth, height: photoHeight }
  const toPixels = (u: number, v: number): [number, number] => [photoX + u * photoWidth, photoY + v * photoHeight]

  const result: LaidOutControl[] = []

  // At the top: Xbox right above its button and Back and Start on either side, with a gap between them. Each line rises
  // straight from its button to a leg that runs below all the labels (at height `yLeg`) and from there
  // rises straight to the centre of its own: none crosses another or passes below someone else's label.
  const yLeg = MARGIN + topHeight + TOP_LEG
  const center = width / 2
  const xbox = up.find((c) => c.def.id === 'guide')
  const xboxHalf = xbox ? xbox.width / 2 + TOP_GAP : TOP_GAP / 2
  for (const c of up) {
    const side = c.def.id === 'back' ? -1 : c.def.id === 'start' ? 1 : 0
    const cx = center + side * (xboxHalf + c.width / 2)
    const base = place(c, cx, MARGIN, 'middle', m)
    const [bx, by] = toPixels(c.def.point[0], c.def.point[1])
    const end: [number, number] = [cx, MARGIN + c.height + 3]
    const path: [number, number][] = Math.abs(bx - cx) < 0.5 ? [[cx, end[1]]] : [[bx, yLeg], [cx, yLeg], end]
    result.push({ ...base, line: lineFromButton(c.def, [bx, by], path, photoWidth) })
  }

  // At the sides: each label where its line arrives, so that the line is a diagonal and a horizontal. A column may rise
  // beside the top labels if none of them reaches it.
  const topBoxes = result.map((r) => r.box)
  for (const side of ['left', 'right'] as const) {
    const sideDefs = defs.filter((d) => d.side === side)
    const boxes = sideDefs.map((d) => prepare(d, has(d)!, columnWidth, measure, m))
    const toY = (v: number) => photoY + v * photoHeight
    const bands = sideDefs.map((d) => [toY(d.band?.[0] ?? 0), toY(d.band?.[1] ?? 1)] as const)
    const preferred = sideDefs.map((d) => toY(d.anchor ?? 0))
    const x = side === 'left' ? photoX - TEXT_GAP : photoX + photoWidth + TEXT_GAP
    const columnLeft = side === 'left' ? x - columnWidth : x
    const columnRight = side === 'left' ? x : x + columnWidth
    const reached = topBoxes.some((r) => r.x < columnRight + BOX_GAP && columnLeft - BOX_GAP < r.x + r.width)
    const heads = intoBands(bands, preferred, boxes.map((c) => c.height), BOX_GAP, reached ? yLeg + BOX_GAP : MARGIN, m)
    sideDefs.forEach((def, i) => {
      const c = boxes[i]
      const y = heads[i]
      const base = place(c, x, y, side === 'left' ? 'end' : 'start', m)
      const [bx, by] = toPixels(def.point[0], def.point[1])
      const [low, high] = bands[i]
      // The height of the horizontal: the preferred one if the label lets it in there; if not, the nearest in its band.
      const from = Math.max(low, y + m.landTop)
      const to = Math.min(high, y + m.landBottom)
      const lands = from <= to
      const channel = lands ? clamp(preferred[i], from, to) : clamp(preferred[i], low, high)
      const out = side === 'left' ? -1 : 1
      const xEdge = side === 'left' ? photoX : photoX + photoWidth
      const xEnd = xEdge + out * LINE_GAP
      // On a lettered button the line starts on its edge, already in the direction of the diagonal; if the edge reaches the
      // height of the horizontal, the horizontal starts there.
      const angle = ((def.angle ?? 45) * Math.PI) / 180
      const edge = (def.edge ?? 0) * photoWidth
      const dy = channel - by
      const down = Math.sign(dy)
      let route: [number, number][]
      if (Math.abs(dy) < 0.5) route = [[bx + out * edge, channel]]
      else if (Math.abs(dy) <= edge * Math.sin(angle)) route = [[bx + out * Math.sqrt(edge * edge - dy * dy), channel]]
      else {
        const start: [number, number] = [bx + out * edge * Math.cos(angle), by + down * edge * Math.sin(angle)]
        const run = Math.abs(channel - start[1]) / Math.tan(angle)
        route = [start, [out * (start[0] + out * run) < out * xEdge ? start[0] + out * run : xEdge, channel]]
      }
      // If the label could not go where its line arrives (they do not fit), the line leaves the photo at its height and,
      // outside, goes to the label.
      const rest: [number, number][] = lands ? [[xEnd, channel]] : [[xEdge, channel], [xEnd, clamp(channel, y + m.landTop, y + m.landBottom)]]
      const line = [...route, ...rest].filter(([px, py], k, all) => k === 0 || px !== all[k - 1][0] || py !== all[k - 1][1])
      result.push({ ...base, line })
    })
  }

  const height = Math.max(photoY + photoHeight + MARGIN, ...result.map((r) => r.box.y + r.box.height + MARGIN))
  return { width, height, photo, scale, mode: 'side', fontSizes: letters, controls: frame.controls.flatMap((d) => result.filter((r) => r.def === d)) }
}

/**
 * The map of a very narrow card (a 900 px window with zoom at 150 %): the photo on top, as wide as
 * it can be, and the labels below, in two columns (left and centre on the left, right on the right), without lines
 * (name on top and gesture below, as always). The photo is not
 * left in a corner with tiny zones: it is what takes up the most.
 */
function stacked(
  defs: readonly ControlDef[],
  has: (def: ControlDef) => ControlEntry | undefined,
  width: number,
  available: number,
  measure: Measure,
  m: Metrics,
  letters: MapLayout['fontSizes'],
  frame: MapFrame,
): MapLayout {
  const photoWidth = Math.max(PHOTO_ABSOLUTE, Math.min(PHOTO_MAX, available))
  const photoHeight = (photoWidth * frame.height) / frame.width
  const photo: Rect = { x: (width - photoWidth) / 2, y: MARGIN, width: photoWidth, height: photoHeight }
  const columnWidth = (available - TOP_GAP) / 2
  const columns = [MARGIN, MARGIN + columnWidth + TOP_GAP]
  const low = [photo.y + photoHeight + TOP_GAP, photo.y + photoHeight + TOP_GAP]
  const result: LaidOutControl[] = []
  // As in the reading order: in the left column, the left buttons and the centre ones; in the right
  // column, the right ones. This way the list reads from top to bottom, the left column and then the right.
  for (const def of defs) {
    const c = prepare(def, has(def)!, columnWidth, measure, m)
    const k = def.side === 'right' ? 1 : 0
    result.push({ ...place(c, columns[k], low[k], 'start', m), line: [] })
    low[k] += c.height + BOX_GAP
  }
  const height = Math.max(photo.y + photoHeight + MARGIN, ...result.map((r) => r.box.y + r.box.height + MARGIN))
  return { width, height, photo, scale: photoWidth / frame.width, mode: 'stacked', fontSizes: letters, controls: result }
}

/** The line starts at the button: on the lettered ones, shifted outwards from the centre, in the direction in which it leaves. */
function lineFromButton(def: ControlDef, center: [number, number], rest: [number, number][], photoWidth: number): [number, number][] {
  const [sx, sy] = rest[0]
  const length = Math.hypot(sx - center[0], sy - center[1])
  const edge = (def.edge ?? 0) * photoWidth
  const start: [number, number] =
    edge > 0 && length > 0 ? [center[0] + ((sx - center[0]) / length) * edge, center[1] + ((sy - center[1]) / length) * edge] : center
  return [start, ...rest]
}
