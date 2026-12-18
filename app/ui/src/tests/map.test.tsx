// The controller map: the photo with a label per button. What the user sees and can do: what each
// label says (the sensor and the strength written out, «proporcional»), how what is assigned is told apart from what is not without looking at the
// color, what lights up with telemetry and on press, and that everything is reachable with the keyboard in an order that reads well.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import type { RowView } from '@/api/generated/RowView'
import type { Telemetry } from '@/api/generated/Telemetry'
import { ControllerMap } from '@/components/Gamepad'
import { CONTROLS } from '@/components/map-geometry'
import { pressZones } from '@/components/map-press'
import { PHOTO_WIDTH } from '@/components/map-zones'
import { AppContext, createAppContext } from '@/state'
import { OUTPUTS } from '@/logic/capabilities'
import { padFromOutputs } from '@/logic/controller'
import { createTelemetrySource } from '@/logic/telemetry'
import { es } from '@/i18n/catalogs/es'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.documentElement.style.fontSize = ''
})

const f = (input: string, output: string | null, extra: Partial<RowView> = {}): RowView => ({
  row: null,
  inputs: input.split(' '),
  output,
  action: null,
  note: null,
  function: 'normal',
  params: '',
  available: true,
  supported: true,
  reason: null,
  editable: true,
  ...extra,
})

/** A profile that shows a bit of everything: the four sensors, soft and hard, the lip, the joystick, a proportional trigger. */
const PROFILE: RowView[] = [
  f('mp_left_sip', 'A'),
  f('mp_center_puff_soft', 'B'),
  f('mp_right_puff', 'left_trigger'),
  f('right_puff_soft', 'right_trigger'),
  f('lip', 'X'),
  f('left', 'left_joy_left'),
  f('mp_left_puff', 'left_joy_up'),
  f('mp_center_sip', 'dpad_N'),
  f('right_sip', 'left_stick'),
  f('mp_center_sip_soft', 'Y'),
  f('mp_right_sip_soft', 'left_bumper'),
]

function context() {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((publish) => {
    publish(0)
    return 1
  })
  return { ...createAppContext(platform, source), source, platform }
}

const sample = (outputs: string[]): Telemetry => ({
  t: 1,
  raw: [2048, 2048, 2048, 3031, 2658],
  kpa: [0, 1.2, 0, 0],
  pct: [0, 60, 0, 0],
  lvl: [0, 2, 0, 0],
  joy: [0, 0],
  lip: 0,
  pad: padFromOutputs(outputs),
  mode: 1,
})

function mount(rows: RowView[], chosen: string | null = null, onChoose: (s: string) => void = () => {}) {
  const ctx = context()
  const r = render(
    <AppContext.Provider value={ctx}>
      <ControllerMap rows={rows} chosen={chosen} onChoose={onChoose} />
    </AppContext.Provider>,
  )
  const drawing = () => screen.getByRole('group', { name: es.xboxController.title })
  const zone = (s: string) => drawing().querySelector<SVGGElement>(`[data-output="${s}"]`)!
  const control = (id: string) => drawing().querySelector<SVGGElement>(`[data-control="${id}"]`)!
  const chip = (s: string) => drawing().querySelector<SVGGElement>(`[data-chip="${s}"]`)
  return { ...r, ctx, drawing, zone, control, chip }
}

