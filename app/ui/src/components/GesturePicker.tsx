// The gesture that activates a button, as drop-downs: the tube or tube combination (or the lip, the IN jack, the
// joystick), then sip or puff and hard or soft for a tube or a combination, or which one for the IN jack and the joystick. Choosing a free gesture applies at once. A
// gesture that already does something is only shown, with what it does, until it is confirmed: walking through a
// drop-down with the keyboard does not give another gesture this button. Confirmed, the gesture does both: what it did and
// this button (the row moves to it, and its own rows stay).
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { RowView } from '@/api/generated/RowView'
import { Button } from '@/components/ui/button'
import { gestureOptions, type GestureOption } from '@/logic/controller'
import { briefLabel, inputGroup, inputLabel, COMBINATIONS, GROUPS, TUBES, type InputGroup } from '@/logic/labels'
import { useGameController } from '@/components/useGameController'
import { COMBINATION_TUBES, type Combination } from '@/logic/capabilities'
import { useTexts } from '@/i18n/state'

export type GestureField = 'tube' | 'direction' | 'strength' | 'which'

interface Props {
  /** The input that activates the button now. */
  input: string
  output: string
  rows: RowView[]
  /** Moves the button's row from `input` to `to`; `field` is the drop-down it was chosen in. */
  onMove(to: string, field: GestureField): void
  /** The drop-down that takes the focus when this appears (the one used to move here), if the focus was left nowhere. */
  focusField?: GestureField
  /** The gesture's name, for the group's label. */
  gesture: string
}

// A tube or a tube combination: both are chosen with sip or puff and hard or soft.
type Tube = (typeof TUBES)[number] | Combination
const PREFIX: Record<Tube, string> = {
  left: 'mp_left',
  center: 'mp_center',
  right: 'mp_right',
  side: 'right',
  ...(Object.fromEntries(COMBINATION_TUBES.map((c) => [c.group, c.prefix])) as Record<Combination, string>),
}
const isTube = (g: InputGroup): g is Tube => g in PREFIX
const isCombination = (g: InputGroup) => (COMBINATIONS as readonly string[]).includes(g)

const parts = (input: string) => ({
  direction: /_sip(_soft)?$/.test(input) ? 'sip' : 'puff',
  strength: input.endsWith('_soft') ? 'soft' : 'hard',
})
const tubeInput = (tube: Tube, direction: string, strength: string) => `${PREFIX[tube]}_${direction}${strength === 'soft' ? '_soft' : ''}`

const control = 'min-h-9 max-w-full min-w-0 rounded-md border border-foreground/30 bg-background px-2 py-1 text-sm'

export function GesturePicker({ input, output, rows, onMove, focusField, gesture }: Props) {
  const t = useTexts()
  const kind = useGameController()
  const id = useId()
  const options = gestureOptions(rows, output)
  // A gesture chosen and not applied yet, because it already does something.
  const [pending, setPending] = useState<{ to: string; field: GestureField } | null>(null)
  const value = pending?.to ?? input
  const group = inputGroup(value)
  const groups = GROUPS.filter((g) => g !== 'other' && options.some((o) => o.group === g))
  const inGroup = options.filter((o) => o.group === group)
  const taken: GestureOption | undefined = pending ? options.find((o) => o.input === pending.to) : undefined

  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (focusField && (!document.activeElement || document.activeElement === document.body))
      root.current?.querySelector<HTMLElement>(`[data-field="${focusField}"]`)?.focus({ preventScroll: true })
    // Only on appearing: later renders do not take the focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The confirm buttons go away when they are used: before that, the keyboard goes back to the drop-down that asked for
  // the confirmation (otherwise it would fall to the panel's title). After «take» the line is a new one (the row's gesture
  // changes) and its drop-down takes the focus when it appears (`focusField`).
  const backTo = (field: GestureField) => root.current?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus({ preventScroll: true })

  const choose = (to: string, field: GestureField) => {
    const option = options.find((o) => o.input === to)
    if (!option || to === input) setPending(null)
    else if (option.outputs.length === 0) {
      setPending(null)
      onMove(to, field)
    } else setPending({ to, field })
  }

  const chooseGroup = (g: InputGroup) => {
    // From tube to tube (or tube combination) the same sip or puff and strength are kept.
    const same = isTube(g) && isTube(group) ? tubeInput(g, parts(value).direction, parts(value).strength) : null
    const to = same ?? options.find((o) => o.group === g)?.input
    if (to) choose(to, 'tube')
  }

  const select = (field: GestureField, label: string, current: string, entries: [string, string][], change: (v: string) => void) => (
    <select data-field={field} aria-label={label} className={control} value={current} onChange={(e) => change(e.target.value)}>
      {entries.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  )

  return (
    <div
      ref={root}
      role="group"
      aria-label={t.outputDetail.gestureAria(gesture)}
      aria-describedby={isCombination(group) ? `${id}-note` : undefined}
      className="grid w-full grid-cols-[minmax(0,1fr)] gap-1.5"
    >
      <div data-region="gesture-picker" className="flex flex-wrap gap-1.5">
        {select('tube', t.outputDetail.tube, group, groups.map((g) => [g, t.editor.groups[g]]), (v) => chooseGroup(v as InputGroup))}
        {isTube(group) ? (
          <>
            {select('direction', t.outputDetail.direction, parts(value).direction, [['sip', t.outputDetail.sip], ['puff', t.outputDetail.puff]], (v) =>
              choose(tubeInput(group, v, parts(value).strength), 'direction'),
            )}
            {select('strength', t.outputDetail.strength, parts(value).strength, [['hard', t.outputDetail.hard], ['soft', t.outputDetail.soft]], (v) =>
              choose(tubeInput(group, parts(value).direction, v), 'strength'),
            )}
          </>
        ) : (
          inGroup.length > 1 && select('which', t.outputDetail.which, value, inGroup.map((o) => [o.input, inputLabel(o.input).text]), (v) => choose(v, 'which'))
        )}
      </div>
      {isCombination(group) && (
        <p id={`${id}-note`} className="help">
          {t.outputDetail.combinationNote(group === 'triple' ? 3 : 2)}
        </p>
      )}
      {taken && taken.outputs.length > 0 && pending && (
        <div className="grid gap-1.5 rounded-md border border-foreground/30 bg-muted px-2.5 py-1.5 text-sm">
          <p id={`${id}-taken`} role="status">
            {taken.alreadyThere ? t.outputDetail.takenHere : t.outputDetail.takenBy(taken.outputs.map((o) => briefLabel(o.output, kind)).join(' · '))}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {!taken.alreadyThere && (
              <Button
                size="sm"
                aria-describedby={`${id}-taken`}
                onClick={() => {
                  backTo(pending.field)
                  setPending(null)
                  onMove(pending.to, pending.field)
                }}
              >
                {t.outputDetail.take}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                backTo(pending.field)
                setPending(null)
              }}
            >
              {t.outputDetail.keep}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
