// A small core for the tests of the sheet view: it keeps a profile's CSV as a grid and edits it as the real core's
// `edit_sheet` does (`app/crates/profiles/src/sheet.rs`), so that a test sees the sheet and the visual editor change
// together. Not the demo: the demo's sheet is read-only. It answers the sheet's commands and the views; the rest goes to
// the demo underneath (`sheetPlatform`).
import { createDemo, type DemoOptions } from '@/api/demo'
import type { Api } from '@/api/api'
import type { Platform } from '@/api/platform'
import type { Finding } from '@/api/generated/Finding'
import type { GridOp } from '@/api/generated/GridOp'
import type { GridReason } from '@/api/generated/GridReason'
import type { ModeState } from '@/api/generated/ModeState'
import type { ModeView } from '@/api/generated/ModeView'
import type { ProfileView } from '@/api/generated/ProfileView'
import type { RowReason } from '@/api/generated/RowReason'
import type { RowView } from '@/api/generated/RowView'
import type { SheetKind } from '@/api/generated/SheetKind'
import type { SheetView } from '@/api/generated/SheetView'
import type { SheetVocabulary } from '@/api/generated/SheetVocabulary'
import { assignableInput, COMBINATION_INPUTS, INPUTS, runsInput, runsOutput } from '@/logic/capabilities'

const COLUMNS = 12

/** Two modes, a sequence (a row the visual editor doesn't change), an infrared output and a `Preferences` sheet. */
export const SMALL_CSV = [
  'Profile Name,,Mode one', //               1
  'small.csv', //                            2: the file name
  'XBox Outputs,Function,usb', //            3
  'A,normal,mp_center_puff', //              4
  'B,normal,mp_center_sip', //               5
  'ir_play,normal,lip', //                   6: infrared, not run
  'X,normal,mp_left_sip,mp_right_sip', //    7: a sequence
  '', //                                     8
  'Profile Name,,Mode two', //               9
  '', //                                     10
  'XBox Outputs,Function,usb', //            11
  'Y,normal,mp_left_sip', //                 12
  '', //                                     13
  'Preferences', //                          14
  '', //                                     15
  'Preference,Value,Units,Description', //   16
  'mouse_speed,200', //                      17
].join('\n')

const keywordOf = (cells: readonly string[]) => (cells[0] ?? '').trim().toLowerCase()
/** A blank line of the kind that ends a mode (`ends_the_sheet` in `sheet.rs`): no cells, or one with only spaces. `,` is not one. */
const endsTheSheet = (cells: readonly string[]) => cells.length === 0 || (cells.length === 1 && cells[0].trim() === '')
const KIND: Record<string, SheetKind> = { 'profile name': 'mode', preferences: 'preferences', infrared: 'other' }

function gridError(reason: GridReason): never {
  throw { kind: 'profile', text: `grid: ${reason.code}`, cause: { kind: 'grid', reason } }
}

export class SheetCore {
  grid: string[][]
  /** Every sheet edit received, in order. */
  readonly ops: GridOp[] = []
  /** Findings the review adds to the ones the core works out (a validator problem in a cell, say). */
  extraFindings: Finding[] = []
  /** How many times the profile's undo was asked for. */
  undos = 0
  redos = 0
  /** The most commands of the profile it was answering at the same time: 1 if each one waited for the one before. */
  peak = 0
  private running = 0
  private held = new Map<string, Promise<void>>()
  private past: string[][][] = []
  private future: string[][][] = []

  constructor(csv: string = SMALL_CSV) {
    this.grid = csv.split('\n').map((line) => (line === '' ? [] : line.split(',')))
  }

  /**
   * Holds back the commands named `command` (`editSheet`, `undo`…) until the function it gives is called: to look at the
   * app while one is on its way, as with a slow core. Each one is answered in the order it came.
   */
  hold(command: string): () => void {
    let release!: () => void
    this.held.set(command, new Promise<void>((r) => (release = r)))
    return () => {
      this.held.delete(command)
      release()
    }
  }