describe('the labels', () => {
  it('each button with a gesture has the tube, the direction and the strength written on it (even if the pill splits into two lines)', () => {
    const { chip } = mount(PROFILE)
    // The lines of a split pill are separate texts: they are joined with a space.
    const written = (s: string) => [...chip(s)!.querySelectorAll('text')].map((t) => t.textContent).filter((t) => t !== es.xboxController.proportional).join(' ')
    expect(written('A')).toBe('Izquierdo ▼ Sorbo fuerte')
    expect(written('B')).toBe('Central ▲ Soplo suave')
    expect(written('left_bumper')).toBe('Derecho ▼ Sorbo suave')
    expect(written('dpad_N')).toBe('↑ Central ▼ Sorbo fuerte')
    expect(written('left_stick')).toBe('Pulsar Lateral ▼ Sorbo fuerte')
  })

  it('the hard gesture is a solid fill in the sensor color, and the soft one only border and tint', () => {
    const { chip } = mount(PROFILE)
    const box = (s: string) => chip(s)!.querySelector('rect:not(.fill-none)')!
    expect(box('A')).toHaveClass('fill-s1', 'stroke-s1')
    expect(chip('A')!.querySelector('text')).toHaveClass('fill-on-s')
    expect(box('B')).toHaveClass('fill-s2-f', 'stroke-s2')
    expect(chip('B')!.querySelector('text')).toHaveClass('fill-s2')
    expect(box('left_trigger')).toHaveClass('fill-s3')
    expect(box('right_trigger')).toHaveClass('fill-s4-f', 'stroke-s4')
  })

  it('a gesture of a sensor not fitted or of a row that does not run comes out grey and dashed, written, without the sensor color', () => {
    const { chip, zone } = mount([
      f('mp_right_puff', 'left_trigger', { available: false, reason: { code: 'sensor_not_fitted', sensor: 3 } }),
      f('mp_left_sip', 'A', { supported: false, reason: { code: 'unsupported_function' } }),
      f('mp_center_puff', 'B'),
    ])
    for (const [s, notice] of [
      ['left_trigger', es.xboxController.notMounted],
      ['A', es.xboxController.doesNotRun],
    ] as const) {
      const c = chip(s)!
      const box = c.querySelector('rect:not(.fill-none)')!
      expect(box, s).toHaveClass('fill-card', 'stroke-muted-foreground')
      expect(box, s).toHaveAttribute('stroke-dasharray', '4 3')
      expect(box, s).not.toHaveClass('fill-s1', 'fill-s3', 'stroke-s1', 'stroke-s3')
      expect(c.querySelector('text'), s).toHaveClass('fill-muted-foreground')
      expect(c, s).toHaveTextContent(notice)
    }
    // What is written is still the gesture with its tube, and the button's name says so.
    expect(chip('left_trigger')).toHaveTextContent('Derecho ▲ Soplo fuerte')
    expect(zone('left_trigger').getAttribute('aria-label')).toContain('no montado')
    expect(zone('A').getAttribute('aria-label')).toContain('no se ejecuta: función no admitida en esta versión')
    // One that is carried out does not change.
    expect(chip('B')!.querySelector('rect:not(.fill-none)')).toHaveClass('fill-s2')
    expect(chip('B')!.querySelector('rect:not(.fill-none)')).not.toHaveAttribute('stroke-dasharray')
    expect(chip('B')).not.toHaveTextContent(es.xboxController.notMounted)
  })

  it('each tube, hard and soft, has its color: left blue, center orange, right purple, side ochre', () => {
    const tubes = [
      ['mp_left', 1],
      ['mp_center', 2],
      ['mp_right', 3],
      ['right', 4],
    ] as const
    const outputs = ['A', 'B', 'X', 'Y', 'left_bumper', 'right_bumper', 'back', 'start']
    const rows = tubes.flatMap(([t], i) => [f(`${t}_sip`, outputs[2 * i]), f(`${t}_puff_soft`, outputs[2 * i + 1])])
    const { chip } = mount(rows)
    tubes.forEach(([, n], i) => {
      const hard = chip(outputs[2 * i])!
      const soft = chip(outputs[2 * i + 1])!
      expect(hard.querySelector('rect:not(.fill-none)'), `PS${n} hard`).toHaveClass(`fill-s${n}`, `stroke-s${n}`)
      expect(hard.querySelector('text'), `PS${n} hard`).toHaveClass('fill-on-s')
      expect(soft.querySelector('rect:not(.fill-none)'), `PS${n} soft`).toHaveClass(`fill-s${n}-f`, `stroke-s${n}`)
      expect(soft.querySelector('text'), `PS${n} soft`).toHaveClass(`fill-s${n}`)
      expect(hard).toHaveTextContent(`${es.live.tube(n)} ▼ Sorbo fuerte`)
      expect(soft).toHaveTextContent(`${es.live.tube(n)} ▲ Soplo suave`)
    })
  })

  it('each label carries the name of its button, never abbreviated: «Stick izquierdo», «Cruceta», «Atrás», «Xbox»…', () => {
    const { control } = mount(PROFILE)
    const names = (id: string) => control(id).querySelector('text')!.textContent
    expect(names('LS')).toBe('Stick izquierdo')
    expect(names('RS')).toBe('Stick derecho')
    expect(names('LS')).toBe(es.xboxController.leftStick)
    expect(names('RS')).toBe(es.xboxController.rightStick)
    expect(names('dpad')).toBe(es.xboxController.dpad)
    expect(names('back')).toBe('Atrás')
    expect(names('guide')).toBe('Xbox')
    expect(names('start')).toBe('Inicio')
    expect(names('LT')).toBe('LT')
    expect(names('A')).toBe('A')
  })

  it('the lip and the joystick belong to no sensor: border in the brand color and their usual name', () => {
    const { chip } = mount(PROFILE)
    expect(chip('X')).toHaveTextContent(/^Labio$/)
    expect(chip('X')!.querySelector('rect')).toHaveClass('stroke-primary')
    expect(chip('left_joy_left')).toHaveTextContent('← Joystick ←')
  })

  it('a trigger or an axis with a hard gesture says «proportional» below; with a soft one, it does not', () => {
    const { chip } = mount(PROFILE)
    expect(chip('left_trigger')).toHaveTextContent('proporcional')
    expect(chip('left_joy_up')).toHaveTextContent('proporcional')
    expect(chip('right_trigger')).not.toHaveTextContent('proporcional')
    expect(chip('A')).not.toHaveTextContent('proporcional')
    // The word and the color do not go alone: it is also in the button name a screen reader hears.
    expect(screen.getByRole('button', { name: /^LT .*proporcional/ })).toBeInTheDocument()
  })

  it('with no gesture, the label says «Unassigned», with the dashed line and the hollow dot', () => {
    const { control, drawing } = mount([])
    expect(drawing()).toHaveTextContent(es.xboxController.unassigned)
    for (const def of CONTROLS) {
      const c = control(def.id)
      expect(c, def.id).toHaveAttribute('data-status', 'free')
      expect(c.querySelectorAll('polyline')[1], def.id).toHaveAttribute('stroke-dasharray', '4 3')
      expect(c.querySelector('circle'), def.id).toHaveClass('fill-card')
    }
  })

  it('with a gesture, the line is solid and the dot filled', () => {
    const { control } = mount(PROFILE)
    const a = control('A')
    expect(a).toHaveAttribute('data-status', 'assigned')
    expect(a.querySelectorAll('polyline')[1]).not.toHaveAttribute('stroke-dasharray')
    expect(a.querySelector('circle')).toHaveClass('fill-primary')
    // A d-pad with a single gesture out of four also counts as assigned.
    expect(control('dpad')).toHaveAttribute('data-status', 'assigned')
    expect(control('RS')).toHaveAttribute('data-status', 'free')
  })

  it('a gesture the controller does not do does not paint the «assigned» line: dashed and hollow dot, as its grey pill says', () => {
    const { control, chip } = mount([
      f('mp_right_puff', 'left_trigger', { available: false, reason: { code: 'sensor_not_fitted', sensor: 3 } }),
      f('mp_left_sip', 'A', { supported: false, reason: { code: 'unsupported_function' } }),
      f('mp_left_sip_soft', 'X', { available: false, supported: false }),
      f('mp_center_puff', 'B'),
      // A stick with one gesture that is carried out and another that is not: the one that is counts. With all inert, no.
      f('mp_left_puff', 'left_joy_up'),
      f('mp_right_sip', 'left_joy_down', { available: false }),
      f('mp_right_puff', 'right_joy_up', { available: false }),
      f('mp_right_sip', 'right_joy_down', { supported: false }),
    ])
    for (const id of ['LT', 'A', 'X', 'RS']) {
      const c = control(id)
      // It is not «libre» (it has a gesture and the pill says so), but the line and the dot are those of what is not assigned.
      expect(c, id).toHaveAttribute('data-status', 'off')
      const line = c.querySelectorAll('polyline')[1]
      expect(line, id).toHaveAttribute('stroke-dasharray', '4 3')
      expect(line, id).toHaveClass('stroke-muted-foreground')
      expect(line, id).not.toHaveClass('stroke-primary')
      expect(c.querySelector('circle'), id).toHaveClass('fill-card', 'stroke-muted-foreground')
      expect(c.querySelector('circle'), id).not.toHaveClass('fill-primary')
    }
    // And the pill beside it says the same as the line: that it is not carried out.
    for (const [output, notice] of [
      ['left_trigger', es.xboxController.notMounted],
      ['A', es.xboxController.doesNotRun],
      ['X', es.xboxController.doesNotRun],
      ['right_joy_up', es.xboxController.notMounted],
      ['right_joy_down', es.xboxController.doesNotRun],
    ] as const) {
      expect(chip(output)!, output).toHaveTextContent(notice)
    }
    // Those that are carried out stay as always: solid line.
    for (const id of ['B', 'LS']) {
      expect(control(id), id).toHaveAttribute('data-status', 'assigned')
      expect(control(id).querySelectorAll('polyline')[1], id).not.toHaveAttribute('stroke-dasharray')
      expect(control(id).querySelectorAll('polyline')[1], id).toHaveClass('stroke-primary')
      expect(control(id).querySelector('circle'), id).toHaveClass('fill-primary')
    }
  })

  it('a gesture the controller does not do, if it is being sent or is chosen, still shows it (lit and chosen win)', () => {
    const rows = [f('mp_right_puff', 'left_trigger', { available: false, reason: { code: 'sensor_not_fitted', sensor: 3 } })]
    const { control, ctx } = mount(rows, 'left_trigger')
    expect(control('LT').querySelectorAll('polyline')[1]).toHaveClass('stroke-ring')
    expect(control('LT').querySelectorAll('polyline')[1]).not.toHaveAttribute('stroke-dasharray')
    act(() => ctx.source.publish(sample(['left_trigger'])))
    expect(control('LT')).toHaveAttribute('data-status', 'lit')
    expect(control('LT').querySelectorAll('polyline')[1]).toHaveClass('stroke-active')
  })

  it('with all the gestures assigned, no label says «Unassigned» except the leftover outputs', () => {
    const inputs = ['mp_left_sip', 'mp_left_puff', 'mp_center_sip', 'mp_center_puff', 'mp_right_sip', 'mp_right_puff', 'mp_left_sip_soft', 'mp_left_puff_soft', 'mp_center_sip_soft', 'mp_center_puff_soft', 'mp_right_sip_soft', 'mp_right_puff_soft', 'right_sip', 'right_puff', 'right_sip_soft', 'right_puff_soft', 'lip', 'left', 'right', 'up', 'down']
    const full = inputs.map((e, i) => f(e, OUTPUTS[i]))
    const { drawing, chip } = mount(full)
    expect(chip('A')).toBeInTheDocument()
    expect(drawing().querySelectorAll('[data-chip]')).toHaveLength(inputs.length)
    // 25 outputs and 21 inputs: the ones left without a gesture are the last ones.
    expect(OUTPUTS.slice(inputs.length).every((s) => chip(s) === null)).toBe(true)
  })

  it('the labels come out in reading order: left from top to bottom, the center, and right from top to bottom', () => {
    const { drawing } = mount(PROFILE)
    const sorted = [...drawing().querySelectorAll('[data-control]')].map((c) => c.getAttribute('data-control'))
    expect(sorted).toEqual(['LT', 'LB', 'LS', 'dpad', 'back', 'guide', 'start', 'RT', 'RB', 'Y', 'B', 'X', 'A', 'RS'])
  })
})

