// @vitest-environment jsdom
//
// Store review 2:
// - closing the window with a setting waiting sends it first (it is not silently lost);
// - two «are there changes?» queries at once: the newest wins, even if the old one arrives later.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { createAppStore } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { changedRows } from '@/logic/view'

const turn = () => new Promise((r) => setTimeout(r, 0))

function prepare() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  return { ...p, store, s: () => store.getState() }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('5. closing the window with a setting waiting', () => {
  it('sends it before checking for changes; as there are some now, it asks instead of closing', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()
    expect(s().hasChanges).toBe(false)
    const set = vi.spyOn(api, 'setPref')
    const close = vi.spyOn(api, 'closeAndExit')

    const result = s().schedulePref('sip_threshold_soft', 10) // within the 150 ms
    await s().onCloseRequested()

    expect(set).toHaveBeenCalledWith('sip_threshold_soft', 10, 'game')
    expect(await result).toEqual({ kind: 'done' })
    expect(close).not.toHaveBeenCalled()
    expect(s().dialog).toEqual({ kind: 'close' })
    expect(s().hasChanges).toBe(true)
    end()
  })

  it('if what was waiting leaves the profile as it was, it is sent and the window closes', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()
    const current = s().view!.prefs.find((p) => p.name === 'sip_threshold_soft')!.value
    const order: string[] = []
    vi.spyOn(api, 'setPref').mockImplementation(async (name, value) => {
      order.push(`setPref ${name} ${value}`)
      return s().view!
    })
    vi.spyOn(api, 'closeAndExit').mockImplementation(async () => {
      order.push('closeAndExit')
    })

    void s().schedulePref('sip_threshold_soft', current)
    await s().onCloseRequested()

    expect(order).toEqual([`setPref sip_threshold_soft ${current}`, 'closeAndExit'])
    end()
  })
})

describe('6. two «are there changes?» queries at once', () => {
  it('the newest wins: an old «no» that arrives late neither clears «Changed» nor disables Save', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()

    const replies: ((has: boolean) => void)[] = []
    vi.spyOn(api, 'hasChanges').mockImplementation(() => new Promise<boolean>((r) => replies.push(r)))

    const first = s().assign(1, 'mp_center_puff', 'Y')
    for (let i = 0; i < 20 && replies.length < 1; i++) await turn()
    const second = s().assign(1, 'mp_center_sip', 'X')
    for (let i = 0; i < 20 && replies.length < 2; i++) await turn()
    expect(replies).toHaveLength(2)

    // The new one answers first (yes, there are changes) and then the old one, with an already expired «no».
    replies[1](true)
    await second
    replies[0](false)
    await first

    expect(s().hasChanges).toBe(true)
    // The base is still what was saved: the touched rows are still «changed».
    expect(changedRows(s().view!.modes[0], s().base?.modes[0] ?? null).size).toBeGreaterThan(0)
    end()
  })

  it('the other way round too: an old «yes» does not cover the new «no»', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()

    const original = s().view!.modes[0].rows.find((f) => f.editable && f.inputs[0] === 'mp_center_puff')!.output!
    const replies: ((has: boolean) => void)[] = []
    vi.spyOn(api, 'hasChanges').mockImplementation(() => new Promise<boolean>((r) => replies.push(r)))
    const first = s().assign(1, 'mp_center_puff', original === 'Y' ? 'B' : 'Y')
    for (let i = 0; i < 20 && replies.length < 1; i++) await turn()
    // And it leaves it as it was: the core will say there are no changes.
    const second = s().assign(1, 'mp_center_puff', original)
    for (let i = 0; i < 20 && replies.length < 2; i++) await turn()

    replies[1](false)
    await second
    replies[0](true)
    await first

    expect(s().hasChanges).toBe(false)
    expect(changedRows(s().view!.modes[0], s().base?.modes[0] ?? null).size).toBe(0)
    end()
  })
})
