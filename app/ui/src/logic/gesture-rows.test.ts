// @vitest-environment node
// A gesture can have several rows in a mode (several outputs: the controller runs them all). The editor finds them with
// `rowsOf`, and marks a gesture as changed when the list of its rows is not the saved one.
import { describe, expect, it } from 'vitest'
import { createDemo } from '@/api/demo'
import type { ModeView } from '@/api/generated/ModeView'
import type { RowView } from '@/api/generated/RowView'
import { rowsOf } from './gesture-rows'
import { changedRows } from './view'
import { rev } from '@/tests/revision'

const f = (input: string, output: string | null, row: number | null, editable = true): RowView => ({
  row,
  inputs: [input],
  output,
  action: null,
  note: null,
  function: 'normal',
  params: '',
  available: true,
  supported: true,
  reason: null,
  editable,
})

describe('rowsOf', () => {
  it('gives the rows of the gesture with a CSV row, in file order', () => {
    const rows = [
      f('mp_center_puff', 'A', 4),
      f('mp_center_sip', 'B', 5),
      f('mp_center_puff', 'right_trigger', 6),
      f('mp_center_puff', 'dpad_E', 7, false),
      f('mp_center_puff', 'left_bumper', 8),
    ]
    expect(rowsOf(rows, 'mp_center_puff').map((r) => [r.row, r.output])).toEqual([
      [4, 'A'],
      [6, 'right_trigger'],
      [8, 'left_bumper'],
    ])
  })

  it('gives nothing for a gesture with no output', () => {
    expect(rowsOf([f('mp_center_puff', null, null), f('mp_center_sip', 'B', 4)], 'mp_center_puff')).toEqual([])
    expect(rowsOf([], 'lip')).toEqual([])
  })
})

describe('changedRows with several outputs per gesture', () => {
  const demo = async () => {
    const { api } = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    const base = await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    return { api, base: base.modes[0] }
  }
  const changed = (mode: ModeView, base: ModeView) => [...changedRows(mode, base)]

  it('marks the gesture an output is added to, and only that one', async () => {
    const { api, base } = await demo()
    // The centre hard puff comes before most rows: the rows after it move down one, and that is no change.
    const v = await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y')
    expect(changed(v.modes[0], base)).toEqual(['mp_center_puff'])
  })

  it('does not mark it once the added output is removed again', async () => {
    const { api, base } = await demo()
    let v = await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y')
    const added = rowsOf(v.modes[0].rows, 'mp_center_puff').at(-1)!
    v = await api.removeRow(await rev(api), 1, added.row!, 'mp_center_puff')
    expect(changed(v.modes[0], base)).toEqual([])
  })

  it('marks a gesture whose second row changed its function or its note', async () => {
    const { api } = await demo()
    const saved = (await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y')).modes[0]
    const second = rowsOf(saved.rows, 'mp_center_puff')[1]
    let v = await api.setFunctionAt(await rev(api), 1, second.row!, 'mp_center_puff', 'toggle')
    expect(changed(v.modes[0], saved)).toEqual(['mp_center_puff'])
    v = await api.setFunctionAt(await rev(api), 1, second.row!, 'mp_center_puff', '')
    v = await api.setNoteAt(await rev(api), 1, second.row!, 'mp_center_puff', 'two')
    expect(changed(v.modes[0], saved)).toEqual(['mp_center_puff'])
  })
})