describe('the behaviour of each gesture (the «Function» column), at hand on the drawing', () => {
  /** The lines under a pill, joined with a space (a long one may wrap). */
  const below = (c: Element | null) => [...c!.querySelectorAll('.map-extra')].map((l) => l.textContent).join(' ')

  it('a toggle row says «Conmutar» under its pill, and its button says it after the gesture', () => {
    const { chip, zone } = mount([f('mp_left_sip', 'A', { function: 'toggle' }), f('mp_center_puff', 'B')])
    expect(below(chip('A'))).toBe(es.functions.short.toggle)
    expect(zone('A')).toHaveAttribute('aria-label', es.xboxController.buttonAria('A', `Sorbo fuerte · izquierdo, ${es.functions.short.toggle}`))
    // The gesture is still written on the pill: the behaviour goes below it, not instead of it.
    expect([...chip('A')!.querySelectorAll('.map-pill-text')].map((l) => l.textContent).join(' ')).toBe('Izquierdo ▼ Sorbo fuerte')
  })

  it('a normal row shows nothing new, on the drawing or in the button name', () => {
    const { chip, zone } = mount([f('mp_left_sip', 'A', { function: 'toggle' }), f('mp_center_puff', 'B')])
    expect(chip('B')!.querySelectorAll('.map-extra')).toHaveLength(0)
    expect(zone('B')).toHaveAttribute('aria-label', es.xboxController.buttonAria('B', 'Soplo fuerte · central'))
  })

  it('a function the controller does not know shows no behaviour', () => {
    const { chip, zone } = mount([f('mp_left_sip', 'A', { function: 'sideways' })])
    expect(chip('A')!.querySelectorAll('.map-extra')).toHaveLength(0)
    expect(zone('A')).toHaveAttribute('aria-label', es.xboxController.buttonAria('A', 'Sorbo fuerte · izquierdo'))
  })

  it('the behaviour goes before the note: «Repetir · proporcional» on a trigger with a hard gesture', () => {
    const { chip, zone } = mount([f('mp_right_puff', 'left_trigger', { function: 'repeat' })])
    expect(below(chip('left_trigger'))).toBe(`${es.functions.short.repeat} · ${es.xboxController.proportional}`)
    expect(zone('left_trigger').getAttribute('aria-label')).toContain(`${es.functions.short.repeat}, ${es.xboxController.proportional}`)
  })

  it('on a stick direction that already says what it does in the game, both texts appear: the action first', () => {
    const { chip, zone } = mount([f('mp_left_puff_soft', 'left_joy_up', { function: 'toggle', action: 'correr' })])
    expect(below(chip('left_joy_up'))).toBe(`correr · ${es.functions.short.toggle}`)
    expect(zone('left_joy_up').getAttribute('aria-label')).toContain(es.functions.short.toggle)
  })

  it('it is the behaviour of the first gesture, as the pill is; the others are counted, as before', () => {
    const { chip, zone } = mount([f('mp_left_sip', 'A', { function: 'delay_off' }), f('mp_center_puff', 'A')])
    expect(below(chip('A'))).toBe(es.functions.short.delay_off)
    expect(zone('A')).toHaveAttribute('aria-label', es.xboxController.buttonAria('A', `Sorbo fuerte · izquierdo, ${es.functions.short.delay_off}, y 1 más`))
  })

  it('on the DualSense and the Switch drawings too', () => {
    for (const controller of ['dualsense', 'switch'] as const) {
      render(
        <AppContext.Provider value={context()}>
          <ControllerMap rows={[f('mp_left_sip', 'A', { function: 'toggle' })]} chosen={null} onChoose={() => {}} controller={controller} />
        </AppContext.Provider>,
      )
      const drawing = document.querySelector(`svg[data-controller="${controller}"]`)!
      expect(below(drawing.querySelector('[data-chip="A"]')), controller).toBe(es.functions.short.toggle)
      expect(drawing.querySelector('[data-output="A"]')!.getAttribute('aria-label'), controller).toContain(es.functions.short.toggle)
      cleanup()
    }
  })
})