  /** Runs a command of the profile: after its hold, if it has one, and counting how many are answered at once. */
  async answer<T>(command: string, run: () => Promise<T>): Promise<T> {
    this.running++
    this.peak = Math.max(this.peak, this.running)
    try {
      // Without a hold it runs at once, as the demo does: what it records is there when the call returns.
      const held = this.held.get(command)
      if (held) await held
      return await run()
    } finally {
      this.running--
    }
  }

  get dirty(): boolean {
    return this.past.length > 0
  }

  /** The rows (from 0) where a sheet starts, with its kind. */
  private starts(grid = this.grid): { at: number; kind: SheetKind }[] {
    return grid.flatMap((cells, at) => (KIND[keywordOf(cells)] ? [{ at, kind: KIND[keywordOf(cells)] }] : []))
  }

  /** The file-name row (from 1): the one after the first sheet's keyword. */
  private fileNameRow(grid = this.grid): number {
    return (this.starts(grid)[0]?.at ?? 0) + 2
  }

  sheets(): SheetView[] {
    const starts = this.starts()
    let mode = 0
    return starts.map(({ at, kind }, index) => {
      const from = index === 0 ? 0 : at
      const to = starts[index + 1]?.at ?? this.grid.length
      if (kind === 'mode') mode++
      return {
        index,
        kind,
        name: kind === 'mode' ? (this.grid[at][2] ?? '') : (this.grid[at][0] ?? ''),
        mode: kind === 'mode' ? mode : null,
        rows: this.grid.slice(from, to).map((cells, i) => ({
          row: from + i + 1,
          cells: Array.from({ length: COLUMNS }, (_, c) => cells[c] ?? ''),
          file_name_row: from + i + 1 === this.fileNameRow(),
        })),
      }
    })
  }

  /** The modes as the core's `mode_rows` gives them (without mode settings, which the small CSV has none of). */
  modes(): ModeView[] {
    return this.sheets()
      .filter((s) => s.kind === 'mode')
      .map((s): ModeView => {
        const assignments = s.rows.slice(3).filter((r) => r.cells[0].trim() !== '')
        const inputsOf = (cells: string[]) => cells.slice(2, 10).filter((c) => c.trim() !== '')
        const shown = new Set<number>()
        const view = (r: (typeof assignments)[number], editable: boolean, inputs: string[]): RowView => {
          const reason: RowReason | null =
            inputs.length > 1 ? { code: 'unsupported_sequence' }
            : !runsInput(inputs[0] ?? '') ? { code: 'unsupported_input' }
            : !runsOutput(r.cells[0]) ? { code: 'unsupported_output' }
            : null
          return {
            row: r.row,
            inputs,
            output: r.cells[0],
            action: r.cells[11] || null,
            note: r.cells[10].trim() || null,
            function: r.cells[1].split(' ')[0] || 'normal',
            params: r.cells[1].split(' ').slice(1).join(' '),
            available: true,
            supported: reason === null,
            reason,
            editable,
          }
        }
        const rows: RowView[] = [...INPUTS, ...COMBINATION_INPUTS].flatMap((input): RowView[] => {
          const mine = assignments.filter((r) => {
            const inputs = inputsOf(r.cells)
            return inputs.length === 1 && inputs[0] === input
          })
          if (mine.length === 0) {
            return [{ row: null, inputs: [input], output: null, action: null, note: null, function: 'normal', params: '', available: true, supported: true, reason: null, editable: true }]
          }
          return mine.map((r) => {
            shown.add(r.row)
            return view(r, true, [input])
          })
        })
        const rest = assignments
          .filter((r) => !shown.has(r.row))
          .map((r) => {
            const inputs = inputsOf(r.cells)
            return view(r, inputs.length === 1 && assignableInput(inputs[0]), inputs)
          })
        // The channel is cell C of the mode's `XBox Outputs` row: the controller runs `usb` and `both`.
        const channel = (s.rows.find((r) => keywordOf(r.cells) === 'xbox outputs')?.cells[2] ?? '').trim()
        const state: ModeState = ['usb', 'both'].includes(channel.toLowerCase()) ? { code: 'runs' } : { code: 'not_usb', channel }
        return { n: s.mode!, name: s.name || null, state, rows: [...rows, ...rest], settings: [] }
      })
  }

