// The numeric field with keyboard (`NumberField`): what is typed is applied with Enter or on leaving, Escape
// returns the previous value, comma or point, accessible errors, arrows, integers, and axe.
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NumberField, type NumberFieldProps } from '@/components/NumberField'

afterEach(() => cleanup())

type Apply = (value: number) => Promise<string | null> | string | null

/** A field with its state, as a screen uses it: what is applied becomes `value`. */
function Harness({
  initial = 40,
  onApply,
  accepted = (v) => v,
  valueDelay = 0,
  ...rest
}: {
  initial?: number
  onApply: Apply
  /** What the applied value ends up being (the core may adjust it). */
  accepted?: (v: number) => number
  /** The ms it takes for the new value to arrive after the command returns (the store repaints with a delay). */
  valueDelay?: number
} & Partial<Omit<NumberFieldProps, 'onApply' | 'value'>>) {
  const [value, setValue] = useState(initial)
  return (
    <div>
      <NumberField
        label="Hard threshold"
        value={value}
        min={10}
        max={100}
        step={1}
        unit="%"
        {...rest}
        onApply={async (v) => {
          const r = await onApply(v)
          if (r === null) {
            if (valueDelay > 0) setTimeout(() => setValue(accepted(v)), valueDelay)
            else setValue(accepted(v))
          }
          return r
        }}
      />
      <button type="button" onClick={() => setValue((v) => v + 5)}>
        raise from outside
      </button>
    </div>
  )
}

const field = () => screen.getByRole('textbox', { name: /Hard threshold/ })