describe('the buttons, for the keyboard and screen readers', () => {
  it('they are 25 real buttons, one per output, with its name, in reading order', () => {
    const { drawing } = mount(PROFILE)
    const buttons = within(drawing()).getAllByRole('button')
    expect(buttons).toHaveLength(OUTPUTS.length)
    expect(buttons.map((b) => b.getAttribute('data-output'))).toEqual(CONTROLS.flatMap((c) => c.outputs))
    for (const b of buttons) expect(b.getAttribute('aria-label')).toMatch(/: (lo activa|sin asignar)/)
    // A single Tab stop for the whole map: the first one (the arrows go to the rest).
    expect(buttons.filter((b) => b.getAttribute('tabindex') === '0').map((b) => b.getAttribute('data-output'))).toEqual(['left_trigger'])
    expect(buttons.filter((b) => b.getAttribute('tabindex') === '-1')).toHaveLength(OUTPUTS.length - 1)
  })

  it('the name says the gesture by its usual name (which already says the tube), and how many more there are', () => {
    const { zone } = mount([...PROFILE, f('mp_center_puff', 'A')])
    expect(zone('A')).toHaveAttribute('aria-label', es.xboxController.buttonAria('A', 'Sorbo fuerte · izquierdo, y 1 más'))
    expect(zone('guide')).toHaveAttribute('aria-label', es.xboxController.buttonAria('Botón Xbox', null))
  })

  it('Tab enters the map through a single button and leaves to the next thing: there are not 25 stops', async () => {
    const user = userEvent.setup()
    render(
      <>
        <button type="button">before</button>
        <AppContext.Provider value={context()}>
          <ControllerMap rows={PROFILE} chosen={null} onChoose={() => {}} />
        </AppContext.Provider>
        <button type="button">after</button>
      </>,
    )
    await user.tab()
    expect(document.activeElement).toHaveTextContent('before')
    await user.tab()
    expect(document.activeElement?.getAttribute('data-output')).toBe('left_trigger')
    await user.tab()
    expect(document.activeElement).toHaveTextContent('after')
    await user.tab({ shift: true })
    expect(document.activeElement?.getAttribute('data-output')).toBe('left_trigger')
  })

  it('the arrows go from one button to another in reading order; Home and End, to the first and the last; at the ends they stay', async () => {
    const user = userEvent.setup()
    mount(PROFILE)
    const order = CONTROLS.flatMap((c) => c.outputs)
    const current = () => document.activeElement?.getAttribute('data-output')
    await user.tab()
    const seen: (string | null | undefined)[] = [current()]
    for (let i = 1; i < order.length; i++) {
      await user.keyboard(i % 2 ? '{ArrowRight}' : '{ArrowDown}')
      seen.push(current())
    }
    expect(seen).toEqual(order)
    await user.keyboard('{ArrowRight}')
    expect(current()).toBe(order[order.length - 1])
    for (let i = order.length - 1; i > 0; i--) await user.keyboard(i % 2 ? '{ArrowLeft}' : '{ArrowUp}')
    expect(current()).toBe(order[0])
    await user.keyboard('{ArrowLeft}')
    expect(current()).toBe(order[0])
    await user.keyboard('{End}')
    expect(current()).toBe(order[order.length - 1])
    await user.keyboard('{Home}')
    expect(current()).toBe(order[0])
  })

  it('focus remembers the last button: on coming back with Tab it lands on it, not on the first', async () => {
    const user = userEvent.setup()
    render(
      <>
        <AppContext.Provider value={context()}>
          <ControllerMap rows={PROFILE} chosen={null} onChoose={() => {}} />
        </AppContext.Provider>
        <button type="button">after</button>
      </>,
    )
    await user.tab()
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}')
    expect(document.activeElement?.getAttribute('data-output')).toBe('left_joy_up')
    await user.tab()
    expect(document.activeElement).toHaveTextContent('after')
    await user.tab({ shift: true })
    expect(document.activeElement?.getAttribute('data-output')).toBe('left_joy_up')
    // A mouse click on another also leaves it as the one that gets the stop again.
    await user.click(document.querySelector('[data-output="B"]')!)
    expect(document.querySelector('[data-output="B"]')).toHaveAttribute('tabindex', '0')
    expect(document.querySelector('[data-output="left_joy_up"]')).toHaveAttribute('tabindex', '-1')
  })

  it('other keys do not move focus (Enter and Space still choose)', async () => {
    const user = userEvent.setup()
    const choose = vi.fn()
    mount(PROFILE, null, choose)
    await user.tab()
    await user.keyboard('a{PageDown}{Escape}')
    expect(document.activeElement?.getAttribute('data-output')).toBe('left_trigger')
    expect(choose).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(choose).toHaveBeenCalledWith('left_trigger')
  })

  it('the arrows with Alt, Control or Meta are not intercepted: Alt+Left is still «back» in the browser and does not move focus', () => {
    mount(PROFILE)
    const order = CONTROLS.flatMap((c) => c.outputs)
    const middle = order[3]
    const button = () => document.querySelector<SVGGElement>(`[data-output="${middle}"]`)!
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
      // Without a modifier it is intercepted (the event is cancelled) and focus moves; with any of the three, neither happens.
      act(() => button().focus())
      expect(fireEvent.keyDown(button(), { key }), `${key} alone`).toBe(false)
      expect(document.activeElement, `${key} alone moves focus`).not.toBe(button())
      for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
        act(() => button().focus())
        expect(fireEvent.keyDown(button(), { key, [modifier]: true }), `${modifier} + ${key}`).toBe(true)
        expect(document.activeElement, `${modifier} + ${key} does not move focus`).toBe(button())
      }
    }
  })

  it('Shift + arrow is intercepted and moves focus (intended): on a map button the browser gives it no other use', () => {
    mount(PROFILE)
    const order = CONTROLS.flatMap((c) => c.outputs)
    const button = (i: number) => document.querySelector<SVGGElement>(`[data-output="${order[i]}"]`)!
    // Shift + Right / Down / End go to the next (or the last) and Shift + Left / Up / Home to the previous (or the first):
    // the same as without Shift, unlike Alt, Control and Meta (test above), which belong to the browser.
    const cases: [string, number][] = [['ArrowRight', 4], ['ArrowDown', 4], ['ArrowLeft', 2], ['ArrowUp', 2], ['Home', 0], ['End', order.length - 1]]
    for (const [key, target] of cases) {
      act(() => button(3).focus())
      expect(fireEvent.keyDown(button(3), { key, shiftKey: true }), `Shift + ${key} is cancelled`).toBe(false)
      expect(document.activeElement, `Shift + ${key} moves focus`).toBe(button(target))
    }
  })

  it('Enter and Space choose the button; aria-pressed says which one is chosen', async () => {
    const user = userEvent.setup()
    const choose = vi.fn()
    const { zone, rerender, ctx } = mount(PROFILE, null, choose)
    zone('B').focus()
    await user.keyboard('{Enter}')
    expect(choose).toHaveBeenLastCalledWith('B')
    await user.keyboard(' ')
    expect(choose).toHaveBeenCalledTimes(2)
    expect(zone('B')).toHaveAttribute('aria-pressed', 'false')
    rerender(
      <AppContext.Provider value={ctx}>
        <ControllerMap rows={PROFILE} chosen="B" onChoose={choose} />
      </AppContext.Provider>,
    )
    expect(zone('B')).toHaveAttribute('aria-pressed', 'true')
    expect(zone('A')).toHaveAttribute('aria-pressed', 'false')
  })

  it('a held key does not repeat the choice', async () => {
    const user = userEvent.setup()
    const choose = vi.fn()
    const { zone } = mount(PROFILE, null, choose)
    zone('Y').focus()
    await user.keyboard('{Enter>3/}')
    expect(choose).toHaveBeenCalledTimes(1)
  })

  it('the mouse chooses with a click on the button in the photo or on its label', async () => {
    const user = userEvent.setup()
    const choose = vi.fn()
    const { zone, chip } = mount(PROFILE, null, choose)
    await user.click(zone('A'))
    expect(choose).toHaveBeenLastCalledWith('A')
    await user.click(chip('dpad_N')!)
    expect(choose).toHaveBeenLastCalledWith('dpad_N')
  })

  it('the photo and the lines are not for screen readers: only the buttons, which already say everything', () => {
    const { drawing } = mount(PROFILE)
    expect(drawing().querySelector('image')).toHaveAttribute('aria-hidden', 'true')
    const lines = drawing().querySelector('[data-control]')!.parentElement!
    expect(lines).toHaveAttribute('aria-hidden', 'true')
  })

  it('the lines and the dots do not catch the mouse (a dot falls right in the centre of a stick): only the labels with a gesture', () => {
    const { drawing, control, chip } = mount(PROFILE)
    for (const def of CONTROLS) expect(control(def.id), def.id).toHaveAttribute('pointer-events', 'none')
    expect(drawing().querySelectorAll('[data-chip]').length).toBeGreaterThan(0)
    for (const c of drawing().querySelectorAll('[data-chip]')) expect(c).toHaveAttribute('pointer-events', 'auto')
    expect(chip('A')).toBeInTheDocument()
  })

  it('there is no motion to remove with «reduce motion»: neither animations nor transitions', () => {
    const { drawing } = mount(PROFILE)
    const withMovement = [...drawing().querySelectorAll('*')].filter((e) => /^(animate|set)/i.test(e.tagName) || /\b(transition|animate)/.test(e.getAttribute('class') ?? ''))
    expect(withMovement).toEqual([])
  })
})