  /** What the controller doesn't run, as the core's review says it (`row_not_runnable`). */
  findings(): Finding[] {
    const modes = this.modes()
    // A mode the controller doesn't run is a finding about the mode, with no row (`modes_not_running` in `review.rs`).
    const notRunning = modes
      .filter((m) => m.state.code !== 'runs')
      .map((m): Finding => ({ severity: 'serious', mode: m.n, input: null, cell_row: null, code: 'mode_not_running', state: m.state }))
    const rows = modes.flatMap((m) =>
      m.rows
        .filter((r) => !r.supported && r.row !== null)
        .map((r): Finding => ({
          severity: 'serious',
          mode: m.n,
          input: r.editable ? r.inputs[0] : null,
          cell_row: r.row,
          code: 'row_not_runnable',
          reason: r.reason!,
        })),
    )
    // Ordered as the core orders them: by severity, mode and row (with no mode or row first).
    const rank = { serious: 0, warning: 1, note: 2 }
    const key = (f: Finding) => [rank[f.severity], f.mode ?? -1, f.cell_row ?? -1]
    return [...notRunning, ...rows, ...this.extraFindings].sort((a, b) => {
      const [x, y] = [key(a), key(b)]
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
    })
  }

  vocabulary(): SheetVocabulary {
    const by_column = Array.from({ length: COLUMNS }, () => [] as { word: string; runs: boolean }[])
    by_column[0] = [
      { word: 'A', runs: true },
      { word: 'B', runs: true },
      { word: 'Y', runs: true },
      { word: 'mouse_speed', runs: true },
      { word: 'ir_play', runs: false },
    ]
    by_column[1] = [{ word: 'normal', runs: true }]
    for (let c = 2; c < 10; c++) by_column[c] = [{ word: 'mp_center_puff', runs: true }, { word: 'lip', runs: true }]
    return { by_column }
  }

  edit(op: GridOp) {
    this.ops.push(op)
    const before = this.grid.map((r) => [...r])
    const next = before.map((r) => [...r])
    const len = next.length
    const fileRow = this.fileNameRow()
    const protectedCell = () => gridError({ code: 'protected_cell', row: fileRow, col: 0 })
    const existing = (row: number) => (row >= 1 && row <= len ? row : gridError({ code: 'no_such_row', row }))
    const put = (row: number, col: number, value: string) => {
      const cells = next[row - 1]
      while (cells.length <= col) cells.push('')
      cells[col] = value
    }
    switch (op.type) {
      case 'set_cell':
        existing(op.row)
        if (op.col < 0 || op.col >= COLUMNS) gridError({ code: 'no_such_column', col: op.col })
        if (op.row === fileRow && op.col === 0) protectedCell()
        put(op.row, op.col, op.value)
        break
      case 'paste':
        existing(op.row)
        if (op.cells.some((line) => op.col + line.length > COLUMNS)) gridError({ code: 'no_such_column', col: COLUMNS })
        if (op.col === 0 && fileRow >= op.row && (op.cells[fileRow - op.row]?.length ?? 0) > 0) protectedCell()
        op.cells.forEach((line, i) => {
          if (op.row + i > next.length) next.push(['', ''])
          line.forEach((value, j) => put(op.row + i, op.col + j, value))
        })
        break
      case 'insert_row': {
        existing(op.after)
        // After the blank line that ends a sheet (or one after it), the row goes before that line, as the sheet's last
        // (`insertion_point` in `sheet.rs`); not in the sheet's keyword, file-name and header rows.
        const sheet = [...this.starts(before)].reverse().find((st) => st.at + 1 <= op.after)
        let at = op.after
        if (sheet) {
          const first = sheet.at + 1 + 3
          while (at >= first && endsTheSheet(before[at - 1])) at--
        }
        next.splice(at, 0, ['', ''])
        break
      }
      case 'delete_rows':
        op.rows.forEach(existing)
        if (op.rows.includes(fileRow)) protectedCell()
        for (const r of [...op.rows].sort((a, b) => b - a)) next.splice(r - 1, 1)
        break
      case 'move_rows': {
        op.rows.forEach(existing)
        if (op.before < 1 || op.before > len + 1) gridError({ code: 'no_such_row', row: op.before })
        if (op.rows.includes(fileRow)) protectedCell()
        const moving = new Set(op.rows)
        let anchor = op.before
        while (moving.has(anchor)) anchor++
        const block = op.rows.map((r) => before[r - 1])
        const stays = before.flatMap((cells, i) => (moving.has(i + 1) ? [] : [{ cells, row: i + 1 }]))
        const at = stays.findIndex((s) => s.row >= anchor)
        const order = stays.map((s) => s.cells)
        order.splice(at < 0 ? order.length : at, 0, ...block)
        next.splice(0, next.length, ...order)
        break
      }
    }
    if (JSON.stringify(next) === JSON.stringify(before)) return
    // The profile has to open again: its first sheet a mode, and the file name where it was.
    if (this.starts(next)[0]?.kind !== 'mode') gridError({ code: 'would_not_open' })
    if ((next[this.fileNameRow(next) - 1]?.[0] ?? '') !== (before[fileRow - 1]?.[0] ?? '')) protectedCell()
    this.past.push(before)
    this.future = []
    this.grid = next
  }