describe('NumberField', () => {
  it('Enter applies what was typed, with a comma or a point', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '12,5{Enter}')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenLastCalledWith(12.5)
    await waitFor(() => expect(field()).toHaveValue('12,5'))
    await user.clear(field())
    await user.type(field(), '33.25{Enter}')
    expect(apply).toHaveBeenLastCalledWith(33.25)
    await waitFor(() => expect(field()).toHaveValue('33,25'))
  })

  it('does not send every keystroke: only on confirming', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '123')
    expect(apply).not.toHaveBeenCalled()
  })

  it('leaving the field applies too', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '55')
    await user.tab()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(55)
  })

  it('Enter and then leaving the field does not send it twice', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '55{Enter}')
    await user.tab()
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('a value equal to the one already there sends nothing, and the field stays well written', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '40,0{Enter}')
    expect(apply).not.toHaveBeenCalled()
    expect(field()).toHaveValue('40')
    // Without touching anything, leaving the field does not send either.
    await user.click(field())
    await user.tab()
    expect(apply).not.toHaveBeenCalled()
  })

  it('Escape returns the previous value and sends nothing', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '77{Escape}')
    expect(field()).toHaveValue('40')
    await user.tab()
    expect(apply).not.toHaveBeenCalled()
  })

  it('a text that is not a number gives an accessible error and sends nothing; it is fixed by typing another', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), 'abc{Enter}')
    expect(apply).not.toHaveBeenCalled()
    // It keeps what was typed, marked, and the message is linked.
    expect(field()).toHaveValue('abc')
    expect(field()).toBeInvalid()
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('«abc» no es un número')
    expect(field().getAttribute('aria-describedby')).toContain(alert.id)
    // It blocks nothing: the rest of the screen responds.
    await user.click(screen.getByRole('button', { name: 'raise from outside' }))
    // The outside value rules: the field shows it and the error goes away.
    expect(field()).toHaveValue('45')
    expect(screen.queryByRole('alert')).toBeNull()

    // And another bad attempt, this time empty, is fixed by typing a number.
    await user.clear(field())
    await user.keyboard('{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Escribe un número.')
    await user.type(field(), '62{Enter}')
    expect(apply).toHaveBeenCalledWith(62)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(field()).not.toBeInvalid()
    expect(field()).toHaveValue('62')
  })

  it('if whoever applies rejects it, its message is shown, what was typed stays and Escape removes it', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => 'the hard threshold (500) must stay below the maximum (70)')
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '500{Enter}')
    expect(apply).toHaveBeenCalledWith(500)
    // The core's message, with an initial capital and linked to the field.
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The hard threshold (500) must stay below the maximum (70)')
    expect(field()).toBeInvalid()
    expect(field()).toHaveValue('500')
    expect(field().getAttribute('aria-describedby')).toContain(alert.id)
    // Leaving the field with the error does not send it again...
    await user.tab()
    expect(apply).toHaveBeenCalledTimes(1)
    // ...nor does it change anything: Escape returns the previous value.
    await user.click(field())
    await user.keyboard('{Escape}')
    expect(field()).toHaveValue('40')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field()).not.toBeInvalid()
  })

  it('a promise that rejects is also an error of the field', async () => {
    const user = userEvent.setup()
    render(<Harness onApply={() => Promise.reject(new Error('no connection to the controller'))} />)
    await user.clear(field())
    await user.type(field(), '20{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection to the controller')
    expect(field()).toHaveValue('20')
  })

  it('the arrows go up and down one step and apply, without going past the range', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} step={5} />)
    await user.click(field())
    await user.keyboard('{ArrowUp}')
    expect(apply).toHaveBeenLastCalledWith(45)
    await waitFor(() => expect(field()).toHaveValue('45'))
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(apply).toHaveBeenLastCalledWith(35)
    await waitFor(() => expect(field()).toHaveValue('35'))
    // At the limit it does not go past it nor send the same thing again.
    cleanup()
    const cap = vi.fn<Apply>(() => null)
    render(<Harness onApply={cap} initial={98} step={5} />)
    await user.click(field())
    await user.keyboard('{ArrowUp}')
    expect(cap).toHaveBeenLastCalledWith(100)
    await waitFor(() => expect(field()).toHaveValue('100'))
    await user.keyboard('{ArrowUp}')
    expect(cap).toHaveBeenCalledTimes(1)
  })

  it('the arrows start from what was typed if it is a number, and do not add 0.1 + 0.2 with noise', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} initial={0.2} min={0} max={2} step={0.1} unit="kPa" />)
    await user.click(field())
    await user.keyboard('{ArrowUp}')
    expect(apply).toHaveBeenLastCalledWith(0.3)
    await waitFor(() => expect(field()).toHaveValue('0,3'))
    await user.clear(field())
    await user.type(field(), '1,5{ArrowUp}')
    expect(apply).toHaveBeenLastCalledWith(1.6)
  })

  it('an integer has no decimals', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} integer unit="ms" initial={1300} min={0} max={10000} step={50} />)
    expect(field()).toHaveAttribute('inputmode', 'numeric')
    await user.clear(field())
    await user.type(field(), '12,5{Enter}')
    expect(apply).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('no es un número entero')
    await user.clear(field())
    await user.type(field(), '1.300{Enter}')
    expect(apply).not.toHaveBeenCalled()
    await user.clear(field())
    await user.type(field(), '1500 ms{Enter}')
    expect(apply).toHaveBeenCalledWith(1500)
  })

  it('the unit and the range are visible, the label is in the name and the keyboard is decimal', async () => {
    render(<Harness onApply={() => null} accessibleName="Hard threshold of the sip" />)
    expect(field()).toHaveAttribute('inputmode', 'decimal')
    expect(screen.getByText('%')).toBeVisible()
    const range = screen.getByText('De 10 a 100 %')
    expect(range).toBeVisible()
    expect(field().getAttribute('aria-describedby')).toContain(range.id)
    // The label that is seen is a <label> of the field (and its accessible name contains it).
    expect(screen.getByLabelText('Hard threshold')).toBe(field())
  })

  it('in compact mode the accessible name is the one given, and it still has range and unit', () => {
    render(<Harness onApply={() => null} compact label="Hard" accessibleName="Hard sip threshold: value" />)
    const c = screen.getByRole('textbox', { name: 'Hard sip threshold: value' })
    expect(screen.queryByText('Hard')).toBeNull()
    expect(screen.getByText('De 10 a 100 %')).toBeVisible()
    expect(c).toHaveValue('40')
  })

  it('the value that changes from outside (the slider) is seen in the field, also with something typed', async () => {
    const user = userEvent.setup()
    const properties = {
      label: 'Hard threshold',
      min: 10,
      max: 100,
      step: 1,
      unit: '%',
      onApply: vi.fn<Apply>(() => null),
    }
    const { rerender } = render(<NumberField {...properties} value={40} />)
    await user.clear(field())
    await user.type(field(), '9')
    rerender(<NumberField {...properties} value={45} />)
    expect(field()).toHaveValue('45')
    // What was typed without applying is lost: the slider rules, and leaving the field does not send what had been typed.
    await user.tab()
    expect(field()).toHaveValue('45')
    expect(properties.onApply).not.toHaveBeenCalled()
  })

  it('has no axe violations (with an error and without one)', async () => {
    const user = userEvent.setup()
    const { container } = render(<Harness onApply={() => null} help="Higher, less sensitive" />)
    const without = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(without.violations.map((v) => v.id)).toEqual([])
    await user.clear(field())
    await user.type(field(), 'x{Enter}')
    const withIt = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(withIt.violations.map((v) => v.id)).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Races, held arrows and the command that takes a while to return.

/** A promise that resolves when the test says so (to have a command «in flight»). */
function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('NumberField: the command that takes a while to return', () => {
  it('Enter and leaving the field with the first command still in flight does not send it twice', async () => {
    const user = userEvent.setup()
    const d = deferred<string | null>()
    const apply = vi.fn<Apply>(() => d.promise)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '55{Enter}')
    await user.tab()
    expect(apply).toHaveBeenCalledTimes(1)
    d.resolve(null)
    await waitFor(() => expect(field()).toHaveValue('55'))
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('what is typed while another command is in flight is sent too, and the last one wins', async () => {
    const user = userEvent.setup()
    const first = deferred<string | null>()
    const second = deferred<string | null>()
    const queue = [first, second]
    const apply = vi.fn<Apply>(() => queue.shift()!.promise)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '55{Enter}')
    await user.clear(field())
    await user.type(field(), '77{Enter}')
    expect(apply).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenNthCalledWith(1, 55)
    expect(apply).toHaveBeenNthCalledWith(2, 77)
    first.resolve(null)
    second.resolve(null)
    await waitFor(() => expect(field()).toHaveValue('77'))
  })

  it('the result of an old command does not touch the field (nor does its error)', async () => {
    const user = userEvent.setup()
    const first = deferred<string | null>()
    const second = deferred<string | null>()
    const queue = [first, second]
    const apply = vi.fn<Apply>(() => queue.shift()!.promise)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '55{Enter}')
    await user.clear(field())
    await user.type(field(), '77{Enter}')
    second.resolve(null)
    await waitFor(() => expect(field()).toHaveValue('77'))
    // The first one, late, says it was not valid: it no longer matters.
    first.resolve('55 is not valid')
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field()).not.toBeInvalid()
    expect(field()).toHaveValue('77')
  })

  it('↑ and right away ↓ with the first command in flight ends where it was', async () => {
    const user = userEvent.setup()
    const first = deferred<string | null>()
    const second = deferred<string | null>()
    const queue = [first, second]
    const apply = vi.fn<Apply>(() => queue.shift()!.promise)
    render(<Harness onApply={apply} initial={0.32} min={0} max={2} step={0.01} unit="" />)
    await user.click(field())
    await user.keyboard('{ArrowUp}')
    expect(apply).toHaveBeenLastCalledWith(0.33)
    // The first has not come back: what is shown is 0.33 and ↓ starts from there.
    expect(field()).toHaveValue('0,33')
    await user.keyboard('{ArrowDown}')
    expect(apply).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenLastCalledWith(0.32)
    first.resolve(null)
    second.resolve(null)
    await waitFor(() => expect(field()).toHaveValue('0,32'))
  })

  it('Escape with the command in flight does not show the old value: the command already went out', async () => {
    const user = userEvent.setup()
    const d = deferred<string | null>()
    render(<Harness onApply={() => d.promise} />)
    await user.clear(field())
    await user.type(field(), '55{Enter}')
    await user.keyboard('{Escape}')
    expect(field()).toHaveValue('55')
    d.resolve(null)
    await waitFor(() => expect(field()).toHaveValue('55'))
  })

  it('if the core adjusts the value, the field shows the one that stayed and not the one typed', async () => {
    const user = userEvent.setup()
    render(<Harness onApply={() => null} accepted={(v) => Math.round(v / 5) * 5} />)
    await user.clear(field())
    await user.type(field(), '47{Enter}')
    await waitFor(() => expect(field()).toHaveValue('45'))
  })

  it('typing removes the error that was there', async () => {
    const user = userEvent.setup()
    render(<Harness onApply={() => 'not valid'} />)
    await user.clear(field())
    await user.type(field(), '500{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Not valid')
    await user.type(field(), '1')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field()).not.toBeInvalid()
  })

  it('the arrows start from the decimals the value already has, even if the step has fewer', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} initial={1.125} min={0} max={4} step={0.1} unit="" />)
    await user.click(field())
    await user.keyboard('{ArrowUp}')
    expect(apply).toHaveBeenLastCalledWith(1.225)
  })
})