describe('what is being sent lights up', () => {
  it('the button lights up in the photo and its line turns green and thick; on release, they go off', () => {
    const { ctx, zone, control, chip } = mount(PROFILE)
    expect(zone('A').querySelector('.fill-light')).toBeNull()
    act(() => ctx.source.publish(sample(['A'])))
    expect(zone('A')).toHaveAttribute('data-status', 'lit')
    expect(zone('A').querySelectorAll('.fill-light, .stroke-light')).toHaveLength(2)
    expect(zone('B')).toHaveAttribute('data-status', 'assigned')
    const line = control('A')
    expect(line).toHaveAttribute('data-status', 'lit')
    expect(line.querySelectorAll('polyline')[1]).toHaveClass('stroke-active')
    expect(Number(line.querySelectorAll('polyline')[1].getAttribute('stroke-width'))).toBeGreaterThan(3)
    expect(line.querySelector('circle')).toHaveClass('fill-active')
    expect(chip('A')).toHaveAttribute('data-status', 'lit')
    act(() => ctx.source.publish(sample([])))
    expect(zone('A')).toHaveAttribute('data-status', 'assigned')
    expect(control('A').querySelectorAll('polyline')[1]).toHaveClass('stroke-primary')
  })

  it('the gesture of the button being sent carries a green ring, and lit wins over chosen on the line', () => {
    const { ctx, chip, control } = mount(PROFILE, 'A')
    expect(chip('A')!.querySelector('rect.stroke-active')).toBeNull()
    expect(control('A').querySelectorAll('polyline')[1]).toHaveClass('stroke-ring')
    act(() => ctx.source.publish(sample(['A'])))
    expect(chip('A')!.querySelector('rect.stroke-active')).not.toBeNull()
    expect(control('A').querySelectorAll('polyline')[1]).toHaveClass('stroke-active')
  })

  it('the light follows the level: the halo at 0.85 of what is pressed and the ring at 0.4 + the level, never above 1', () => {
    const { ctx, zone } = mount(PROFILE)
    const opacity = (z: Element, cls: string) => Number((z.querySelector(cls) as SVGElement).style.opacity)
    act(() => ctx.source.publish(sample(['left_trigger'])))
    expect(opacity(zone('left_trigger'), '.map-light')).toBeCloseTo(0.85, 5)
    expect(opacity(zone('left_trigger'), '.map-light-ring')).toBe(1)
    act(() => ctx.source.publish({ ...sample([]), pad: { ...padFromOutputs([]), lt: 128 } }))
    expect(opacity(zone('left_trigger'), '.map-light')).toBeCloseTo(0.85 * (128 / 255), 5)
    expect(opacity(zone('left_trigger'), '.map-light-ring')).toBeCloseTo(0.4 + 128 / 255, 5)
    act(() => ctx.source.publish({ ...sample([]), pad: { ...padFromOutputs([]), lt: 26 } }))
    expect(opacity(zone('left_trigger'), '.map-light-ring')).toBeCloseTo(0.4 + 26 / 255, 5)
  })

  it('a button with no gesture also lights up if the controller sends it (the profile running is not the open one)', () => {
    const { ctx, zone, control } = mount([])
    act(() => ctx.source.publish(sample(['Y'])))
    expect(zone('Y')).toHaveAttribute('data-status', 'lit')
    expect(control('Y')).toHaveAttribute('data-status', 'lit')
  })

  it('a stick lights the direction it is tilted in, and the line of the whole stick', () => {
    const { ctx, zone, control } = mount(PROFILE)
    act(() => ctx.source.publish({ ...sample([]), pad: { ...padFromOutputs([]), lx: 32767 } }))
    expect(zone('left_joy_right')).toHaveAttribute('data-status', 'lit')
    expect(zone('left_joy_left')).not.toHaveAttribute('data-status', 'lit')
    expect(zone('left_joy_up')).not.toHaveAttribute('data-status', 'lit')
    expect(control('LS')).toHaveAttribute('data-status', 'lit')
    expect(control('RS')).not.toHaveAttribute('data-status', 'lit')
  })

  it('on pressing a button with the mouse it lights up while held, and goes off on release or on moving out', async () => {
    const user = userEvent.setup()
    const { zone, control } = mount(PROFILE)
    await user.pointer({ keys: '[MouseLeft>]', target: zone('Y') })
    expect(zone('Y')).toHaveAttribute('data-status', 'lit')
    expect(control('Y')).toHaveAttribute('data-status', 'lit')
    await user.pointer({ keys: '[/MouseLeft]' })
    expect(zone('Y')).toHaveAttribute('data-status', 'assigned')
    await user.pointer({ keys: '[MouseLeft>]', target: zone('B') })
    expect(zone('B')).toHaveAttribute('data-status', 'lit')
    await user.pointer({ target: zone('A') })
    expect(zone('B')).toHaveAttribute('data-status', 'assigned')
  })

  it('the right and middle mouse buttons light nothing (only the main one)', async () => {
    const user = userEvent.setup()
    const { zone } = mount(PROFILE)
    for (const key of ['[MouseRight>]', '[MouseMiddle>]']) {
      await user.pointer({ keys: key, target: zone('Y') })
      expect(zone('Y'), key).toHaveAttribute('data-status', 'assigned')
      await user.pointer({ keys: key.replace('>', '').replace('[', '[/') })
    }
    await user.pointer({ keys: '[MouseLeft>]', target: zone('Y') })
    expect(zone('Y')).toHaveAttribute('data-status', 'lit')
  })

  it('on holding Enter or Space it lights up, and on releasing it or leaving the button, it goes off', async () => {
    const user = userEvent.setup()
    const { zone } = mount(PROFILE)
    act(() => zone('X').focus())
    await user.keyboard('{Enter>}')
    expect(zone('X')).toHaveAttribute('data-status', 'lit')
    await user.keyboard('{/Enter}')
    expect(zone('X')).toHaveAttribute('data-status', 'assigned')
    await user.keyboard('[Space>]')
    expect(zone('X')).toHaveAttribute('data-status', 'lit')
    act(() => zone('A').focus())
    expect(zone('X')).toHaveAttribute('data-status', 'assigned')
  })
})