  /** A new mode at the end of the modes, before the sheets that aren't modes: empty, for `usb`. */
  addMode(name: string) {
    this.addSheetRows([['Profile Name', '', name], [], ['XBox Outputs', 'Function', 'usb'], []])
  }

  /** A copy of mode `mode` with the name `name`, after the last mode. */
  duplicateMode(mode: number, name: string) {
    const sheet = this.sheets().find((s) => s.mode === mode)!
    const rows = this.grid.slice(sheet.rows[0].row - 1, sheet.rows[sheet.rows.length - 1].row).map((cells) => [...cells])
    rows[0] = ['Profile Name', '', name]
    if (sheet.index === 0) rows.splice(1, 1, [])
    this.addSheetRows(rows)
  }

  private addSheetRows(rows: string[][]) {
    const after = this.starts().find((st) => st.kind !== 'mode')?.at ?? this.grid.length
    this.past.push(this.grid.map((r) => [...r]))
    this.future = []
    this.grid.splice(after, 0, ...rows)
  }

  undo(): boolean {
    this.undos++
    const last = this.past.pop()
    if (!last) return false
    this.future.push(this.grid)
    this.grid = last
    return true
  }

  redo(): boolean {
    this.redos++
    const next = this.future.pop()
    if (!next) return false
    this.past.push(this.grid)
    this.grid = next
    return true
  }
}

/**
 * The demo with `core` answering for the open profile: the views carry its modes, sheets and findings, and the sheet's
 * edits, undo and redo go to it. `demo` is `null`, as in the app: the sheet can be edited.
 */
export function sheetPlatform(core: SheetCore, options: DemoOptions = {}): Platform & { inner: ReturnType<typeof createDemo> } {
  const inner = createDemo({ delay: 0, coverDelay: 0, telemetry: false, ...options })
  const demoApi = inner.api
  const withCore = (v: ProfileView): ProfileView => ({
    ...v,
    modes: core.modes(),
    sheets: core.sheets(),
    findings: core.findings(),
    profile_dirty: core.dirty,
  })
  const own: Partial<Api> = {
    openGame: async (appid) => withCore(await demoApi.openGame(appid)),
    view: async () => {
      const v = await demoApi.view()
      return v && withCore(v)
    },
    hasChanges: async () => core.dirty,
    editSheet: (_revision, op) =>
      core.answer('editSheet', async () => {
        core.edit(op)
        return withCore((await demoApi.view())!)
      }),
    sheetVocabulary: async () => core.vocabulary(),
    addMode: async (name) => {
      core.addMode(name)
      return withCore((await demoApi.view())!)
    },
    duplicateMode: async (_revision, mode, name) => {
      core.duplicateMode(mode, name)
      return withCore((await demoApi.view())!)
    },
    undo: () => core.answer('undo', async () => (core.undo() ? withCore((await demoApi.view())!) : null)),
    redo: () => core.answer('redo', async () => (core.redo() ? withCore((await demoApi.view())!) : null)),
  }
  const api = new Proxy(demoApi, {
    get(target, key, receiver) {
      if (typeof key === 'string' && key in own) return own[key as keyof Api]
      const value = Reflect.get(target, key, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  }) as Api
  return { api, dialogs: inner.dialogs, demo: null, inner }
}