describe('NumberField: the arrow held down', () => {
  it('many repeats are merged into one command, with the final value, on release', async () => {
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} initial={40} step={1} />)
    const c = field()
    c.focus()
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    for (let i = 0; i < 9; i++) fireEvent.keyDown(c, { key: 'ArrowUp', repeat: true })
    // It is already visible, but nothing has been sent yet.
    expect(c).toHaveValue('50')
    expect(apply).not.toHaveBeenCalled()
    fireEvent.keyUp(c, { key: 'ArrowUp' })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(50)
    await waitFor(() => expect(c).toHaveValue('50'))
  })

  it('if pressing stops without a release (150 ms without keys), it is also sent once', async () => {
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} initial={40} step={1} />)
    const c = field()
    c.focus()
    for (let i = 0; i < 5; i++) fireEvent.keyDown(c, { key: 'ArrowDown', repeat: i > 0 })
    expect(apply).not.toHaveBeenCalled()
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1))
    expect(apply).toHaveBeenCalledWith(35)
  })

  it('going up and down within the same gesture, back to the previous value, sends nothing', () => {
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} initial={40} step={1} />)
    const c = field()
    c.focus()
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    fireEvent.keyDown(c, { key: 'ArrowDown' })
    fireEvent.keyUp(c, { key: 'ArrowDown' })
    expect(c).toHaveValue('40')
    expect(apply).not.toHaveBeenCalled()
  })

  it('an arrow pressed just as the value of the previous command arrives is not lost', async () => {
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} initial={45} step={5} valueDelay={60} />)
    const c = field()
    c.focus()
    fireEvent.keyDown(c, { key: 'ArrowDown' })
    fireEvent.keyUp(c, { key: 'ArrowDown' })
    expect(apply).toHaveBeenLastCalledWith(40)
    // The command has already returned, but the new value has not yet reached the screen (it arrives at 60 ms). ↓ is pressed
    // again and held: the arrow waits its 150 ms.
    await waitFor(() => expect(c).toHaveValue('40'))
    fireEvent.keyDown(c, { key: 'ArrowDown' })
    expect(c).toHaveValue('35')
    // The echo of the first command arrives: it is not an «outside» value, so it does not erase what is being pressed.
    await new Promise((r) => setTimeout(r, 100))
    expect(c).toHaveValue('35')
    expect(apply).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(apply).toHaveBeenLastCalledWith(35))
    await waitFor(() => expect(c).toHaveValue('35'))
    await new Promise((r) => setTimeout(r, 120))
    expect(c).toHaveValue('35')
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('if the value arrives while the command is in flight and is a different one (the core adjusted it), the field shows that one on return', async () => {
    const d = deferred<string | null>()
    function Own() {
      const [v, setV] = useState(40)
      return (
        <NumberField
          label="Hard threshold"
          value={v}
          min={10}
          max={100}
          step={1}
          unit="%"
          onApply={async () => {
            setV(45)
            return d.promise
          }}
        />
      )
    }
    const user = userEvent.setup()
    render(<Own />)
    await user.clear(field())
    await user.type(field(), '47{Enter}')
    // The value 45 arrives with the command still in flight; the field keeps what was typed until it returns.
    await act(async () => {
      await Promise.resolve()
    })
    expect(field()).toHaveValue('47')
    d.resolve(null)
    await waitFor(() => expect(field()).toHaveValue('45'))
    await new Promise((r) => setTimeout(r, 50))
    expect(field()).toHaveValue('45')
  })

  it('Enter with a pending arrow sends it right away', () => {
    const apply = vi.fn<Apply>(() => null)
    render(<Harness onApply={apply} initial={40} step={1} />)
    const c = field()
    c.focus()
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    fireEvent.keyDown(c, { key: 'Enter' })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(41)
  })

  it('if the field disappears with a pending arrow, it is sent at once', () => {
    const apply = vi.fn<Apply>(() => null)
    const { unmount } = render(<Harness onApply={apply} initial={40} step={1} />)
    const c = field()
    c.focus()
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    expect(apply).not.toHaveBeenCalled()
    unmount()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(41)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// With the real controller's latency (150-350 ms per command), what the person types or presses while
// the previous command is in flight is not trampled when it returns.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A command that takes `ms` to return (like the real controller). */
const withLatency = (ms: number) =>
  vi.fn<Apply>(async () => {
    await sleep(ms)
    return null
  })

describe('NumberField with latency: what is typed while the previous command is in flight', () => {
  it('it is not trampled on return: «55» + Enter, then «6» and on return it is still «6»; with «0» and Enter 60 is applied and not 550', async () => {
    const user = userEvent.setup()
    const apply = withLatency(150)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '55{Enter}')
    expect(apply).toHaveBeenCalledTimes(1)
    // With the command in flight the field is emptied and another value is started, without Enter.
    await user.clear(field())
    await user.type(field(), '6')
    await sleep(300)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(field()).toHaveValue('6')
    await user.type(field(), '0{Enter}')
    expect(apply).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenLastCalledWith(60)
    await waitFor(() => expect(field()).toHaveValue('60'))
  })

  it('nor is it trampled by an error of the previous command: what was typed afterwards rules', async () => {
    const user = userEvent.setup()
    const apply = vi.fn<Apply>(async () => {
      await sleep(150)
      return 'not valid'
    })
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '500{Enter}')
    await user.clear(field())
    await user.type(field(), '7')
    await sleep(300)
    expect(field()).toHaveValue('7')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field()).not.toBeInvalid()
  })
})