describe('the chosen button', () => {
  it('it carries a ring in the photo and on its label, and its line, in the focus color', () => {
    const { zone, chip, control } = mount(PROFILE, 'A')
    expect(zone('A')).toHaveAttribute('aria-pressed', 'true')
    expect(zone('A').querySelectorAll('.stroke-ring')).toHaveLength(2)
    expect(zone('B').querySelectorAll('.stroke-ring')).toHaveLength(1)
    expect(chip('A')!.querySelector('rect.stroke-ring')).not.toBeNull()
    expect(chip('B')!.querySelector('rect.stroke-ring')).toBeNull()
    expect(control('A').querySelectorAll('polyline')[1]).toHaveClass('stroke-ring')
  })

  it('a chosen arm of the d-pad is filled in the focus color, not only outlined, in all four directions', () => {
    const ARMS = ['dpad_N', 'dpad_S', 'dpad_W', 'dpad_E']
    for (const arm of ARMS) {
      const { zone, unmount } = mount(PROFILE, arm)
      // The arm is two shapes (its rectangle and its cap): both filled.
      expect(zone(arm).querySelectorAll('.fill-ring'), arm).toHaveLength(2)
      for (const other of ARMS.filter((a) => a !== arm)) expect(zone(other).querySelectorAll('.fill-ring'), `${arm} chosen, ${other}`).toHaveLength(0)
      unmount()
    }
    // A round button keeps its ring only: a fill would hide its letter.
    const { zone } = mount(PROFILE, 'A')
    expect(zone('A').querySelectorAll('.fill-ring')).toHaveLength(0)
  })

  it('a chosen sector of a stick, a stick pressed, a trigger and a bumper are filled too; the buttons with a letter or a symbol keep only their ring', () => {
    for (const output of ['left_joy_up', 'right_joy_down', 'left_stick', 'right_trigger', 'left_bumper']) {
      const { zone, unmount } = mount(PROFILE, output)
      expect(zone(output).querySelectorAll('.fill-ring').length, output).toBeGreaterThan(0)
      unmount()
    }
    for (const output of ['A', 'B', 'X', 'Y', 'back', 'start', 'guide']) {
      const { zone, unmount } = mount(PROFILE, output)
      expect(zone(output).querySelectorAll('.fill-ring'), output).toHaveLength(0)
      expect(zone(output).querySelectorAll('.map-ring').length, output).toBeGreaterThan(0)
      unmount()
    }
  })

  it('with the keyboard, focus is also seen on its label', async () => {
    const user = userEvent.setup()
    const { chip } = mount(PROFILE)
    await user.tab()
    const first = document.activeElement!.getAttribute('data-output')!
    const withGesture = ['left_trigger', 'left_bumper'].includes(first)
    expect(withGesture).toBe(true)
    expect(chip(first)!.querySelector('rect[stroke-dasharray]')).not.toBeNull()
  })
})