describe('NumberField: a pending arrow when the command returns', () => {
  it('if its text is again the one that was sent, the result of that command does not touch it (nor show its error): the arrow will decide', async () => {
    const user = userEvent.setup()
    const d = deferred<string | null>()
    const apply = vi.fn<Apply>(() => d.promise)
    render(<Harness onApply={apply} />)
    await user.clear(field())
    await user.type(field(), '55{Enter}')
    expect(apply).toHaveBeenCalledTimes(1)
    // With the command in flight: ↓ and ↑ leave the text at 55 again (the one that was sent) and with an arrow waiting.
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowUp' })
    expect(field()).toHaveValue('55')
    // The command returns rejected before the arrow fires (150 ms): its error is not shown, because what was typed belongs to the arrow.
    await act(async () => d.resolve('not valid'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field()).not.toBeInvalid()
    expect(field()).toHaveValue('55')
    expect(apply).toHaveBeenCalledTimes(1)
  })
})

describe('NumberField with latency: the arrow held down with a slow command', () => {
  it('it does not jump back when the first command returns: it continues from the last step and loses none', async () => {
    const apply = withLatency(350)
    render(<Harness onApply={apply} initial={40} step={1} />)
    const c = field()
    c.focus()
    const seen: number[] = []
    const look = () => seen.push(Number((c as HTMLInputElement).value.replace(',', '.')))
    // The first press fires at 150 ms and returns at 500; the system repeats the key after ~450 ms.
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    look()
    await sleep(450)
    for (let i = 0; i < 12; i++) {
      fireEvent.keyDown(c, { key: 'ArrowUp', repeat: true })
      look()
      await sleep(30)
    }
    fireEvent.keyUp(c, { key: 'ArrowUp' })
    // 1 + 12 steps: it never goes down, and ends at 53.
    for (let i = 1; i < seen.length; i++) expect(seen[i], seen.join(' ')).toBeGreaterThanOrEqual(seen[i - 1])
    expect(c).toHaveValue('53')
    await waitFor(() => expect(apply).toHaveBeenLastCalledWith(53))
    await waitFor(() => expect(c).toHaveValue('53'))
    await sleep(400)
    expect(c).toHaveValue('53')
  })
})