describe('accessibility (axe; contrast is measured by the color pairs of contrast.test.tsx, jsdom computes no colors)', () => {
  it('no violations, with a full profile, an empty one and with a button chosen or lit', async () => {
    for (const rows of [PROFILE, []]) {
      const { ctx, unmount } = mount(rows, 'A')
      act(() => ctx.source.publish(sample(['B', 'left_trigger'])))
      // Without `region`: here the map stands alone, without the page (with its `main`) around it; on the whole page screens.test.tsx checks it.
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
      unmount()
    }
  })
})

describe('the width', () => {
  class FakeObserver {
    private fn: ResizeObserverCallback
    static width = 611
    constructor(fn: ResizeObserverCallback) {
      this.fn = fn
    }
    observe(el: Element) {
      this.fn([{ target: el, contentRect: { width: FakeObserver.width } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    unobserve() {}
    disconnect() {}
  }
  beforeEach(() => vi.stubGlobal('ResizeObserver', FakeObserver))

  it('the canvas measures what the drawing does on screen, from 611 to 1600 px, and the photo grows with it', () => {
    const photos: number[] = []
    for (const width of [611, 900, 1300, 1600]) {
      FakeObserver.width = width
      const { drawing, unmount } = mount(PROFILE)
      expect(drawing().getAttribute('viewBox')!.split(' ')[2]).toBe(String(width))
      photos.push(Number(drawing().querySelector('image')!.getAttribute('width')))
      unmount()
    }
    expect(photos).toEqual([...photos].sort((a, b) => a - b))
    expect(photos[0]).toBeGreaterThanOrEqual(240)
    expect(photos[photos.length - 1]).toBeLessThanOrEqual(520)
  })

  it('with little width, a label that does not fit drops to a second line without losing any of the text', () => {
    const long = [f('mp_center_puff', 'left_joy_up'), f('right_sip', 'left_joy_up'), f('mp_left_sip', 'left_joy_up'), f('mp_right_sip', 'left_joy_up')]
    const text = (width: number) => {
      FakeObserver.width = width
      const { chip, unmount } = mount(long)
      // The gesture ones, without the «proporcional» line that goes apart, below the pill.
      const lines = [...chip('left_joy_up')!.querySelectorAll('text')].map((t) => t.textContent).filter((t) => t !== es.xboxController.proportional)
      unmount()
      return lines
    }
    const narrow = text(611)
    expect(narrow.length).toBeGreaterThan(1)
    expect(narrow.join(' ')).toBe('↑ Izquierdo ▼ Sorbo fuerte +3')
    expect(text(1600)).toEqual(['↑ Izquierdo ▼ Sorbo fuerte +3'])
  })
})

describe('the press zones of at least 24 px', () => {
  /** The screen pixels per photo pixel, which the zones group carries written down. */
  const scaleOf = (drawing: Element) => Number(/scale\(([\d.]+)\)/.exec(drawing.querySelector('[data-output]')!.parentElement!.getAttribute('transform')!)![1])

  it('each output carries its invisible zone, and that of a small button measures 24 px a side even if the button does not', () => {
    const { drawing, zone } = mount(PROFILE)
    const e = scaleOf(drawing())
    for (const def of CONTROLS) for (const s of def.outputs) expect(zone(s).querySelectorAll('.press-zone').length, s).toBeGreaterThan(0)
    // At 800 px of drawing the photo measures 396 px: the A button looks 38 px, plenty; Atrás/Inicio, about 19: they grow.
    const back = zone('back').querySelector('.press-zone')!
    expect(Number(back.getAttribute('r')) * e * 2).toBeGreaterThanOrEqual(24)
    const visible = zone('back').querySelector('circle:not(.press-zone):not([class*="stroke"])')
    expect(visible).toBeNull()
    // The d-pad is wedges from its centre; a stick, a disc and its four sectors.
    expect(zone('dpad_N').querySelector('.press-zone')!.getAttribute('d')).toMatch(/^M565 598 L/)
    expect(zone('left_joy_up').querySelector('.press-zone')!.getAttribute('d')).toMatch(/ A.* A/)
    expect(zone('left_stick').querySelector('.press-zone')!.tagName).toBe('circle')
  })

  it('with the mouse over them they are tinted (to see what is going to be pressed), and they are not seen otherwise', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.css'), 'utf8')
    expect(css).toMatch(/\.press-zone\s*\{[^}]*fill:\s*transparent/)
    expect(css).toMatch(/\.controller-button:hover \.press-zone\s*\{[^}]*var\(--ring\)[^}]*color-mix/)
    expect(css).toMatch(/\.controller-button:hover \.press-zone\s*\{[^}]*stroke:\s*color-mix/)
  })
})

describe('the triggers and the bumpers are pressed through an invisible stroke', () => {
  // In SVG, `pointer-events: visiblePainted` only makes a stroke a target with `stroke` other than `none` and `stroke-width`
  // greater than 0: without either of the two, what is widened does not respond to the click even if the path says so (the smoke test
  // saw it at 24 px below; jsdom computes no targets, so here each of the two things is checked separately).
  const ELONGATED = ['left_trigger', 'right_trigger', 'left_bumper', 'right_bumper']

  class Observer {
    private fn: ResizeObserverCallback
    static width = 568
    constructor(fn: ResizeObserverCallback) {
      this.fn = fn
    }
    observe(el: Element) {
      this.fn([{ target: el, contentRect: { width: Observer.width } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    unobserve() {}
    disconnect() {}
  }
  beforeEach(() => vi.stubGlobal('ResizeObserver', Observer))

  /** The photo's scale as painted (screen pixels per pixel of the original photo). */
  const scalePainted = (drawing: Element) => Number(drawing.querySelector('image')!.getAttribute('width')) / PHOTO_WIDTH

  it('the stroke width of each path is the widening the calculation asks for at that scale, and with the small photo it is greater than 0', () => {
    for (const width of [568, 600, 700, 900, 1300]) {
      Observer.width = width
      const { drawing, zone, unmount } = mount(PROFILE)
      const expected = pressZones(scalePainted(drawing()))
      for (const s of ELONGATED) {
        const path = zone(s).querySelector('path.press-zone')!
        const shape = expected[s][0]
        if (shape.kind !== 'path') throw new Error(`${s} is not a path`)
        expect(Number(path.getAttribute('stroke-width')), `${s} at ${width} px`).toBeCloseTo(shape.widening, 6)
        // The stroke joins, round: `pointInZone` (the oracle of these tests) measures the distance to the polygon's edge,
        // which is the shape of a stroke with round joins. With the miter join SVG uses by default, the browser's real zone
        // comes out larger at every corner than the one measured (and would overlap its neighbour with nothing noticing). The
        // paths are closed polygons (`Z`): they have no ends, so `stroke-linecap` plays no part.
        expect(path, `${s}: stroke join`).toHaveAttribute('stroke-linejoin', 'round')
        // The smallest photo (300 px) is where it is really missing: there the widening, and with it the stroke, exists.
        if (width === 568) expect(shape.widening, `${s}: the calculation at 300 px`).toBeGreaterThan(0)
        if (width === 568) expect(Number(path.getAttribute('stroke-width')), `${s}: the stroke at 300 px`).toBeGreaterThan(0)
      }
      unmount()
    }
  })
})

describe('the stacked map (the card has no room for two columns and the photo)', () => {
  class Observer {
    private fn: ResizeObserverCallback
    constructor(fn: ResizeObserverCallback) {
      this.fn = fn
    }
    observe(el: Element) {
      this.fn([{ target: el, contentRect: { width: 340 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    unobserve() {}
    disconnect() {}
  }
  beforeEach(() => vi.stubGlobal('ResizeObserver', Observer))

  it('the photo takes the full width, without lines, the labels below, and the 25 buttons are still there', () => {
    const { drawing, zone, chip } = mount(PROFILE)
    expect(drawing().getAttribute('viewBox')!.split(' ')[2]).toBe('340')
    expect(Number(drawing().querySelector('image')!.getAttribute('width'))).toBe(332)
    expect(drawing().querySelectorAll('[data-control] polyline, [data-control] circle')).toHaveLength(0)
    expect(within(drawing()).getAllByRole('button')).toHaveLength(25)
    expect(chip('A')).toHaveTextContent('Izquierdo')
    expect(Number(chip('A')!.querySelector('rect')!.getAttribute('y'))).toBeGreaterThan(Number(drawing().querySelector('image')!.getAttribute('height')))
    expect(zone('B')).toHaveAttribute('data-status', 'assigned')
  })
})

describe('the system text size', () => {
  it('with the root font at 24 px (text at 150 %), the map font grows in the same proportion', () => {
    const fontSize = (cls: string, drawing: Element) => Number(drawing.querySelector(cls)!.getAttribute('font-size'))
    const normal = mount(PROFILE)
    const n = { name: fontSize('[data-control="A"] > text', normal.drawing()), pill: fontSize('[data-chip="A"] text', normal.drawing()) }
    cleanup()
    document.documentElement.style.fontSize = '24px'
    const large = mount(PROFILE)
    expect(fontSize('[data-control="A"] > text', large.drawing())).toBeCloseTo(n.name * 1.5, 5)
    expect(fontSize('[data-chip="A"] text', large.drawing())).toBeCloseTo(n.pill * 1.5, 5)
    expect(n.name).toBe(14)
  })
})

describe('the legend says what each thing is', () => {
  it('the legend only says the tubes, the directions and the strength', () => {
    mount(PROFILE)
    const legend = within(document.querySelector('ul')!)
    expect(legend.getByText(es.xboxController.legend.tube)).toBeInTheDocument()
    expect(legend.getByText(es.xboxController.legend.directions)).toBeInTheDocument()
    expect(legend.getByText(es.xboxController.legend.level)).toBeInTheDocument()
  })
  it('the legend font is in relative units, like the rest of the map: it grows with the system text', () => {
    mount(PROFILE)
    const legend = document.querySelector('ul')!
    const inPx = [legend, ...legend.querySelectorAll('*')].filter((e) => /(?:^|\s)text-\[[\d.]+px\]/.test(e.getAttribute('class') ?? ''))
    expect(inPx.map((e) => `${e.tagName} ${e.getAttribute('class')}`)).toEqual([])
    // The color swatches are the only ones with a size of their own, and it is relative. It does not drop below 14 px (`text-sm`, 0.875 rem).
    const sample = within(legend).getByText(es.live.hard)
    expect(sample.className).toMatch(/(?:^|\s)text-sm(?:\s|$)/)
  })
  it('and the map help says how to move around with the keyboard', () => {
    expect(es.xboxController.help).toMatch(/Tab/)
    expect(es.xboxController.help).toMatch(/flechas/)
    expect(es.xboxController.help).toMatch(/Inicio y Fin/)
    expect(es.xboxController.help).toMatch(/Intro o Espacio/)
  })
})
